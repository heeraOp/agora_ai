"""FastAPI Server for the Multi-Agent AI Debate Arena.

Exposes two endpoints:
- `GET /api/health`        : Verifies Ollama reachability and model availability.
- `POST /api/debate/stream`: Streams a multi-round LangGraph debate over SSE.
"""

from __future__ import annotations

import asyncio
import json
import re
import uuid
from dataclasses import dataclass, field
from typing import Any, AsyncGenerator, Literal

import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator

from debate_graph import DebateState, JudgeEvaluationError, debate_graph, judge_node
from llm_provider import LLMConfig, get_llm_config, is_placeholder_key, set_active_provider
from research_pipeline import (
    EvidenceRegistry,
    ResearchPlanner,
    initial_research_status,
)
from topic_analysis import TopicAnalysisError

# Create the FastAPI application instance with title and metadata for Swagger docs (/docs).
app = FastAPI(
    title="Cheirap – Multi-Agent Debate Arena",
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
        # Strip control characters and collapse whitespace before the topic is
        # treated as a motion. This prevents hidden newlines/instructions from
        # leaking into prompts and keeps search queries predictable.
        cleaned = re.sub(r"[\x00-\x1f\x7f]", " ", value)
        cleaned = re.sub(r"\s+", " ", cleaned).strip()
        if not cleaned:
            raise ValueError("Debate topic cannot be empty or whitespace.")
        if not any(ch.isalnum() for ch in cleaned):
            raise ValueError("Debate topic must contain letters or numbers.")
        return cleaned


def format_sse(event: str, data: dict[str, Any]) -> str:
    """Format a Server-Sent Event frame (`event:` + `data:` + blank line)."""
    # SSE messages follow a simple text format: event name, JSON payload, and two newlines.
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@dataclass
class DebateRun:
    """Tracks a single background debate session so it survives browser refreshes."""

    debate_id: str
    status: Literal["running", "completed", "stopped", "error"] = "running"
    # Every (event_name, data_dict) emitted so far, enabling full replay on reconnect.
    events: list[tuple[str, dict[str, Any]]] = field(default_factory=list)
    # `asyncio.Condition` lets SSE listeners sleep until a new event is appended.
    condition: asyncio.Condition = field(default_factory=asyncio.Condition)
    # Background `asyncio.Task` running LangGraph independently of any HTTP request.
    task: asyncio.Task[Any] | None = None
    # Snapshot of the LLM provider/model when the debate started so it cannot change mid-session.
    llm_config: LLMConfig = field(default_factory=get_llm_config)
    # Latest merged LangGraph state so a failed Judge evaluation can be retried without re-running rounds.
    debate_state: dict[str, Any] | None = None


class RetryJudgeRequest(BaseModel):
    """Fallback request body when retrying Judge evaluation without an active in-memory DebateRun."""

    topic: str = Field(..., min_length=1, max_length=500)
    rounds: int = Field(default=3, ge=1, le=5)
    messages: list[dict[str, Any]] = Field(..., min_length=1)
    web_search: bool = Field(default=True)
    max_sources: int = Field(default=3, ge=1, le=5)
    topic_brief: dict[str, Any] | None = Field(default=None)


# In-memory registry of active and recently finished debate sessions keyed by `debate_id`.
DEBATE_RUNS: dict[str, DebateRun] = {}


class ProviderSwitchRequest(BaseModel):
    """Request body for switching the active LLM provider and optional model at runtime."""

    provider: Literal["ollama", "nvidia", "openrouter", "glm"]
    model: str | None = Field(default=None, max_length=200)


@app.get("/api/models")
async def list_available_models() -> dict[str, dict[str, list[str]]]:
    """Return selectable model options per provider (discovering pulled Ollama tags when reachable)."""
    config = get_llm_config()
    ollama_models: list[str] = []
    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            resp = await client.get(f"{config.ollama_base_url.rstrip('/')}/api/tags")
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


@app.post("/api/provider")
async def switch_provider(req: ProviderSwitchRequest) -> dict[str, Any]:
    """Switch between Ollama, NVIDIA NIM, OpenRouter, and GLM when no debate session is active."""
    active_run = next((r for r in DEBATE_RUNS.values() if r.status == "running"), None)
    if active_run is not None:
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
    """Check if local Ollama is reachable and the configured model is available."""
    # If any debate session is currently running, lock health reporting to its pinned model/provider.
    active_run = next((r for r in DEBATE_RUNS.values() if r.status == "running"), None)
    session_locked = active_run is not None
    config = active_run.llm_config if active_run is not None else get_llm_config()
    ollama_connected = False
    error: str | None = None

    # Cloud API providers (NVIDIA NIM, OpenRouter, GLM) share uniform key-readiness reporting.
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
            "status": "ok" if configured else "error",
            "provider": config.provider,
            "model": model_name,
            "ollama_url": config.ollama_base_url,
            "ollama_connected": configured,
            "session_locked": session_locked,
            "error": err_msg,
        }

    # If the user switched to another unknown provider, report it cleanly.
    if config.provider != "ollama":
        return {
            "status": "error",
            "provider": config.provider,
            "model": config.ollama_model,
            "ollama_url": config.ollama_base_url,
            "ollama_connected": False,
            "session_locked": session_locked,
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
        "provider": "ollama",
        "model": config.ollama_model,
        "ollama_url": config.ollama_base_url,
        "ollama_connected": ollama_connected,
        "session_locked": session_locked,
        "error": error,
    }


