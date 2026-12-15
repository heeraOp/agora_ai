"""Production security, CORS, rate limiting, and secret-redaction helpers."""

from __future__ import annotations

import asyncio
import os
import re
import secrets
import time
from collections import deque
from dataclasses import dataclass
from typing import Iterable

from fastapi import Request

DEFAULT_LOCALHOST_ORIGINS: tuple[str, ...] = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
)
DEFAULT_LOCALHOST_REGEX = r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$"

_SECRET_ENV_VARS: tuple[str, ...] = (
    "NVIDIA_API_KEY",
    "OPENROUTER_API_KEY",
    "GLM_API_KEY",
    "TAVILY_API_KEY",
    "FIRECRAWL_API_KEY",
    "OLLAMA_API_KEY",
    "API_AUTH_TOKEN",
    "API_AUTH_TOKENS",
    "ADMIN_API_TOKEN",
)

_SECRET_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\b(Bearer\s+)[A-Za-z0-9._\-]{8,}", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"\b(?:nvapi|tvly|fc|sk-or-v1|sk-or|sk)-[A-Za-z0-9._\-]{8,}"), "[REDACTED]"),
    (re.compile(r"([?&](?:api_key|token|key)=)[^&\s]+", re.IGNORECASE), r"\1[REDACTED]"),
)

_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._\-]{1,64}$")


def _parse_bool(raw: str | None, default: bool) -> bool:
    if raw is None or not raw.strip():
        return default
    cleaned = raw.strip().lower()
    if cleaned in ("1", "true", "yes", "on"):
        return True
    if cleaned in ("0", "false", "no", "off"):
        return False
    return default


def _parse_int(raw: str | None, default: int, low: int, high: int) -> int:
    if raw is None or not raw.strip():
        return default
    try:
        value = int(raw.strip())
    except ValueError:
        return default
    return max(low, min(high, value))


def _parse_float(raw: str | None, default: float, low: float, high: float) -> float:
    if raw is None or not raw.strip():
        return default
    try:
        value = float(raw.strip())
    except ValueError:
        return default
    return max(low, min(high, value))


def _split_csv(raw: str | None) -> tuple[str, ...]:
    if not raw:
        return ()
    items: list[str] = []
    seen: set[str] = set()
    for part in raw.split(","):
        cleaned = part.strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            items.append(cleaned)
    return tuple(items)


def _normalize_origin(origin: str) -> str:
    cleaned = origin.strip().rstrip("/")
    return "*" if cleaned == "*" else cleaned


@dataclass(frozen=True)
class CorsConfig:
    """Resolved CORS settings safe for both local development and Render production."""

    allow_origins: list[str]
    allow_origin_regex: str | None
    allow_credentials: bool


def resolve_cors_config() -> CorsConfig:
    """Build CORS origins and regex from environment variables without breaking credentials."""
    env = os.getenv("ENVIRONMENT", "development").strip().lower()
    raw_origins: list[str] = []
    for item in _split_csv(os.getenv("CORS_ORIGINS")):
        norm = _normalize_origin(item)
        if norm and norm not in raw_origins:
            raw_origins.append(norm)

    frontend_url = _normalize_origin(os.getenv("FRONTEND_URL", ""))
    if frontend_url and frontend_url not in raw_origins:
        raw_origins.append(frontend_url)

    # In production with explicit CORS origins configured, disable localhost wildcard unless opted in.
    default_allow_localhost = not (env == "production" and bool(raw_origins))
    allow_localhost = _parse_bool(os.getenv("CORS_ALLOW_LOCALHOST"), default_allow_localhost)
    if allow_localhost:
        for local_origin in DEFAULT_LOCALHOST_ORIGINS:
            if local_origin not in raw_origins:
                raw_origins.append(local_origin)

    custom_regex = os.getenv("CORS_ORIGIN_REGEX", "").strip() or None
    if custom_regex:
        origin_regex: str | None = custom_regex
    elif allow_localhost:
        origin_regex = DEFAULT_LOCALHOST_REGEX
    else:
        origin_regex = None

    # Browsers forbid `Access-Control-Allow-Credentials: true` with wildcard `*`.
    has_wildcard = "*" in raw_origins
    allow_credentials = not has_wildcard
    if has_wildcard:
        raw_origins = ["*"]
        origin_regex = None

    return CorsConfig(
        allow_origins=raw_origins,
        allow_origin_regex=origin_regex,
        allow_credentials=allow_credentials,
    )


