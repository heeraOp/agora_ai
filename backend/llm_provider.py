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

from dotenv import load_dotenv
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_ollama import ChatOllama

# Load environment variables from backend/.env if present.
load_dotenv()

# Default connection settings used when environment variables are not set.
DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434"
DEFAULT_OLLAMA_MODEL = "qwen3:4b-instruct-2507-q4_K_M"
DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3-ultra-550b-a55b"
# Reasoning models can spend well over a minute thinking before emitting JSON; the
# client's 60s default causes false timeouts, so allow a larger, env-tunable window.
DEFAULT_NVIDIA_TIMEOUT_SECONDS = 180.0

# Runtime override set via `POST /api/provider` (None falls back to `LLM_PROVIDER` env var).
_ACTIVE_PROVIDER_OVERRIDE: str | None = None


# `@dataclass(frozen=True)` auto-generates `__init__` and `__repr__`, and `frozen=True` makes fields read-only after creation.
@dataclass(frozen=True)
class LLMConfig:
    """Resolved configuration for the active LLM provider."""

    provider: str           # Which AI backend to use ("ollama" or "nvidia")
    ollama_base_url: str    # Web address where the local Ollama server is listening
    ollama_model: str       # Exact model tag pulled in Ollama
    nvidia_api_key: str | None  # Optional API key for NVIDIA NIM (None if not set)
    nvidia_model: str       # Model name to use when NVIDIA provider is active


def get_llm_config() -> LLMConfig:
    """Read LLM configuration from environment variables with sensible defaults."""
    # Look up each environment variable, strip extra spaces, and fall back to defaults.
    raw_provider = _ACTIVE_PROVIDER_OVERRIDE or os.getenv("LLM_PROVIDER", "ollama")
    return LLMConfig(
        provider=raw_provider.strip().lower(),
        ollama_base_url=os.getenv("OLLAMA_BASE_URL", DEFAULT_OLLAMA_BASE_URL).strip(),
        ollama_model=os.getenv("OLLAMA_MODEL", DEFAULT_OLLAMA_MODEL).strip(),
        nvidia_api_key=os.getenv("NVIDIA_API_KEY", "").strip() or None,
        nvidia_model=os.getenv("NVIDIA_MODEL", DEFAULT_NVIDIA_MODEL).strip(),
    )


def _is_placeholder_nvidia_key(key: str | None) -> bool:
    """Return True if the NVIDIA API key is missing or an unedited placeholder template."""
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


def set_active_provider(provider: str) -> LLMConfig:
    """Switch the runtime LLM provider between 'ollama' and 'nvidia'."""
    global _ACTIVE_PROVIDER_OVERRIDE
    normalized = (provider or "").strip().lower()
    if normalized not in ("ollama", "nvidia"):
        raise ValueError(
            f"Unsupported provider '{provider}'. Expected 'ollama' or 'nvidia'."
        )

    if normalized == "nvidia":
        nvidia_key = os.getenv("NVIDIA_API_KEY", "").strip() or None
        if _is_placeholder_nvidia_key(nvidia_key):
            raise ValueError(
                "NVIDIA_API_KEY is missing or still set to a placeholder in .env."
            )

    _ACTIVE_PROVIDER_OVERRIDE = normalized
    return get_llm_config()


def _nvidia_timeout_seconds() -> float:
    """Resolve the NVIDIA NIM transport timeout, tolerating unset or invalid env values."""
    raw = os.getenv("NVIDIA_TIMEOUT_SECONDS", "").strip()
    if not raw:
        return DEFAULT_NVIDIA_TIMEOUT_SECONDS
    try:
        value = float(raw)
    except ValueError:
        return DEFAULT_NVIDIA_TIMEOUT_SECONDS
    return value if value > 0 else DEFAULT_NVIDIA_TIMEOUT_SECONDS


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

    # Option 1: Local Ollama (default). Connects to the Ollama server on your machine.
    if config.provider == "ollama":
        ollama_kwargs: dict[str, object] = {
            "model": config.ollama_model,
            "base_url": config.ollama_base_url,
            "temperature": temperature,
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

    raise ValueError(
        f"Unsupported LLM_PROVIDER '{config.provider}'. Expected 'ollama' or 'nvidia'."
    )