# `AsyncGenerator[tuple[str, dict[str, Any]], None]` yields `(event_name, payload)` pairs for SSE.
async def iter_debate_events(
    debate_req: DebateRequest,
    pinned_config: LLMConfig | None = None,
    run: DebateRun | None = None,
) -> AsyncGenerator[tuple[str, dict[str, Any]], None]:
    """Run the LangGraph debate workflow and yield `(event, data)` tuples as each agent finishes."""
    # Snapshot the LLM configuration once at debate start so mid-session env edits cannot swap models.
    session_config = pinned_config or get_llm_config()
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
        "topic_brief": None,
        "llm_config": session_config,
        "evidence_registry": EvidenceRegistry(),
        "research_planner": ResearchPlanner(),
        "research_status": initial_research_status(),
    }
    if run is not None:
        run.debate_state = dict(initial_state)

    # Affirmative always speaks first in Round 1, so tell the UI it is now "thinking".
    yield ("status", {"agent": "affirmative", "status": "thinking", "round": 1})

    # `async for` iterates over chunks yielded asynchronously by LangGraph's `astream` generator.
    try:
        # `astream(..., stream_mode="updates")` yields `{node_name: state_delta}` after each node finishes.
        async for chunk in debate_graph.astream(initial_state, stream_mode="updates"):
            for node_name, update in chunk.items():
                if run is not None and run.debate_state is not None and isinstance(update, dict):
                    run.debate_state.update(update)
                # 0. Topic Analyst finished -> publish the validated brief for transparency.
                if node_name == "topic_analyst":
                    brief = update.get("topic_brief")
                    if brief:
                        yield ("topic_brief", dict(brief))

                # 1. Affirmative finished -> emit research_status (if enabled), message, and Negative thinking.
                elif node_name == "affirmative":
                    if debate_req.web_search and update.get("research_status"):
                        yield ("research_status", dict(update["research_status"]))
                    msg = update["messages"][-1]
                    yield ("status", {"agent": "affirmative", "status": "idle", "round": msg["round"]})
                    yield ("message", dict(msg))
                    yield ("status", {"agent": "negative", "status": "thinking", "round": msg["round"]})

                # 2. Negative finished -> emit research_status (if enabled), message, and next speaker thinking.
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

                # 3. Judge finished -> emit research_status (if enabled), mark Judge idle, and send final verdict.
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

        # Tell the frontend the debate stream finished cleanly.
        yield ("done", {"status": "completed"})

    # `asyncio.CancelledError` is raised when the stream/task is cancelled; propagate it cleanly.
    except asyncio.CancelledError:
        raise
    except (httpx.ConnectError, ConnectionError) as exc:
        yield ("error", {"message": f"Failed to connect to LLM provider: {exc}"})
    except (httpx.TimeoutException, TimeoutError):
        yield ("error", {"message": "LLM request timed out. Please try again."})
    except TopicAnalysisError as exc:
        yield ("error", {"message": f"Topic analysis failed: {exc}"})
    except JudgeEvaluationError as exc:
        yield ("error", {"message": f"Judge evaluation failed: {exc}"})
    except Exception as exc:  # noqa: BLE001
        yield ("error", {"message": f"Debate error: {exc}"})


