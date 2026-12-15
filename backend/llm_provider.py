"""LLM Provider Abstraction for the Multi-Agent AI Debate Arena.

This module provides a single factory function `get_llm()` that returns a
LangChain chat model. By isolating model creation here, the rest of the
application (LangGraph nodes, FastAPI routes) does not need to know which
LLM backend is being used.

Currently supported:
- `ollama` (default): Local Ollama server running `qwen3:4b-instruct-2507-q4_K_M`.

Prepared for future extension:
- `nvidia`: NVIDIA NIM API (via `langchain-nvidia-ai-endpoints`), gated behind
  `LLM_PROVIDER=nvidia` and `NVIDIA_API_KEY`.
"""

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_ollama import ChatOllama

# Load environment variables from backend/.env if present, and track mtime so
# editing backend/.env reloads updated API keys without needing a full restart.
_ENV_PATH = Path(__file__).resolve().parent / ".env"
load_dotenv(_ENV_PATH)
_LAST_ENV_MTIME: int | None = _ENV_PATH.stat().st_mtime_ns if _ENV_PATH.exists() else None

# Default connection settings used when environment variables are not set.
DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434"
DEFAULT_OLLAMA_MODEL = "qwen3:4b-instruct-2507-q4_K_M"
DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3-ultra-550b-a55b"
DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
DEFAULT_OPENROUTER_MODEL = "meta-llama/llama-3.3-70b-instruct:free"
DEFAULT_GLM_BASE_URL = "https://api.z.ai/api/paas/v4/"
DEFAULT_GLM_MODEL = "glm-4.5-flash"
# Reasoning models can spend well over a minute thinking before emitting JSON; the
# client's 60s default causes false timeouts, so allow a larger, env-tunable window.
DEFAULT_NVIDIA_TIMEOUT_SECONDS = 180.0
DEFAULT_CLOUD_TIMEOUT_SECONDS = 120.0

# Runtime overrides set via `POST /api/provider` (None falls back to env vars).
_ACTIVE_PROVIDER_OVERRIDE: str | None = None
_ACTIVE_MODEL_OVERRIDES: dict[str, str] = {}


# `@dataclass(frozen=True)` auto-generates `__init__` and `__repr__`, and `frozen=True` makes fields read-only after creation.
@dataclass(frozen=True)
class LLMConfig:
    """Resolved configuration for the active LLM provider."""

    provider: str           # Which AI backend to use ("ollama", "nvidia", "openrouter", or "glm")
    ollama_base_url: str    # Web address where the local Ollama server is listening
    ollama_model: str       # Exact model tag pulled in Ollama
    nvidia_api_key: str | None  # Optional API key for NVIDIA NIM (None if not set)
    nvidia_model: str       # Model name to use when NVIDIA provider is active
    openrouter_api_key: str | None = None
    openrouter_model: str = DEFAULT_OPENROUTER_MODEL
    openrouter_base_url: str = DEFAULT_OPENROUTER_BASE_URL
    glm_api_key: str | None = None
    glm_model: str = DEFAULT_GLM_MODEL
    glm_base_url: str = DEFAULT_GLM_BASE_URL
    ollama_api_key: str | None = None


