"""Tests for production security, CORS, auth, rate limiting, capacity caps, and Render readiness."""

from __future__ import annotations

import asyncio
import json
import time
from types import SimpleNamespace
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient

import debate_graph as dg
import llm_provider
import main
import security
import topic_analysis as ta


@pytest.fixture(autouse=True)
def _reset_runtime_state():
    main.DEBATE_RUNS.clear()
    main.RATE_LIMITER.clear()
    main._ACTIVE_DIRECT_STREAMS = 0
    llm_provider._ACTIVE_PROVIDER_OVERRIDE = None
    llm_provider._ACTIVE_MODEL_OVERRIDES.clear()
    yield
    main.DEBATE_RUNS.clear()
    main.RATE_LIMITER.clear()
    main._ACTIVE_DIRECT_STREAMS = 0
    llm_provider._ACTIVE_PROVIDER_OVERRIDE = None
    llm_provider._ACTIVE_MODEL_OVERRIDES.clear()


def test_root_readiness_and_security_headers(monkeypatch):
    """Verify /, /api/ready (200 vs 503), and security headers including HSTS in production."""
    client = TestClient(main.app)

    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("LLM_PROVIDER", "openrouter")
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)

    root = client.get("/")
    assert root.status_code == 200
    assert root.json()["status"] == "ok"
    assert root.json()["environment"] == "production"
    assert root.headers["x-content-type-options"] == "nosniff"
    assert root.headers["x-frame-options"] == "DENY"
    assert "strict-transport-security" in root.headers
    assert root.headers.get("x-request-id")

    # /api/health returns 200 (liveness) even when key is missing, while /api/ready returns 503.
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "error"
    ready_503 = client.get("/api/ready")
    assert ready_503.status_code == 503

    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-valid-key-123456")
    ready_200 = client.get("/api/ready")
    assert ready_200.status_code == 200
    assert ready_200.json()["status"] == "ok"


def test_resolve_cors_config_for_production_and_wildcard(monkeypatch):
    """Verify CORS origin normalization, production localhost exclusion, and wildcard safety."""
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("CORS_ORIGINS", "https://cheirap.vercel.app/, https://app.cheirap.ai")
    monkeypatch.setenv("FRONTEND_URL", "https://extra.cheirap.ai/")
    monkeypatch.delenv("CORS_ALLOW_LOCALHOST", raising=False)
    monkeypatch.delenv("CORS_ORIGIN_REGEX", raising=False)

    cfg = security.resolve_cors_config()
    assert cfg.allow_origins == [
        "https://cheirap.vercel.app",
        "https://app.cheirap.ai",
        "https://extra.cheirap.ai",
    ]
    assert cfg.allow_origin_regex is None
    assert cfg.allow_credentials is True

    # Wildcard must disable allow_credentials per CORS spec.
    monkeypatch.setenv("CORS_ORIGINS", "*")
    wildcard_cfg = security.resolve_cors_config()
    assert wildcard_cfg.allow_origins == ["*"]
    assert wildcard_cfg.allow_credentials is False


def test_api_auth_token_protects_endpoints_and_supports_rotation(monkeypatch):
    """When API_AUTH_TOKEN(S) is set, protected endpoints require Bearer or X-API-Key."""
    monkeypatch.setenv("API_AUTH_TOKENS", "secret-alpha,secret-beta")
    client = TestClient(main.app)

    # Public probes stay accessible without auth.
    assert client.get("/").status_code == 200
    assert client.get("/api/health").status_code == 200

    # Protected routes reject missing or wrong tokens.
    assert client.get("/api/models").status_code == 401
    assert client.post("/api/debate/start", json={"topic": "Should AI be regulated?"}).status_code == 401
    assert (
        client.get("/api/models", headers={"Authorization": "Bearer wrong-token"}).status_code == 401
    )

    # Valid Bearer or X-API-Key succeeds (including rotated secondary token).
    assert (
        client.get("/api/models", headers={"Authorization": "Bearer secret-alpha"}).status_code == 200
    )
    assert client.get("/api/models", headers={"X-API-Key": "secret-beta"}).status_code == 200


