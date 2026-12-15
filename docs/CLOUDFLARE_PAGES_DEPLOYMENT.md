# Deploying Cheirap Frontend to Cloudflare Pages

The `production` branch configures `frontend/` for Cloudflare Pages with security/cache headers (`_headers`), SPA fallback routing (`_redirects`), Node version pinning (`.node-version`), SSE reconnect resilience, and an optional edge `/api/*` proxy (`functions/api/[[path]].ts`).

## 1. Cloudflare Pages Build Settings

In **Workers & Pages -> Create -> Pages -> Connect to Git** (select branch `production`):

- **Framework preset**: `Vite`
- **Root directory**: `frontend`
- **Build command**: `npm run build`
- **Build output directory**: `dist`
- **Node version**: Automatically read from `frontend/.node-version` (`22.12.0`, matching Vite 8's `^20.19.0 || >=22.12.0` requirement). You may also set `NODE_VERSION=22.12.0`.

## 2. Connect to Your Render Backend (Pick One Option)

### Option A (Recommended): Same-Origin Edge Proxy (Zero CORS & Secret Token Safe)
Leave `VITE_API_URL` unset. The frontend calls `/api/*` on your Cloudflare Pages origin, and [`frontend/functions/api/[[path]].ts`](../frontend/functions/api/%5B%5Bpath%5D%5D.ts) streams requests/SSE directly to Render.

Set these **runtime** environment variables in **Cloudflare Pages -> Settings -> Environment Variables** (both Production and Preview if desired):

- `BACKEND_API_URL` = `https://<your-render-service>.onrender.com`
- `BACKEND_API_KEY` = *(optional)* your Render `API_AUTH_TOKEN` secret (never exposed in browser JS)

### Option B: Direct Browser-to-Render CORS
If you want the browser to call Render directly without using the Pages Function proxy:

1. In **Cloudflare Pages -> Settings -> Environment Variables** (Build-time):
   - `VITE_API_URL` = `https://<your-render-service>.onrender.com`
   - `VITE_API_KEY` = *(optional)* only if Render `API_AUTH_TOKEN` is enabled and you want client-side header auth
2. In **Render -> Environment**:
   - `CORS_ORIGINS` = `https://<your-project>.pages.dev` (plus any custom domain, comma-separated, no trailing slash)
   - `CORS_ORIGIN_REGEX` = `^https://.*\\.<your-project>\\.pages\\.dev$` *(optional, for Cloudflare Pages preview URLs)*

## 3. Built-in Production Behavior

- **Security & Cache Headers**: [`frontend/public/_headers`](../frontend/public/_headers) adds `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, disables caching on `/index.html`, and caches immutable `/assets/*` for 1 year.
- **SPA Routing**: [`frontend/public/_redirects`](../frontend/public/_redirects) rewrites non-asset paths to `/index.html` with HTTP `200`.
- **SSE Edge Resilience**: `useDebate` ignores `: keepalive` comments and automatically reconnects (up to 2 attempts using `?after=<cursor>`) if an edge connection drops before receiving `done` or `error`.
