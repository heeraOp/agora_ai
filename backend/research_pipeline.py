"""Multi-Provider Research Pipeline: Tavily + Firecrawl + DuckDuckGo Fallback.

This module orchestrates web research for the debate agents without any database:
1. **ResearchPlanner**: Builds targeted queries per side/round and enforces
   `MAX_QUERIES_PER_DEBATE` (12) so a debate never runs unbounded searches.
2. **Tavily Primary Search**: Calls `POST https://api.tavily.com/search` via `httpx`
   with bounded retries on transient 5xx/timeouts and immediate fallback on
   401/403/429, placeholder keys, or empty/unusable responses.
3. **DuckDuckGo Fallback**: Uses `backend/web_search.py` (preserving domain
   reliability filtering & ranking) ONLY when Tavily fails or is unconfigured.
4. **Firecrawl Content Extraction**: Scrapes only the top prioritized, non-duplicate
   URLs (`asyncio.Semaphore(2)`), enforces `MAX_EXTRACTED_CHARS`, neutralizes
   prompt-injection patterns, and falls back to the search snippet on failure.
5. **EvidenceRegistry & ResearchStatus**: Deduplicates by canonical URL and
   tracks cumulative research telemetry for SSE streaming.
"""

from __future__ import annotations

import asyncio
import os
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal, TypedDict
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import httpx
from dotenv import load_dotenv

from web_search import _extract_host, asearch_web_sources

load_dotenv()

TAVILY_SEARCH_URL = "https://api.tavily.com/search"
FIRECRAWL_SCRAPE_URL = "https://api.firecrawl.dev/v1/scrape"

MAX_QUERIES_PER_DEBATE = 12
MAX_SEARCH_QUERY_CHARS = 160
MAX_PLANNED_QUERIES_PER_BUCKET = 3
MAX_EXTRACTED_CHARS = 2500
MAX_TAVILY_RETRIES = 2
MAX_FIRECRAWL_RETRIES = 1

# Tracking query parameters stripped during canonical URL deduplication.
_TRACKING_PARAM_PREFIXES = ("utm_",)
_TRACKING_PARAMS = {"fbclid", "gclid", "mc_cid", "mc_eid", "ref", "source"}

# Placeholder strings that must never be treated as real API credentials.
_PLACEHOLDER_PREFIXES = ("YOUR_", "REPLACE_", "CHANGEME", "PLACEHOLDER", "<")

# Patterns commonly used in indirect prompt injection inside web pages.
_INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?", re.IGNORECASE),
    re.compile(r"disregard\s+(?:all\s+)?(?:previous|prior|system)\s+instructions?", re.IGNORECASE),
    re.compile(r"you\s+are\s+now\s+(?:a|an)\b", re.IGNORECASE),
    re.compile(r"(?:^|\n)\s*(?:system|assistant|developer)\s*:", re.IGNORECASE),
    re.compile(r"<\|im_start\|>|<\|im_end\|>|\[INST\]|\[/INST\]", re.IGNORECASE),
]


class EvidenceItem(TypedDict):
    """Normalized evidence record stored in the shared per-debate EvidenceRegistry."""

    title: str
    url: str
    canonical_url: str
    publisher: str
    published_date: str | None
    retrieved_at: str
    extracted_content: str
    relevant_passage: str
    snippet: str
    search_provider: Literal["tavily", "duckduckgo"]
    extraction_status: Literal["extracted", "failed", "skipped", "unavailable"]
    verification_status: Literal["verified", "supported", "contradicted", "unverified"]


class ResearchStatus(TypedDict):
    """Cumulative research telemetry emitted over SSE (`event: research_status`)."""

    active_provider: Literal["tavily", "duckduckgo", "none"]
    total_results: int
    extracted_pages: int
    failed_extractions: int
    fallback_activated: bool
    fallback_reason: str | None


@dataclass(frozen=True)
class ResearchConfig:
    """Resolved settings for Tavily and Firecrawl from environment variables."""

    tavily_api_key: str | None
    firecrawl_api_key: str | None
    tavily_max_results: int
    firecrawl_timeout: float
    search_timeout: float
    tavily_search_depth: Literal["basic", "advanced"]


def _safe_int(raw: str | None, default: int, low: int, high: int) -> int:
    try:
        val = int((raw or "").strip())
    except ValueError:
        return default
    return max(low, min(high, val))


def _safe_float(raw: str | None, default: float, low: float, high: float) -> float:
    try:
        val = float((raw or "").strip())
    except ValueError:
        return default
    return max(low, min(high, val))


