"""Unit tests for the LangGraph debate workflow and web search fallback."""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace
from unittest.mock import patch

import httpx
import pytest
from pydantic import ValidationError

import debate_graph as dg
import main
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
                    '"negative_feedback": "Good counterpoints.", '
                    '"point_comparisons": ['
                    '{"criterion": "Argument Clarity", "affirmative_point": "Clear thesis.", '
                    '"negative_point": "Clear rebuttal.", "verdict_note": "Both sides were clear.", "edge": "Tie", "affirmative_score": 8.4, "negative_score": 8.4},'
                    '{"criterion": "Use of Evidence", "affirmative_point": "Cited open-source adoption.", '
                    '"negative_point": "Raised misuse risks.", "verdict_note": "Verified adoption data.", "edge": "Affirmative", "affirmative_score": 8.8, "negative_score": 7.5},'
                    '{"criterion": "Rebuttal Strength", "affirmative_point": "Community audits.", '
                    '"negative_point": "Lack of enforcement.", "verdict_note": "Valid concern on enforcement.", "edge": "Negative", "affirmative_score": 7.6, "negative_score": 8.2},'
                    '{"criterion": "Factual Accuracy", "affirmative_point": "Accurate stats.", '
                    '"negative_point": "General risk claims.", "verdict_note": "Facts matched sources.", "edge": "Affirmative", "affirmative_score": 9.0, "negative_score": 7.4}'
                    ']}'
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

    import research_pipeline as rp

    no_api_cfg = rp.ResearchConfig(
        tavily_api_key=None,
        firecrawl_api_key=None,
        tavily_max_results=3,
        firecrawl_timeout=5.0,
        search_timeout=5.0,
        tavily_search_depth="basic",
    )

    with patch.object(dg, "get_llm", return_value=fake_llm), patch.object(
        dg, "asearch_web_sources", side_effect=fake_search
    ), patch.object(rp, "get_research_config", return_value=no_api_cfg):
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
    assert len(final_state["verdict"]["point_comparisons"]) == 4
    assert len(final_state["verdict"]["verification_sources"]) == 2
    assert final_state["verdict"]["verification_sources"][0]["url"].startswith("https://example.com/judge/")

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
    assert final_state["verdict"] is not None
    assert final_state["verdict"]["verification_sources"] == []


def test_judge_query_and_point_comparisons_fallback():
    """Verify judge search query and robust point_comparisons parsing/fallback."""
    assert "facts evidence analysis" in web_search._build_query("Universal basic income", "judge")

    # Missing point_comparisons falls back cleanly to 4 structured items using overall scores / 10.0
    fallback_verdict = dg.parse_judge_verdict(
        '{"winner": "Negative", "affirmative_score": 70, "negative_score": 82, "reasoning": "Stronger."} '
    )
    assert fallback_verdict["winner"] == "Negative"
    assert len(fallback_verdict["point_comparisons"]) == 4
    assert [c["criterion"] for c in fallback_verdict["point_comparisons"]] == [
        "Argument Clarity",
        "Use of Evidence",
        "Rebuttal Strength",
        "Factual Accuracy",
    ]
    assert all(item["edge"] == "Negative" for item in fallback_verdict["point_comparisons"])
    assert all(item["affirmative_score"] == 7.0 for item in fallback_verdict["point_comparisons"])
    assert all(item["negative_score"] == 8.2 for item in fallback_verdict["point_comparisons"])

    # Edge aliases ("pro", "con", "draw") and score clamping/rounding normalize cleanly
    aliased_verdict = dg.parse_judge_verdict(
        '{"winner": "Draw", "affirmative_score": 75, "negative_score": 75, '
        '"point_comparisons": ['
        '{"criterion": "Argument Clarity", "affirmative_point": "A", "negative_point": "B", "verdict_note": "N", "edge": "pro", "affirmative_score": 12.5, "negative_score": 6.24},'
        '{"criterion": "Use of Evidence", "affirmative_point": "C", "negative_point": "D", "verdict_note": "M", "edge": "con", "affirmative_score": -1, "negative_score": 8.76},'
        '{"criterion": "Rebuttal Strength", "affirmative_point": "E", "negative_point": "F", "verdict_note": "K", "edge": "draw"}'
        ']}'
    )
    edges = [c["edge"] for c in aliased_verdict["point_comparisons"]]
    assert edges == ["Affirmative", "Negative", "Tie"]
    assert aliased_verdict["point_comparisons"][0]["affirmative_score"] == 10.0
    assert aliased_verdict["point_comparisons"][0]["negative_score"] == 6.2
    assert aliased_verdict["point_comparisons"][1]["affirmative_score"] == 0.0
    assert aliased_verdict["point_comparisons"][1]["negative_score"] == 8.8
    # Missing per-criterion scores fall back to overall verdict score / 10.0
    assert aliased_verdict["point_comparisons"][2]["affirmative_score"] == 7.5
    assert aliased_verdict["point_comparisons"][2]["negative_score"] == 7.5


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


