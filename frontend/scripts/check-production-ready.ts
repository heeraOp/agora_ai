import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  extractApiError,
  getApiHeaders,
  parseJsonResponse,
  resolveApiBaseUrl,
} from '../src/config/api.ts';
import { onRequest } from '../functions/api/[[path]].ts';

// 1. API base URL resolution for dev vs Cloudflare Pages production
assert.equal(
  resolveApiBaseUrl('https://cheirap-api.onrender.com///', false),
  'https://cheirap-api.onrender.com'
);
assert.equal(resolveApiBaseUrl(undefined, true), 'http://localhost:8000');
assert.equal(resolveApiBaseUrl(undefined, false), '');
assert.equal(resolveApiBaseUrl('   ', false), '');

// 2. Auth header injection
assert.deepEqual(getApiHeaders({ 'Content-Type': 'application/json' }, ''), {
  'Content-Type': 'application/json',
});
assert.deepEqual(
  getApiHeaders({ 'Content-Type': 'application/json' }, '  secret-key-123  '),
  {
    'Content-Type': 'application/json',
    'X-API-Key': 'secret-key-123',
  }
);

// 3. JSON & error parsing safeguards
const htmlResponse = new Response('<!doctype html><html></html>', {
  status: 200,
  headers: { 'Content-Type': 'text/html; charset=utf-8' },
});
await assert.rejects(() => parseJsonResponse(htmlResponse), /non-JSON content/i);

const jsonOk = new Response(JSON.stringify({ status: 'ok' }), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
});
assert.deepEqual(await parseJsonResponse<{ status: string }>(jsonOk), {
  status: 'ok',
});

const jsonErr = new Response(JSON.stringify({ detail: 'Rate limit exceeded' }), {
  status: 429,
  headers: { 'Content-Type': 'application/json' },
});
assert.equal(await extractApiError(jsonErr, 'Fallback'), 'Rate limit exceeded');

// 4. Cloudflare Pages static files presence
const frontendDir = resolve(import.meta.dirname, '..');
assert.ok(existsSync(resolve(frontendDir, 'public/_headers')));
assert.ok(existsSync(resolve(frontendDir, 'public/_redirects')));
assert.ok(existsSync(resolve(frontendDir, '.node-version')));
assert.ok(existsSync(resolve(frontendDir, 'wrangler.jsonc')));
const wranglerCfg = JSON.parse(readFileSync(resolve(frontendDir, 'wrangler.jsonc'), 'utf8')) as {
  name?: string;
  compatibility_date?: string;
  assets?: { directory?: string; not_found_handling?: string };
};
assert.equal(wranglerCfg.name, 'cheirap');
assert.ok(wranglerCfg.compatibility_date);
assert.equal(wranglerCfg.assets?.directory, './dist');
assert.equal(wranglerCfg.assets?.not_found_handling, 'single-page-application');
assert.match(readFileSync(resolve(frontendDir, 'public/_redirects'), 'utf8'), /\/index\.html\s+200/);

// 5. Cloudflare Pages Function proxy behavior
const missingBackendResp = await onRequest({
  request: new Request('https://cheirap.pages.dev/api/health'),
  env: {},
});
assert.equal(missingBackendResp.status, 503);

const sameHostResp = await onRequest({
  request: new Request('https://cheirap.pages.dev/api/health'),
  env: { BACKEND_API_URL: 'https://cheirap.pages.dev' },
});
assert.equal(sameHostResp.status, 500);

const origFetch = globalThis.fetch;
let capturedUrl = '';
let capturedKey = '';
let capturedXff = '';
globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
  capturedUrl = String(input);
  const hdrs = new Headers(init?.headers);
  capturedKey = hdrs.get('X-API-Key') ?? '';
  capturedXff = hdrs.get('x-forwarded-for') ?? '';
  return new Response(JSON.stringify({ status: 'ok' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};

try {
  const proxiedResp = await onRequest({
    request: new Request('https://cheirap.pages.dev/api/debate/status/abc?foo=1', {
      headers: { 'cf-connecting-ip': '203.0.113.5' },
    }),
    env: {
      BACKEND_API_URL: 'https://cheirap-api.onrender.com/',
      BACKEND_API_KEY: 'edge-secret-token',
    },
  });
  assert.equal(proxiedResp.status, 200);
  assert.equal(capturedUrl, 'https://cheirap-api.onrender.com/api/debate/status/abc?foo=1');
  assert.equal(capturedKey, 'edge-secret-token');
  assert.equal(capturedXff, '203.0.113.5');
} finally {
  globalThis.fetch = origFetch;
}

console.log('All Cloudflare Pages production checks passed.');