@dataclass(frozen=True)
class ProductionSettings:
    """Runtime production, security, rate-limit, and capacity settings."""

    environment: str
    api_auth_tokens: tuple[str, ...]
    admin_api_tokens: tuple[str, ...]
    allow_provider_switch: bool
    enable_docs: bool
    trust_proxy_headers: bool
    rate_limit_enabled: bool
    rate_limit_debate_per_minute: int
    rate_limit_general_per_minute: int
    max_concurrent_debates: int
    max_stored_debate_runs: int
    debate_run_ttl_seconds: int
    debate_timeout_seconds: int
    max_request_body_bytes: int
    sse_keepalive_seconds: float

    @property
    def auth_required(self) -> bool:
        return bool(self.api_auth_tokens)


def get_production_settings() -> ProductionSettings:
    """Read production security and capacity settings from environment variables."""
    environment = os.getenv("ENVIRONMENT", "development").strip().lower() or "development"
    auth_tokens = _split_csv(os.getenv("API_AUTH_TOKENS") or os.getenv("API_AUTH_TOKEN"))
    admin_tokens = _split_csv(os.getenv("ADMIN_API_TOKEN"))

    return ProductionSettings(
        environment=environment,
        api_auth_tokens=auth_tokens,
        admin_api_tokens=admin_tokens,
        allow_provider_switch=_parse_bool(os.getenv("ALLOW_PROVIDER_SWITCH"), True),
        enable_docs=_parse_bool(os.getenv("ENABLE_DOCS"), True),
        trust_proxy_headers=_parse_bool(os.getenv("TRUST_PROXY_HEADERS"), True),
        rate_limit_enabled=_parse_bool(os.getenv("RATE_LIMIT_ENABLED"), True),
        rate_limit_debate_per_minute=_parse_int(os.getenv("RATE_LIMIT_DEBATE_PER_MINUTE"), 10, 1, 1000),
        rate_limit_general_per_minute=_parse_int(os.getenv("RATE_LIMIT_GENERAL_PER_MINUTE"), 120, 1, 10000),
        max_concurrent_debates=_parse_int(os.getenv("MAX_CONCURRENT_DEBATES"), 5, 1, 100),
        max_stored_debate_runs=_parse_int(os.getenv("MAX_STORED_DEBATE_RUNS"), 100, 10, 10000),
        debate_run_ttl_seconds=_parse_int(os.getenv("DEBATE_RUN_TTL_SECONDS"), 3600, 60, 86400),
        debate_timeout_seconds=_parse_int(os.getenv("DEBATE_TIMEOUT_SECONDS"), 600, 30, 3600),
        max_request_body_bytes=_parse_int(os.getenv("MAX_REQUEST_BODY_BYTES"), 262144, 4096, 5242880),
        sse_keepalive_seconds=_parse_float(os.getenv("SSE_KEEPALIVE_SECONDS"), 15.0, 1.0, 60.0),
    )


def get_client_ip(request: Request, trust_proxy: bool = True) -> str:
    """Extract the caller's IP address, respecting reverse-proxy forwarding headers when trusted."""
    if trust_proxy:
        xff = request.headers.get("x-forwarded-for", "").strip()
        if xff:
            first_ip = xff.split(",")[0].strip()
            if first_ip:
                return first_ip[:64]
        x_real_ip = request.headers.get("x-real-ip", "").strip()
        if x_real_ip:
            return x_real_ip[:64]
    if request.client and request.client.host:
        return request.client.host[:64]
    return "unknown"


