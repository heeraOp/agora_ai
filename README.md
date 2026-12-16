CHEIRAP – Multi-Agent AI Debate Arena
CHEIRAP is a multi-agent AI debate arena built with Python + FastAPI + LangGraph on the backend and React + TypeScript + Vite + Tailwind CSS on the frontend. It turns a user-submitted motion into a structured, evidence-aware debate between AI agents and produces an auditable judge verdict.

Three AI agents participate in a structured multi-round debate:

Affirmative (Pro): argues in favour of the topic and rebuts Negative points.
Negative (Con): argues against the topic and challenges Affirmative claims.
AI Judge: evaluates the full transcript using a strict rubric and returns a structured verdict with scores, feedback, and claim checks.
Before anyone speaks, a Topic Analyst normalizes the motion, defines scope and burdens, flags ambiguities as warnings (without blocking valid topics), and plans research queries. See docs/JUDGE_AND_RESEARCH.md for the full pipeline.

Screenshots
Photo location in this repo: keep showcase images in docs/screenshots/ and reference them with relative paths like docs/screenshots/debate-arena-live.png. This keeps docs assets organized and renders correctly on GitHub.

Live Debate Arena
CHEIRAP live debate arena showing the topic controls, agent cards, and debate progressLive debate experience with topic setup, agent workflow, and real-time debate progress.

AI Judge Evaluation
CHEIRAP AI Judge evaluation panel showing scoring and structured verdict detailsStructured judge evaluation with rubric-based scoring and transparent reasoning.

Verdict and Claim Verification
CHEIRAP verdict screen showing claim verification and final outcome detailsVerdict view showing outcome transparency, claim verification, and evidence-oriented feedback.

Why CHEIRAP Stands Out
CHEIRAP is not just a chatbot debate demo. It is designed to be structured, inspectable, and reliable for demos, juries, and real users:

Clear agent roles: topic analysis, argument generation, research, and judging are separated into explicit stages.
Auditable outcomes: the Judge returns rubric scores, point comparisons, and supported/contradicted/unverified claims.
Trust-focused design: user topics and web content are treated as untrusted data, not instructions.
Demo-ready UX: real-time SSE streaming, session reconnect, speech playback, and one-click debate script export.
Features
Core Debate Engine
Multi-agent LangGraph workflow: Topic Analyst -> Affirmative -> Negative -> (repeat rounds) -> Judge.
Configurable rounds (1–5): each round gives Pro and Con a turn.
Shared debate state: topic, brief, round, transcript, verdict, research state, and pinned LLM config.
Real-time SSE streaming: live topic_brief, status, message, research_status, verdict, done, and error events.
Topic Analyst (Warning-Only Validation)
Accepts valid text topics without semantic rejection.
Produces a neutral brief: original topic, normalized motion, motion type, definitions, scope assumptions, burdens, shared questions, and research plan.
Flags ambiguity/controversy/unclear wording as warnings and clarification suggestions (non-blocking).
Applies technical safeguards: sanitization, control-char cleanup, length limits, and safe prompt delimiting.
Evidence-Aware Research
Planned research queries (background, pro, con, verification) instead of random searching.
Tavily primary + DuckDuckGo fallback search, with Firecrawl extraction for prioritized pages.
Canonical URL deduplication and shared evidence registry across turns.
Search budgets/caps prevent repeated or unbounded queries.
Research telemetry shown in UI (provider, results, extracted pages, fallback/failures).
Reliable AI Judge
Strict 100-point rubric:
Evidence Quality (25)
Factual Accuracy (25)
Logical Reasoning (20)
Rebuttal Quality (15)
Argument Completeness (10)
Citation Integrity (5)
Structured verdict includes winner, scores, reasoning, per-side feedback, rubric breakdown, point comparisons, and claim verification.
Judge receives transcript + topic brief + evidence dossier + citation audit.
Product Features
Provider/model support: Ollama (local), NVIDIA NIM, OpenRouter, and GLM/Z.AI via a pluggable LLM factory.
Session resilience: background debate run, replayable SSE events, browser session reconnect, stop debate, and judge-only retry.
Speech UX: queued text-to-speech, per-agent voice personas, replay, play/pause, mute/auto-speech.
Export: Download Debate Script as PDF (print), .txt, or .md from the same transcript model.
Responsive UI: landing page + live debate playground.
Extra Reliability Properties (for Jury / Demo)
Deterministic scoring: rubric values are validated and totals/winner are computed in Python (not by free-form model text).
No silent fake verdicts: malformed/invalid judge output surfaces as an error instead of a fabricated draw.
Bounded retries/timeouts: judge and debater transient failures are retried with limits; truncation/transport errors are handled explicitly.
Citation integrity audit: cited URLs are checked against registered evidence/sources; unregistered citations reduce citation-integrity score.
Prompt-injection defenses: topics and webpage content are sanitized, delimited, and treated as data (never instructions).
Evidence quality controls: source filtering/ranking, canonical dedupe, and prompt-size limits.
Budget control: query dedupe + per-bucket/per-brief/per-debate caps.
Session stability: provider/model config is pinned per debate session to prevent mid-debate drift.
Project Structure
cheirap/
├── backend/
│   ├── requirements.txt      # Python dependencies
│   ├── llm_provider.py       # LLM factory (Ollama, NVIDIA, OpenRouter, GLM)
│   ├── topic_analysis.py     # Topic normalization, warnings, research plan
│   ├── research_pipeline.py  # Tavily/DDG search, Firecrawl extraction, evidence registry
│   ├── web_search.py         # DuckDuckGo search and source ranking
│   ├── debate_graph.py       # LangGraph StateGraph workflow, agents, and Judge
│   ├── main.py               # FastAPI server with health and SSE streaming
│   └── test_*.py             # Graph, Judge, research, and topic-analysis tests
├── docs/
│   ├── JUDGE_AND_RESEARCH.md # Judge capabilities and research pipeline reference
│   └── screenshots/          # README/showcase images (keep project photos here)
├── frontend/                 # React + TypeScript + Vite + Tailwind CSS UI
└── README.md
Prerequisites
Python 3.11+ (tested with Python 3.14)
Node.js & npm (for the frontend)
An LLM provider:
Ollama local model (default), or
NVIDIA / OpenRouter / GLM API key in backend/.env
For local Ollama:

ollama pull qwen3:4b-instruct-2507-q4_K_M
Running the Backend
cd backend

# Create and activate a virtual environment (one-time setup)
python3 -m venv .venv
source .venv/bin/activate

# Install dependencies
pip install -r requirements.txt

# (Optional) Create backend/.env with provider and search credentials
# e.g. LLM_PROVIDER, OLLAMA_MODEL, NVIDIA_API_KEY, NVIDIA_MODEL,
#      OPENROUTER_API_KEY, GLM_API_KEY, TAVILY_API_KEY, FIRECRAWL_API_KEY

# Start the FastAPI server on port 8000
uvicorn main:app --reload --port 8000
Verify the backend health endpoint:

curl http://localhost:8000/api/health
Running the Frontend
cd frontend

# Install dependencies (one-time setup)
npm install

# Start the Vite dev server on port 5173
npm run dev -- --port 5173
Open http://localhost:5173 in your browser. By default, the frontend connects to http://localhost:8000 (configurable via VITE_API_URL).

How the LangGraph Architecture Works
The debate workflow in backend/debate_graph.py is modelled as a LangGraph StateGraph:

  [START]
     │
     ▼
┌───────────────┐
│ topic_analyst │  (Normalizes motion, sets scope, plans research)
└──────┬────────┘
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
Shared State (DebateState): a typed state containing topic, topic_brief, max_rounds, current_round, messages, next_speaker, verdict, pinned llm_config, and shared research registry/planner.
Topic Analyst (topic_analysis.py): validates/normalizes the motion as untrusted input and emits a strict JSON brief (motion, definitions, scope, burdens, questions, query plan, warnings). The brief is emitted as an SSE topic_brief event.
Nodes: affirmative_node, negative_node, and judge_node are independent async functions with role-specific prompts and shared context.
Evidence reuse and search budget: ResearchPlanner consumes the query plan, dedupes/reuses evidence, and enforces per-debate limits. The Judge receives a wider evidence dossier for fact-checking.
Conditional routing: after Negative speaks, the graph either loops to the next round or routes to Judge.
Real-time SSE streaming: /api/debate/stream (and /api/debate/start + /api/debate/events/{id}) stream updates to the frontend as nodes complete.
Provider Configuration
backend/llm_provider.py isolates model creation behind get_llm().

Supported providers:

ollama (local, default)
nvidia (NVIDIA NIM)
openrouter
glm (Z.AI / GLM)
Example:

LLM_PROVIDER=nvidia
NVIDIA_API_KEY=...
NVIDIA_MODEL=nvidia/nemotron-3-super-120b-a12b
NVIDIA_TIMEOUT_SECONDS=180
You can also switch provider/model at runtime with POST /api/provider while no debate session is active.

For hosting/setup details, see the deployment notes in this repository and your platform docs. For judge/research internals, see docs/JUDGE_AND_RESEARCH.md.

