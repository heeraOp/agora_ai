"""Comprehensive tests for the hardened 100-point AI Judge Engine."""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace
from unittest.mock import patch

import httpx
import pytest

import debate_graph as dg
import llm_provider
import main
import research_pipeline as rp


def _rubric(ev=20, fa=20, lr=16, rq=12, ac=8, ci=4) -> dict[str, int]:
    return {
        "evidence_quality": ev,
        "factual_accuracy": fa,
        "logical_reasoning": lr,
        "rebuttal_quality": rq,
        "argument_completeness": ac,
        "citation_integrity": ci,
    }


def _judge_json(aff_rubric: dict, neg_rubric: dict, **extra) -> str:
    payload = {
        "affirmative_rubric": aff_rubric,
        "negative_rubric": neg_rubric,
        "reasoning": extra.get("reasoning", "Evaluated both sides on the 100-point rubric."),
        "affirmative_feedback": "Clear structure.",
        "negative_feedback": "Clear counterpoints.",
        "supported_claims": extra.get("supported_claims", ["Verified claim."]),
        "contradicted_claims": extra.get("contradicted_claims", []),
        "unverified_claims": extra.get("unverified_claims", []),
    }
    if "inconclusive_reason" in extra:
        payload["inconclusive_reason"] = extra["inconclusive_reason"]
    return json.dumps(payload)


def test_clear_affirmative_and_negative_victories():
    """Verify Python computes exact 100-pt totals and picks Affirmative/Negative cleanly."""
    v_aff = dg.parse_judge_verdict(
        _judge_json(_rubric(24, 24, 19, 14, 9, 5), _rubric(15, 16, 14, 10, 7, 4))
    )
    assert v_aff["winner"] == "Affirmative"
    assert v_aff["affirmative_score"] == 95
    assert v_aff["negative_score"] == 66
    assert len(v_aff["point_comparisons"]) == 6

    v_neg = dg.parse_judge_verdict(
        _judge_json(_rubric(14, 15, 13, 9, 6, 3), _rubric(23, 23, 18, 14, 9, 5))
    )
    assert v_neg["winner"] == "Negative"
    assert v_neg["affirmative_score"] == 60
    assert v_neg["negative_score"] == 92


def test_genuine_draw_vs_unequal_evidence_quality():
    """Draw requires both sides >= 40 and matched totals/evidence; unequal evidence breaks a 1-pt gap."""
    # Exact tie >= 40 -> Draw
    v_draw = dg.parse_judge_verdict(
        _judge_json(_rubric(20, 20, 16, 12, 8, 4), _rubric(20, 20, 16, 12, 8, 4))
    )
    assert v_draw["winner"] == "Draw"
    assert v_draw["affirmative_score"] == 80
    assert v_draw["negative_score"] == 80

    # 1-point gap (81 vs 80) BUT evidence_quality differs by 5 (22 vs 17) -> NOT a Draw!
    v_unequal = dg.parse_judge_verdict(
        _judge_json(_rubric(22, 20, 15, 12, 8, 4), _rubric(17, 20, 19, 12, 8, 4))
    )
    assert v_unequal["affirmative_score"] == 81
    assert v_unequal["negative_score"] == 80
    assert v_unequal["winner"] == "Affirmative"


def test_inconclusive_verdict_when_both_sides_weak():
    """Both sides < 40 or weak evidence/accuracy with no supported claims -> Inconclusive."""
    v_low = dg.parse_judge_verdict(
        _judge_json(
            _rubric(8, 8, 8, 5, 4, 2),
            _rubric(9, 8, 7, 5, 4, 2),
            supported_claims=[],
            inconclusive_reason="Neither side provided verifiable evidence.",
        )
    )
    assert v_low["winner"] == "Inconclusive"
    assert v_low["affirmative_score"] == 35
    assert v_low["negative_score"] == 35
    assert v_low.get("inconclusive_reason") == "Neither side provided verifiable evidence."