def extract_auth_token(request: Request) -> str | None:
    """Extract a Bearer or X-API-Key token from HTTP request headers."""
    auth_header = request.headers.get("authorization", "").strip()
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
        if token:
            return token
    api_key = request.headers.get("x-api-key", "").strip()
    return api_key or None


def verify_token(candidate: str | None, valid_tokens: Iterable[str]) -> bool:
    """Constant-time check whether `candidate` matches any configured valid token."""
    if not candidate:
        return False
    matched = False
    for expected in valid_tokens:
        if expected and secrets.compare_digest(candidate, expected):
            matched = True
    return matched


def sanitize_request_id(raw: str | None) -> str | None:
    """Accept caller-supplied request IDs only when safe and bounded."""
    if not raw:
        return None
    cleaned = raw.strip()
    if _REQUEST_ID_RE.fullmatch(cleaned):
        return cleaned
    return None


def redact_secrets(text: str) -> str:
    """Mask configured API keys and common token formats before returning or logging errors."""
    if not text:
        return text
    masked = text
    for env_var in _SECRET_ENV_VARS:
        raw_val = os.getenv(env_var, "").strip()
        if not raw_val:
            continue
        for token in (raw_val.split(",") if env_var == "API_AUTH_TOKENS" else [raw_val]):
            secret = token.strip()
            if len(secret) >= 6 and secret in masked:
                masked = masked.replace(secret, "[REDACTED]")
    for pattern, replacement in _SECRET_PATTERNS:
        masked = pattern.sub(replacement, masked)
    return masked


@dataclass(frozen=True)
class RateLimitResult:
    """Outcome of a sliding-window rate limit check."""

    allowed: bool
    limit: int
    remaining: int
    reset_after_seconds: int


class SlidingWindowRateLimiter:
    """Bounded-memory per-IP sliding-window rate limiter for async FastAPI routes."""

    def __init__(self, window_seconds: float = 60.0, max_tracked_keys: int = 10000) -> None:
        self.window_seconds = window_seconds
        self.max_tracked_keys = max_tracked_keys
        self._buckets: dict[tuple[str, str], deque[float]] = {}
        self._lock = asyncio.Lock()

    def clear(self) -> None:
        """Reset all tracked buckets (used by tests)."""
        self._buckets.clear()

    async def check(self, bucket_name: str, client_ip: str, limit: int) -> RateLimitResult:
        """Record a hit if under `limit` within the sliding window, or reject with retry timing."""
        now = time.monotonic()
        cutoff = now - self.window_seconds
        key = (bucket_name, client_ip)

        async with self._lock:
            self._prune_if_needed(cutoff)
            timestamps = self._buckets.get(key)
            if timestamps is None:
                timestamps = deque()
                self._buckets[key] = timestamps

            while timestamps and timestamps[0] <= cutoff:
                timestamps.popleft()

            if len(timestamps) >= limit:
                oldest = timestamps[0]
                reset_after = max(1, int(oldest + self.window_seconds - now + 0.999))
                return RateLimitResult(
                    allowed=False,
                    limit=limit,
                    remaining=0,
                    reset_after_seconds=reset_after,
                )

            timestamps.append(now)
            remaining = max(0, limit - len(timestamps))
            reset_after = max(1, int(self.window_seconds))
            return RateLimitResult(
                allowed=True,
                limit=limit,
                remaining=remaining,
                reset_after_seconds=reset_after,
            )

    def _prune_if_needed(self, cutoff: float) -> None:
        if len(self._buckets) < self.max_tracked_keys:
            return
        stale_keys = [
            k for k, dq in self._buckets.items() if not dq or dq[-1] <= cutoff
        ]
        for k in stale_keys:
            self._buckets.pop(k, None)
        # If still at capacity under flood, evict oldest buckets FIFO.
        while len(self._buckets) >= self.max_tracked_keys:
            oldest_key = next(iter(self._buckets))
            self._buckets.pop(oldest_key, None)