def is_valid_api_key(key: str | None) -> bool:
    """Return True only when `key` is non-empty and not a placeholder template."""
    if not key:
        return False
    cleaned = key.strip()
    if not cleaned:
        return False
    upper = cleaned.upper()
    if any(upper.startswith(prefix) for prefix in _PLACEHOLDER_PREFIXES):
        return False
    if "YOUR_" in upper and "_KEY" in upper:
        return False
    return True


def get_research_config() -> ResearchConfig:
    """Read research pipeline configuration from environment variables."""
    depth_raw = os.getenv("TAVILY_SEARCH_DEPTH", "advanced").strip().lower()
    depth: Literal["basic", "advanced"] = "basic" if depth_raw == "basic" else "advanced"
    return ResearchConfig(
        tavily_api_key=os.getenv("TAVILY_API_KEY", "").strip() or None,
        firecrawl_api_key=os.getenv("FIRECRAWL_API_KEY", "").strip() or None,
        tavily_max_results=_safe_int(os.getenv("TAVILY_MAX_RESULTS"), 5, 1, 10),
        firecrawl_timeout=_safe_float(os.getenv("FIRECRAWL_TIMEOUT"), 60.0, 2.0, 120.0),
        search_timeout=_safe_float(os.getenv("SEARCH_TIMEOUT"), 30.0, 2.0, 120.0),
        tavily_search_depth=depth,
    )


def canonicalize_url(url: str) -> str:
    """Normalize a URL for deduplication (strip fragments, tracking params, trailing slashes)."""
    raw = (url or "").strip()
    if not raw:
        return ""
    parsed = urlparse(raw)
    scheme = (parsed.scheme or "https").lower()
    netloc = (parsed.netloc or "").lower()
    if netloc.startswith("www."):
        netloc = netloc[4:]

    path = parsed.path or "/"
    if path != "/" and path.endswith("/"):
        path = path.rstrip("/")

    # Keep only non-tracking query parameters in deterministic sorted order.
    filtered_params = [
        (k, v)
        for k, v in parse_qsl(parsed.query, keep_blank_values=False)
        if not any(k.lower().startswith(p) for p in _TRACKING_PARAM_PREFIXES)
        and k.lower() not in _TRACKING_PARAMS
    ]
    filtered_params.sort()
    query = urlencode(filtered_params)

    return urlunparse((scheme, netloc, path, "", query, ""))


def sanitize_web_text(text: str, max_chars: int = MAX_EXTRACTED_CHARS) -> str:
    """Neutralize prompt-injection patterns and truncate webpage text to `max_chars`."""
    cleaned = (text or "").strip()
    if not cleaned:
        return ""
    for pattern in _INJECTION_PATTERNS:
        cleaned = pattern.sub("[redacted-instruction]", cleaned)
    # Collapse excessive blank lines while keeping readable structure.
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    if len(cleaned) > max_chars:
        cleaned = cleaned[:max_chars].rstrip() + "..."
    return cleaned


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _normalize_search_query(raw: Any) -> str:
    """Sanitize a planned query: no control characters, URLs, or runaway length."""
    query = re.sub(r"[\x00-\x1f\x7f]", " ", str(raw or ""))
    query = re.sub(r"\s+", " ", query).strip().strip("?.,;:")
    if "http://" in query.lower() or "https://" in query.lower():
        return ""
    if len(query) > MAX_SEARCH_QUERY_CHARS:
        query = query[:MAX_SEARCH_QUERY_CHARS].rsplit(" ", 1)[0].strip()
    return query if len(query) >= 3 else ""


def _query_key(query: str) -> str:
    """Return the case-insensitive identity used for query deduplication."""
    return re.sub(r"\s+", " ", query.lower()).strip()


def _dedupe_search_queries(queries: list[str]) -> list[str]:
    """Remove case-insensitive duplicate queries while preserving order."""
    result: list[str] = []
    seen: set[str] = set()
    for query in queries:
        key = _query_key(query)
        if key and key not in seen:
            seen.add(key)
            result.append(query)
    return result