def test_web_search_reliability_ranking_exclusion_distinct_and_cap():
    """Verify social/forum exclusion, authoritative domain ranking, distinct-domain selection, and max-3 cap."""
    fake_raw = [
        {"title": "Reddit thread on AI", "href": "https://www.reddit.com/r/MachineLearning/1", "body": "Forum discussion with long snippet text."},
        {"title": "Quora opinion on AI", "href": "https://quora.com/ai-open-source", "body": "User Q&A opinion with long snippet text."},
        {"title": "Pinterest board", "href": "https://www.pinterest.co.uk/pin/123", "body": "Pin image."},
        {"title": "YouTube video", "href": "https://youtube.com/watch?v=abc", "body": "Video link."},
        {"title": "Generic Tech Blog", "href": "https://randomblog.com/ai-post", "body": "Short blog post."},
        {"title": "Nature Study 1", "href": "https://www.nature.com/articles/s1", "body": "Peer-reviewed study analyzing open-source AI safety and benchmarks in detail."},
        {"title": "Nature Study 2", "href": "https://nature.com/articles/s2", "body": "Second Nature article on open-source AI governance and reproducibility."},
        {"title": "Stanford HAI Report", "href": "https://hai.stanford.edu/news/open-models", "body": "Academic policy analysis of foundation model transparency and risk."},
        {"title": "NIST AI Framework", "href": "https://www.nist.gov/ai-risk", "body": "Government standards and empirical evaluation of AI model openness."},
        {"title": "Brookings Analysis", "href": "https://www.brookings.edu/articles/open-ai", "body": "Policy research on open-weight AI systems and economic impact."},
    ]

    class FakeDDGS:
        def __init__(self, timeout: int = 6) -> None:
            pass

        def text(self, query: str, max_results: int = 12):
            assert max_results == 12
            return fake_raw

    with patch.object(web_search, "DDGS", FakeDDGS):
        # Even if max_results=5 is requested, cap strictly at 3
        results = web_search.search_web_sources("Should AI be open-source?", "judge", max_results=5)

    assert len(results) == 3
    urls = [r["url"] for r in results]

    # Excluded social/forum/video domains must never appear
    assert not any("reddit.com" in u or "quora.com" in u or "pinterest" in u or "youtube.com" in u for u in urls)

    # Top 3 should be authoritative & distinct domains (nature.com once, stanford.edu, nist.gov or brookings.edu)
    hosts = [web_search._extract_host(u) for u in urls]
    assert len(set(hosts)) == 3
    assert "randomblog.com" not in hosts
    assert "nature.com" in hosts


def test_debate_request_validation():
    """DebateRequest validates web_search and max_sources bounds."""
    req = DebateRequest(topic="Should AI be open-source?", rounds=3)
    assert req.web_search is True
    assert req.max_sources == 3

    with pytest.raises(ValidationError):
        DebateRequest(topic="Test", rounds=2, max_sources=6)


