/**
 * Optional Cloudflare Pages Function proxy for `/api/*`.
 *
 * When `VITE_API_URL` is omitted in production, the frontend calls same-origin `/api/*`.
 * Set `BACKEND_API_URL` (e.g. `https://cheirap-api.onrender.com`) and optional secret
 * `BACKEND_API_KEY` (matching Render's `API_AUTH_TOKEN`) in Cloudflare Pages Settings ->
 * Environment Variables. This avoids browser CORS issues and keeps API tokens off the client.
 */

interface PagesEnv {
  BACKEND_API_URL?: string;
  BACKEND_API_KEY?: string;
}

interface PagesEventContext {
  request: Request;
  env: PagesEnv;
}

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

function jsonError(status: number, detail: string): Response {
  return new Response(JSON.stringify({ detail }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

export async function onRequest(context: PagesEventContext): Promise<Response> {
  const { request, env } = context;
  const rawBackend = (env.BACKEND_API_URL ?? '').trim().replace(/\/+$/, '');

  if (!rawBackend) {
    return jsonError(
      503,
      'Cloudflare Pages API proxy is not configured. Set BACKEND_API_URL in Cloudflare Pages environment variables, or rebuild with VITE_API_URL.'
    );
  }

  let backendUrl: URL;
  try {
    backendUrl = new URL(rawBackend);
  } catch {
    return jsonError(500, 'Invalid BACKEND_API_URL configured on Cloudflare Pages.');
  }

  if (backendUrl.protocol !== 'https:' && backendUrl.protocol !== 'http:') {
    return jsonError(500, 'BACKEND_API_URL must start with https:// or http://.');
  }

  const incomingUrl = new URL(request.url);
  if (backendUrl.host === incomingUrl.host) {
    return jsonError(500, 'BACKEND_API_URL cannot point to the same Cloudflare Pages host.');
  }

  const targetUrl = `${backendUrl.origin}${incomingUrl.pathname}${incomingUrl.search}`;

  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
      headers.set(key, value);
    }
  });

  const clientIp = request.headers.get('cf-connecting-ip');
  if (clientIp && !headers.has('x-forwarded-for')) {
    headers.set('x-forwarded-for', clientIp);
  }
  headers.set('x-forwarded-proto', incomingUrl.protocol.replace(':', ''));

  const backendKey = (env.BACKEND_API_KEY ?? '').trim();
  if (backendKey) {
    headers.set('X-API-Key', backendKey);
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';

  try {
    const upstream = await fetch(targetUrl, {
      method,
      headers,
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
    });

    const responseHeaders = new Headers();
    upstream.headers.forEach((value, key) => {
      if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
        responseHeaders.set(key, value);
      }
    });
    if (!responseHeaders.has('cache-control')) {
      responseHeaders.set('Cache-Control', 'no-store');
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch {
    return jsonError(502, 'Unable to reach upstream Cheirap API backend.');
  }
}