@dataclass
class ResearchPlanner:
    """Plans targeted queries per debate side/round and enforces per-debate rate limits."""

    max_queries: int = MAX_QUERIES_PER_DEBATE
    queries_executed: int = 0
    plan: dict[str, list[str]] = field(default_factory=dict)
    used_queries: set[str] = field(default_factory=set)

    def set_plan(self, plan: dict[str, list[str]] | None) -> None:
        """Install a validated query plan produced by the Topic Analyst."""
        normalized: dict[str, list[str]] = {}
        if isinstance(plan, dict):
            for bucket in ("background", "pro", "con", "verification"):
                raw_items = plan.get(bucket)
                if not isinstance(raw_items, list):
                    continue
                cleaned = _dedupe_search_queries(
                    [q for q in (_normalize_search_query(item) for item in raw_items) if q]
                )[:MAX_PLANNED_QUERIES_PER_BUCKET]
                if cleaned:
                    normalized[bucket] = cleaned
        self.plan = normalized
        self.used_queries.clear()

    def _take_next(self, queries: list[str]) -> str | None:
        """Return the next unused query from a bucket and count it as executed."""
        for query in queries:
            key = _query_key(query)
            if key and key not in self.used_queries:
                self.used_queries.add(key)
                self.queries_executed += 1
                return query
        return None

    def plan_query(self, topic: str, side: str, round_num: int = 1) -> str | None:
        """Return a relevant, not-yet-used query, or `None` when the budget is exhausted."""
        clean_topic = (topic or "").strip()
        if not clean_topic:
            return None
        if self.queries_executed >= self.max_queries:
            return None

        norm_side = (side or "").strip().lower()

        # When the Topic Analyst supplied a plan, use only those queries. Once a
        # side's buckets are exhausted we reuse the shared evidence registry
        # instead of paying for another generic search.
        if self.plan:
            buckets = {
                "affirmative": ("pro", "background"),
                "negative": ("con", "background"),
                "judge": ("verification", "background", "pro", "con"),
            }.get(norm_side, ("background",))
            for bucket in buckets:
                query = self._take_next(self.plan.get(bucket, []))
                if query is not None:
                    return query
            return None

        return self._take_next(self._fallback_queries(clean_topic, norm_side))

    @staticmethod
    def _fallback_queries(topic: str, side: str) -> list[str]:
        """Deterministic, distinct fallback queries when no analyst plan exists."""
        if side == "affirmative":
            suffixes = (
                "benefits evidence",
                "advantages data",
                "positive outcomes study",
                "case study",
            )
        elif side == "negative":
            suffixes = (
                "risks evidence",
                "disadvantages data",
                "negative outcomes study",
                "counterexample",
            )
        elif side == "judge":
            suffixes = (
                "fact check evidence",
                "systematic review",
                "official data",
                "expert analysis",
            )
        else:
            return [_normalize_search_query(topic)]
        return [
            query
            for query in (_normalize_search_query(f"{topic} {suffix}") for suffix in suffixes)
            if query
        ]


@dataclass
class EvidenceRegistry:
    """Shared in-memory per-debate registry deduplicating evidence by canonical URL."""

    items: dict[str, EvidenceItem] = field(default_factory=dict)
    order: list[str] = field(default_factory=list)

    def has_url(self, url: str) -> bool:
        canon = canonicalize_url(url)
        return bool(canon and canon in self.items)

    def add_or_get(self, item: EvidenceItem) -> tuple[EvidenceItem, bool]:
        """Insert `item` if its `canonical_url` is new; otherwise return the existing item."""
        canon = item["canonical_url"] or canonicalize_url(item["url"])
        if canon in self.items:
            return self.items[canon], False
        self.items[canon] = item
        self.order.append(canon)
        return item, True

    def all_items(self) -> list[EvidenceItem]:
        return [self.items[k] for k in self.order]


def initial_research_status() -> ResearchStatus:
    """Return a clean starting ResearchStatus dict for a new debate."""
    return {
        "active_provider": "none",
        "total_results": 0,
        "extracted_pages": 0,
        "failed_extractions": 0,
        "fallback_activated": False,
        "fallback_reason": None,
    }


