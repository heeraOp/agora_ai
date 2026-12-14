"""FastAPI Server for the Multi-Agent AI Debate Arena.

Exposes two endpoints:
- `GET /api/health`        : Verifies Ollama reachability and model availability.
- `POST /api/debate/stream`: Streams a multi-round LangGraph debate over SSE.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any, AsyncGenerator

import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator

from debate_graph import DebateState, debate_graph
from llm_provider import get_llm_config

# Create the FastAPI application instance with title and metadata for Swagger docs (/docs).
app = FastAPI(
    title="Agora AI — Multi-Agent Debate Arena",
    description="Beginner-friendly FastAPI + LangGraph backend for AI debates.",
    version="1.0.0",
)

# `CORSMiddleware` adds Cross-Origin Resource Sharing headers so browsers allow the React app (port 5173/5174) to call FastAPI (port 8000).
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Subclassing Pydantic's `BaseModel` gives automatic JSON parsing, type coercion, and HTTP 422 validation errors.
class DebateRequest(BaseModel):
    """Request body for starting a new debate stream."""

    # `Field(...)` marks `topic` as required (`...`) and enforces length bounds; `ge=1, le=5` bounds `rounds` and `max_sources`.
    topic: str = Field(..., min_length=1, max_length=500, description="The debate motion/topic.")
    rounds: int = Field(default=2, ge=1, le=5, description="Number of debate rounds (1-5).")
    web_search: bool = Field(default=True, description="Whether debaters fetch real web sources per turn.")
    max_sources: int = Field(default=3, ge=1, le=5, description="Max web sources per turn (1-5).")

    # `@field_validator` runs custom validation after Pydantic's built-in type checks; `@classmethod` is required by Pydantic v2.
    @field_validator("topic")
    @classmethod
    def topic_must_not_be_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Debate topic cannot be empty or whitespace.")
        return cleaned


def format_sse(event: str, data: dict[str, Any]) -> str:
    """Format a Server-Sent Event frame (`event:` + `data:` + blank line)."""
    # SSE messages follow a simple text format: event name, JSON payload, and two newlines.
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@app.get("/api/health")
@app.get("/health")
async def health_check() -> dict[str, Any]:
    """Check if local Ollama is reachable and the configured model is available."""
    # Read provider settings so we know which Ollama URL and model to check.
    config = get_llm_config()
    ollama_connected = False
    error: str | None = None

    # If the user switched to another provider (like NVIDIA), skip the Ollama check.
    if config.provider != "ollama":
        return {
            "status": "ok",
            "model": config.nvidia_model,
            "ollama_url": config.ollama_base_url,
            "ollama_connected": False,
            "error": f"Active provider is '{config.provider}', not 'ollama'.",
        }

# `async with` ensures the HTTP connection pool is closed cleanly even if an error occurs.
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(f"{config.ollama_base_url}/api/tags")
            resp.raise_for_status()
            payload = resp.json()

        # Extract the list of installed model names from Ollama's JSON response.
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
    # Give clear, beginner-friendly error messages for common connection problems.
    except httpx.ConnectError:
        error = f"Cannot connect to Ollama at {config.ollama_base_url}. Is Ollama running?"
    except httpx.TimeoutException:
        error = f"Timed out connecting to Ollama at {config.ollama_base_url}."
    except Exception as exc:  # noqa: BLE001
        error = f"Ollama health check failed: {exc}"

    return {
        "status": "ok",
        "model": config.ollama_model,
        "ollama_url": config.ollama_base_url,
        "ollama_connected": ollama_connected,
        "error": error,
    }


# `AsyncGenerator[str, None]` means this `async def` uses `yield` to stream strings asynchronously over time.
async def debate_event_stream(
    request: Request,
    debate_req: DebateRequest,
) -> AsyncGenerator[str, None]:
    """Run the LangGraph debate workflow and yield SSE events as each agent finishes."""
    # Create the starting state for Round 1 before running the LangGraph workflow.
    initial_state: DebateState = {
        "topic": debate_req.topic,
        "max_rounds": debate_req.rounds,
        "current_round": 1,
        "web_search": debate_req.web_search,
        "max_sources": debate_req.max_sources,
        "messages": [],
        "next_speaker": "affirmative",
        "verdict": None,
    }

    # Affirmative always speaks first in Round 1, so tell the UI it is now "thinking".
    yield format_sse(
        "status",
        {"agent": "affirmative", "status": "thinking", "round": 1},
    )

    # `async for` iterates over chunks yielded asynchronously by LangGraph's `astream` generator.
    try:
        # `astream(..., stream_mode="updates")` yields `{node_name: state_delta}` after each node finishes.
        async for chunk in debate_graph.astream(initial_state, stream_mode="updates"):
            # Stop immediately if the user closed the tab or clicked Stop.
            if await request.is_disconnected():
                break

            for node_name, update in chunk.items():
                # 1. Affirmative finished -> send its message and mark Negative as thinking.
                if node_name == "affirmative":
                    msg = update["messages"][-1]
                    yield format_sse(
                        "status",
                        {"agent": "affirmative", "status": "idle", "round": msg["round"]},
                    )
                    yield format_sse("message", dict(msg))
                    yield format_sse(
                        "status",
                        {"agent": "negative", "status": "thinking", "round": msg["round"]},
                    )

                # 2. Negative finished -> send its message and mark either Affirmative (next round) or Judge as thinking.
                elif node_name == "negative":
                    msg = update["messages"][-1]
                    yield format_sse(
                        "status",
                        {"agent": "negative", "status": "idle", "round": msg["round"]},
                    )
                    yield format_sse("message", dict(msg))

                    if update.get("next_speaker") == "affirmative":
                        yield format_sse(
                            "status",
                            {
                                "agent": "affirmative",
                                "status": "thinking",
                                "round": update["current_round"],
                            },
                        )
                    else:
                        yield format_sse(
                            "status",
                            {
                                "agent": "judge",
                                "status": "thinking",
                                "round": update["current_round"],
                            },
                        )

                # 3. Judge finished -> mark Judge idle and send the final structured verdict.
                elif node_name == "judge":
                    yield format_sse(
                        "status",
                        {
                            "agent": "judge",
                            "status": "idle",
                            "round": initial_state["max_rounds"],
                        },
                    )
                    if update.get("verdict"):
                        yield format_sse("verdict", dict(update["verdict"]))

        # Tell the frontend the debate stream finished cleanly.
        if not await request.is_disconnected():
            yield format_sse("done", {"status": "completed"})

    # `asyncio.CancelledError` is raised by FastAPI/ASGI when the client aborts the HTTP stream (e.g. clicking Stop).
    except asyncio.CancelledError:
        return
    except (httpx.ConnectError, ConnectionError) as exc:
        yield format_sse(
            "error",
            {"message": f"Failed to connect to LLM provider: {exc}"},
        )
    except (httpx.TimeoutException, TimeoutError):
        yield format_sse(
            "error",
            {"message": "LLM request timed out. Please try again."},
        )
    except Exception as exc:  # noqa: BLE001
        yield format_sse(
            "error",
            {"message": f"Debate error: {exc}"},
        )


# `StreamingResponse` keeps the HTTP response open and flushes each yielded SSE chunk immediately as `text/event-stream`.
@app.post("/api/debate/stream")
async def stream_debate(request: Request, debate_req: DebateRequest) -> StreamingResponse:
    """Start a debate on `topic` for `rounds` rounds and stream SSE updates."""
    return StreamingResponse(
        debate_event_stream(request, debate_req),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