def test_debate_session_start_reconnect_and_unknown_404():
    """Verify POST /api/debate/start, reconnecting to GET /api/debate/events/{id}, and 404."""
    seen_prompts: list[str] = []
    fake_llm = FakeLLM(seen_prompts)

    async def fake_search(topic: str, side: str, max_results: int = 3):
        return []

    async def run_flow():
        main.DEBATE_RUNS.clear()
        with patch.object(dg, "get_llm", return_value=fake_llm), patch.object(
            dg, "asearch_web_sources", side_effect=fake_search
        ):
            transport = httpx.ASGITransport(app=main.app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
                # 1. Unknown debate_id returns 404
                r404 = await client.get("/api/debate/events/does-not-exist")
                assert r404.status_code == 404

                # 2. Start background debate
                start_resp = await client.post(
                    "/api/debate/start",
                    json={"topic": "Should AI be open-source?", "rounds": 1, "web_search": False},
                )
                assert start_resp.status_code == 200
                debate_id = start_resp.json()["debate_id"]

                # 3. First SSE connection reads full stream to completion
                events_1 = []
                async with client.stream("GET", f"/api/debate/events/{debate_id}") as resp:
                    assert resp.status_code == 200
                    body_1 = (await resp.aread()).decode()
                    for block in body_1.strip().split("\n\n"):
                        lines = block.splitlines()
                        ev = lines[0].replace("event: ", "")
                        data = json.loads(lines[1].replace("data: ", ""))
                        events_1.append((ev, data))

                assert events_1[0][0] == "status"
                assert any(ev == "message" and d["agent"] == "affirmative" for ev, d in events_1)
                assert any(ev == "message" and d["agent"] == "negative" for ev, d in events_1)
                assert any(ev == "verdict" for ev, _ in events_1)
                assert events_1[-1] == ("done", {"status": "completed"})

                # 4. Reconnecting (simulating browser refresh) replays all events cleanly
                async with client.stream("GET", f"/api/debate/events/{debate_id}") as resp2:
                    assert resp2.status_code == 200
                    body_2 = (await resp2.aread()).decode()
                    assert body_2 == body_1

                # 5. Reconnecting with ?after=N replays only events from index N onward
                async with client.stream("GET", f"/api/debate/events/{debate_id}?after={len(events_1) - 1}") as resp3:
                    assert resp3.status_code == 200
                    body_3 = (await resp3.aread()).decode()
                    assert "event: done" in body_3
                    assert "event: message" not in body_3

    asyncio.run(run_flow())


def test_debate_session_stop_cancels_background_task():
    """Verify POST /api/debate/stop/{debate_id} cancels the running task and emits stopped."""

    class SlowLLM:
        async def ainvoke(self, messages):
            await asyncio.sleep(10)
            return SimpleNamespace(content="Should not finish")

    async def run_stop_flow():
        main.DEBATE_RUNS.clear()
        with patch.object(dg, "get_llm", return_value=SlowLLM()):
            transport = httpx.ASGITransport(app=main.app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
                start_resp = await client.post(
                    "/api/debate/start",
                    json={"topic": "Slow topic", "rounds": 2, "web_search": False},
                )
                assert start_resp.status_code == 200
                debate_id = start_resp.json()["debate_id"]

                # Give background task a moment to enter SlowLLM.ainvoke
                await asyncio.sleep(0.05)

                stop_resp = await client.post(f"/api/debate/stop/{debate_id}")
                assert stop_resp.status_code == 200
                assert stop_resp.json() == {"status": "stopped"}

                # Give task cancellation a tick to settle
                await asyncio.sleep(0.05)
                run = main.DEBATE_RUNS[debate_id]
                assert run.status == "stopped"
                assert run.events[-1] == ("done", {"status": "stopped"})
                assert run.task is not None and run.task.done()

    asyncio.run(run_stop_flow())


def test_nvidia_provider_configuration(monkeypatch):
    """Verify get_llm() supports LLM_PROVIDER=nvidia with a key and raises ValueError without one."""
    from langchain_nvidia_ai_endpoints import ChatNVIDIA
    import llm_provider

    monkeypatch.setenv("LLM_PROVIDER", "nvidia")
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    monkeypatch.delenv("NVIDIA_MODEL", raising=False)

    with pytest.raises(ValueError, match="NVIDIA_API_KEY is missing"):
        llm_provider.get_llm()

    monkeypatch.setenv("NVIDIA_API_KEY", "nvapi-test-key")
    model = llm_provider.get_llm(temperature=0.5)
    assert isinstance(model, ChatNVIDIA)
    assert model.model == "nvidia/nemotron-3-ultra-550b-a55b"


def test_health_endpoint_reflects_active_provider(monkeypatch):
    """Verify /api/health and /health report active provider for nvidia and ollama."""
    from fastapi.testclient import TestClient

    client = TestClient(main.app)

    # NVIDIA with key
    monkeypatch.setenv("LLM_PROVIDER", "nvidia")
    monkeypatch.setenv("NVIDIA_API_KEY", "nvapi-test-key")
    monkeypatch.delenv("NVIDIA_MODEL", raising=False)
    r1 = client.get("/api/health")
    assert r1.status_code == 200
    assert r1.json()["provider"] == "nvidia"
    assert r1.json()["status"] == "ok"
    assert r1.json()["ollama_connected"] is True
    assert r1.json()["model"] == "nvidia/nemotron-3-ultra-550b-a55b"
    assert r1.json()["error"] is None

    # NVIDIA without key
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    r2 = client.get("/health")
    assert r2.status_code == 200
    assert r2.json()["provider"] == "nvidia"
    assert r2.json()["status"] == "error"
    assert r2.json()["ollama_connected"] is False
    assert r2.json()["error"] == "NVIDIA_API_KEY is missing in .env"

    # Ollama default includes provider: "ollama"
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    r3 = client.get("/api/health")
    assert r3.status_code == 200
    assert r3.json()["provider"] == "ollama"
    assert r3.json()["session_locked"] is False


def test_mid_debate_env_change_does_not_swap_model(monkeypatch):
    """Verify pinned llm_config keeps the model/provider locked for all nodes & /api/health mid-debate."""
    import llm_provider

    # Start with Ollama + a specific model
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("OLLAMA_MODEL", "qwen3:4b-instruct-2507-q4_K_M")
    pinned = llm_provider.get_llm_config()

    observed_models: list[str] = []

    class RecordingLLM:
        def __init__(self, model_name: str, is_judge: bool = False) -> None:
            self.model_name = model_name
            self.is_judge = is_judge

        async def ainvoke(self, messages):
            observed_models.append(self.model_name)
            sys_prompt = str(messages[0].content)
            if "AI Debate Judge" in sys_prompt:
                return SimpleNamespace(
                    content=(
                        '{"winner": "Affirmative", "affirmative_score": 80, '
                        '"negative_score": 70, "reasoning": "Locked.", '
                        '"affirmative_feedback": "Good.", "negative_feedback": "Good."}'
                    )
                )
            # Simulate someone mutating env vars right after the first node runs!
            monkeypatch.setenv("LLM_PROVIDER", "nvidia")
            monkeypatch.setenv("NVIDIA_API_KEY", "nvapi-other-key")
            monkeypatch.setenv("NVIDIA_MODEL", "nvidia/other-model")
            monkeypatch.setenv("OLLAMA_MODEL", "some-other-ollama-model")
            return SimpleNamespace(content="Argument text")

    def fake_get_llm(temperature: float = 0.7, config=None):
        resolved = config or llm_provider.get_llm_config()
        model_name = resolved.nvidia_model if resolved.provider == "nvidia" else resolved.ollama_model
        return RecordingLLM(model_name)

    initial_state: dg.DebateState = {
        "topic": "Should AI be open-source?",
        "max_rounds": 1,
        "current_round": 1,
        "web_search": False,
        "max_sources": 3,
        "messages": [],
        "next_speaker": "affirmative",
        "verdict": None,
        "llm_config": pinned,
    }

    with patch.object(dg, "get_llm", side_effect=fake_get_llm):
        asyncio.run(dg.debate_graph.ainvoke(initial_state))

    # All 3 nodes (affirmative, negative, judge) must have used the pinned Ollama model
    assert observed_models == [
        "qwen3:4b-instruct-2507-q4_K_M",
        "qwen3:4b-instruct-2507-q4_K_M",
        "qwen3:4b-instruct-2507-q4_K_M",
    ]

    # Also verify /api/health reports session_locked=True with the pinned config while a run is active
    from fastapi.testclient import TestClient

    main.DEBATE_RUNS.clear()
    main.DEBATE_RUNS["active-run"] = main.DebateRun(
        debate_id="active-run",
        status="running",
        llm_config=pinned,
    )
    try:
        client = TestClient(main.app)
        resp = client.get("/api/health")
        assert resp.status_code == 200
        data = resp.json()
        assert data["session_locked"] is True
        assert data["provider"] == "ollama"
        assert data["model"] == "qwen3:4b-instruct-2507-q4_K_M"
    finally:
        main.DEBATE_RUNS.clear()


def test_provider_switch_endpoint_idle_and_locked(monkeypatch):
    """Verify POST /api/provider switches between ollama and nvidia when idle and returns 409 when running."""
    from fastapi.testclient import TestClient
    import llm_provider

    client = TestClient(main.app)
    main.DEBATE_RUNS.clear()
    llm_provider._ACTIVE_PROVIDER_OVERRIDE = None

    try:
        # Missing/placeholder NVIDIA key returns HTTP 400
        monkeypatch.setenv("NVIDIA_API_KEY", "YOUR_NVIDIA_API_KEY")
        r_bad = client.post("/api/provider", json={"provider": "nvidia"})
        assert r_bad.status_code == 400

        # Valid NVIDIA key switches cleanly to nvidia
        monkeypatch.setenv("NVIDIA_API_KEY", "nvapi-test-key")
        r_nv = client.post("/api/provider", json={"provider": "nvidia"})
        assert r_nv.status_code == 200
        assert r_nv.json()["provider"] == "nvidia"
        assert r_nv.json()["model"] == "nvidia/nemotron-3-ultra-550b-a55b"

        # Switch back to ollama
        r_ol = client.post("/api/provider", json={"provider": "ollama"})
        assert r_ol.status_code == 200
        assert r_ol.json()["provider"] == "ollama"

        # While a debate is running, switching returns HTTP 409
        main.DEBATE_RUNS["active-run"] = main.DebateRun(
            debate_id="active-run",
            status="running",
            llm_config=llm_provider.get_llm_config(),
        )
        r_409 = client.post("/api/provider", json={"provider": "nvidia"})
        assert r_409.status_code == 409
    finally:
        main.DEBATE_RUNS.clear()
        llm_provider._ACTIVE_PROVIDER_OVERRIDE = None
