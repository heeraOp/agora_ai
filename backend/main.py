"""FastAPI Server for the Multi-Agent AI Debate Arena.

Production-hardened endpoints:
- `GET /`                            : Service metadata and health/docs pointers.
- `GET /api/health` (`GET /health`)  : Liveness & active LLM provider status.
- `GET /api/ready`                   : Readiness probe (HTTP 200 when active provider is ready, else 503).
- `GET /api/models`                  : Available model options per provider.
- `POST /api/provider`               : Runtime provider/model switch (when idle and permitted).
- `POST /api/debate/start`           : Starts a background debate session, returning `{debate_id}`.
- `GET /api/debate/status/{id}`      : Returns non-streaming status metadata for a debate session.
- `GET /api/debate/events/{id}`      : Replays & streams SSE events with proxy keepalives.
- `POST /api/debate/stop/{id}`       : Cancels an active background debate session.
- `POST /api/debate/retry-judge/{id}`: Retries only Judge evaluation on an existing session.
- `POST /api/debate/retry-judge`     : Stateless fallback to retry Judge evaluation.
- `POST /api/debate/stream`          : Direct SSE stream for a debate.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
import uuid
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, AsyncGenerator, Literal

import httpx
from fastapi import Depends, FastAPI, HTTPException, Path, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field, field_validator

from debate_graph import DebateState, JudgeEvaluationError, debate_graph, judge_node
from llm_provider import LLMConfig, get_llm_config, is_placeholder_key, set_active_provider
from research_pipeline import (
    EvidenceItem,
    EvidenceRegistry,
    ResearchPlanner,
    canonicalize_url,
    initial_research_status,
)
from web_search import _extract_host
from security import (
    SlidingWindowRateLimiter,
    extract_auth_token,
    get_client_ip,
    get_production_settings,
    redact_secrets,
    resolve_cors_config,
    sanitize_request_id,
    verify_token,
)
from topic_analysis import TopicAnalysisError

logger = logging.getLogger("cheirap.api")
if not logger.handlers:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )

_APP_START_TIME = time.monotonic()
_ACTIVE_DIRECT_STREAMS = 0
RATE_LIMITER = SlidingWindowRateLimiter(window_seconds=60.0)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _clean_topic_text(value: str) -> str:
    """Strip control characters, collapse whitespace, and require alphanumeric content."""
    cleaned = re.sub(r"[\x00-\x1f\x7f]", " ", value)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if not cleaned:
        raise ValueError("Debate topic cannot be empty or whitespace.")
    if not any(ch.isalnum() for ch in cleaned):
        raise ValueError("Debate topic must contain letters or numbers.")
    return cleaned


class _PayloadTooLargeError(Exception):
    """Internal sentinel raised when a streamed request body exceeds max_request_body_bytes."""


class ProductionSecurityMiddleware:
    """Pure ASGI middleware for request IDs, security headers, body limits, and access logging.

    Implemented as pure ASGI rather than `BaseHTTPMiddleware` so SSE `StreamingResponse`
    frames are never buffered and flush immediately over Render's reverse proxy.
    """

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        settings = get_production_settings()
        headers_raw = scope.get("headers") or []
        header_map: dict[bytes, bytes] = {}
        for k, v in headers_raw:
            header_map[k.lower()] = v

        req_id = sanitize_request_id(header_map.get(b"x-request-id", b"").decode("latin-1", "ignore")) or str(uuid.uuid4())
        method = str(scope.get("method", "GET")).upper()
        path = str(scope.get("path", "/"))
        proto = header_map.get(b"x-forwarded-proto", b"").decode("latin-1", "ignore").lower()
        is_https = proto == "https" or scope.get("scheme") == "https" or settings.environment == "production"

        # Fast-reject declared oversized payloads before hitting route parsing.
        raw_cl = header_map.get(b"content-length")
        if raw_cl:
            try:
                content_length = int(raw_cl.decode("ascii"))
            except ValueError:
                await self._send_json_error(send, 400, "Invalid Content-Length header.", req_id, is_https)
                return
            if content_length > settings.max_request_body_bytes:
                await self._send_json_error(send, 413, "Request payload too large.", req_id, is_https)
                return

        # Guard chunked/unlabelled request bodies as well.
        bytes_seen = 0
        max_bytes = settings.max_request_body_bytes

        async def guarded_receive() -> dict[str, Any]:
            nonlocal bytes_seen
            message = await receive()
            if message.get("type") == "http.request":
                bytes_seen += len(message.get("body") or b"")
                if bytes_seen > max_bytes:
                    raise _PayloadTooLargeError()
            return message

        start = time.monotonic()
        status_code = 500
        response_started = False

        async def secured_send(message: dict[str, Any]) -> None:
            nonlocal status_code, response_started
            if message.get("type") == "http.response.start":
                response_started = True
                status_code = int(message.get("status", 200))
                existing = list(message.get("headers") or [])
                existing_keys = {k.lower() for k, _ in existing}

                security_headers: list[tuple[bytes, bytes]] = [
                    (b"x-request-id", req_id.encode("ascii")),
                    (b"x-content-type-options", b"nosniff"),
                    (b"x-frame-options", b"DENY"),
                    (b"referrer-policy", b"strict-origin-when-cross-origin"),
                    (b"permissions-policy", b"camera=(), microphone=(), geolocation=()"),
                ]
                if is_https:
                    security_headers.append(
                        (b"strict-transport-security", b"max-age=31536000; includeSubDomains")
                    )
                for hk, hv in security_headers:
                    if hk not in existing_keys:
                        existing.append((hk, hv))

                message = {**message, "headers": existing}
            await send(message)

        try:
            await self.app(scope, guarded_receive, secured_send)
        except _PayloadTooLargeError:
            if not response_started:
                await self._send_json_error(send, 413, "Request payload too large.", req_id, is_https)
                status_code = 413
        finally:
            duration_ms = round((time.monotonic() - start) * 1000.0, 1)
            if path not in ("/health", "/api/health"):
                log_fn = logger.error if status_code >= 500 else (logger.warning if status_code >= 400 else logger.info)
                log_fn("%s %s -> %s (%.1fms) req_id=%s", method, path, status_code, duration_ms, req_id)

    @staticmethod
    async def _send_json_error(
        send: Any,
        status: int,
        detail: str,
        req_id: str,
        is_https: bool,
    ) -> None:
        body = json.dumps({"detail": detail}).encode("utf-8")
        headers = [
            (b"content-type", b"application/json"),
            (b"content-length", str(len(body)).encode("ascii")),
            (b"x-request-id", req_id.encode("ascii")),
            (b"x-content-type-options", b"nosniff"),
            (b"x-frame-options", b"DENY"),
        ]
        if is_https:
            headers.append((b"strict-transport-security", b"max-age=31536000; includeSubDomains"))
        await send({"type": "http.response.start", "status": status, "headers": headers})
        await send({"type": "http.response.body", "body": body})


@dataclass
class DebateRun:
    """Tracks a single background debate session so it survives browser refreshes."""

    debate_id: str
    status: Literal["running", "completed", "stopped", "error"] = "running"
    events: list[tuple[str, dict[str, Any]]] = field(default_factory=list)
    condition: asyncio.Condition = field(default_factory=asyncio.Condition)
    task: asyncio.Task[Any] | None = None
    llm_config: LLMConfig = field(default_factory=get_llm_config)
    debate_state: dict[str, Any] | None = None
    created_at: float = field(default_factory=time.monotonic)
    updated_at: float = field(default_factory=time.monotonic)
    created_at_iso: str = field(default_factory=_now_iso)


# In-memory registry of active and recently finished debate sessions keyed by `debate_id`.
DEBATE_RUNS: dict[str, DebateRun] = {}


def _prune_debate_runs() -> int:
    """Evict expired or excess finished debate runs to prevent unbounded memory growth."""
    settings = get_production_settings()
    now = time.monotonic()
    removed = 0

    expired_ids = [
        run_id
        for run_id, run in DEBATE_RUNS.items()
        if run.status != "running" and (now - run.updated_at) > settings.debate_run_ttl_seconds
    ]
    for run_id in expired_ids:
        DEBATE_RUNS.pop(run_id, None)
        removed += 1

    if len(DEBATE_RUNS) > settings.max_stored_debate_runs:
        finished = sorted(
            (run for run in DEBATE_RUNS.values() if run.status != "running"),
            key=lambda r: r.updated_at,
        )
        excess = len(DEBATE_RUNS) - settings.max_stored_debate_runs
        for run in finished[:excess]:
            DEBATE_RUNS.pop(run.debate_id, None)
            removed += 1

    return removed


def _active_debate_count() -> int:
    return sum(1 for r in DEBATE_RUNS.values() if r.status == "running") + _ACTIVE_DIRECT_STREAMS


def _ensure_debate_capacity() -> None:
    """Reject new debates when the server reaches MAX_CONCURRENT_DEBATES."""
    _prune_debate_runs()
    settings = get_production_settings()
    if _active_debate_count() >= settings.max_concurrent_debates:
        raise HTTPException(
            status_code=503,
            detail="Server is at maximum concurrent debate capacity. Please try again shortly.",
            headers={"Retry-After": "10"},
        )


async def _cleanup_loop() -> None:
    """Periodically prune expired finished debate sessions."""
    while True:
        await asyncio.sleep(60.0)
        pruned = _prune_debate_runs()
        if pruned:
            logger.info("Pruned %d expired debate session(s).", pruned)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Manage background session cleanup on startup and graceful task cancellation on shutdown."""
    global _APP_START_TIME
    _APP_START_TIME = time.monotonic()
    cleanup_task = asyncio.create_task(_cleanup_loop())
    logger.info("Cheirap API starting (environment=%s).", get_production_settings().environment)
    try:
        yield
    finally:
        cleanup_task.cancel()
        running_tasks = [
            run.task for run in DEBATE_RUNS.values() if run.task is not None and not run.task.done()
        ]
        for task in running_tasks:
            task.cancel()
        if running_tasks:
            await asyncio.gather(*running_tasks, return_exceptions=True)
        await asyncio.gather(cleanup_task, return_exceptions=True)
        logger.info("Cheirap API shutdown complete.")


