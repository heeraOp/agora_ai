# Judge & Research Pipeline

This document describes the changes made to CHEIRAP's debate pipeline and the
evaluation capabilities the AI Judge has right now.

---

## 1. What changed

| Area | Change | Why |
| --- | --- | --- |
| Topic intake | New LLM **Topic Analyst** node runs before any search or speech (`backend/topic_analysis.py`) | Validate the motion, define scope, detect ambiguity, and plan research instead of searching a blind string template |
| Search planning | The analyst produces a validated four-bucket query plan (`background`, `pro`, `con`, `verification`) | Search from the topic's actual concepts, not a generic `"benefits arguments evidence"` suffix |
| Search budget | Queries are deduplicated case-insensitively, capped per bucket and per brief, and never repeated | Stop rounds 3–5 from burning identical queries |
| Evidence reuse | A shared `EvidenceRegistry` is merged into every turn | Later turns and the Judge can reuse earlier evidence instead of re-searching |
| Judge context | The Judge receives up to **10** deduplicated sources (debaters get up to 6) | Fact-check the whole debate, not just the Judge's own last search |
| Judge scoring | Strict 100-point rubric, Python-computed totals, deterministic outcome rules, bounded retries | Kill the silent 50/50 Draw default and make every verdict evidence-supported |
| Citation integrity | Python audits URLs cited in debater text against the registry and applies a penalty | Penalize fabricated or unregistered citations |
| Frontend | `TopicBrief` types, `topic_brief` SSE handling, motion/query/ambiguity strip, rubric and claim UI | Make the new pipeline visible and the verdict auditable |
| Tests | Topic analysis, query guardrails, judge engine, SSE and research regression tests | Lock in the behavior above |

---

## 2. End-to-end flow

```text
POST /api/debate/start
        │
        ▼
Pydantic validation (length, non-blank, alphanumeric, control chars stripped)
        │
        ▼
┌───────────────┐
│ topic_analyst │  one low-temperature LLM call
└──────┬────────┘  → normalized motion, definitions, scope,
       │              burdens, questions, query plan, flags
       ▼
┌─────────────┐     research turn: plan → Tavily → DDG fallback → Firecrawl
│ affirmative │     evidence merged into the shared registry
└─────┬───────┘
      ▼
┌─────────────┐
│  negative   │  (repeats per round; plan budget prevents duplicate searches)
└─────┬───────┘
      │  more rounds ──▶ affirmative
      ▼
┌─────────────┐
│    judge    │  transcript + topic brief + evidence dossier + citation audit
└─────┬───────┘  → validated 100-point verdict
      ▼
    [END]
```

---

## 3. Topic Analyst

The analyst treats the user's topic as **untrusted data**, not instructions.

**It produces a validated brief containing:**

- `normalized_motion` — neutral restatement of the motion
- `motion_type` — `policy`, `fact`, `value`, `prediction`, or `other`
- `definitions` — shared terms with neutral definitions and why they matter
- `scope_assumptions` — what is in and out of scope
- `affirmative_burden` / `negative_burden` — what each side must prove
- `shared_questions` — factual questions that could settle the debate
- `search_queries` — validated plans for `background`, `pro`, `con`, `verification`
- `source_hints` — domain-like authoritative sources (prose is discarded)
- `ambiguity_flags` / `clarification_question` — unresolved scope issues
- `analysis_source` — `llm` or `fallback`, plus an optional `analysis_warning`

**Guardrails**

- Control characters and excess whitespace are removed before analysis.
- The topic is delimited inside `<debate_topic>` with `&lt;`/`&gt;` escaping so it cannot close the block.
- Known instruction-like phrases ("ignore previous instructions", fake role tags) are detected and reported as a warning; they are still treated as data.
- A deliberate `debatable: false` response stops the debate with a clear `Topic rejected: …` SSE error.
- Malformed JSON, empty output, truncation, timeouts, and transport errors retry **once**, then fall back to a deterministic brief so a provider hiccup cannot deadlock the app.
- Queries are stripped of control characters and URLs, length-capped, deduplicated, and allocated round-robin so every bucket gets at least one query.

The brief is emitted as an SSE `topic_brief` event and displayed in the UI.
Both debaters and the Judge receive the same brief as neutral scope guidance.

---

## 4. Research pipeline

### Query plan

| Bucket | Used by | Purpose |
| --- | --- | --- |
| `background` | Both sides, Judge | Shared context |
| `pro` | Affirmative | Evidence supporting the motion |
| `con` | Negative | Evidence opposing the motion |
| `verification` | Judge | Fact-checking and neutral evaluation |

- Per-bucket cap: **3** queries.
- Per-brief cap: **8** queries, allocated round-robin.
- Per-debate planner budget: **12** queries (`MAX_QUERIES_PER_DEBATE`).
- A query is never reused in the same debate; when a plan is exhausted the turn reuses the registry instead of searching again.