# `AsyncGenerator[str, None]` means this `async def` uses `yield` to stream strings asynchronously over time.
async def debate_event_stream(
    request: Request,
    debate_req: DebateRequest,
) -> AsyncGenerator[str, None]:
    """Stream SSE frames directly for `POST /api/debate/stream` (cancels if client disconnects)."""
    try:
        async for event_name, data in iter_debate_events(debate_req):
            # Stop immediately if the user closed the tab or clicked Stop.
            if await request.is_disconnected():
                break
            yield format_sse(event_name, data)
    except asyncio.CancelledError:
        return


async def _run_debate_background(run: DebateRun, debate_req: DebateRequest) -> None:
    """Execute the LangGraph debate in the background and append events to `run.events`."""
    try:
        async for event_name, data in iter_debate_events(
            debate_req, pinned_config=run.llm_config, run=run
        ):
            async with run.condition:
                run.events.append((event_name, data))
                if event_name == "done":
                    run.status = "completed"
                elif event_name == "error":
                    run.status = "error"
                # Wake up any SSE clients waiting on `run.condition.wait()`.
                run.condition.notify_all()
    except asyncio.CancelledError:
        # If cancelled by `/api/debate/stop/{debate_id}`, ensure status & done event are recorded.
        async with run.condition:
            if run.status == "running":
                run.status = "stopped"
                run.events.append(("done", {"status": "stopped"}))
            run.condition.notify_all()


async def _run_judge_only_background(run: DebateRun) -> None:
    """Re-run only `judge_node` on an existing debate transcript without repeating debate rounds."""
    state = dict(run.debate_state or {})
    max_rounds = int(state.get("max_rounds") or 1)
    web_search = bool(state.get("web_search", True))

    async def _emit(event_name: str, data: dict[str, Any], new_status: str | None = None) -> None:
        async with run.condition:
            run.events.append((event_name, data))
            if new_status is not None:
                run.status = new_status  # type: ignore[assignment]
            run.condition.notify_all()

    try:
        await _emit("status", {"agent": "judge", "status": "thinking", "round": max_rounds})
        update = await judge_node(state)  # type: ignore[arg-type]
        if run.debate_state is not None:
            run.debate_state.update(update)
        if web_search and update.get("research_status"):
            await _emit("research_status", dict(update["research_status"]))
        await _emit("status", {"agent": "judge", "status": "idle", "round": max_rounds})
        if update.get("verdict"):
            await _emit("verdict", dict(update["verdict"]))
        await _emit("done", {"status": "completed"}, new_status="completed")
    except asyncio.CancelledError:
        async with run.condition:
            if run.status == "running":
                run.status = "stopped"
                run.events.append(("done", {"status": "stopped"}))
            run.condition.notify_all()
    except (httpx.ConnectError, ConnectionError) as exc:
        await _emit("status", {"agent": "judge", "status": "idle", "round": max_rounds})
        await _emit("error", {"message": f"Failed to connect to LLM provider: {exc}"}, new_status="error")
    except (httpx.TimeoutException, TimeoutError):
        await _emit("status", {"agent": "judge", "status": "idle", "round": max_rounds})
        await _emit("error", {"message": "LLM request timed out. Please try again."}, new_status="error")
    except JudgeEvaluationError as exc:
        await _emit("status", {"agent": "judge", "status": "idle", "round": max_rounds})
        await _emit("error", {"message": f"Judge evaluation failed: {exc}"}, new_status="error")
    except Exception as exc:  # noqa: BLE001
        await _emit("status", {"agent": "judge", "status": "idle", "round": max_rounds})
        await _emit("error", {"message": f"Debate error: {exc}"}, new_status="error")