def test_provider_switch_protection(monkeypatch):
    """Verify ALLOW_PROVIDER_SWITCH=false and ADMIN_API_TOKEN restrict POST /api/provider."""
    client = TestClient(main.app)
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-test-key")

    monkeypatch.setenv("ALLOW_PROVIDER_SWITCH", "false")
    r_disabled = client.post("/api/provider", json={"provider": "openrouter"})
    assert r_disabled.status_code == 403

    monkeypatch.setenv("ALLOW_PROVIDER_SWITCH", "true")
    monkeypatch.setenv("ADMIN_API_TOKEN", "admin-only-token")
    r_no_admin = client.post("/api/provider", json={"provider": "openrouter"})
    assert r_no_admin.status_code == 401

    r_ok = client.post(
        "/api/provider",
        json={"provider": "openrouter"},
        headers={"X-API-Key": "admin-only-token"},
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["provider"] == "openrouter"

    # Reject control characters or blank model strings.
    r_bad_model = client.post(
        "/api/provider",
        json={"provider": "openrouter", "model": "bad\nmodel"},
        headers={"X-API-Key": "admin-only-token"},
    )
    assert r_bad_model.status_code == 422


def test_rate_limiting_and_proxy_ip_isolation(monkeypatch):
    """Verify sliding-window rate limits return 429 + Retry-After and isolate proxy IPs."""
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "true")
    monkeypatch.setenv("RATE_LIMIT_DEBATE_PER_MINUTE", "2")
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "true")
    monkeypatch.setenv("MAX_CONCURRENT_DEBATES", "10")

    async def slow_brief(*args, **kwargs):
        await asyncio.sleep(0.05)
        return {
            "original_topic": "Test",
            "normalized_motion": "Test",
            "motion_type": "other",
            "definitions": [],
            "scope_assumptions": [],
            "affirmative_burden": ["Prove"],
            "negative_burden": ["Disprove"],
            "shared_questions": [],
            "search_queries": {"background": ["test"], "pro": ["test"], "con": ["test"], "verification": ["test"]},
            "source_hints": [],
            "ambiguity_flags": [],
            "clarification_question": None,
            "analysis_source": "fallback",
            "analysis_warning": None,
        }

    client = TestClient(main.app)

    with patch.object(dg, "analyze_topic", side_effect=slow_brief), patch.object(
        dg.debate_graph, "astream", side_effect=lambda *a, **k: _empty_async_gen()
    ):
        headers_a = {"X-Forwarded-For": "203.0.113.10, 10.0.0.1"}
        r1 = client.post(
            "/api/debate/start",
            json={"topic": "Topic A1", "rounds": 1, "web_search": False},
            headers=headers_a,
        )
        assert r1.status_code == 200
        assert r1.headers["x-ratelimit-limit"] == "2"
        assert r1.headers["x-ratelimit-remaining"] == "1"

        r2 = client.post(
            "/api/debate/start",
            json={"topic": "Topic A2", "rounds": 1, "web_search": False},
            headers=headers_a,
        )
        assert r2.status_code == 200
        assert r2.headers["x-ratelimit-remaining"] == "0"

        r3 = client.post(
            "/api/debate/start",
            json={"topic": "Topic A3", "rounds": 1, "web_search": False},
            headers=headers_a,
        )
        assert r3.status_code == 429
        assert int(r3.headers["retry-after"]) >= 1

        # Different client IP behind proxy is not blocked.
        r_other = client.post(
            "/api/debate/start",
            json={"topic": "Topic B1", "rounds": 1, "web_search": False},
            headers={"X-Forwarded-For": "198.51.100.77"},
        )
        assert r_other.status_code == 200

        # Health endpoint remains exempt from rate limiting.
        assert client.get("/api/health", headers=headers_a).status_code == 200


async def _empty_async_gen():
    if False:
        yield {}


