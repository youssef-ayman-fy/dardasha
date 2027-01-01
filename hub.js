// ============================================================================
// Third Place — Durable Object "Chat".
//
// One object holds every live socket: the matchmaking queue and the private
// two-person sessions are derived from the WebSocket attachments, so state
// survives hibernation (the object sleeps when nobody is talking and wakes on
// the next message). No fake partners, no hardcoded conversations: a match only
// happens when two real sockets are waiting at the same time.
// ============================================================================

import { classify } from './emotion.js';

const MAX_LEN = 400;
const RATE = { window: 6000, max: 7 };
const MAX_REPORTS = 500;

// ----------------------------------------------------------------- moderation
const BAD = [
  'شرموط', 'شرموطه', 'شراميط', 'قحبه', 'قحاب', 'عرص', 'معرص', 'خول', 'ديوث', 'زانيه',
  'عاهر', 'كسمك', 'كسم', 'طيز', 'زب', 'نيك', 'منيك', 'متناك', 'لبوه', 'خرا', 'يلعن',
  'كلب', 'كلبه', 'حقير', 'وسخ', 'قذر', 'غبي', 'تافه',
  'fuck', 'fuk', 'shit', 'bitch', 'cunt', 'dick', 'pussy', 'whore', 'slut', 'asshole', 'nigger', 'faggot'
];
const normAr = (s) => String(s).toLowerCase()
  .replace(/[\u0617-\u061A\u064B-\u0652\u0670\u0640]/g, '')
  .replace(/[\u0623\u0625\u0622]/g, '\u0627').replace(/\u0649/g, '\u064a').replace(/\u0629/g, '\u0647');

function moderate(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
  if (!clean) return { ok: false, reason: 'empty' };
  const n = normAr(clean);
  for (const w of BAD) {
    if (n.includes(normAr(w))) return { ok: false, reason: 'abuse' };
  }
  // links and handles are a spam vector in anonymous chat
  if (/(https?:\/\/|www\.|t\.me\/|wa\.me\/|\b\d{9,}\b|@[a-z0-9_]{4,})/i.test(clean)) {
    return { ok: false, reason: 'link' };
  }
  return { ok: true, text: clean };
}

// --------------------------------------------------------------------- helpers
const j = (o) => JSON.stringify(o);

export class Chat {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  // ---- sockets -------------------------------------------------------------
  sockets() {
    return this.state.getWebSockets();
  }

  att(ws) {
    try { return ws.deserializeAttachment() || {}; } catch { return {}; }
  }

  set(ws, patch) {
    const next = { ...this.att(ws), ...patch };
    try { ws.serializeAttachment(next); } catch {}
    return next;
  }

  send(ws, obj) {
    try { ws.send(j(obj)); } catch {}
  }

  broadcast(sid, obj, exceptWs) {
    for (const ws of this.sockets()) {
      const a = this.att(ws);
      if (a.sid && a.sid === sid && ws !== exceptWs) this.send(ws, obj);
    }
  }

  partnerOf(ws) {
    const a = this.att(ws);
    if (!a.sid) return null;
    for (const other of this.sockets()) {
      const b = this.att(other);
      if (b.sid === a.sid && b.seat !== a.seat) return other;
    }
    return null;
  }

  publicChar(char) {
    if (!char || typeof char !== 'object') return null;
    return {
      id: String(char.id || 'aurora').slice(0, 40),
      skin: String(char.skin || 'm2').slice(0, 12),
      hair: String(char.hair || 'short').slice(0, 16),
      hairColor: String(char.hairColor || '#241a16').slice(0, 9),
      outfit: String(char.outfit || 'casual').slice(0, 16),
      outfitColor: String(char.outfitColor || '#2b3550').slice(0, 9),
      accessory: String(char.accessory || 'none').slice(0, 16),
      height: Math.max(0.9, Math.min(1.1, Number(char.height) || 1))
    };
  }