@app.post("/api/debate/retry-judge/{debate_id}")
async def retry_judge_for_session(debate_id: str) -> dict[str, Any]:
    """Retry only the Judge evaluation on an existing debate session whose rounds already finished."""
    run = DEBATE_RUNS.get(debate_id)
    if run is None or not run.debate_state or not run.debate_state.get("messages"):
        raise HTTPException(status_code=404, detail=f"Debate session '{debate_id}' has no transcript to evaluate.")
    if run.status == "running":
        raise HTTPException(status_code=409, detail="Debate session is already running.")

    async with run.condition:
        # Remove any trailing error/stopped marker so the resumed SSE stream ends cleanly on the new outcome.
        while run.events and run.events[-1][0] in ("error", "done"):
            run.events.pop()
        resume_after = len(run.events)
        run.status = "running"
        run.condition.notify_all()

    run.task = asyncio.create_task(_run_judge_only_background(run))
    return {"debate_id": debate_id, "after": resume_after}


@app.post("/api/debate/retry-judge")
async def retry_judge_from_transcript(req: RetryJudgeRequest) -> dict[str, Any]:
    """Stateless fallback to retry Judge evaluation when the previous session is no longer in memory."""
    debate_id = str(uuid.uuid4())
    session_config = get_llm_config()
    registry = EvidenceRegistry()
    for msg in req.messages:
        for src in msg.get("sources") or []:
            if isinstance(src, dict) and src.get("url"):
                registry.add_many([src])

    state: DebateState = {
        "topic": req.topic.strip(),
        "max_rounds": req.rounds,
        "current_round": req.rounds,
        "web_search": req.web_search,
        "max_sources": req.max_sources,
        "messages": list(req.messages),  # type: ignore[typeddict-item]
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


@app.post("/api/debate/start")
async def start_debate_session(debate_req: DebateRequest) -> dict[str, str]:
    """Start a debate in the background so it survives browser refreshes, returning `{debate_id}`."""
    debate_id = str(uuid.uuid4())
    run = DebateRun(debate_id=debate_id)
    DEBATE_RUNS[debate_id] = run
    # `asyncio.create_task` schedules the coroutine on the event loop independently of this HTTP request.
    run.task = asyncio.create_task(_run_debate_background(run, debate_req))
    return {"debate_id": debate_id}


@app.get("/api/debate/events/{debate_id}")
async def stream_debate_session_events(
    request: Request,
    debate_id: str,
    after: int = Query(default=0, ge=0, description="Replay events starting after this 0-based index."),
) -> StreamingResponse:
    """Replay past SSE events for `debate_id` and stream new ones live without cancelling on disconnect."""
    run = DEBATE_RUNS.get(debate_id)
    if run is None:
        raise HTTPException(status_code=404, detail=f"Debate session '{debate_id}' not found.")

    async def session_event_generator() -> AsyncGenerator[str, None]:
        idx = after
        while True:
            if await request.is_disconnected():
                # Closing the HTTP stream does NOT cancel `run.task`; the debate keeps running!
                break

            async with run.condition:
                # Wait for new events while the debate is still running (1s timeout lets us check disconnects).
                if idx >= len(run.events) and run.status == "running":
                    try:
                        await asyncio.wait_for(run.condition.wait(), timeout=1.0)
                    except asyncio.TimeoutError:
                        continue

                batch = run.events[idx:]
                current_status = run.status

            terminal_seen = False
            for event_name, data in batch:
                yield format_sse(event_name, data)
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
        },
    )


@app.post("/api/debate/stop/{debate_id}")
async def stop_debate_session(debate_id: str) -> dict[str, str]:
    """Stop an active background debate session and notify any connected SSE listeners."""
    run = DEBATE_RUNS.get(debate_id)
    if run is None:
        raise HTTPException(status_code=404, detail=f"Debate session '{debate_id}' not found.")

    async with run.condition:
        if run.status == "running":
            run.status = "stopped"
            run.events.append(("done", {"status": "stopped"}))
        run.condition.notify_all()

    if run.task is not None and not run.task.done():
        run.task.cancel()

    return {"status": "stopped"}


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