def test_concurrency_cap_and_session_pruning(monkeypatch):
    """Verify MAX_CONCURRENT_DEBATES rejects excess load (503) and pruning keeps running sessions."""
    monkeypatch.setenv("MAX_CONCURRENT_DEBATES", "1")
    monkeypatch.setenv("MAX_STORED_DEBATE_RUNS", "2")
    monkeypatch.setenv("DEBATE_RUN_TTL_SECONDS", "60")
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "false")

    now = time.monotonic()
    main.DEBATE_RUNS["old-expired"] = main.DebateRun(
        debate_id="old-expired", status="completed", updated_at=now - 120.0
    )
    main.DEBATE_RUNS["recent-done"] = main.DebateRun(
        debate_id="recent-done", status="completed", updated_at=now - 5.0
    )
    main.DEBATE_RUNS["running-1"] = main.DebateRun(
        debate_id="running-1", status="running", updated_at=now - 200.0
    )

    pruned = main._prune_debate_runs()
    assert pruned == 1
    assert "old-expired" not in main.DEBATE_RUNS
    assert "running-1" in main.DEBATE_RUNS

    client = TestClient(main.app)
    r_503 = client.post(
        "/api/debate/start",
        json={"topic": "Should AI be open-source?", "rounds": 1, "web_search": False},
    )
    assert r_503.status_code == 503
    assert r_503.headers["retry-after"] == "10"


def test_payload_size_limit_returns_413(monkeypatch):
    """Oversized requests are rejected with HTTP 413 before parsing."""
    monkeypatch.setenv("MAX_REQUEST_BODY_BYTES", "4096")
    client = TestClient(main.app)

    huge_payload = json.dumps({"topic": "A" * 5000})
    resp = client.post(
        "/api/debate/start",
        content=huge_payload,
        headers={"Content-Type": "application/json"},
    )
    assert resp.status_code == 413