def test_fabricated_citation_detection_and_penalty():
    """audit_citations detects unregistered URLs and caps/penalizes citation_integrity."""
    registry = rp.EvidenceRegistry()
    canon_real = rp.canonicalize_url("https://nature.com/articles/real")
    registry.add_or_get(
        {
            "title": "Real Study",
            "url": "https://nature.com/articles/real",
            "canonical_url": canon_real,
            "publisher": "nature.com",
            "published_date": None,
            "retrieved_at": "2026-01-01T00:00:00Z",
            "extracted_content": "Real",
            "relevant_passage": "Real",
            "snippet": "Real",
            "search_provider": "tavily",
            "extraction_status": "extracted",
            "verification_status": "unverified",
        }
    )

    messages: list[dg.DebateMessage] = [
        {
            "id": "1",
            "agent": "affirmative",
            "agent_name": "Affirmative (Pro)",
            "role": "Argues in favour",
            "round": 1,
            "content": "See https://nature.com/articles/real for proof.",
            "sources": [{"title": "Real Study", "url": "https://nature.com/articles/real", "snippet": "Real"}],
            "timestamp": "2026-01-01T00:00:00Z",
        },
        {
            "id": "2",
            "agent": "negative",
            "agent_name": "Negative (Con)",
            "role": "Argues against",
            "round": 1,
            "content": "Fake study at https://fake-journal.example/bogus and https://another-fake.example/x.",
            "sources": [],
            "timestamp": "2026-01-01T00:00:01Z",
        },
    ]

    audit = dg.audit_citations(messages, registry)
    assert audit["affirmative_fabricated"] == []
    assert len(audit["negative_fabricated"]) == 2

    verdict = dg.parse_judge_verdict(
        _judge_json(_rubric(20, 20, 16, 12, 8, 5), _rubric(20, 20, 16, 12, 8, 5)),
        citation_audit=audit,
    )
    # Negative's citation_integrity (5) penalized by 2*2=4 -> 1 (and capped <= 2), so 81 vs 77
    assert verdict["rubric_breakdown"]["negative"]["citation_integrity"] == 1.0
    assert verdict["affirmative_score"] == 81
    assert verdict["negative_score"] == 77
    assert verdict["winner"] == "Affirmative"


def test_missing_out_of_range_and_invalid_json_raise_judge_error():
    """Never silently default to 50/50 Draw on invalid JSON, missing keys, or out-of-range scores."""
    with pytest.raises(dg.JudgeEvaluationError):
        dg.parse_judge_verdict("{not valid json")

    with pytest.raises(dg.JudgeEvaluationError):
        dg.parse_judge_verdict('{"winner": "Draw", "affirmative_score": 50}')

    # Out-of-range evidence_quality (30 > 25)
    with pytest.raises(dg.JudgeEvaluationError):
        dg.parse_judge_verdict(
            _judge_json(_rubric(30, 20, 16, 12, 8, 4), _rubric(20, 20, 16, 12, 8, 4))
        )

    # Boolean value masquerading as int
    bad_rubric = _rubric()
    bad_rubric["evidence_quality"] = True  # type: ignore[assignment]
    with pytest.raises(dg.JudgeEvaluationError):
        dg.calculate_rubric_score(bad_rubric)


def test_judge_node_retries_on_truncation_and_malformed_then_succeeds():
    """Truncation (finish_reason='length') and malformed JSON trigger bounded retries."""
    responses = [
        SimpleNamespace(
            content='{"affirmative_rubric": {"evidence_quality": 20',
            response_metadata={"finish_reason": "length"},
        ),
        SimpleNamespace(
            content="Not JSON at all",
            response_metadata={"finish_reason": "stop"},
        ),
        SimpleNamespace(
            content=_judge_json(_rubric(22, 22, 18, 13, 9, 5), _rubric(18, 18, 15, 11, 8, 4)),
            response_metadata={"finish_reason": "stop"},
        ),
    ]
    calls = 0

    class FlakyJudgeLLM:
        async def ainvoke(self, messages):
            nonlocal calls
            resp = responses[calls]
            calls += 1
            return resp

    state: dg.DebateState = {
        "topic": "Should AI be open-source?",
        "max_rounds": 1,
        "current_round": 1,
        "web_search": False,
        "max_sources": 3,
        "messages": [],
        "next_speaker": "judge",
        "verdict": None,
    }

    with patch.object(dg, "get_llm", return_value=FlakyJudgeLLM()) as mock_get_llm:
        out = asyncio.run(dg.judge_node(state))

    assert calls == 3
    assert mock_get_llm.call_args.kwargs.get("max_tokens") == 4096
    assert out["verdict"]["winner"] == "Affirmative"
    assert out["verdict"]["affirmative_score"] == 89
    assert out["verdict"]["negative_score"] == 74


