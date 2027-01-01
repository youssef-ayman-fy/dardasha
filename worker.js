// ============================================================================
// Third Place — Cloudflare Worker entry.
//   /api/ws      websocket  -> Durable Object "Chat" (matchmaking + sessions)
//   /api/health  json       -> live counters straight from the object
//   everything else         -> the built single-page app, served from static.js
// ============================================================================

import CODE from './app68b.js';
import BIN from './bin63.js';
import PREVIEW from './app51.js';
import PBIN from './bin34.js';

const STATIC = { ...CODE, ...BIN };
const PRE = { ...PREVIEW, ...PBIN };
export { Chat } from './hub.js';

const HTML_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-cache',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' wss: ws:; " +
    "media-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'none'"
};

const decoded = new Map();
function bytes(b64) {
  let v = decoded.get(b64.length + ':' + b64.slice(0, 24));
  if (!v) {
    const bin = atob(b64);
    v = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) v[i] = bin.charCodeAt(i);
    decoded.set(b64.length + ':' + b64.slice(0, 24), v);
  }
  return v;
}

function cacheFor(path) {
  // hashed asset names can be cached hard; fixed names must revalidate
  return /[.-][a-f0-9]{8,}\.(js|css|woff2|png|jpg|jpeg|webp|glb)$/i.test(path)
    ? 'public, max-age=31536000, immutable'
    : 'no-cache';
}

function etagOf(item) {
  return '"' + (item.b64 ? item.b64.length + '-' + item.b64.slice(0, 16) : 't' + item.b.length) + '"';
}

function assetResponse(path, request, map = STATIC) {
  const item = map[path];
  if (!item) return null;
  const isHtml = path.endsWith('.html') || path === '/';
  const cache = isHtml ? 'no-cache' : cacheFor(path);
  const etag = etagOf(item);
  const headers = {
    'content-type': item.t,
    'cache-control': cache,
    etag,
    'x-content-type-options': 'nosniff'
  };
  if (item.enc) {
    headers['content-encoding'] = item.enc;
    headers['vary'] = 'accept-encoding';
  }
  if (request && request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers });
  }
  const body = item.b64 ? bytes(item.b64) : item.b;
  return new Response(body, { status: 200, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/api/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('expected websocket', { status: 426 });
      }
      const id = env.CHAT.idFromName('hub');
      return env.CHAT.get(id).fetch(request);
    }

    if (path === '/api/health') {
      let stats = { online: 0, waiting: 0, sessions: 0 };
      try {
        const id = env.CHAT.idFromName('hub');
        const res = await env.CHAT.get(id).fetch(new Request('https://do/stats'));
        stats = await res.json();
      } catch {}
      return new Response(
        JSON.stringify({
          ok: true,
          app: 'the-third-place',
          version: '1.0.0',
          envs: 7,
          characters: 12,
          assets: Object.keys(STATIC).length,
          preview: Object.keys(PRE).length,
          ...stats
        }),
        { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }
      );
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('method not allowed', { status: 405 });
    }

    // preview build lives under /b13/ so an unverified bundle is never what the
    // default URL serves
    if (path === '/b13' || path.startsWith('/b13/')) {
      const inner = path.replace(/^\/b13/, '') || '/';
      let pres = assetResponse(inner, request, PRE);
      if (!pres && !/\.[a-z0-9]+$/i.test(inner)) pres = assetResponse('/index.html', request, PRE);
      if (pres) return pres;
    }

    let res = assetResponse(path, request);
    if (!res && !/\.[a-z0-9]+$/i.test(path)) res = assetResponse('/index.html', request);
    if (!res) return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    return res;
  }
};
