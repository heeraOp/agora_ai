"""Web Search Helper for the Multi-Agent AI Debate Arena.

Uses DuckDuckGo Search (`ddgs`) to fetch up to 3 real, clickable `https://`
sources from distinct, reliable websites before each agent speaks. Any network,
timeout, or rate-limit failure returns `[]` so a search hiccup never crashes
an ongoing debate.
"""

from __future__ import annotations

import asyncio
from typing import Any
from urllib.parse import urlparse

from ddgs import DDGS

# Social media, user-generated forums, and video/pin sites to exclude from citations.
EXCLUDED_DOMAINS = (
    "quora.com",
    "reddit.com",
    "facebook.com",
    "instagram.com",
    "tiktok.com",
    "twitter.com",
    "x.com",
    "youtube.com",
)

# High-authority research, academic, news, and reference domains given top priority.
AUTHORITATIVE_DOMAINS = (
    "nature.com",
    "science.org",
    "arxiv.org",
    "ieee.org",
    "acm.org",
    "ncbi.nlm.nih.gov",
    "springer.com",
    "sciencedirect.com",
    "pewresearch.org",
    "brookings.edu",
    "reuters.com",
    "apnews.com",
    "bbc.com",
    "wikipedia.org",
)


def _extract_host(url: str) -> str:
    """Return the normalized lowercase hostname (without leading 'www.') for a URL."""
    host = (urlparse(url).hostname or "").strip().lower()
    if host.startswith("www."):
        host = host[4:]
    return host


def _is_excluded_domain(host: str) -> bool:
    """Return True if the hostname belongs to a social/forum/SEO-spam domain."""
    if not host:
        return True
    # Exclude any Pinterest country TLD (pinterest.com, pinterest.co.uk, etc.).
    if host == "pinterest" or host.startswith("pinterest.") or ".pinterest." in host:
        return True
    return any(host == dom or host.endswith(f".{dom}") for dom in EXCLUDED_DOMAINS)


def _score_source(host: str, snippet: str, title: str) -> int:
    """Score a candidate source for reliability and genuineness (higher is better)."""
    score = 0

    # Tier 1: Named authoritative academic, research, and journalism publishers.
    if any(host == dom or host.endswith(f".{dom}") for dom in AUTHORITATIVE_DOMAINS):
        score += 100

    # Tier 2: Government, university, and non-profit top-level domains.
    if host.endswith(".gov") or ".gov." in host:
        score += 90
    elif host.endswith(".edu") or ".edu." in host or ".ac." in host:
        score += 85
    elif host.endswith(".org"):
        score += 50

    # Tier 3: Substantive snippet and clear title indicate a genuine article rather than a stub.
    if len(snippet) >= 80:
        score += 20
    elif len(snippet) >= 30:
        score += 10

    if len(title) >= 15:
        score += 5

    return score


def _build_query(topic: str, side: str) -> str:
    """Create a search query tailored to the debate topic and the speaker's side."""
    clean_topic = topic.strip()
    normalized_side = side.strip().lower()
    if normalized_side == "affirmative":
        return f"{clean_topic} benefits arguments evidence"
    if normalized_side == "negative":
        return f"{clean_topic} risks criticism counterarguments"
    if normalized_side == "judge":
        return f"{clean_topic} facts evidence analysis"
    return clean_topic


def search_web_sources(
    topic: str,
    side: str,
    max_results: int = 3,
    query: str | None = None,
) -> list[dict[str, str]]:
    """Search DuckDuckGo and return the best 1..3 reliable, distinct `https://` sources.

    Args:
        topic: The debate motion/question.
        side: `"affirmative"`, `"negative"`, or `"judge"`.
        max_results: Desired number of sources (strictly capped to 1..3).
        query: Optional pre-planned query; when omitted a side-specific query is built.

    Returns:
        Up to 3 dicts: `[{"title": str, "url": str, "snippet": str}]`.
        Returns `[]` on empty topic or any network/timeout/rate-limit error.
    """
    if not topic or not topic.strip():
        return []

    # Strictly cap to the best 3 websites so agents cite only top-quality sources.
    limit = max(1, min(3, int(max_results)))
    planned_query = (query or "").strip()
    query = planned_query or _build_query(topic, side)

    try:
        # Fetch a 12-result candidate pool so we can filter out low-reliability domains and rank the best.
        raw_results: Any = DDGS(timeout=6).text(query, max_results=12)
        if not raw_results:
            return []

        preferred_candidates: list[tuple[int, str, dict[str, str]]] = []
        seen_urls: set[str] = set()

        for item in raw_results:
            if not isinstance(item, dict):
                continue

            # `ddgs` uses `href` for the link and `body` for the text snippet.
            url = str(item.get("href") or item.get("url") or "").strip()
            title = str(item.get("title") or "").strip()
            snippet = str(item.get("body") or item.get("snippet") or "").strip()

            # Only keep real clickable HTTPS URLs and skip exact URL duplicates.
            if not url.startswith("https://") or url in seen_urls:
                continue

            host = _extract_host(url)
            if not host:
                continue

            seen_urls.add(url)
            source_obj = {
                "title": title or url,
                "url": url,
                "snippet": snippet,
            }
            score = _score_source(host, snippet, title)

            if _is_excluded_domain(host):
                # Keep excluded domains out unless we have no other HTTPS results at all.
                continue

            # Separate into scored candidates (all non-excluded HTTPS results).
            preferred_candidates.append((score, host, source_obj))

        # Sort highest reliability score first (Python's sort is stable, preserving search rank on ties).
        preferred_candidates.sort(key=lambda entry: entry[0], reverse=True)

        selected: list[dict[str, str]] = []
        seen_hosts: set[str] = set()

        # Pass 1: Pick the highest-scoring results from distinct hostnames/domains.
        for _score, host, source_obj in preferred_candidates:
            if host in seen_hosts:
                continue
            seen_hosts.add(host)
            selected.append(source_obj)
            if len(selected) >= limit:
                return selected

        # Pass 2: Only if fewer than `limit` distinct domains exist, fill from remaining HTTPS results.
        for _score, _host, source_obj in preferred_candidates:
            if source_obj not in selected:
                selected.append(source_obj)
                if len(selected) >= limit:
                    break

        return selected
    except Exception:
        # Gracefully degrade: return an empty list instead of crashing the debate.
        return []


async def asearch_web_sources(
    topic: str,
    side: str,
    max_results: int = 3,
    query: str | None = None,
) -> list[dict[str, str]]:
    """Async wrapper around `search_web_sources` using `asyncio.to_thread`.

    Running the synchronous `ddgs` network call in a worker thread keeps FastAPI's
    async event loop responsive for other requests and SSE heartbeats.
    """
    return await asyncio.to_thread(search_web_sources, topic, side, max_results, query)