async def search_tavily(
    query: str,
    config: ResearchConfig,
    max_results: int | None = None,
) -> tuple[list[dict[str, Any]], str | None]:
    """Query Tavily Search API with bounded retries and safe error reporting.

    Returns `(results, fallback_reason)`. If `results` is non-empty, `fallback_reason` is `None`.
    Never includes API keys or stack traces in `fallback_reason`.
    """
    if not is_valid_api_key(config.tavily_api_key):
        return [], "Tavily API key not configured; using DuckDuckGo fallback."

    limit = max(1, min(10, max_results or config.tavily_max_results))
    payload = {
        "api_key": config.tavily_api_key,
        "query": query,
        "search_depth": config.tavily_search_depth,
        "max_results": limit,
        "include_answer": False,
    }

    last_reason = "Tavily search failed; using DuckDuckGo fallback."
    for attempt in range(MAX_TAVILY_RETRIES + 1):
        try:
            async with httpx.AsyncClient(timeout=config.search_timeout) as client:
                resp = await client.post(TAVILY_SEARCH_URL, json=payload)

            if resp.status_code in (401, 403):
                return [], "Tavily credentials rejected; using DuckDuckGo fallback."
            if resp.status_code == 429:
                return [], "Tavily rate limit reached; using DuckDuckGo fallback."
            if resp.status_code >= 500:
                last_reason = f"Tavily service unavailable (HTTP {resp.status_code}); using DuckDuckGo fallback."
                if attempt < MAX_TAVILY_RETRIES:
                    await asyncio.sleep(0.1 * (attempt + 1))
                    continue
                return [], last_reason
            if resp.status_code >= 400:
                return [], f"Tavily request rejected (HTTP {resp.status_code}); using DuckDuckGo fallback."

            body = resp.json()
            if not isinstance(body, dict) or not isinstance(body.get("results"), list):
                return [], "Tavily returned an unusable response; using DuckDuckGo fallback."

            normalized: list[dict[str, Any]] = []
            for item in body["results"]:
                if not isinstance(item, dict):
                    continue
                url = str(item.get("url") or "").strip()
                if not url.startswith("https://"):
                    continue
                title = str(item.get("title") or "").strip() or url
                content = sanitize_web_text(str(item.get("content") or ""), max_chars=800)
                pub_date_raw = item.get("published_date")
                published_date = str(pub_date_raw).strip() if pub_date_raw else None
                normalized.append(
                    {
                        "title": title,
                        "url": url,
                        "snippet": content,
                        "published_date": published_date,
                    }
                )

            if not normalized:
                return [], "Tavily returned zero usable results; using DuckDuckGo fallback."

            return normalized, None

        except httpx.TimeoutException:
            last_reason = "Tavily search timed out; using DuckDuckGo fallback."
            if attempt < MAX_TAVILY_RETRIES:
                await asyncio.sleep(0.1 * (attempt + 1))
                continue
            return [], last_reason
        except httpx.RequestError:
            last_reason = "Tavily network error; using DuckDuckGo fallback."
            if attempt < MAX_TAVILY_RETRIES:
                await asyncio.sleep(0.1 * (attempt + 1))
                continue
            return [], last_reason
        except ValueError:
            return [], "Tavily returned malformed JSON; using DuckDuckGo fallback."

    return [], last_reason


async def extract_with_firecrawl(
    url: str,
    config: ResearchConfig,
    semaphore: asyncio.Semaphore,
) -> tuple[str, Literal["extracted", "failed", "skipped", "unavailable"]]:
    """Extract clean markdown/text for a single URL via Firecrawl with bounded concurrency."""
    if not is_valid_api_key(config.firecrawl_api_key):
        return "", "skipped"

    headers = {
        "Authorization": f"Bearer {config.firecrawl_api_key}",
        "Content-Type": "application/json",
    }
    payload = {"url": url, "formats": ["markdown"], "onlyMainContent": True}

    async with semaphore:
        for attempt in range(MAX_FIRECRAWL_RETRIES + 1):
            try:
                async with httpx.AsyncClient(timeout=config.firecrawl_timeout) as client:
                    resp = await client.post(FIRECRAWL_SCRAPE_URL, headers=headers, json=payload)

                if resp.status_code in (401, 403, 404, 410):
                    return "", "unavailable"
                if resp.status_code == 429:
                    return "", "failed"
                if resp.status_code >= 500:
                    if attempt < MAX_FIRECRAWL_RETRIES:
                        await asyncio.sleep(0.1)
                        continue
                    return "", "failed"
                if resp.status_code >= 400:
                    return "", "failed"

                body = resp.json()
                data = body.get("data") if isinstance(body, dict) else None
                if not isinstance(data, dict):
                    return "", "failed"

                raw_text = str(data.get("markdown") or data.get("content") or "").strip()
                if not raw_text:
                    return "", "unavailable"

                return sanitize_web_text(raw_text, max_chars=MAX_EXTRACTED_CHARS), "extracted"

            except (httpx.TimeoutException, httpx.RequestError, ValueError):
                if attempt < MAX_FIRECRAWL_RETRIES:
                    await asyncio.sleep(0.1)
                    continue
                return "", "failed"

    return "", "failed"


