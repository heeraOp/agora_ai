# Cheirap – Multi-Agent AI Debate Arena

A beginner-friendly **Multi-Agent AI Debate Arena** built with **Python + FastAPI + LangGraph** on the backend, **React + TypeScript + Vite + Tailwind CSS** on the frontend, and **local Ollama** (`qwen3:4b-instruct-2507-q4_K_M`) for LLM inference.

Three AI agents participate in a structured multi-round debate:
- **Affirmative (Pro)**: Argues in favour of the topic and rebuts Negative points.
- **Negative (Con)**: Argues against the topic and challenges Affirmative claims.
- **AI Judge**: Evaluates the full transcript objectively and returns a structured JSON verdict with scores and feedback.

---

## Project Structure

```text
agora_ai/
├── backend/
│   ├── .env.example        # Optional environment configuration
│   ├── requirements.txt    # Python dependencies
│   ├── llm_provider.py     # LLM factory (Ollama default + NVIDIA placeholder)
│   ├── debate_graph.py     # LangGraph StateGraph workflow & agent nodes
│   └── main.py             # FastAPI server with /api/health and SSE streaming
├── frontend/               # React + TypeScript + Vite + Tailwind CSS UI
└── README.md
```

---

## Prerequisites

1. **Ollama** running locally at `http://localhost:11434` with the model pulled:
   ```bash
   ollama pull qwen3:4b-instruct-2507-q4_K_M
   ```
2. **Python 3.11+** (tested with Python 3.14)
3. **Node.js & npm** (for the frontend)

---

## Running the Backend

```bash
cd backend

# Create and activate a virtual environment (one-time setup)
python3 -m venv .venv
source .venv/bin/activate

# Install dependencies
pip install -r requirements.txt

# (Optional) Copy environment config
cp .env.example .env

# Start the FastAPI server on port 8000
uvicorn main:app --reload --port 8000
```

Verify the backend health endpoint:
```bash
curl http://localhost:8000/api/health
```

---

## Running the Frontend

```bash
cd frontend

# Install dependencies (one-time setup)
npm install

# Start the Vite dev server on port 5173
npm run dev -- --port 5173
```

Open `http://localhost:5173` in your browser. By default, the frontend connects to `http://localhost:8000` (configurable via `VITE_API_URL`).

---

## How the LangGraph Architecture Works

The debate workflow in `backend/debate_graph.py` is modelled as a **LangGraph `StateGraph`**:

```text
  [START]
     │
     ▼
┌─────────────┐
│ affirmative │  (Round N: argues in favour)
└─────┬───────┘
      │
      ▼
┌─────────────┐
│  negative   │  (Round N: argues against & rebuts)
└─────┬───────┘
      │
      ├─── current_round < max_rounds ──▶ back to affirmative (Round N+1)
      │
      └─── current_round == max_rounds ─▶ ┌───────┐
                                          │ judge │  (Evaluates & outputs JSON verdict)
                                          └───┬───┘
                                              │
                                              ▼
                                            [END]
```

1. **Shared State (`DebateState`)**: A `TypedDict` containing `topic`, `max_rounds`, `current_round`, `messages`, `next_speaker`, and `verdict`. Each node receives the current state and returns only the fields it updates.
2. **Nodes**: Three independent async functions (`affirmative_node`, `negative_node`, `judge_node`), each with its own system prompt.
3. **Conditional Routing**: `route_after_negative` inspects `next_speaker` after Negative finishes a round—looping back to `affirmative` for the next round or routing to `judge` once all rounds are complete.
4. **Real-Time SSE Streaming**: `POST /api/debate/stream` runs `debate_graph.astream(initial_state, stream_mode="updates")` and emits Server-Sent Events (`status`, `message`, `verdict`, `done`, `error`) to the frontend as each node completes.

---

## NVIDIA NIM Support

`backend/llm_provider.py` isolates model creation behind `get_llm()`, so the same debate graph and Judge pipeline work with either provider. To use NVIDIA NIM:
1. Install `langchain-nvidia-ai-endpoints`.
2. Set `LLM_PROVIDER=nvidia` and `NVIDIA_API_KEY=...` in `backend/.env`.
3. Optionally set `NVIDIA_MODEL` (default: `nvidia/nemotron-3-ultra-550b-a55b`) and `NVIDIA_TIMEOUT_SECONDS` (default: `180`) so reasoning models have enough time to finish before the transport times out.
4. Alternatively, switch providers at runtime with `POST /api/provider` while no debate session is active.
5. Restart the backend after changing environment variables.