def get_llm_config() -> LLMConfig:
    """Read LLM configuration from environment variables with sensible defaults."""
    global _LAST_ENV_MTIME
    if _ENV_PATH.exists():
        mtime = _ENV_PATH.stat().st_mtime_ns
        if _LAST_ENV_MTIME != mtime:
            load_dotenv(_ENV_PATH, override=True)
            _LAST_ENV_MTIME = mtime
    # Look up each environment variable, strip extra spaces, and fall back to defaults.
    raw_provider = _ACTIVE_PROVIDER_OVERRIDE or os.getenv("LLM_PROVIDER", "ollama")
    return LLMConfig(
        provider=raw_provider.strip().lower(),
        ollama_base_url=os.getenv("OLLAMA_BASE_URL", DEFAULT_OLLAMA_BASE_URL).strip(),
        ollama_model=_ACTIVE_MODEL_OVERRIDES.get("ollama") or os.getenv("OLLAMA_MODEL", DEFAULT_OLLAMA_MODEL).strip(),
        nvidia_api_key=os.getenv("NVIDIA_API_KEY", "").strip() or None,
        nvidia_model=_ACTIVE_MODEL_OVERRIDES.get("nvidia") or os.getenv("NVIDIA_MODEL", DEFAULT_NVIDIA_MODEL).strip(),
        openrouter_api_key=os.getenv("OPENROUTER_API_KEY", "").strip() or None,
        openrouter_model=_ACTIVE_MODEL_OVERRIDES.get("openrouter") or os.getenv("OPENROUTER_MODEL", DEFAULT_OPENROUTER_MODEL).strip(),
        openrouter_base_url=os.getenv("OPENROUTER_BASE_URL", DEFAULT_OPENROUTER_BASE_URL).strip(),
        glm_api_key=os.getenv("GLM_API_KEY", "").strip() or None,
        glm_model=_ACTIVE_MODEL_OVERRIDES.get("glm") or os.getenv("GLM_MODEL", DEFAULT_GLM_MODEL).strip(),
        glm_base_url=os.getenv("GLM_BASE_URL", DEFAULT_GLM_BASE_URL).strip(),
        ollama_api_key=os.getenv("OLLAMA_API_KEY", "").strip() or None,
    )


def is_placeholder_key(key: str | None) -> bool:
    """Return True if an API key is missing or an unedited placeholder template."""
    if not key:
        return True
    cleaned = key.strip()
    if not cleaned:
        return True
    upper = cleaned.upper()
    return (
        upper.startswith("YOUR_")
        or upper.startswith("REPLACE_")
        or upper in ("NVAPI-YOUR-KEY-HERE", "CHANGEME", "PLACEHOLDER")
    )


def _is_placeholder_nvidia_key(key: str | None) -> bool:
    """Backward-compatible alias for `is_placeholder_key`."""
    return is_placeholder_key(key)


def set_active_provider(provider: str, model: str | None = None) -> LLMConfig:
    """Switch the runtime LLM provider (and optionally its active model) when idle."""
    global _ACTIVE_PROVIDER_OVERRIDE
    normalized = (provider or "").strip().lower()
    if normalized not in ("ollama", "nvidia", "openrouter", "glm"):
        raise ValueError(
            f"Unsupported provider '{provider}'. Expected 'ollama', 'nvidia', 'openrouter', or 'glm'."
        )

    env_key_map = {
        "nvidia": "NVIDIA_API_KEY",
        "openrouter": "OPENROUTER_API_KEY",
        "glm": "GLM_API_KEY",
    }
    if normalized in env_key_map:
        env_var = env_key_map[normalized]
        api_key = os.getenv(env_var, "").strip() or None
        if is_placeholder_key(api_key):
            raise ValueError(
                f"{env_var} is missing or still set to a placeholder in .env."
            )

    _ACTIVE_PROVIDER_OVERRIDE = normalized
    if model is not None:
        if any(ord(ch) < 32 or ord(ch) == 127 for ch in model):
            raise ValueError("Model name must not contain control characters.")
        cleaned_model = model.strip()
        if cleaned_model:
            _ACTIVE_MODEL_OVERRIDES[normalized] = cleaned_model
    return get_llm_config()


def _timeout_seconds(env_var: str, default: float) -> float:
    """Resolve a provider transport timeout from env, tolerating unset or invalid values."""
    raw = os.getenv(env_var, "").strip()
    if not raw:
        return default
    try:
        value = float(raw)
    except ValueError:
        return default
    return value if value > 0 else default


def _nvidia_timeout_seconds() -> float:
    """Resolve the NVIDIA NIM transport timeout, tolerating unset or invalid env values."""
    return _timeout_seconds("NVIDIA_TIMEOUT_SECONDS", DEFAULT_NVIDIA_TIMEOUT_SECONDS)


