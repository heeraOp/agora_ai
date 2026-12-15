# Deploying Cheirap API to Render

The `production` branch hardens `backend/` for public cloud deployment on Render with CORS configuration, optional API-key authentication, per-IP sliding-window rate limiting, concurrency/memory caps, security headers, secret redaction, and SSE proxy keepalives.

## 1. Deploy on Render

### Option A: Blueprint (`render.yaml`)
1. Push/select the `production` branch in GitHub.
2. In Render, choose **New + -> Blueprint** and select this repository.
3. Render reads [`render.yaml`](../render.yaml) automatically (`rootDir: backend`).
4. Fill in the prompted environment variables (`CORS_ORIGINS`, your LLM key, and optional `API_AUTH_TOKEN`).

### Option B: Manual Web Service
- **Root Directory**: `backend`
- **Runtime**: `Python 3`
- **Build Command**: `pip install -r requirements.txt`
- **Start Command**:
  ```bash
  uvicorn main:app --host 0.0.0.0 --port $PORT --workers 1 --proxy-headers --forwarded-allow-ips="*"
  ```
- **Health Check Path**: `/api/health`

> **Why `--workers 1`?** Active debate runs and SSE replay buffers live in memory (`DEBATE_RUNS`). Running one async worker keeps `POST /api/debate/start` and `GET /api/debate/events/{debate_id}` consistent across reconnects.

## 2. Configure CORS for Your Frontend

Set `CORS_ORIGINS` (comma-separated, no trailing slashes) to your deployed frontend domain(s):

```env
ENVIRONMENT=production
CORS_ORIGINS=https://your-frontend.vercel.app,https://your-domain.com
```

Optional:
- `FRONTEND_URL` — single frontend origin convenience variable (merged into `CORS_ORIGINS`).
- `CORS_ORIGIN_REGEX` — regex for preview URLs, e.g. `^https://.*\\.vercel\\.app$`.
- `CORS_ALLOW_LOCALHOST` — defaults to `false` when `ENVIRONMENT=production` and `CORS_ORIGINS` is set; set `true` if you want local Vite (`localhost:5173`) to call the Render backend too.

## 3. API Protection Controls

| Feature | Environment Variables | Default |
| --- | --- | --- |
| **Bearer / API Key Auth** | `API_AUTH_TOKEN` (or `API_AUTH_TOKENS` CSV) | Disabled when empty; when set, requires `Authorization: Bearer <token>` or `X-API-Key: <token>` on `/api/*` (except `/api/health` and `/api/ready`) |
| **Provider Switch Guard** | `ALLOW_PROVIDER_SWITCH`, `ADMIN_API_TOKEN` | `true`; set `false` to lock provider/model to Render env vars, or set `ADMIN_API_TOKEN` to restrict `POST /api/provider` |
| **Per-IP Rate Limiting** | `RATE_LIMIT_ENABLED`, `RATE_LIMIT_DEBATE_PER_MINUTE`, `RATE_LIMIT_GENERAL_PER_MINUTE` | `true`, `10/min` on debate start/stream/retry, `120/min` on general endpoints |
| **Concurrency & Memory Caps** | `MAX_CONCURRENT_DEBATES`, `MAX_STORED_DEBATE_RUNS`, `DEBATE_RUN_TTL_SECONDS`, `DEBATE_TIMEOUT_SECONDS` | `5` concurrent, `100` stored, `3600s` TTL, `600s` run timeout |
| **SSE Keepalive** | `SSE_KEEPALIVE_SECONDS` | `15` seconds (`: keepalive` frames prevent proxy idle disconnects) |
| **Payload & Header Hardening** | `MAX_REQUEST_BODY_BYTES`, `ENABLE_DOCS`, `TRUST_PROXY_HEADERS` | `262144` bytes (256 KB), `ENABLE_DOCS=false` in `render.yaml`, `TRUST_PROXY_HEADERS=true` |

## 4. Endpoints Summary

- `GET /` — Service metadata.
- `GET /api/health` / `GET /health` — Liveness & active provider status (always HTTP 200 for Render health checks).
- `GET /api/ready` — Strict readiness probe (HTTP 200 when active provider is configured/reachable, HTTP 503 otherwise).
- `GET /api/models` — Selectable models per provider.
- `POST /api/provider` — Switch active provider/model when idle.
- `POST /api/debate/start` — Start background debate session (`{debate_id}`).
- `GET /api/debate/status/{debate_id}` — Poll session status/metadata.
- `GET /api/debate/events/{debate_id}` — Replay & stream SSE events.
- `POST /api/debate/stop/{debate_id}` — Cancel running debate session.
- `POST /api/debate/retry-judge/{debate_id}` & `POST /api/debate/retry-judge` — Retry Judge evaluation only.
- `POST /api/debate/stream` — Direct SSE debate stream.