def test_debate_status_endpoint_and_sse_keepalive(monkeypatch):
    """Verify /api/debate/status/{id} and SSE : keepalive emission during long waits."""
    monkeypatch.setenv("SSE_KEEPALIVE_SECONDS", "1.0")
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "false")

    class SlowOnceLLM:
        async def ainvoke(self, messages):
            sys_prompt = str(messages[0].content)
            if "Topic Analyst" in sys_prompt:
                await asyncio.sleep(1.3)
                return SimpleNamespace(
                    content=json.dumps(
                        {
                            "normalized_motion": "Should cities ban cars?",
                            "motion_type": "policy",
                            "definitions": [],
                            "scope_assumptions": [],
                            "affirmative_burden": ["Show benefits"],
                            "negative_burden": ["Show costs"],
                            "shared_questions": [],
                            "search_queries": {
                                "background": ["city car ban"],
                                "pro": ["city car ban benefits"],
                                "con": ["city car ban risks"],
                                "verification": ["city car ban study"],
                            },
                            "source_hints": [],
                            "ambiguity_flags": [],
                            "clarification_question": None,
                        }
                    )
                )
            if "Debate Judge" in sys_prompt:
                return SimpleNamespace(
                    content=(
                        '{"affirmative_rubric": {"evidence_quality": 20, "factual_accuracy": 20, '
                        '"logical_reasoning": 16, "rebuttal_quality": 12, "argument_completeness": 8, "citation_integrity": 4}, '
                        '"negative_rubric": {"evidence_quality": 18, "factual_accuracy": 18, '
                        '"logical_reasoning": 15, "rebuttal_quality": 11, "argument_completeness": 7, "citation_integrity": 4}, '
                        '"reasoning": "Clear debate.", "affirmative_feedback": "Good.", "negative_feedback": "Good."}'
                    )
                )
            return SimpleNamespace(content="Argument body")

    async def run_flow():
        with patch.object(dg, "get_llm", return_value=SlowOnceLLM()), patch.object(
            ta, "get_llm", return_value=SlowOnceLLM()
        ):
            transport = httpx.ASGITransport(app=main.app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
                assert (await client.get("/api/debate/status/missing-id")).status_code == 404

                start = await client.post(
                    "/api/debate/start",
                    json={"topic": "Should cities ban cars?", "rounds": 1, "web_search": False},
                )
                assert start.status_code == 200
                debate_id = start.json()["debate_id"]

                status_resp = await client.get(f"/api/debate/status/{debate_id}")
                assert status_resp.status_code == 200
                assert status_resp.json()["debate_id"] == debate_id

                async with client.stream("GET", f"/api/debate/events/{debate_id}") as stream:
                    text = (await stream.aread()).decode()
                assert ": keepalive" in text
                assert "event: verdict" in text
                assert "event: done" in text

    asyncio.run(run_flow())


def test_secret_redaction_and_retry_judge_with_sources(monkeypatch):
    """Verify redact_secrets masks credentials and stateless retry handles sources cleanly."""
    monkeypatch.setenv("NVIDIA_API_KEY", "nvapi-super-secret-value-123")
    monkeypatch.setenv("TAVILY_API_KEY", "tvly-secret-token-456")

    raw_err = "Upstream failed with nvapi-super-secret-value-123 and Bearer abcdefghijklmnop and tvly-secret-token-456"
    redacted = security.redact_secrets(raw_err)
    assert "nvapi-super-secret-value-123" not in redacted
    assert "tvly-secret-token-456" not in redacted
    assert "abcdefghijklmnop" not in redacted
    assert "[REDACTED]" in redacted

    fake_verdict = dg.parse_judge_verdict(
        '{"affirmative_rubric": {"evidence_quality": 21, "factual_accuracy": 21, '
        '"logical_reasoning": 17, "rebuttal_quality": 13, "argument_completeness": 8, "citation_integrity": 5}, '
        '"negative_rubric": {"evidence_quality": 18, "factual_accuracy": 18, '
        '"logical_reasoning": 15, "rebuttal_quality": 11, "argument_completeness": 7, "citation_integrity": 5}, '
        '"reasoning": "Solid support.", "affirmative_feedback": "Good.", "negative_feedback": "Good."}'
    )

    async def fake_judge_node(state):
        # Verify EvidenceRegistry populated from RetryJudgeRequest sources.
        assert state["evidence_registry"].has_url("https://nature.com/articles/1")
        return {"verdict": fake_verdict, "next_speaker": "end"}

    with patch.object(main, "judge_node", side_effect=fake_judge_node):
        client = TestClient(main.app)
        resp = client.post(
            "/api/debate/retry-judge",
            json={
                "topic": "Should AI be open-source?",
                "rounds": 1,
                "messages": [
                    {
                        "id": "m1",
                        "agent": "affirmative",
                        "round": 1,
                        "content": "See https://nature.com/articles/1",
                        "sources": [
                            {"title": "Nature Study", "url": "https://nature.com/articles/1", "snippet": "Evidence"}
                        ],
                    }
                ],
            },
        )
        assert resp.status_code == 200

        # Invalid/empty messages return 422
        bad = client.post(
            "/api/debate/retry-judge",
            json={"topic": "Valid topic", "rounds": 1, "messages": [{"agent": "invalid", "content": ""}]},
        )
        assert bad.status_code == 422


def test_ollama_api_key_and_cloud_timeouts(monkeypatch):
    """Verify OLLAMA_API_KEY and GLM_TIMEOUT_SECONDS / OPENROUTER_TIMEOUT_SECONDS wiring."""
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("OLLAMA_API_KEY", "ollama-secret-token")
    model = llm_provider.get_llm(temperature=0.4)
    assert model.client_kwargs["headers"]["Authorization"] == "Bearer ollama-secret-token"

    monkeypatch.setenv("LLM_PROVIDER", "glm")
    monkeypatch.setenv("GLM_API_KEY", "test-id.secret")
    monkeypatch.setenv("GLM_TIMEOUT_SECONDS", "95")
    glm_model = llm_provider.get_llm()
    assert glm_model.request_timeout == 95.0