_startup_settings = get_production_settings()
_docs_enabled = _startup_settings.enable_docs

app = FastAPI(
    title="Cheirap – Multi-Agent Debate Arena",
    description="Production-ready FastAPI + LangGraph backend for AI debates.",
    version="1.1.0",
    docs_url="/docs" if _docs_enabled else None,
    redoc_url="/redoc" if _docs_enabled else None,
    openapi_url="/openapi.json" if _docs_enabled else None,
    lifespan=lifespan,
)

# Register security middleware first so CORSMiddleware wraps it as the outermost layer.
app.add_middleware(ProductionSecurityMiddleware)

_cors_cfg = resolve_cors_config()
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_cfg.allow_origins,
    allow_origin_regex=_cors_cfg.allow_origin_regex,
    allow_credentials=_cors_cfg.allow_credentials,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-API-Key", "X-Request-ID"],
    expose_headers=[
        "X-Request-ID",
        "X-RateLimit-Limit",
        "X-RateLimit-Remaining",
        "X-RateLimit-Reset",
        "Retry-After",
    ],
)


# ---------------------------------------------------------------------------
# Security & Rate-Limit Dependencies
# ---------------------------------------------------------------------------

async def require_api_auth(request: Request) -> None:
    """Enforce Bearer / X-API-Key authentication when API_AUTH_TOKEN(S) is configured."""
    settings = get_production_settings()
    if not settings.auth_required:
        return
    token = extract_auth_token(request)
    if not verify_token(token, settings.api_auth_tokens):
        raise HTTPException(
            status_code=401,
            detail="Invalid or missing API authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        )


async def require_provider_switch_auth(request: Request) -> None:
    """Protect POST /api/provider against unauthorized global provider hijacking."""
    settings = get_production_settings()
    if not settings.allow_provider_switch:
        raise HTTPException(
            status_code=403,
            detail="Runtime provider switching is disabled in this environment.",
        )
    if settings.admin_api_tokens:
        token = extract_auth_token(request)
        if not verify_token(token, settings.admin_api_tokens):
            raise HTTPException(
                status_code=401,
                detail="Admin API token required to switch providers.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        return
    await require_api_auth(request)


async def _apply_rate_limit(
    request: Request,
    response: Response,
    bucket: str,
    limit: int,
) -> None:
    settings = get_production_settings()
    if not settings.rate_limit_enabled:
        return
    client_ip = get_client_ip(request, trust_proxy=settings.trust_proxy_headers)
    result = await RATE_LIMITER.check(bucket, client_ip, limit)
    headers = {
        "X-RateLimit-Limit": str(result.limit),
        "X-RateLimit-Remaining": str(result.remaining),
        "X-RateLimit-Reset": str(result.reset_after_seconds),
    }
    if not result.allowed:
        headers["Retry-After"] = str(result.reset_after_seconds)
        raise HTTPException(
            status_code=429,
            detail=f"Rate limit exceeded. Please retry in {result.reset_after_seconds}s.",
            headers=headers,
        )
    for k, v in headers.items():
        response.headers[k] = v
    request.state.rate_limit_headers = headers


async def rate_limit_debate(request: Request, response: Response) -> None:
    settings = get_production_settings()
    await _apply_rate_limit(request, response, "debate", settings.rate_limit_debate_per_minute)


async def rate_limit_general(request: Request, response: Response) -> None:
    settings = get_production_settings()
    await _apply_rate_limit(request, response, "general", settings.rate_limit_general_per_minute)


# ---------------------------------------------------------------------------
# Request / Response Models & Validation
# ---------------------------------------------------------------------------

class DebateRequest(BaseModel):
    """Request body for starting a new debate stream."""

    topic: str = Field(..., min_length=1, max_length=500, description="The debate motion/topic.")
    rounds: int = Field(default=2, ge=1, le=5, description="Number of debate rounds (1-5).")
    web_search: bool = Field(default=True, description="Whether debaters fetch real web sources per turn.")
    max_sources: int = Field(default=3, ge=1, le=5, description="Max web sources per turn (1-5).")

    @field_validator("topic")
    @classmethod
    def topic_must_not_be_blank(cls, value: str) -> str:
        return _clean_topic_text(value)


class RetryJudgeRequest(BaseModel):
    """Fallback request body when retrying Judge evaluation without an active in-memory DebateRun."""

    topic: str = Field(..., min_length=1, max_length=500)
    rounds: int = Field(default=3, ge=1, le=5)
    messages: list[dict[str, Any]] = Field(..., min_length=1, max_length=20)
    web_search: bool = Field(default=True)
    max_sources: int = Field(default=3, ge=1, le=5)
    topic_brief: dict[str, Any] | None = Field(default=None)

    @field_validator("topic")
    @classmethod
    def topic_must_not_be_blank(cls, value: str) -> str:
        return _clean_topic_text(value)


class ProviderSwitchRequest(BaseModel):
    """Request body for switching the active LLM provider and optional model at runtime."""

    provider: Literal["ollama", "nvidia", "openrouter", "glm"]
    model: str | None = Field(default=None, max_length=200)

    @field_validator("model")
    @classmethod
    def validate_model_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
            raise ValueError("Model name must not contain control characters.")
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Model name cannot be blank when provided.")
        return cleaned


def _sanitize_retry_messages(raw_messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Validate and bound transcript messages supplied to stateless Judge retry."""
    sanitized: list[dict[str, Any]] = []
    for idx, msg in enumerate(raw_messages):
        if not isinstance(msg, dict):
            continue
        agent = str(msg.get("agent") or "").strip().lower()
        if agent not in ("affirmative", "negative"):
            continue
        content = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", str(msg.get("content") or "")).strip()
        if not content:
            continue
        if len(content) > 20000:
            content = content[:20000]
        try:
            round_num = max(1, min(5, int(msg.get("round") or 1)))
        except (TypeError, ValueError):
            round_num = 1

        clean_sources: list[dict[str, str]] = []
        raw_sources = msg.get("sources")
        if isinstance(raw_sources, list):
            for src in raw_sources[:10]:
                if not isinstance(src, dict):
                    continue
                url = str(src.get("url") or "").strip()
                if not url.startswith("https://"):
                    continue
                clean_sources.append(
                    {
                        "title": str(src.get("title") or url)[:300],
                        "url": url[:1000],
                        "snippet": str(src.get("snippet") or "")[:1000],
                    }
                )

        sanitized.append(
            {
                "id": str(msg.get("id") or f"retry-{idx}")[:128],
                "agent": agent,
                "agent_name": str(
                    msg.get("agent_name")
                    or ("Affirmative (Pro)" if agent == "affirmative" else "Negative (Con)")
                )[:80],
                "role": str(
                    msg.get("role")
                    or ("Argues in favour" if agent == "affirmative" else "Argues against")
                )[:120],
                "round": round_num,
                "content": content,
                "sources": clean_sources,
                "timestamp": str(msg.get("timestamp") or _now_iso())[:64],
            }
        )

    if not sanitized:
        raise HTTPException(
            status_code=422,
            detail="At least one valid affirmative or negative message is required.",
        )
    return sanitized


def format_sse(event: str, data: dict[str, Any]) -> str:
    """Format a Server-Sent Event frame (`event:` + `data:` + blank line)."""
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def _ollama_headers(config: LLMConfig) -> dict[str, str]:
    if not is_placeholder_key(config.ollama_api_key):
        return {"Authorization": f"Bearer {config.ollama_api_key}"}
    return {}


# ---------------------------------------------------------------------------
# Discovery, Health, & Provider Endpoints
# ---------------------------------------------------------------------------

@app.get("/")
async def root_info() -> dict[str, Any]:
    """Service root endpoint for quick deployment verification."""
    settings = get_production_settings()
    return {
        "service": "Cheirap – Multi-Agent Debate Arena API",
        "version": app.version,
        "status": "ok",
        "environment": settings.environment,
        "health": "/api/health",
        "ready": "/api/ready",
        "docs": "/docs" if _docs_enabled else None,
    }


@app.get("/api/models", dependencies=[Depends(require_api_auth), Depends(rate_limit_general)])
async def list_available_models() -> dict[str, dict[str, list[str]]]:
    """Return selectable model options per provider (discovering pulled Ollama tags when reachable)."""
    config = get_llm_config()
    ollama_models: list[str] = []
    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            resp = await client.get(
                f"{config.ollama_base_url.rstrip('/')}/api/tags",
                headers=_ollama_headers(config),
            )
            if resp.status_code == 200:
                ollama_models = [
                    str(m.get("name"))
                    for m in resp.json().get("models", [])
                    if isinstance(m, dict) and m.get("name")
                ]
    except Exception:  # noqa: BLE001
        ollama_models = []

    if config.ollama_model and config.ollama_model not in ollama_models:
        ollama_models.insert(0, config.ollama_model)

    def _dedupe(items: list[str]) -> list[str]:
        seen: set[str] = set()
        out: list[str] = []
        for item in items:
            if item and item not in seen:
                seen.add(item)
                out.append(item)
        return out

    free_openrouter_models = [
        "meta-llama/llama-3.3-70b-instruct:free",
        "google/gemma-3-27b-it:free",
        "qwen/qwen3-32b:free",
        "mistralai/mistral-small-3.1-24b-instruct:free",
    ]
    if config.openrouter_model.endswith(":free") or config.openrouter_model == "openrouter/free":
        free_openrouter_models.insert(0, config.openrouter_model)

    free_glm_models = [
        "glm-4.5-flash",
        "glm-4.7-flash",
    ]
    if "flash" in config.glm_model.lower():
        free_glm_models.insert(0, config.glm_model)

    return {
        "models": {
            "ollama": _dedupe(ollama_models),
            "nvidia": _dedupe([
                "nvidia/nemotron-3-ultra-550b-a55b",
            ]),
            "openrouter": _dedupe(free_openrouter_models),
            "glm": _dedupe(free_glm_models),
        }
    }


@app.post(
    "/api/provider",
    dependencies=[Depends(require_provider_switch_auth), Depends(rate_limit_general)],
)
async def switch_provider(req: ProviderSwitchRequest) -> dict[str, Any]:
    """Switch between Ollama, NVIDIA NIM, OpenRouter, and GLM when no debate session is active."""
    active_run = next((r for r in DEBATE_RUNS.values() if r.status == "running"), None)
    if active_run is not None or _ACTIVE_DIRECT_STREAMS > 0:
        raise HTTPException(
            status_code=409,
            detail="Cannot switch provider/model while a debate session is active.",
        )

    try:
        set_active_provider(req.provider, model=req.model)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return await health_check()


@app.get("/api/health")
@app.get("/health")
async def health_check() -> dict[str, Any]:
    """Check active LLM provider readiness and return safe runtime health telemetry."""
    settings = get_production_settings()
    active_run = next((r for r in DEBATE_RUNS.values() if r.status == "running"), None)
    session_locked = active_run is not None or _ACTIVE_DIRECT_STREAMS > 0
    config = active_run.llm_config if active_run is not None else get_llm_config()
    ollama_connected = False
    error: str | None = None

    base_meta: dict[str, Any] = {
        "environment": settings.environment,
        "uptime_seconds": round(time.monotonic() - _APP_START_TIME, 1),
        "active_debates": _active_debate_count(),
        "max_concurrent_debates": settings.max_concurrent_debates,
        "auth_required": settings.auth_required,
        "provider_switch_enabled": settings.allow_provider_switch,
    }

    cloud_providers = {
        "nvidia": (config.nvidia_model, config.nvidia_api_key, "NVIDIA_API_KEY"),
        "openrouter": (config.openrouter_model, config.openrouter_api_key, "OPENROUTER_API_KEY"),
        "glm": (config.glm_model, config.glm_api_key, "GLM_API_KEY"),
    }
    if config.provider in cloud_providers:
        model_name, api_key, env_var = cloud_providers[config.provider]
        configured = not is_placeholder_key(api_key)
        err_msg = None
        if not configured:
            err_msg = (
                f"{env_var} is missing in .env"
                if not api_key
                else f"{env_var} is still a placeholder in .env"
            )
        return {
            **base_meta,
            "status": "ok" if configured else "error",
            "provider": config.provider,
            "model": model_name,
            "ollama_url": config.ollama_base_url,
            "ollama_connected": configured,
            "session_locked": session_locked,
            "error": err_msg,
        }

    if config.provider != "ollama":
        return {
            **base_meta,
            "status": "error",
            "provider": config.provider,
            "model": config.ollama_model,
            "ollama_url": config.ollama_base_url,
            "ollama_connected": False,
            "session_locked": session_locked,
            "error": f"Active provider is '{config.provider}', not 'ollama'.",
        }

    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(
                f"{config.ollama_base_url.rstrip('/')}/api/tags",
                headers=_ollama_headers(config),
            )
            resp.raise_for_status()
            payload = resp.json()

        available_models = [
            m.get("name", "") for m in payload.get("models", []) if isinstance(m, dict)
        ]
        if config.ollama_model in available_models:
            ollama_connected = True
        else:
            error = (
                f"Ollama is running, but model '{config.ollama_model}' was not found. "
                f"Run: ollama pull {config.ollama_model}"
            )
    except httpx.ConnectError:
        error = f"Cannot connect to Ollama at {config.ollama_base_url}. Is Ollama running?"
    except httpx.TimeoutException:
        error = f"Timed out connecting to Ollama at {config.ollama_base_url}."
    except Exception as exc:  # noqa: BLE001
        error = redact_secrets(f"Ollama health check failed: {exc}")

    return {
        **base_meta,
        "status": "ok",
        "provider": "ollama",
        "model": config.ollama_model,
        "ollama_url": config.ollama_base_url,
        "ollama_connected": ollama_connected,
        "session_locked": session_locked,
        "error": error,
    }


@app.get("/api/ready")
async def readiness_check() -> JSONResponse:
    """Strict readiness probe returning HTTP 503 if the active LLM provider is unreachable/unconfigured."""
    health = await health_check()
    ready = health.get("status") == "ok" and bool(health.get("ollama_connected"))
    return JSONResponse(status_code=200 if ready else 503, content=health)


# ---------------------------------------------------------------------------
# Debate Execution & Streaming
# ---------------------------------------------------------------------------

async def iter_debate_events(
    debate_req: DebateRequest,
    pinned_config: LLMConfig | None = None,
    run: DebateRun | None = None,
) -> AsyncGenerator[tuple[str, dict[str, Any]], None]:
    """Run the LangGraph debate workflow and yield `(event, data)` tuples as each agent finishes."""
    session_config = pinned_config or get_llm_config()
    initial_state: DebateState = {
        "topic": debate_req.topic,
        "max_rounds": debate_req.rounds,
        "current_round": 1,
        "web_search": debate_req.web_search,
        "max_sources": debate_req.max_sources,
        "messages": [],
        "next_speaker": "affirmative",
        "verdict": None,
        "topic_brief": None,
        "llm_config": session_config,
        "evidence_registry": EvidenceRegistry(),
        "research_planner": ResearchPlanner(),
        "research_status": initial_research_status(),
    }
    if run is not None:
        run.debate_state = dict(initial_state)

    yield ("status", {"agent": "affirmative", "status": "thinking", "round": 1})

    try:
        async for chunk in debate_graph.astream(initial_state, stream_mode="updates"):
            for node_name, update in chunk.items():
                if run is not None and run.debate_state is not None and isinstance(update, dict):
                    run.debate_state.update(update)
                if node_name == "topic_analyst":
                    brief = update.get("topic_brief")
                    if brief:
                        yield ("topic_brief", dict(brief))

                elif node_name == "affirmative":
                    if debate_req.web_search and update.get("research_status"):
                        yield ("research_status", dict(update["research_status"]))
                    msg = update["messages"][-1]
                    yield ("status", {"agent": "affirmative", "status": "idle", "round": msg["round"]})
                    yield ("message", dict(msg))
                    yield ("status", {"agent": "negative", "status": "thinking", "round": msg["round"]})

                elif node_name == "negative":
                    if debate_req.web_search and update.get("research_status"):
                        yield ("research_status", dict(update["research_status"]))
                    msg = update["messages"][-1]
                    yield ("status", {"agent": "negative", "status": "idle", "round": msg["round"]})
                    yield ("message", dict(msg))

                    if update.get("next_speaker") == "affirmative":
                        yield (
                            "status",
                            {
                                "agent": "affirmative",
                                "status": "thinking",
                                "round": update["current_round"],
                            },
                        )
                    else:
                        yield (
                            "status",
                            {
                                "agent": "judge",
                                "status": "thinking",
                                "round": update["current_round"],
                            },
                        )

                elif node_name == "judge":
                    if debate_req.web_search and update.get("research_status"):
                        yield ("research_status", dict(update["research_status"]))
                    yield (
                        "status",
                        {
                            "agent": "judge",
                            "status": "idle",
                            "round": initial_state["max_rounds"],
                        },
                    )
                    if update.get("verdict"):
                        yield ("verdict", dict(update["verdict"]))

        yield ("done", {"status": "completed"})

    except asyncio.CancelledError:
        raise
    except (httpx.ConnectError, ConnectionError) as exc:
        yield ("error", {"message": redact_secrets(f"Failed to connect to LLM provider: {exc}")})
    except (httpx.TimeoutException, TimeoutError):
        yield ("error", {"message": "LLM request timed out. Please try again."})
    except TopicAnalysisError as exc:
        yield ("error", {"message": redact_secrets(f"Topic analysis failed: {exc}")})
    except JudgeEvaluationError as exc:
        yield ("error", {"message": redact_secrets(f"Judge evaluation failed: {exc}")})
    except Exception as exc:  # noqa: BLE001
        yield ("error", {"message": redact_secrets(f"Debate error: {exc}")})


async def debate_event_stream(
    request: Request,
    debate_req: DebateRequest,
) -> AsyncGenerator[str, None]:
    """Stream SSE frames directly for `POST /api/debate/stream` with keepalives & timeout."""
    global _ACTIVE_DIRECT_STREAMS
    settings = get_production_settings()
    queue: asyncio.Queue[tuple[str, dict[str, Any]] | None] = asyncio.Queue()
    _ACTIVE_DIRECT_STREAMS += 1

    async def _produce() -> None:
        try:
            async with asyncio.timeout(settings.debate_timeout_seconds):
                async for event_name, data in iter_debate_events(debate_req):
                    await queue.put((event_name, data))
        except asyncio.CancelledError:
            raise
        except TimeoutError:
            await queue.put(
                ("error", {"message": f"Debate timed out after {settings.debate_timeout_seconds} seconds."})
            )
        finally:
            await queue.put(None)

    producer = asyncio.create_task(_produce())
    try:
        while True:
            if await request.is_disconnected():
                break
            try:
                item = await asyncio.wait_for(queue.get(), timeout=settings.sse_keepalive_seconds)
            except asyncio.TimeoutError:
                if await request.is_disconnected():
                    break
                yield ": keepalive\n\n"
                continue

            if item is None:
                break
            event_name, data = item
            yield format_sse(event_name, data)
    except asyncio.CancelledError:
        return
    finally:
        if not producer.done():
            producer.cancel()
        await asyncio.gather(producer, return_exceptions=True)
        _ACTIVE_DIRECT_STREAMS = max(0, _ACTIVE_DIRECT_STREAMS - 1)


async def _record_run_event(
    run: DebateRun,
    event_name: str,
    data: dict[str, Any],
    new_status: Literal["running", "completed", "stopped", "error"] | None = None,
) -> None:
    async with run.condition:
        run.events.append((event_name, data))
        run.updated_at = time.monotonic()
        if new_status is not None:
            run.status = new_status
        run.condition.notify_all()


async def _run_debate_background(run: DebateRun, debate_req: DebateRequest) -> None:
    """Execute the LangGraph debate in the background and append events to `run.events`."""
    settings = get_production_settings()
    try:
        async with asyncio.timeout(settings.debate_timeout_seconds):
            async for event_name, data in iter_debate_events(
                debate_req, pinned_config=run.llm_config, run=run
            ):
                new_status: Literal["running", "completed", "stopped", "error"] | None = None
                if event_name == "done":
                    new_status = "completed"
                elif event_name == "error":
                    new_status = "error"
                await _record_run_event(run, event_name, data, new_status=new_status)
    except asyncio.CancelledError:
        async with run.condition:
            if run.status == "running":
                run.status = "stopped"
                run.updated_at = time.monotonic()
                run.events.append(("done", {"status": "stopped"}))
            run.condition.notify_all()
    except TimeoutError:
        await _record_run_event(
            run,
            "error",
            {"message": f"Debate timed out after {settings.debate_timeout_seconds} seconds."},
            new_status="error",
        )


async def _run_judge_only_background(run: DebateRun) -> None:
    """Re-run only `judge_node` on an existing debate transcript without repeating debate rounds."""
    settings = get_production_settings()
    state = dict(run.debate_state or {})
    max_rounds = int(state.get("max_rounds") or 1)
    web_search = bool(state.get("web_search", True))

    try:
        async with asyncio.timeout(settings.debate_timeout_seconds):
            await _record_run_event(
                run, "status", {"agent": "judge", "status": "thinking", "round": max_rounds}
            )
            update = await judge_node(state)  # type: ignore[arg-type]
            if run.debate_state is not None:
                run.debate_state.update(update)
            if web_search and update.get("research_status"):
                await _record_run_event(run, "research_status", dict(update["research_status"]))
            await _record_run_event(
                run, "status", {"agent": "judge", "status": "idle", "round": max_rounds}
            )
            if update.get("verdict"):
                await _record_run_event(run, "verdict", dict(update["verdict"]))
            await _record_run_event(run, "done", {"status": "completed"}, new_status="completed")
    except asyncio.CancelledError:
        async with run.condition:
            if run.status == "running":
                run.status = "stopped"
                run.updated_at = time.monotonic()
                run.events.append(("done", {"status": "stopped"}))
            run.condition.notify_all()
    except (httpx.ConnectError, ConnectionError) as exc:
        await _record_run_event(run, "status", {"agent": "judge", "status": "idle", "round": max_rounds})
        await _record_run_event(
            run,
            "error",
            {"message": redact_secrets(f"Failed to connect to LLM provider: {exc}")},
            new_status="error",
        )
    except (httpx.TimeoutException, TimeoutError):
        await _record_run_event(run, "status", {"agent": "judge", "status": "idle", "round": max_rounds})
        await _record_run_event(
            run,
            "error",
            {"message": "LLM request timed out. Please try again."},
            new_status="error",
        )
    except JudgeEvaluationError as exc:
        await _record_run_event(run, "status", {"agent": "judge", "status": "idle", "round": max_rounds})
        await _record_run_event(
            run,
            "error",
            {"message": redact_secrets(f"Judge evaluation failed: {exc}")},
            new_status="error",
        )
    except Exception as exc:  # noqa: BLE001
        await _record_run_event(run, "status", {"agent": "judge", "status": "idle", "round": max_rounds})
        await _record_run_event(
            run,
            "error",
            {"message": redact_secrets(f"Debate error: {exc}")},
            new_status="error",
        )


@app.post(
    "/api/debate/retry-judge/{debate_id}",
    dependencies=[Depends(require_api_auth), Depends(rate_limit_debate)],
)
async def retry_judge_for_session(
    debate_id: str = Path(..., min_length=1, max_length=128),
) -> dict[str, Any]:
    """Retry only the Judge evaluation on an existing debate session whose rounds already finished."""
    run = DEBATE_RUNS.get(debate_id)
    if run is None or not run.debate_state or not run.debate_state.get("messages"):
        raise HTTPException(
            status_code=404,
            detail=f"Debate session '{debate_id}' has no transcript to evaluate.",
        )
    if run.status == "running":
        raise HTTPException(status_code=409, detail="Debate session is already running.")

    _ensure_debate_capacity()

    async with run.condition:
        while run.events and run.events[-1][0] in ("error", "done"):
            run.events.pop()
        resume_after = len(run.events)
        run.status = "running"
        run.updated_at = time.monotonic()
        run.condition.notify_all()

    run.task = asyncio.create_task(_run_judge_only_background(run))
    return {"debate_id": debate_id, "after": resume_after}


@app.post(
    "/api/debate/retry-judge",
    dependencies=[Depends(require_api_auth), Depends(rate_limit_debate)],
)
async def retry_judge_from_transcript(req: RetryJudgeRequest) -> dict[str, Any]:
    """Stateless fallback to retry Judge evaluation when the previous session is no longer in memory."""
    _ensure_debate_capacity()
    clean_messages = _sanitize_retry_messages(req.messages)

    debate_id = str(uuid.uuid4())
    session_config = get_llm_config()
    registry = EvidenceRegistry()
    now_iso = _now_iso()
    for msg in clean_messages:
        for src in msg.get("sources") or []:
            if isinstance(src, dict) and src.get("url"):
                url = str(src["url"])
                canon = canonicalize_url(url)
                if not canon:
                    continue
                item: EvidenceItem = {
                    "title": str(src.get("title") or url),
                    "url": url,
                    "canonical_url": canon,
                    "publisher": _extract_host(url) or "web",
                    "published_date": None,
                    "retrieved_at": now_iso,
                    "extracted_content": "",
                    "relevant_passage": str(src.get("snippet") or ""),
                    "snippet": str(src.get("snippet") or ""),
                    "search_provider": "duckduckgo",
                    "extraction_status": "skipped",
                    "verification_status": "unverified",
                }
                registry.add_or_get(item)

    state: DebateState = {
        "topic": req.topic.strip(),
        "max_rounds": req.rounds,
        "current_round": req.rounds,
        "web_search": req.web_search,
        "max_sources": req.max_sources,
        "messages": clean_messages,  # type: ignore[typeddict-item]
        "next_speaker": "judge",
        "verdict": None,
        "topic_brief": req.topic_brief,  # type: ignore[typeddict-item]
        "llm_config": session_config,
        "evidence_registry": registry,
        "research_planner": ResearchPlanner(),
        "research_status": initial_research_status(),
    }
    run = DebateRun(debate_id=debate_id, llm_config=session_config, debate_state=dict(state))
    DEBATE_RUNS[debate_id] = run
    run.task = asyncio.create_task(_run_judge_only_background(run))
    return {"debate_id": debate_id, "after": 0}


@app.post(
    "/api/debate/start",
    dependencies=[Depends(require_api_auth), Depends(rate_limit_debate)],
)
async def start_debate_session(debate_req: DebateRequest) -> dict[str, str]:
    """Start a debate in the background so it survives browser refreshes, returning `{debate_id}`."""
    _ensure_debate_capacity()
    debate_id = str(uuid.uuid4())
    run = DebateRun(debate_id=debate_id)
    DEBATE_RUNS[debate_id] = run
    run.task = asyncio.create_task(_run_debate_background(run, debate_req))
    return {"debate_id": debate_id}


@app.get(
    "/api/debate/status/{debate_id}",
    dependencies=[Depends(require_api_auth), Depends(rate_limit_general)],
)
async def get_debate_status(
    debate_id: str = Path(..., min_length=1, max_length=128),
) -> dict[str, Any]:
    """Return non-streaming metadata for an active or recently finished debate session."""
    run = DEBATE_RUNS.get(debate_id)
    if run is None:
        raise HTTPException(status_code=404, detail=f"Debate session '{debate_id}' not found.")

    state = run.debate_state or {}
    return {
        "debate_id": run.debate_id,
        "status": run.status,
        "event_count": len(run.events),
        "current_round": int(state.get("current_round") or 0),
        "max_rounds": int(state.get("max_rounds") or 0),
        "message_count": len(state.get("messages") or []),
        "has_verdict": state.get("verdict") is not None,
        "provider": run.llm_config.provider,
        "created_at": run.created_at_iso,
    }


@app.get(
    "/api/debate/events/{debate_id}",
    dependencies=[Depends(require_api_auth), Depends(rate_limit_general)],
)
async def stream_debate_session_events(
    request: Request,
    debate_id: str = Path(..., min_length=1, max_length=128),
    after: int = Query(default=0, ge=0, description="Replay events starting after this 0-based index."),
) -> StreamingResponse:
    """Replay past SSE events for `debate_id` and stream new ones live with proxy keepalives."""
    run = DEBATE_RUNS.get(debate_id)
    if run is None:
        raise HTTPException(status_code=404, detail=f"Debate session '{debate_id}' not found.")

    settings = get_production_settings()

    async def session_event_generator() -> AsyncGenerator[str, None]:
        idx = after
        last_emit = time.monotonic()
        while True:
            if await request.is_disconnected():
                break

            async with run.condition:
                if idx >= len(run.events) and run.status == "running":
                    try:
                        await asyncio.wait_for(run.condition.wait(), timeout=1.0)
                    except asyncio.TimeoutError:
                        if time.monotonic() - last_emit >= settings.sse_keepalive_seconds:
                            last_emit = time.monotonic()
                            yield ": keepalive\n\n"
                        continue

                batch = run.events[idx:]
                current_status = run.status

            terminal_seen = False
            for event_name, data in batch:
                yield format_sse(event_name, data)
                last_emit = time.monotonic()
                idx += 1
                if event_name in ("done", "error"):
                    terminal_seen = True

            if terminal_seen or (idx >= len(run.events) and current_status != "running"):
                break

    return StreamingResponse(
        session_event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
            **getattr(request.state, "rate_limit_headers", {}),
        },
    )


@app.post(
    "/api/debate/stop/{debate_id}",
    dependencies=[Depends(require_api_auth), Depends(rate_limit_general)],
)
async def stop_debate_session(
    debate_id: str = Path(..., min_length=1, max_length=128),
) -> dict[str, str]:
    """Stop an active background debate session and notify any connected SSE listeners."""
    run = DEBATE_RUNS.get(debate_id)
    if run is None:
        raise HTTPException(status_code=404, detail=f"Debate session '{debate_id}' not found.")

    async with run.condition:
        if run.status == "running":
            run.status = "stopped"
            run.updated_at = time.monotonic()
            run.events.append(("done", {"status": "stopped"}))
        run.condition.notify_all()

    if run.task is not None and not run.task.done():
        run.task.cancel()

    return {"status": "stopped"}


@app.post(
    "/api/debate/stream",
    dependencies=[Depends(require_api_auth), Depends(rate_limit_debate)],
)
async def stream_debate(request: Request, debate_req: DebateRequest) -> StreamingResponse:
    """Start a debate on `topic` for `rounds` rounds and stream SSE updates."""
    _ensure_debate_capacity()
    return StreamingResponse(
        debate_event_stream(request, debate_req),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
            **getattr(request.state, "rate_limit_headers", {}),
        },
    )