async def run_research_turn(
    topic: str,
    side: str,
    round_num: int = 1,
    max_sources: int = 3,
    planner: ResearchPlanner | None = None,
    registry: EvidenceRegistry | None = None,
    status: ResearchStatus | None = None,
    config: ResearchConfig | None = None,
    fallback_search_fn: Any = None,
) -> tuple[list[dict[str, Any]], ResearchStatus]:
    """Execute one research turn: Planner -> Tavily/DDG -> Firecrawl -> Normalize -> Registry.

    Returns `(turn_sources, updated_status)` where `turn_sources` preserves UI compatibility
    (`title`, `url`, `snippet`) plus `publisher`, `search_provider`, and `extraction_status`.
    """
    cfg = config or get_research_config()
    active_planner = planner or ResearchPlanner()
    active_registry = registry or EvidenceRegistry()
    current_status: ResearchStatus = dict(status) if status else initial_research_status()  # type: ignore[assignment]

    limit = max(1, min(5, int(max_sources)))
    query = active_planner.plan_query(topic, side, round_num=round_num)
    if query is None:
        # Empty/invalid topic or per-debate query cap reached: do NOT trigger fallback on invalid input.
        return [], current_status

    # 1. Primary search via Tavily
    raw_results, fallback_reason = await search_tavily(query, cfg, max_results=max(limit, cfg.tavily_max_results))
    provider_used: Literal["tavily", "duckduckgo", "none"] = "tavily"

    # 2. DuckDuckGo fallback ONLY if Tavily failed/empty/unconfigured
    if not raw_results:
        current_status["fallback_activated"] = True
        current_status["fallback_reason"] = fallback_reason or "Tavily unavailable; using DuckDuckGo fallback."
        ddg_fn = fallback_search_fn or asearch_web_sources
        ddg_results = await ddg_fn(topic, side, max_results=limit, query=query)
        if ddg_results:
            provider_used = "duckduckgo"
            raw_results = [
                {
                    "title": item["title"],
                    "url": item["url"],
                    "snippet": sanitize_web_text(item.get("snippet", ""), max_chars=800),
                    "published_date": None,
                }
                for item in ddg_results
            ]
        else:
            provider_used = "none"

    if provider_used != "none":
        current_status["active_provider"] = provider_used

    # 3. Prioritize top non-duplicate URLs (avoid scraping every result indiscriminately)
    new_candidates: list[dict[str, Any]] = []
    reused_items: list[EvidenceItem] = []
    seen_turn_canon: set[str] = set()

    for item in raw_results:
        url = str(item.get("url") or "").strip()
        canon = canonicalize_url(url)
        if not canon or canon in seen_turn_canon:
            continue
        seen_turn_canon.add(canon)

        if active_registry.has_url(url):
            existing = active_registry.items[canon]
            reused_items.append(existing)
        else:
            new_candidates.append({**item, "canonical_url": canon})

        if len(new_candidates) + len(reused_items) >= limit:
            break

    # 4. Concurrent Firecrawl extraction (max 2 concurrent) ONLY for new prioritized URLs
    semaphore = asyncio.Semaphore(2)
    extraction_tasks = [
        extract_with_firecrawl(cand["url"], cfg, semaphore)
        for cand in new_candidates
    ]
    extraction_results = await asyncio.gather(*extraction_tasks) if extraction_tasks else []

    turn_items: list[EvidenceItem] = []
    retrieved_at = _now_iso()

    for cand, (extracted_text, ext_status) in zip(new_candidates, extraction_results):
        passage = extracted_text or cand.get("snippet", "")
        snippet_text = cand.get("snippet", "") or (passage[:320] + "..." if len(passage) > 320 else passage)
        evidence: EvidenceItem = {
            "title": cand["title"],
            "url": cand["url"],
            "canonical_url": cand["canonical_url"],
            "publisher": _extract_host(cand["url"]) or "web",
            "published_date": cand.get("published_date"),
            "retrieved_at": retrieved_at,
            "extracted_content": extracted_text,
            "relevant_passage": passage,
            "snippet": snippet_text,
            "search_provider": "tavily" if provider_used == "tavily" else "duckduckgo",
            "extraction_status": ext_status,
            "verification_status": "unverified",
        }
        stored, inserted = active_registry.add_or_get(evidence)
        turn_items.append(stored)
        if inserted:
            current_status["total_results"] += 1
            if ext_status == "extracted":
                current_status["extracted_pages"] += 1
            elif ext_status in ("failed", "unavailable"):
                current_status["failed_extractions"] += 1

    # Include any already-cached items up to `limit` if needed
    for existing in reused_items:
        if len(turn_items) >= limit:
            break
        turn_items.append(existing)

    # 5. Return UI-compatible source dicts enriched with publisher, search_provider, and extraction_status
    ui_sources: list[dict[str, Any]] = [
        {
            "title": ev["title"],
            "url": ev["url"],
            "snippet": ev["snippet"],
            "relevant_passage": ev["relevant_passage"],
            "publisher": ev["publisher"],
            "published_date": ev["published_date"],
            "search_provider": ev["search_provider"],
            "extraction_status": ev["extraction_status"],
        }
        for ev in turn_items
    ]
    return ui_sources, current_status