def test_judge_node_exhausted_retries_emits_sse_error_not_draw():
    """Exhausted Judge retries raise JudgeEvaluationError and iter_debate_events emits event: error."""
    class AlwaysTruncatedLLM:
        async def ainvoke(self, messages):
            return SimpleNamespace(
                content='{"partial": true',
                response_metadata={"finish_reason": "length"},
            )

    state: dg.DebateState = {
        "topic": "Should AI be open-source?",
        "max_rounds": 1,
        "current_round": 1,
        "web_search": False,
        "max_sources": 3,
        "messages": [],
        "next_speaker": "judge",
        "verdict": None,
    }

    with patch.object(dg, "get_llm", return_value=AlwaysTruncatedLLM()):
        with pytest.raises(dg.JudgeEvaluationError):
            asyncio.run(dg.judge_node(state))

    # Also verify iter_debate_events emits explicit ("error", ...) on timeout/JudgeEvaluationError
    async def failing_astream(*args, **kwargs):
        if False:
            yield {}
        raise httpx.ReadTimeout("NVIDIA NIM timed out")

    async def collect_events():
        req = main.DebateRequest(topic="Should AI be open-source?", rounds=1, web_search=False)
        with patch.object(main.debate_graph, "astream", side_effect=failing_astream):
            return [ev async for ev in main.iter_debate_events(req)]

    events = asyncio.run(collect_events())
    assert events[-1][0] == "error"
    assert "timed out" in events[-1][1]["message"].lower()


def test_iter_debate_events_reports_judge_failure_not_draw():
    """An exhausted Judge evaluation emits an explicit error event, never a fabricated verdict."""
    async def failing_judge_astream(*args, **kwargs):
        if False:
            yield {}
        raise dg.JudgeEvaluationError(
            "Judge failed to produce a valid evaluation after 3 attempt(s): invalid JSON"
        )

    async def collect_events():
        req = main.DebateRequest(topic="Should AI be open-source?", rounds=1, web_search=False)
        with patch.object(main.debate_graph, "astream", side_effect=failing_judge_astream):
            return [ev async for ev in main.iter_debate_events(req)]

    events = asyncio.run(collect_events())
    assert events[-1][0] == "error"
    assert events[-1][1]["message"].startswith("Judge evaluation failed:")
    assert all(name != "verdict" for name, _ in events)


def test_nvidia_get_llm_defaults_max_tokens_4096(monkeypatch):
    """Verify ChatNVIDIA receives max_tokens=4096 by default so reasoning never truncates JSON."""
    monkeypatch.setenv("LLM_PROVIDER", "nvidia")
    monkeypatch.setenv("NVIDIA_API_KEY", "nvapi-test-key")
    monkeypatch.delenv("NVIDIA_TIMEOUT_SECONDS", raising=False)
    llm_provider._ACTIVE_PROVIDER_OVERRIDE = None

    model = llm_provider.get_llm(temperature=0.2)
    assert model.max_tokens == 4096
    # Reasoning models need a longer transport timeout than the client's 60s default.
    assert model._client.timeout == 180.0

    model_custom = llm_provider.get_llm(temperature=0.2, max_tokens=2048)
    assert model_custom.max_tokens == 2048

    monkeypatch.setenv("NVIDIA_TIMEOUT_SECONDS", "245")
    model_timeout = llm_provider.get_llm(temperature=0.2)
    assert model_timeout._client.timeout == 245.0


def test_judge_node_retries_transport_timeout_then_succeeds():
    """A transient provider timeout is retried, then a valid verdict is accepted."""
    class FlakyTransportLLM:
        def __init__(self) -> None:
            self.calls = 0

        async def ainvoke(self, messages):
            self.calls += 1
            if self.calls == 1:
                raise TimeoutError("NVIDIA NIM socket timeout")
            return SimpleNamespace(
                content=_judge_json(_rubric(22, 22, 18, 13, 9, 5), _rubric(18, 18, 15, 11, 8, 4)),
                response_metadata={"finish_reason": "stop"},
            )

    state: dg.DebateState = {
        "topic": "Should AI be open-source?",
        "max_rounds": 1,
        "current_round": 1,
        "web_search": False,
        "max_sources": 3,
        "messages": [],
        "next_speaker": "judge",
        "verdict": None,
    }
    llm = FlakyTransportLLM()
    with patch.object(dg, "get_llm", return_value=llm):
        out = asyncio.run(dg.judge_node(state))

    assert llm.calls == 2
    assert out["verdict"]["winner"] == "Affirmative"


def test_judge_node_transport_errors_are_bounded_and_raise():
    """Repeated provider timeouts stop after a bounded number of attempts instead of hanging."""
    class AlwaysTimeoutLLM:
        def __init__(self) -> None:
            self.calls = 0

        async def ainvoke(self, messages):
            self.calls += 1
            raise TimeoutError("NVIDIA NIM socket timeout")

    state: dg.DebateState = {
        "topic": "Should AI be open-source?",
        "max_rounds": 1,
        "current_round": 1,
        "web_search": False,
        "max_sources": 3,
        "messages": [],
        "next_speaker": "judge",
        "verdict": None,
    }
    llm = AlwaysTimeoutLLM()
    with patch.object(dg, "get_llm", return_value=llm):
        with pytest.raises(dg.JudgeEvaluationError) as exc_info:
            asyncio.run(dg.judge_node(state))

    assert llm.calls == dg.MAX_JUDGE_TRANSPORT_RETRIES
    assert "transport error" in str(exc_info.value).lower()