# `-> BaseChatModel` is a Python type hint: this function returns any LangChain chat model (Ollama, NVIDIA, etc.).
def get_llm(
    temperature: float = 0.5,
    config: LLMConfig | None = None,
    max_tokens: int | None = None,
) -> BaseChatModel:
    """Return a configured LangChain chat model for the active (or pinned) provider.

    Args:
        temperature: Sampling temperature (higher = more creative, lower = more deterministic).
        config: Optional pre-snapshotted `LLMConfig` to pin a session's provider/model.
        max_tokens: Optional max output tokens (NVIDIA defaults to 4096 so reasoning never truncates JSON).

    Returns:
        A LangChain `BaseChatModel` instance ready for `.invoke()` or `.ainvoke()`.

    Raises:
        ValueError: If an unsupported provider is selected or `nvidia` is selected
            without `NVIDIA_API_KEY`.
    """
    # Use the pinned config if provided; otherwise read the current settings from env / .env.
    config = config or get_llm_config()

    # Option 1: Local or authenticated remote Ollama.
    if config.provider == "ollama":
        ollama_kwargs: dict[str, object] = {
            "model": config.ollama_model,
            "base_url": config.ollama_base_url,
            "temperature": temperature,
        }
        if not is_placeholder_key(config.ollama_api_key):
            ollama_kwargs["client_kwargs"] = {
                "headers": {"Authorization": f"Bearer {config.ollama_api_key}"}
            }
        if max_tokens is not None:
            ollama_kwargs["num_predict"] = max_tokens
        return ChatOllama(**ollama_kwargs)  # type: ignore[arg-type]

    # Option 2: NVIDIA NIM API.
    if config.provider == "nvidia":
        # Stop early with a clear message if the user picked "nvidia" without a key.
        if not config.nvidia_api_key:
            raise ValueError(
                "LLM_PROVIDER is set to 'nvidia', but NVIDIA_API_KEY is missing. "
                "Set NVIDIA_API_KEY in your environment or .env file, or switch "
                "LLM_PROVIDER=ollama to use local Ollama."
            )

        # Import lazily so Ollama-only setups stay fast and clean.
        from langchain_nvidia_ai_endpoints import ChatNVIDIA

        return ChatNVIDIA(
            model=config.nvidia_model,
            api_key=config.nvidia_api_key,
            temperature=temperature,
            max_completion_tokens=max_tokens or 4096,
            timeout=_nvidia_timeout_seconds(),
        )

    # Option 3: OpenRouter (OpenAI-compatible API).
    if config.provider == "openrouter":
        if is_placeholder_key(config.openrouter_api_key):
            raise ValueError(
                "LLM_PROVIDER is set to 'openrouter', but OPENROUTER_API_KEY is missing or a placeholder. "
                "Set OPENROUTER_API_KEY in backend/.env, or switch LLM_PROVIDER=ollama."
            )

        from langchain_openai import ChatOpenAI
        from pydantic import SecretStr

        return ChatOpenAI(
            model=config.openrouter_model,
            api_key=SecretStr(str(config.openrouter_api_key)),
            base_url=config.openrouter_base_url,
            temperature=temperature,
            max_completion_tokens=max_tokens or 4096,
            timeout=_timeout_seconds("OPENROUTER_TIMEOUT_SECONDS", DEFAULT_CLOUD_TIMEOUT_SECONDS),
        )

    # Option 4: GLM / Z.AI (OpenAI-compatible API).
    if config.provider == "glm":
        if is_placeholder_key(config.glm_api_key):
            raise ValueError(
                "LLM_PROVIDER is set to 'glm', but GLM_API_KEY is missing or a placeholder. "
                "Set GLM_API_KEY in backend/.env, or switch LLM_PROVIDER=ollama."
            )

        from langchain_openai import ChatOpenAI
        from pydantic import SecretStr

        return ChatOpenAI(
            model=config.glm_model,
            api_key=SecretStr(str(config.glm_api_key)),
            base_url=config.glm_base_url,
            temperature=temperature,
            max_completion_tokens=max_tokens or 4096,
            timeout=_timeout_seconds("GLM_TIMEOUT_SECONDS", DEFAULT_CLOUD_TIMEOUT_SECONDS),
        )

    raise ValueError(
        f"Unsupported LLM_PROVIDER '{config.provider}'. Expected 'ollama', 'nvidia', 'openrouter', or 'glm'."
    )
