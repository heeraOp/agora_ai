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
DEFAULT_NVIDIA_MODEL = "meta/llama-3.1-70b-instruct"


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
    return LLMConfig(
        provider=os.getenv("LLM_PROVIDER", "ollama").strip().lower(),
        ollama_base_url=os.getenv("OLLAMA_BASE_URL", DEFAULT_OLLAMA_BASE_URL).strip(),
        ollama_model=os.getenv("OLLAMA_MODEL", DEFAULT_OLLAMA_MODEL).strip(),
        nvidia_api_key=os.getenv("NVIDIA_API_KEY", "").strip() or None,
        nvidia_model=os.getenv("NVIDIA_MODEL", DEFAULT_NVIDIA_MODEL).strip(),
    )


# `-> BaseChatModel` is a Python type hint: this function returns any LangChain chat model (Ollama, NVIDIA, etc.).
def get_llm(temperature: float = 0.5) -> BaseChatModel:
    """Return a configured LangChain chat model for the active provider.

    Args:
        temperature: Sampling temperature (higher = more creative, lower = more deterministic).

    Returns:
        A LangChain `BaseChatModel` instance ready for `.invoke()` or `.ainvoke()`.

    Raises:
        ValueError: If an unsupported provider is selected or `nvidia` is selected
            without `NVIDIA_API_KEY`.
        NotImplementedError: If `nvidia` is selected with a key but the optional
            `langchain-nvidia-ai-endpoints` package is not yet wired up.
    """
    # Read the current settings from environment variables / .env.
    config = get_llm_config()

    # Option 1: Local Ollama (default). Connects to the Ollama server on your machine.
    if config.provider == "ollama":
        return ChatOllama(
            model=config.ollama_model,
            base_url=config.ollama_base_url,
            temperature=temperature,
        )

    # Option 2: NVIDIA NIM API (prepared for future use).
    if config.provider == "nvidia":
        # Stop early with a clear message if the user picked "nvidia" without a key.
        if not config.nvidia_api_key:
            raise ValueError(
                "LLM_PROVIDER is set to 'nvidia', but NVIDIA_API_KEY is missing. "
                "Set NVIDIA_API_KEY in your environment or .env file, or switch "
                "LLM_PROVIDER=ollama to use local Ollama."
            )

        # Future NVIDIA NIM integration placeholder:
        # 1. Add `langchain-nvidia-ai-endpoints` to backend/requirements.txt
        # 2. Uncomment and return:
        #    from langchain_nvidia_ai_endpoints import ChatNVIDIA
        #    return ChatNVIDIA(
        #        model=config.nvidia_model,
        #        api_key=config.nvidia_api_key,
        #        temperature=temperature,
        #    )
        raise NotImplementedError(
            "NVIDIA API provider is a placeholder for future integration. "
            "Install `langchain-nvidia-ai-endpoints` and enable ChatNVIDIA in "
            "backend/llm_provider.py, or set LLM_PROVIDER=ollama."
        )

    raise ValueError(
        f"Unsupported LLM_PROVIDER '{config.provider}'. Expected 'ollama' or 'nvidia'."
    )
