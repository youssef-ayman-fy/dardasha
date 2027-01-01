// ============================================================================
// Third Place — Cloudflare Worker entry.
//   /api/ws      websocket  -> Durable Object "Chat" (matchmaking + sessions)
//   /api/health  json       -> live counters straight from the object
//   everything else         -> the built single-page app, served from static.js
// ============================================================================

import STATIC from './static.js';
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

function assetResponse(path) {
  const item = STATIC[path];
  if (!item) return null;
  const isHtml = path.endsWith('.html') || path === '/';
  const headers = isHtml
    ? HTML_HEADERS
    : {
        'content-type': item.t,
        'cache-control': 'public, max-age=3600',
        'x-content-type-options': 'nosniff'
      };
  return new Response(item.b, { status: 200, headers });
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
          ...stats
        }),
        { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }
      );
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('method not allowed', { status: 405 });
    }

    let res = assetResponse(path);
    if (!res && !/\.[a-z0-9]+$/i.test(path)) res = assetResponse('/index.html');
    if (!res) return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    return res;
  }
};
