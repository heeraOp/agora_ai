"""Web Search Helper for the Multi-Agent AI Debate Arena.

Uses DuckDuckGo Search (`ddgs`) to fetch real, clickable `https://` sources
before each debater speaks so agents can ground their arguments in real facts
and URLs. Any network, timeout, or rate-limit failure returns `[]` so a search
hiccup never crashes an ongoing debate.
"""

from __future__ import annotations

import asyncio
from typing import Any

from ddgs import DDGS


def _build_query(topic: str, side: str) -> str:
    """Create a search query tailored to the debate topic and the speaker's side."""
    clean_topic = topic.strip()
    normalized_side = side.strip().lower()
    if normalized_side == "affirmative":
        return f"{clean_topic} benefits arguments evidence"
    if normalized_side == "negative":
        return f"{clean_topic} risks criticism counterarguments"
    return clean_topic


def search_web_sources(topic: str, side: str, max_results: int = 3) -> list[dict[str, str]]:
    """Search DuckDuckGo for real `https://` sources relevant to `topic` and `side`.

    Args:
        topic: The debate motion/question.
        side: `"affirmative"` or `"negative"`.
        max_results: Maximum number of sources to return (clamped to 1..5).

    Returns:
        A list of dicts: `[{"title": str, "url": str, "snippet": str}]`.
        Returns `[]` on empty topic or any network/timeout/rate-limit error.
    """
    if not topic or not topic.strip():
        return []

    # Clamp max_results to a safe range (1..5) so a bad input never over-fetches.
    limit = max(1, min(5, int(max_results)))
    query = _build_query(topic, side)

    try:
        # Fetch a couple extra raw results in case some lack an `https://` URL.
        raw_results: Any = DDGS(timeout=6).text(query, max_results=limit + 2)
        if not raw_results:
            return []

        sources: list[dict[str, str]] = []
        seen_urls: set[str] = set()

        for item in raw_results:
            if not isinstance(item, dict):
                continue

            # `ddgs` uses `href` for the link and `body` for the text snippet.
            url = str(item.get("href") or item.get("url") or "").strip()
            title = str(item.get("title") or "").strip()
            snippet = str(item.get("body") or item.get("snippet") or "").strip()

            # Only keep real clickable HTTPS URLs and skip duplicates.
            if not url.startswith("https://") or url in seen_urls:
                continue

            seen_urls.add(url)
            sources.append(
                {
                    "title": title or url,
                    "url": url,
                    "snippet": snippet,
                }
            )
            if len(sources) >= limit:
                break

        return sources
    except Exception:
        # Gracefully degrade: return an empty list instead of crashing the debate.
        return []


async def asearch_web_sources(
    topic: str,
    side: str,
    max_results: int = 3,
) -> list[dict[str, str]]:
    """Async wrapper around `search_web_sources` using `asyncio.to_thread`.

    Running the synchronous `ddgs` network call in a worker thread keeps FastAPI's
    async event loop responsive for other requests and SSE heartbeats.
    """
    return await asyncio.to_thread(search_web_sources, topic, side, max_results)