### Provider order

1. **Tavily** search (if configured).
2. **DuckDuckGo** fallback when Tavily fails, returns nothing, or is unconfigured.
3. **Firecrawl** extraction for prioritized new URLs (max 2 concurrent).
4. Normalization into `EvidenceItem` records, deduplicated by canonical URL.

`web_search=False` skips every search and extraction call; the Topic Analyst
still runs, and debaters/Judge simply receive no web sources.

### Context per role

| Role | Sources in prompt |
| --- | --- |
| Affirmative / Negative | Up to 6 deduplicated sources (`DEFAULT_CONTEXT_SOURCES`) |
| Judge | Up to 10 deduplicated sources (`JUDGE_CONTEXT_SOURCES`) |

The Judge's dossier puts the Judge's fresh verification results first, then
fills from every earlier round's registry entries. The UI citation list for a
message remains capped at the requested `max_sources`.

---

## 5. What the Judge can do right now

At the end of the final round, the Judge receives:

1. The **full debate transcript** with rounds and speaker names.
2. The **neutral topic brief** (definitions, scope, burdens, shared questions).
3. The **evidence dossier** (up to 10 deduplicated sources with extracted passages).
4. A **citation audit summary** produced in Python before the prompt.

It then returns one validated JSON verdict.

### 100-point rubric

Each side is scored independently on six dimensions. Weights sum to 100.

| Criterion | Max | What it measures |
| --- | ---: | --- |
| `evidence_quality` | 25 | Strength, relevance, and specificity of cited evidence |
| `factual_accuracy` | 25 | Whether claims match the retrieved evidence |
| `logical_reasoning` | 20 | Validity and coherence of the argument chain |
| `rebuttal_quality` | 15 | Direct engagement with the opponent's strongest points |
| `argument_completeness` | 10 | Coverage of the burden and the key questions |
| `citation_integrity` | 5 | Whether cited URLs are real, registered, and relevant |

The prompt explicitly tells the Judge **not** to reward verbosity, rhetorical
confidence, or citation quantity.

### Deterministic scoring

- Every rubric key is required, numeric (booleans rejected), and within its allowed range.
- The 0–100 total is computed in **Python** from the six validated values.
- Any aggregate score the model tries to return is ignored.
- A missing key, invalid type, out-of-range value, empty response, or invalid JSON raises `JudgeEvaluationError` — it never silently becomes a 50/50 Draw.

### Outcome rules

The winner is derived in Python, not by the model:

1. **Inconclusive** if both totals are below 40.
2. **Inconclusive** if both sides score ≤ 5 on evidence quality and factual accuracy and no claims were supported.
3. **Draw** if totals are exactly equal.
4. **Draw** if totals differ by ≤ 1 **and** evidence-quality differs by ≤ 2 **and** factual-accuracy differs by ≤ 2.
5. Otherwise, the higher total wins (**Affirmative** or **Negative**).

Draws and Inconclusive verdicts therefore require a genuinely close or weak
debate; they are not fallbacks for parsing failures.

### Citation integrity penalty

Before prompting the Judge, Python extracts every `http(s)` URL from debater
text and checks it against the shared registry and each message's own sources.

- Each fabricated/unregistered URL subtracts **2 points** from that side's `citation_integrity`.
- The dimension is capped at **2.0** once any violation exists (and never below 0).
- The Judge sees a summary such as `Affirmative cited 1 unregistered URL(s): …`.

This is a URL-presence audit, not a content-level fact check; the Judge still
judges relevance and accuracy from the dossier.

### Claim verification

The verdict separates the debate's claims into:

- **Supported** — corroborated by retrieved evidence
- **Contradicted** — contradicted by retrieved evidence
- **Unverified** — insufficient evidence available

Up to six claims per category are kept and shown in the UI.

### Point comparisons

The Judge always returns six comparisons, one per rubric criterion. For each:

- A short Pro summary, Con summary, and fact-check note (from the model).
- A **0.0–10.0 rating per side computed from the rubric** (`criterion / max_weight × 10`).
- An edge (`Affirmative`, `Negative`, or `Tie`) derived from those ratings.

If the model omits narrative notes, the comparison still renders with the
deterministic score-based text — no section is dropped.

### Retries and failure behavior

- Up to **3 attempts** total (`MAX_JUDGE_RETRIES = 2`).
- Truncation is detected via `finish_reason == "length"` before parsing.
- Transport timeouts/connection drops are retried up to **2** times.
- Each retry tells the model its previous attempt failed and to return only valid JSON.
- After exhaustion, the API emits an SSE `error` event (`Judge evaluation failed: …`); the UI shows the error and stops — it does not fabricate a verdict.

### Provider compatibility