def test_invoke_judge_llm_streams_chunks_when_supported():
    """Verify _invoke_judge_llm consumes streaming chunks to avoid idle socket read timeouts."""
    class StreamingLLM:
        async def astream(self, messages):
            yield SimpleNamespace(content='{"winner": ', response_metadata={})
            yield SimpleNamespace(content='"Affirmative"}', response_metadata={"finish_reason": "stop"})

    raw, meta = asyncio.run(dg._invoke_judge_llm(StreamingLLM(), []))
    assert raw == '{"winner": "Affirmative"}'
    assert meta["finish_reason"] == "stop"


def test_retry_judge_for_existing_session_succeeds():
    """POST /api/debate/retry-judge/{id} re-runs only judge_node on an errored session."""
    from fastapi.testclient import TestClient

    debate_id = "retry-session-1"
    run = main.DebateRun(
        debate_id=debate_id,
        status="error",
        events=[
            ("message", {"id": "m1", "agent": "affirmative", "round": 1, "content": "Pro case."}),
            ("message", {"id": "m2", "agent": "negative", "round": 1, "content": "Con case."}),
            ("error", {"message": "Judge evaluation failed: Timeout on reading data from socket"}),
        ],
        debate_state={
            "topic": "Should AI be open-source?",
            "max_rounds": 1,
            "current_round": 1,
            "web_search": False,
            "max_sources": 3,
            "messages": [
                {"id": "m1", "agent": "affirmative", "agent_name": "Affirmative (Pro)", "role": "Pro", "round": 1, "content": "Pro case.", "sources": [], "timestamp": "2026-12-15T00:00:00Z"},
                {"id": "m2", "agent": "negative", "agent_name": "Negative (Con)", "role": "Con", "round": 1, "content": "Con case.", "sources": [], "timestamp": "2026-12-15T00:00:01Z"},
            ],
            "next_speaker": "judge",
            "verdict": None,
        },
    )
    main.DEBATE_RUNS[debate_id] = run

    fake_verdict = dg.parse_judge_verdict(
        _judge_json(_rubric(22, 22, 18, 13, 9, 5), _rubric(17, 17, 15, 11, 8, 4))
    )

    async def fake_judge_node(state):
        return {"verdict": fake_verdict, "next_speaker": "end"}

    try:
        with patch.object(main, "judge_node", side_effect=fake_judge_node):
            client = TestClient(main.app)
            resp = client.post(f"/api/debate/retry-judge/{debate_id}")
            assert resp.status_code == 200
            payload = resp.json()
            assert payload["debate_id"] == debate_id
            assert payload["after"] == 2

            with client.stream("GET", f"/api/debate/events/{debate_id}?after={payload['after']}") as stream:
                body = "".join(stream.iter_text())
            assert "event: verdict" in body
            assert "event: done" in body
            assert "event: error" not in body
    finally:
        main.DEBATE_RUNS.pop(debate_id, None)


def test_retry_judge_stateless_fallback_succeeds():
    """POST /api/debate/retry-judge works even when the prior session ID is not in memory."""
    from fastapi.testclient import TestClient

    fake_verdict = dg.parse_judge_verdict(
        _judge_json(_rubric(16, 16, 14, 10, 7, 4), _rubric(23, 22, 18, 14, 9, 5))
    )

    async def fake_judge_node(state):
        return {"verdict": fake_verdict, "next_speaker": "end"}

    with patch.object(main, "judge_node", side_effect=fake_judge_node):
        client = TestClient(main.app)
        resp = client.post(
            "/api/debate/retry-judge",
            json={
                "topic": "Should AI be open-source?",
                "rounds": 1,
                "messages": [
                    {"id": "m1", "agent": "affirmative", "agent_name": "Affirmative (Pro)", "role": "Pro", "round": 1, "content": "Pro.", "sources": [], "timestamp": "2026-12-15T00:00:00Z"},
                    {"id": "m2", "agent": "negative", "agent_name": "Negative (Con)", "role": "Con", "round": 1, "content": "Con.", "sources": [], "timestamp": "2026-12-15T00:00:01Z"},
                ],
                "web_search": False,
                "max_sources": 3,
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        debate_id = data["debate_id"]
        try:
            with client.stream("GET", f"/api/debate/events/{debate_id}?after={data['after']}") as stream:
                body = "".join(stream.iter_text())
            assert "event: verdict" in body
            assert '"Negative"' in body
        finally:
            main.DEBATE_RUNS.pop(debate_id, None)
