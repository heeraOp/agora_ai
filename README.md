
# CHEIRAP — Multi-Agent AI Debate Arena
# Live link: https://cheirap.iamalldestitute.workers.dev
# Backend server load time : 60 secs
CHEIRAP is a structured, evidence-aware debate system that turns a user's motion into a live, auditable argument between three coordinated participants:
- **Affirmative (Pro)** — argues in favour of the motion.
- **Negative (Con)** — argues against the motion.
- **AI Judge** — evaluates the complete exchange and produces a rubric-based verdict.
Before the debate begins, a **Topic Analyst** normalizes the motion, defines key terms and scope, establishes the burden of proof for both sides, identifies unresolved ambiguities, and creates a targeted research plan.
CHEIRAP is built around structured multi-agent orchestration, traceable evidence, transparent evaluation, real-time debate streaming, session resilience, and a usable interactive product experience. It is not a basic chatbot or an isolated AI debate experiment.
## Screenshots
### Live Debate Arena
![CHEIRAP Live Debate Arena](docs/photo_4.png)
*Live debate experience showing the topic setup, agent participants, and debate progress.*
### AI Judge Evaluation
![CHEIRAP AI Judge Evaluation](docs/photo_5.png)
*Structured Judge evaluation, scoring criteria, and verdict explanation.*
### Verdict and Claim Verification
![CHEIRAP Verdict and Claim Verification](docs/photo_6.png)
*Final debate outcome and claim-level verification.*
## What CHEIRAP Demonstrates
CHEIRAP connects product-facing debate UX with inspectable backend orchestration:
- A neutral Topic Analyst framing the motion before argumentation.
- LangGraph coordination across a configurable 1–5 round debate.
- Turn-by-turn affirmative and negative arguments with live status updates.
- Planned web research with bounded queries, source reuse, and canonical URL deduplication.
- A strict 100-point Judge rubric with Python-computed totals and deterministic outcomes.
- Session recovery through stored SSE events, browser refresh reconnection, and Judge-only retry.
- Browser speech playback, message replay, and downloadable debate transcripts.
## Debate System
### Topic setup
Users submit a debate motion and choose 1–5 rounds. CHEIRAP sanitizes the input, removes control characters and excess whitespace, checks the motion length, and validates that it contains meaningful alphanumeric content.
The Topic Analyst then produces a neutral structured brief containing:
- A normalized motion.
- A motion type such as policy, fact, value, prediction, or other.
- Shared definitions and scope assumptions.
- The affirmative and negative burdens.
- Shared factual questions.
- Targeted search queries.
- Ambiguity flags and an optional clarification question.
Both debaters and the Judge receive the same brief, keeping the exchange focused on a common definition of scope.
### Agent workflow
- **Affirmative / Pro:** introduces and defends the motion, then engages with the Negative side.
- **Negative / Con:** opposes the motion, rebuts affirmative claims, and presents contrary evidence.
- **AI Judge:** reviews the full transcript, neutral brief, evidence dossier, and Python-generated citation audit.
- **Rounds:** the agents alternate across the requested round count, from 1 to 5 rounds.
- **Streaming:** the frontend receives live agent status, messages, research telemetry, the Judge verdict, completion, and errors through SSE.
## Evidence-Aware Research Pipeline
CHEIRAP plans research from the Topic Analyst's brief instead of searching a generic prompt.
The implementation uses:
1. **Tavily** as the primary search provider when configured.
2. **DuckDuckGo** as the fallback when Tavily fails, returns nothing, or is unconfigured.
3. **Firecrawl** to prioritize and extract webpage content for the most relevant new URLs.
4. **An Evidence Registry** shared across turns, agents, and the Judge.
5. **Canonical URL deduplication** that strips tracking parameters and normalizes source reuse.
Queries are grouped into `background`, `pro`, `con`, and `verification` buckets. The brief supports up to 3 queries per bucket and 8 planned queries per brief; the debate itself is capped at 12 research queries. Later rounds reuse the Evidence Registry instead of repeating exhausted or duplicated searches.
The Affirmative and Negative agents receive up to 6 deduplicated sources in context, while the Judge can receive up to 10. Evidence-aware research improves traceability by preserving source URLs and extracted passages for each argument and by giving the Judge a complete, deduplicated evidence dossier.
## AI Judge and Evaluation
The AI Judge receives the full debate transcript, Topic Analyst brief, evidence dossier, and citation-audit summary. Its JSON output is validated before a verdict is accepted.
### 100-point rubric
| Criterion | Weight |
|---|---:|
| Evidence Quality | 25 |
| Factual Accuracy | 25 |
| Logical Reasoning | 20 |
| Rebuttal Quality | 15 |
| Argument Completeness | 10 |
| Citation Integrity | 5 |
| **Total** | **100** |
- Every rubric key is required, numeric, and within range.
- Python calculates each side's 0–100 total.
- Python applies deterministic outcome rules; the model does not choose a verdict from unrestricted text.
- Missing fields, invalid JSON, invalid types, or out-of-range scores raise a visible Judge evaluation error.
- Invalid Judge output never silently becomes a 50/50 draw.
CHEIRAP supports claim classification in **Supported**, **Contradicted**, and **Unverified** categories. It also presents six point-by-point rubric comparisons with Pro and Con summaries, fact-check notes, and 0–10 normalized ratings.
### Citation integrity
Before prompting the Judge, Python extracts HTTP(S) URLs from debater text and compares them with the shared Evidence Registry and each message's own sources.
- An unregistered or fabricated URL receives a two-point citation-integrity subtraction.
- Citation integrity is capped at 2 once any violation exists.
- The audit is URL-presence-based; the Judge separately evaluates whether the retrieved evidence is relevant and accurate.
## Security and Reliability
CHEIRAP treats debate motion text and scraped webpage content as untrusted data:
- Prompt-injection phrases are detected and isolated as data.
- User motion control characters and excess whitespace are sanitized.
- Topic, message, and research limits bound input and output size.
- Evidence passages and research plans are isolated from the Judge and agent instructions.
- Research and extraction enforce retry and timeout controls.
- Provider, search, and debate query usage is bounded.
- Canonical source reuse reduces redundant and duplicate evidence.
- Citation URLs are audited and shown alongside the verdict.
- Judge requests have bounded retries and visible failure events.
- Provider/model selection is pinned when a debate starts.
- Debates are stored in memory and their emitted SSE events are retained for reconnect.
- Browser refreshes can restore and replay the stored debate event stream.
- A failed Judge evaluation can be retried without rerunning the debate rounds.
## Real-Time SSE Experience
The FastAPI backend streams debate activity to the React frontend using Server-Sent Events (SSE).
| Event | Purpose |
|---|---|
| `topic_brief` | Emits the normalized motion, definitions, scope, burdens, and research plan. |
| `status` | Reports which agent is thinking or idle and its current round. |
| `message` | Delivers an Affirmative or Negative turn and its cited sources. |
| `research_status` | Reports provider, result count, extraction count, and fallback activity. |
| `verdict` | Delivers the validated rubric verdict and claim verification. |
| `done` | Marks the stream as completed or stopped. |
| `error` | Reports validation, rejected-topic, provider, or Judge failures. |
The frontend parses and renders each event in real time, updates agent cards and round status, merges replayed events without duplication, and retains session state through browser storage.
## Additional Product Features
- Responsive landing page and live debate playground.
- Browser text-to-speech playback with queued per-agent voice synthesis.
- Persona-aware voice selection and replay controls for arguments and the verdict.
- Runtime provider and model switching while no debate is active.
- Observable research telemetry, provider fallback, source counts, and extraction results.
- Stored SSE event replay on reconnect and session recovery after refresh.
- PDF/print export through a dedicated print layout.
- Plain-text `.txt` export.
- GitHub-flavoured Markdown `.md` export with clickable citations.
- Judge-only retry after evaluation failure.
## Architecture
```mermaid
flowchart TD
    A[User submits debate motion] --> B[Topic Analyst]
    B --> C[Sanitize and normalize motion]
    C --> D[Create research plan]
    D --> E[Affirmative Agent]
    E --> F[Shared Evidence Registry]
    F --> G[Negative Agent]
    G --> H{More rounds?}
    H -->|Yes| E
    H -->|No| I[AI Judge]
    I --> J[Validate Judge JSON]
    J --> K[Python calculates rubric totals]
    K --> L[Python determines outcome]
    L --> M[Audit citations and classify claims]
    M --> N[Stream final verdict]
```
The diagram follows the implemented LangGraph stages: Topic Analyst, debater turns, shared evidence reuse, final Judge evaluation, Python validation/scoring, and SSE output.
## Technology Stack
| Area | Technology | Verified role |
|---|---|---|
| Language | Python | Backend orchestration and validation |
| API | FastAPI | REST, health, provider, and SSE endpoints |
| Agent orchestration | LangGraph | Topic, debate, evidence, and Judge state flow |
| UI | React | Interactive landing page and debate playground |
| UI language | TypeScript | Typed frontend components and SSE models |
| Build | Vite | Frontend development and production build |
| Styling | Tailwind CSS | Responsive application styling |
| Local LLM | Ollama | Default local model provider |
| Cloud LLM | NVIDIA NIM | NVIDIA-hosted model integration |
| Alternative cloud LLM | OpenRouter | OpenAI-compatible provider integration |
| Alternative cloud LLM | Z.AI / GLM | OpenAI-compatible provider integration |
| Search | Tavily | Primary web search provider |
| Search fallback | DuckDuckGo | Search fallback through the `ddgs` package |
| Extraction | Firecrawl | Prioritized webpage extraction |
| Streaming | Server-Sent Events | Real-time backend-to-browser updates |
## Local Setup and Installation
### Prerequisites
- Python 3.10 or newer.
- Node.js and npm.
- Ollama for the default local model.
- Optional API credentials for Tavily, Firecrawl, NVIDIA NIM, OpenRouter, or Z.AI / GLM.
### 1. Clone the repository
```bash
git clone https://github.com/heeraOp/cheirap.git
cd cheirap
```
### 2. Install and start Ollama
Install Ollama, start the local service, and pull CHEIRAP's default model:
```bash
ollama serve
ollama pull qwen3:4b-instruct-2507-q4_K_M
```
Keep Ollama running while using the local provider.
### 3. Configure the Python backend
```bash
cd backend
python -m venv .venv
# macOS / Linux
source .venv/bin/activate
# Windows PowerShell
# .venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
```
Create `backend/.env` for provider or search credentials. Ollama works without an API key:
```dotenv
LLM_PROVIDER=ollama
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=qwen3:4b-instruct-2507-q4_K_M
# Optional research providers
TAVILY_API_KEY=
FIRECRAWL_API_KEY=
# Optional cloud providers
NVIDIA_API_KEY=
NVIDIA_MODEL=nvidia/nemotron-3-ultra-550b-a55b
NVIDIA_TIMEOUT_SECONDS=180
OPENROUTER_API_KEY=
OPENROUTER_MODEL=meta-llama/llama-3.3-70b-instruct:free
GLM_API_KEY=
GLM_MODEL=glm-4.5-flash
```
Start the FastAPI backend:
```bash
python -m uvicorn main:app --reload --port 8000
```
The API is available at `http://localhost:8000`, with interactive documentation at `http://localhost:8000/docs`.
### 4. Install and run the React frontend
In a second terminal:
```bash
cd frontend
npm install
npm run dev
```
Open the Vite URL shown in the terminal, typically `http://localhost:5173`.
By default, the frontend connects to `http://localhost:8000`. To use another backend URL, create `frontend/.env.local`:
```dotenv
VITE_API_URL=http://localhost:8000
```
Restart the Vite development server after changing `VITE_API_URL`.
## Project Structure
```text
cheirap/
├── backend/
│   ├── main.py
│   ├── debate_graph.py
│   ├── topic_analysis.py
│   ├── research_pipeline.py
│   ├── llm_provider.py
│   ├── web_search.py
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── hooks/
│   │   ├── types/
│   │   └── utils/
│   ├── public/
│   └── package.json
├── docs/
│   ├── JUDGE_AND_RESEARCH.md
│   ├── photo_4.png
│   ├── photo_5.png
│   └── photo_6.png
└── README.md
```
## Quick Demonstration Script
1. Enter a debate motion in the live playground.
2. Start a 1-round or 2-round debate.
3. Show the Topic Analyst's normalized motion, definitions, scope, and burdens.
4. Display live agent progress and research telemetry.
5. Follow the Affirmative and Negative arguments turn by turn.
6. Open the Judge's evaluation and winner card.
7. Explain the 100-point rubric, deterministic scoring, and citation audit.
8. Review Supported, Contradicted, and Unverified claims.
9. Export the debate as PDF, TXT, or Markdown.
## Credits
**Project:** CHEIRAP — Multi-Agent AI Debate Arena
**Co-authored by:** Heera ([@heeraOp](https://github.com/heeraOp))
CHEIRAP is presented as a collaborative engineering project combining backend orchestration, evidence research, frontend interaction, and transparent AI evaluation.
