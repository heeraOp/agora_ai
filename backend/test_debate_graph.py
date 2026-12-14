"""Unit tests for the LangGraph debate workflow and web search fallback."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from pydantic import ValidationError

import debate_graph as dg
import web_search
from main import DebateRequest


class FakeLLM:
    """Deterministic fake chat model that records prompts and returns valid responses."""

    def __init__(self, seen_prompts: list[str]) -> None:
        self.seen_prompts = seen_prompts

    async def ainvoke(self, messages):
        system_prompt = str(messages[0].content)
        user_prompt = str(messages[1].content)
        self.seen_prompts.append(user_prompt)

        if "Impartial AI Debate Judge" in system_prompt or "AI Debate Judge" in system_prompt:
            return SimpleNamespace(
                content=(
                    '{"winner": "Affirmative", "affirmative_score": 84, '
                    '"negative_score": 79, "reasoning": "Clear rebuttal.", '
                    '"affirmative_feedback": "Strong evidence.", '
                    '"negative_feedback": "Good counterpoints."}'
                )
            )
        if "Affirmative (Pro)" in system_prompt:
            return SimpleNamespace(content="Pro argument citing https://example.com/pro")
        return SimpleNamespace(content="Con rebuttal citing https://example.com/con")


def _run_graph_sync(rounds: int, web_search_enabled: bool = True, max_sources: int = 2):
    """Run the compiled debate_graph synchronously using mocked LLM & web search."""
    seen_prompts: list[str] = []
    fake_llm = FakeLLM(seen_prompts)

    async def fake_search(topic: str, side: str, max_results: int = 3):
        return [
            {
                "title": f"{side.title()} Source {i}",
                "url": f"https://example.com/{side}/{i}",
                "snippet": f"Fact {i} about {topic}",
            }
            for i in range(1, max_results + 1)
        ]

    initial_state: dg.DebateState = {
        "topic": "Should AI be open-source?",
        "max_rounds": rounds,
        "current_round": 1,
        "web_search": web_search_enabled,
        "max_sources": max_sources,
        "messages": [],
        "next_speaker": "affirmative",
        "verdict": None,
    }

    with patch.object(dg, "get_llm", return_value=fake_llm), patch.object(
        dg, "asearch_web_sources", side_effect=fake_search
    ):
        final_state = asyncio.run(dg.debate_graph.ainvoke(initial_state))

    return final_state, seen_prompts


@pytest.mark.parametrize("rounds", [1, 2, 3])
def test_round_transitions_and_message_ordering(rounds: int):
    """Verify 1, 2, and 3 rounds produce exact message counts, round numbers, and 1 verdict."""
    final_state, seen_prompts = _run_graph_sync(rounds=rounds, web_search_enabled=True, max_sources=2)

    messages = final_state["messages"]
    assert len(messages) == rounds * 2
    assert final_state["current_round"] == rounds
    assert final_state["next_speaker"] == "end"
    assert final_state["verdict"] is not None
    assert final_state["verdict"]["winner"] == "Affirmative"

    # Check exact alternating order: Affirmative (round r), Negative (round r)
    for idx, msg in enumerate(messages):
        expected_round = (idx // 2) + 1
        expected_agent = "affirmative" if idx % 2 == 0 else "negative"
        assert msg["round"] == expected_round
        assert msg["agent"] == expected_agent
        assert len(msg["sources"]) == 2
        assert all(src["url"].startswith("https://") for src in msg["sources"])

    # Total LLM calls: 2 per round + 1 judge call
    assert len(seen_prompts) == rounds * 2 + 1

    # Verify later turns see prior arguments in their prompt for genuine rebuttals
    if rounds >= 2:
        # Round 2 Affirmative prompt (index 2) must contain Round 1 Negative's content
        assert "Con rebuttal" in seen_prompts[2]
        # Judge prompt (last) must contain both sides
        assert "Pro argument" in seen_prompts[-1]
        assert "Con rebuttal" in seen_prompts[-1]


def test_web_search_disabled_sets_empty_sources():
    """When web_search=False, no sources are fetched or attached."""
    final_state, _ = _run_graph_sync(rounds=1, web_search_enabled=False)
    for msg in final_state["messages"]:
        assert msg["sources"] == []


def test_web_search_error_returns_empty_list():
    """Network/timeout/rate-limit errors in DDGS gracefully return [] instead of crashing."""
    with patch.object(web_search, "DDGS", side_effect=RuntimeError("Rate limited")):
        assert web_search.search_web_sources("AI safety", "affirmative", max_results=3) == []


def test_web_search_filters_non_https_and_deduplicates():
    """Only unique https:// URLs up to max_results are returned."""
    fake_raw = [
        {"title": "HTTP only", "href": "http://insecure.example.com", "body": "skip"},
        {"title": "Valid 1", "href": "https://example.com/1", "body": "snippet 1"},
        {"title": "Duplicate", "href": "https://example.com/1", "body": "dup"},
        {"title": "Valid 2", "href": "https://example.com/2", "body": "snippet 2"},
        {"title": "Valid 3", "href": "https://example.com/3", "body": "snippet 3"},
    ]

    class FakeDDGS:
        def __init__(self, timeout: int = 6) -> None:
            pass

        def text(self, query: str, max_results: int = 5):
            return fake_raw

    with patch.object(web_search, "DDGS", FakeDDGS):
        results = web_search.search_web_sources("AI open source", "negative", max_results=2)

    assert len(results) == 2
    assert results[0]["url"] == "https://example.com/1"
    assert results[1]["url"] == "https://example.com/2"


def test_debate_request_validation():
    """DebateRequest validates web_search and max_sources bounds."""
    req = DebateRequest(topic="Should AI be open-source?", rounds=3)
    assert req.web_search is True
    assert req.max_sources == 3

    with pytest.raises(ValidationError):
        DebateRequest(topic="Test", rounds=2, max_sources=6)