  // ---- http ---------------------------------------------------------------
  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname.endsWith('/stats')) {
      const all = this.sockets().map((w) => this.att(w));
      return new Response(j({
        online: all.length,
        waiting: all.filter((a) => a.queued && !a.sid).length,
        sessions: new Set(all.filter((a) => a.sid).map((a) => a.sid)).size
      }), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected websocket', { status: 426 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.state.acceptWebSocket(server);
    this.set(server, {
      uid: crypto.randomUUID().slice(0, 12),
      seat: -1, sid: null, env: null, char: null, queued: false,
      t: Date.now(), rl: [], hist: [], name: 'stranger'
    });
    this.send(server, { type: 'hello' });
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---- messages ------------------------------------------------------------
  async webSocketMessage(ws, raw) {
    let m;
    try { m = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)); } catch { return; }
    if (!m || typeof m.op !== 'string') return;

    switch (m.op) {
      case 'ping':
        return this.send(ws, { type: 'pong', t: Date.now() });
      case 'hello':
        return this.onHello(ws, m);
      case 'queue':
        return this.onQueue(ws, m);
      case 'unqueue':
        this.set(ws, { queued: false });
        return this.send(ws, { type: 'idle' });
      case 'msg':
        return this.onMsg(ws, m);
      case 'typing':
        return this.onTyping(ws, m);
      case 'leave':
        return this.endSession(ws, { type: 'left' });
      case 'block':
        return this.onBlock(ws);
      case 'report':
        return this.onReport(ws, m);
      default:
        return;
    }
  }

  onHello(ws, m) {
    this.set(ws, {
      char: this.publicChar(m.char),
      env: typeof m.env === 'string' ? m.env.slice(0, 24) : null,
      name: String(m.name || 'stranger').slice(0, 24)
    });
    this.send(ws, { type: 'ready' });
  }

  onQueue(ws, m) {
    let a = this.att(ws);
    if (a.sid) this.endSession(ws, { type: 'left' });
    a = this.att(ws);
    const patch = {
      queued: true,
      char: this.publicChar(m.char) || a.char,
      env: typeof m.env === 'string' ? m.env.slice(0, 24) : a.env,
      name: String(m.name || a.name || 'stranger').slice(0, 24)
    };
    this.set(ws, patch);

    // find the longest-waiting real socket that is still queued
    let mate = null;
    let mateAtt = null;
    for (const other of this.sockets()) {
      if (other === ws) continue;
      const b = this.att(other);
      if (!b.queued || b.sid) continue;
      if (!mateAtt || (b.t || 0) < (mateAtt.t || 0)) { mate = other; mateAtt = b; }
    }

    if (!mate) {
      this.send(ws, { type: 'waiting', queue: 1 });
      return;
    }

    const sid = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    const env = (mateAtt.env || this.att(ws).env || 'cafe');
    const mine = this.att(ws);

    this.set(ws, { sid, seat: 1, queued: false, env, hist: [] });
    this.set(mate, { sid, seat: 0, queued: false, env, hist: [] });

    this.send(mate, {
      type: 'matched', sid, seat: 0, env,
      you: mateAtt.char, them: mine.char, themName: mine.name || 'stranger'
    });
    this.send(ws, {
      type: 'matched', sid, seat: 1, env,
      you: mine.char, them: mateAtt.char, themName: mateAtt.name || 'stranger'
    });
  }

  rateOk(ws) {
    const a = this.att(ws);
    const now = Date.now();
    const rl = (a.rl || []).filter((t) => now - t < RATE.window);
    if (rl.length >= RATE.max) {
      this.send(ws, { type: 'notice', code: 'slow', text: 'هدّى شوية 🙂' });
      return false;
    }
    rl.push(now);
    this.set(ws, { rl });
    return true;
  }

  onMsg(ws, m) {
    const a = this.att(ws);
    if (!a.sid) return this.send(ws, { type: 'notice', code: 'no-session' });
    if (!this.rateOk(ws)) return;

    const mod = moderate(m.text);
    if (!mod.ok) {
      return this.send(ws, {
        type: 'notice',
        code: mod.reason === 'link' ? 'link' : 'blocked',
        text: mod.reason === 'link' ? 'مش بنسمح باللينكات هنا' : 'الرسالة دي مش مسموحة'
      });
    }

    const hist = a.hist || [];
    const reading = classify(mod.text, { history: hist });
    this.set(ws, { hist: hist.concat(reading.anim).slice(-4) });

    const recipientSeat = a.seat === 0 ? 1 : 0;
    const payload = {
      type: 'msg',
      id: String(m.id || crypto.randomUUID()).slice(0, 40),
      from: a.seat,
      text: mod.text,
      at: Date.now(),
      react: { anim: reading.anim, intensity: reading.intensity, on: recipientSeat }
    };

    const partner = this.partnerOf(ws);
    if (partner) this.send(partner, payload);
    this.send(ws, { ...payload, self: true });
  }

  onTyping(ws, m) {
    const a = this.att(ws);
    if (!a.sid) return;
    const partner = this.partnerOf(ws);
    if (partner) this.send(partner, { type: 'typing', from: a.seat, on: !!m.on });
  }

  endSession(ws, notice) {
    const a = this.att(ws);
    const partner = this.partnerOf(ws);
    if (partner) {
      this.send(partner, notice);
      this.set(partner, { sid: null, seat: -1, queued: false, hist: [] });
    }
    this.set(ws, { sid: null, seat: -1, queued: false, hist: [] });
    this.send(ws, { type: 'session_end' });
  }

  async onBlock(ws) {
    const a = this.att(ws);
    const partner = this.partnerOf(ws);
    if (partner) {
      const b = this.att(partner);
      try {
        await this.state.storage.put(`block:${a.uid}:${b.uid}`, Date.now());
        await this.state.storage.put(`block:${b.uid}:${a.uid}`, Date.now());
      } catch {}
    }
    this.endSession(ws, { type: 'blocked_by_partner' });
  }

  async onReport(ws, m) {
    const a = this.att(ws);
    const partner = this.partnerOf(ws);
    const b = partner ? this.att(partner) : null;
    try {
      const list = (await this.state.storage.get('reports')) || [];
      list.push({
        at: Date.now(),
        by: a.uid,
        against: b ? b.uid : null,
        reason: String(m.reason || 'other').slice(0, 40),
        excerpt: String(m.excerpt || '').slice(0, 200),
        env: a.env
      });
      await this.state.storage.put('reports', list.slice(-MAX_REPORTS));
    } catch {}
    this.endSession(ws, { type: 'reported' });
  }

  async webSocketClose(ws) {
    const a = this.att(ws);
    if (a.sid) this.endSession(ws, { type: 'left' });
  }

  async webSocketError(ws) {
    const a = this.att(ws);
    if (a.sid) this.endSession(ws, { type: 'left' });
  }
}