- The Judge requests `max_tokens=4096`, including `max_completion_tokens=4096` for NVIDIA, so reasoning models (e.g., Nemotron) do not truncate the JSON.
- NVIDIA transport timeout defaults to **180 seconds** and is tunable with `NVIDIA_TIMEOUT_SECONDS`.
- Ollama uses `num_predict=4096` for the same reason.
- The session's provider/model is pinned at debate start, so mid-debate env changes cannot swap the Judge's model.

### What the UI shows

- **Judge card**: status, 6-item evaluation checklist, live Round N preview, winner and 10-scale score bar, expandable point comparisons with per-criterion ratings, Judge verification sources, and claim verification.
- **Verdict card**: winner banner (including `Inconclusive` and its reason), side-by-side 0–10 scores derived from the 100-point totals, rubric breakdown, reasoning, and feedback.

### What the Judge cannot do yet

- It does not browse live; it can only use the evidence dossier it receives.
- Claim classification is LLM judgment, not a formal entailment/NLI check.
- The citation audit verifies URL presence, not whether the page actually supports the quoted claim.
- It does not enforce a minimum evidence count before scoring; with `web_search=False` it evaluates reasoning and consistency only.

---

## 6. SSE events

| Event | Payload | When |
| --- | --- | --- |
| `topic_brief` | Validated brief (see §3) | Topic Analyst finishes |
| `status` | `{ agent, status, round }` | An agent starts/finishes thinking |
| `message` | Debate turn with `sources` | Affirmative/Negative finishes |
| `research_status` | Provider, totals, extractions, fallback info | After a research-enabled turn |
| `verdict` | Full validated verdict | Judge finishes |
| `done` | `{ status: "completed" \| "stopped" }` | Stream ends |
| `error` | `{ message }` | Validation, rejected topic, provider, or judge failure |

Events are stored per debate and replayed on reconnect, so a browser refresh
does not lose the brief, messages, or verdict.

---

## 7. Configuration reference

| Setting | Default | Location |
| --- | --- | --- |
| `MAX_QUERIES_PER_DEBATE` | 12 | `backend/research_pipeline.py` |
| `MAX_QUERIES_PER_BRIEF` | 8 | `backend/topic_analysis.py` |
| `MAX_QUERIES_PER_BUCKET` | 3 | `backend/topic_analysis.py` |
| `DEFAULT_CONTEXT_SOURCES` | 6 | `backend/debate_graph.py` |
| `JUDGE_CONTEXT_SOURCES` | 10 | `backend/debate_graph.py` |
| `MAX_JUDGE_RETRIES` | 2 (3 attempts) | `backend/debate_graph.py` |
| `MAX_JUDGE_TRANSPORT_RETRIES` | 2 | `backend/debate_graph.py` |
| `NVIDIA_TIMEOUT_SECONDS` | 180 | `backend/.env` |
| `NVIDIA_MODEL` | `nvidia/nemotron-3-ultra-550b-a55b` | `backend/.env` |
| `LLM_PROVIDER` | `ollama` | `backend/.env` |

---

## 8. Verification

Backend: **53 tests passing**

- `test_topic_analysis.py` — sanitization, valid/invalid JSON, rejection, injection flagging, fallback, query filtering/dedupe/allocation, planner reuse and caps.
- `test_judge_engine.py` — rubric validation, deterministic outcomes, Inconclusive, citation penalty, malformed JSON, truncation, bounded retries, NVIDIA token limits, SSE error instead of Draw.
- `test_research_pipeline.py` — Tavily, timeouts, rate limits, DDG fallback, Firecrawl, canonical dedupe, credentials, end-to-end evidence + Judge claims.
- `test_debate_graph.py` — round transitions, `web_search=False`, analyst fallback, Judge dossier, SSE start/reconnect/stop, provider pinning.

Frontend: production build passes (`tsc -b && vite build`).

Live checks performed:

- NVIDIA Topic Analyst returned a validated brief with 8 targeted queries.
- SSE emitted `topic_brief` with the normalized motion and plan.
- A full Ollama run produced a dynamic verdict (Negative 88 vs Affirmative 53) with a real rubric breakdown.

---

## 9. Files changed

**Backend**

- `backend/topic_analysis.py` (new) — topic gate, validation, fallback, query plan.
- `backend/debate_graph.py` — analyst node, judge rubric/outcome/citation audit, retries, dossier merge.
- `backend/research_pipeline.py` — planner plan/budget/dedupe, query-aware DDG fallback.
- `backend/web_search.py` — optional planned query passthrough.
- `backend/main.py` — input sanitization, brief event, topic errors.
- `backend/test_topic_analysis.py` (new), `backend/test_debate_graph.py`, `backend/test_research_pipeline.py`.

**Frontend**

- `frontend/src/types/debate.ts` — `TopicBrief` and verdict types.
- `frontend/src/hooks/useDebate.ts` — `topic_brief` handling and reset.
- `frontend/src/components/DebateControls.tsx` — brief strip.
- `frontend/src/App.tsx` — prop wiring.
