interface ViteEnvLike {
  VITE_API_URL?: string;
  VITE_API_KEY?: string;
  DEV?: boolean;
}

function getViteEnv(): ViteEnvLike {
  const meta = import.meta as unknown as { env?: ViteEnvLike };
  return meta.env ?? {};
}

/**
 * Resolve the backend API base URL:
 * 1. Explicit `VITE_API_URL` (trailing slashes stripped) when set.
 * 2. Local FastAPI dev server (`http://localhost:8000`) during Vite dev mode.
 * 3. Empty string (`''`, same-origin `/api/*`) in production so Cloudflare Pages
 *    Functions proxy (`functions/api/[[path]].ts`) works with zero CORS setup.
 */
export function resolveApiBaseUrl(
  rawUrl: string | undefined = getViteEnv().VITE_API_URL,
  isDev: boolean = Boolean(getViteEnv().DEV)
): string {
  const trimmed = (rawUrl ?? '').trim().replace(/\/+$/, '');
  if (trimmed) return trimmed;
  return isDev ? 'http://localhost:8000' : '';
}

export const API_BASE_URL = resolveApiBaseUrl();

/** Build request headers including optional `X-API-Key` when `VITE_API_KEY` is configured. */
export function getApiHeaders(
  extra: Record<string, string> = {},
  rawApiKey: string | undefined = getViteEnv().VITE_API_KEY
): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const apiKey = (rawApiKey ?? '').trim();
  if (apiKey) {
    headers['X-API-Key'] = apiKey;
  }
  return headers;
}

/** Parse JSON responses safely, catching accidental HTML responses from SPA fallbacks. */
export async function parseJsonResponse<T>(response: Response): Promise<T> {
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (!contentType.includes('application/json')) {
    throw new Error(
      'Backend API returned non-JSON content. Configure VITE_API_URL or Cloudflare Pages BACKEND_API_URL.'
    );
  }
  return (await response.json()) as T;
}

/** Extract a human-readable error message from a failed API response. */
export async function extractApiError(
  response: Response,
  fallback: string
): Promise<string> {
  try {
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('application/json')) {
      const errJson = (await response.json()) as { detail?: unknown; message?: unknown };
      if (errJson?.detail) return String(errJson.detail);
      if (errJson?.message) return String(errJson.message);
    }
  } catch {
    // Fall back to HTTP status string below.
  }
  return fallback;
}
