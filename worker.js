// دردشة — نسخة Cloudflare Workers (نفس الـendpoints والـSSE)
import STATIC from './static.js';
import { censor, isSpam, validNickname } from './moderation.js';

const ROOMS = [
  { id: 'general', emoji: '💬', name: 'الدردشة العامة', desc: 'اتكلم في أي حاجة', topic: 'قول حاجة حلوة حصلتلك النهاردة', tags: ['دردشة', 'شات عربي', 'تعارف'] },
  { id: 'sport', emoji: '⚽', name: 'كورة', desc: 'ماتشات وتحليلات', topic: 'مين أحسن لاعب في الدوري المصري دلوقتي؟', tags: ['كورة', 'الدوري المصري', 'الأهلي', 'الزمالك'] },
  { id: 'feelings', emoji: '💭', name: 'فضفضة', desc: 'اتكلم براحتك', topic: 'إيه الحاجة اللي مضايقاك ومش قلتلها لحد؟', tags: ['فضفضة', 'دعم نفسي'] },
  { id: 'exams', emoji: '📚', name: 'امتحانات', desc: 'مذاكرة وأسئلة', topic: 'إيه أصعب مادة عندك؟', tags: ['امتحانات', 'ثانوية عامة', 'مذاكرة'] },
  { id: 'dala3', emoji: '🍬', name: 'دلع', desc: 'كلام لطيف وضحك', topic: 'إيه أحلى كومبليمنت سمعته؟', tags: ['دلع', 'ضحك'] },
  { id: 'food', emoji: '🍕', name: 'أكل', desc: 'أكلات ومطاعم', topic: 'إيه أحسن أكلة أكلتها الأسبوع ده؟', tags: ['أكل', 'مطاعم', 'وصفات'] },
];
const ROOM_IDS = new Set(ROOMS.map((r) => r.id));
const roomById = (id) => ROOMS.find((r) => r.id === id);

const NICK_ROLES = ['قهوجي', 'سواق ميكروباص', 'فكهاني', 'بواب', 'جدع', 'معلم', 'حارس', 'ممرض', 'طالب', 'مهندس',
  'صاحب', 'واحد من', 'عروسة', 'عريس', 'مدام', 'كابتن', 'شيخ الحارة', 'بتاع', 'أسطى', 'خال', 'عم', 'شبشب',
  'كشري', 'حلاق', 'جزار', 'نجار'];
const NICK_PLACES = ['التحرير', 'إمبابة', 'المنصورة', 'شبرا', 'السيدة', 'المعادي', 'فيصل', 'الهرم', 'طنطا',
  'الزقازيق', 'أسوان', 'الإسكندرية', 'بورسعيد', 'المنيا', 'أسيوط', 'حلوان', 'المطرية', 'المرج', 'دمنهور',
  'بنها', 'سوهاج', 'قنا', 'دمياط', 'العجوزة'];

const TOPICS = ['آخر حاجة ضحكتك', 'إيه أكتر حاجة نفسك تعملها السنة الجاية؟', 'أحسن فيلم شفته آخر مرة',
  'لو تسافر بكرة، هتروح فين؟', 'حاجة صغيرة بتحسّن يومك', 'أكلة مش هتقدر تستغنى عنها',
  'حاجة اتعلمتها الشهر ده', 'أغنية بتسمعها على طول'];

const POLL_QUESTIONS = [
  { q: 'إيه أكتر حاجة بتضايقك في الشات؟', options: ['الناس اللي بتسيب من غير ما ترد', 'الإعلانات واللينكات', 'السب والقلة أدب', 'الغش في الكلام'] },
  { q: 'لو عندك ساعة فاضية، هتعمل إيه؟', options: ['أنام', 'أتفرج على حاجة', 'أتكلم مع حد', 'أخرج أمشي'] },
  { q: 'أحلى حاجة في مصر؟', options: ['الأكل', 'الناس', 'البحر', 'التاريخ'] },
  { q: 'بتذاكر إمتى؟', options: ['آخر يوم', 'قبلها بيومين', 'كل يوم شوية', 'أنا مش بذاكر'] },
  { q: 'قهوة ولا شاي؟', options: ['قهوة', 'شاي', 'الاتنين', 'ولا حاجة'] },
  { q: 'إيه أحسن وقت للدردشة؟', options: ['الصبح', 'بعد الضهر', 'بالليل', 'بعد نص الليل'] },
  { q: 'لو سافرت بكرة، هتروح فين؟', options: ['الساحل', 'أسوان', 'دبي', 'أي حتة برة مصر'] },
];

const PAIR_SECONDS = 60;
const PAIR_EXTEND = 120;
const PAIR_GIVEUP = 30000;
const MAX_MSG_LEN = 500;
const RATE_WINDOW = 10000;
const RATE_MAX = 8;
const KICK_REPORTS = 3;
const KICK_WINDOW = 30 * 60000;

function todayPoll() {
  const day = Math.floor(Date.now() / 86400000);
  const base = POLL_QUESTIONS[day % POLL_QUESTIONS.length];
  return { id: `d${day}`, question: base.q, options: base.options.map((t, i) => ({ id: i, text: t })) };
}
function randomNickname() {
  return `${NICK_ROLES[Math.floor(Math.random() * NICK_ROLES.length)]} ${NICK_PLACES[Math.floor(Math.random() * NICK_PLACES.length)]}`.slice(0, 20);
}
function rid() { return crypto.randomUUID().replace(/-/g, '').slice(0, 16); }

function baseUrl(request) {
  const u = new URL(request.url);
  return `${u.protocol}//${u.host}`;
}

function roomPage(room, base) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const title = `غرفة ${room.name} — ${room.desc}`;
  const others = ROOMS.filter((r) => r.id !== room.id);
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | دردشة</title>
<meta name="description" content="${esc(`غرفة ${room.name} — ${room.desc}. دردشة عربية مجانية بالاسم المستعار من غير تسجيل.`)}">
<meta name="keywords" content="${esc(room.tags.join(', '))}">
<link rel="canonical" href="${base}/room/${room.id}">
<meta property="og:type" content="website"><meta property="og:site_name" content="دردشة">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(room.desc)}">
<meta property="og:url" content="${base}/room/${room.id}"><meta property="og:image" content="${base}/og.jpg">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#0a0d14"><link rel="icon" href="/favicon.svg">
<link rel="stylesheet" href="/room.css">
<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebPage', name: title, inLanguage: 'ar', url: `${base}/room/${room.id}` })}</script>
</head><body><main class="wrap">
<a class="brand" href="/"><span class="logo">💬</span><span>دردشة</span></a>
<h1>${esc(title)}</h1>
<p class="lead">${esc(room.desc)} — بالاسم المستعار، من غير تسجيل ولا إيميل.</p>
<div class="live"><span class="dot"></span> اتكلم مع ناس أونلاين دلوقتي</div>
<a class="cta" href="/?room=${room.id}">ادخل غرفة ${esc(room.name)} مجانًا</a>
<p class="mini">18+ — ممنوع المحتوى الجنسي أو التحرش، وفيه بلاغ وحجب.</p>
<h2>مواضيع الغرفة</h2><ul class="tags">${room.tags.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
<h2>غرف تانية</h2><ul class="rooms">${others.map((r) => `<li><a href="/room/${r.id}">غرفة ${esc(r.name)} — ${esc(r.desc)}</a></li>`).join('')}</ul>
<footer><a href="/">كل الغرف</a> · <a href="/privacy.html">القواعد والخصوصية</a></footer>
</main></body></html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const base = baseUrl(request);

    if (url.pathname.startsWith('/api/')) {
      const stub = env.CHAT.get(env.CHAT.idFromName('main'));
      return stub.fetch(request);
    }
    if (url.pathname === '/sitemap.xml') {
      const urls = [`${base}/`, ...ROOMS.map((r) => `${base}/room/${r.id}`), `${base}/privacy.html`];
      const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${u}</loc><changefreq>daily</changefreq><priority>${u.endsWith('/') ? '1.0' : '0.8'}</priority></url>`).join('\n')}\n</urlset>`;
      return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
    }
    if (url.pathname === '/robots.txt') {
      return new Response(`User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    const m = url.pathname.match(/^\/room\/([a-z]+)\/?$/);
    if (m && roomById(m[1])) {
      return new Response(roomPage(roomById(m[1]), base), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' } });
    }
    const asset = STATIC[url.pathname === '/' ? '/index.html' : url.pathname];
    if (asset) {
      const headers = { 'content-type': asset.type, 'cache-control': 'public, max-age=300' };
      if (asset.b64) {
        const bin = Uint8Array.from(atob(asset.b64), (c) => c.charCodeAt(0));
        return new Response(bin, { headers });
      }
      return new Response(asset.body, { headers });
    }
    return new Response('<h1 dir="rtl">الصفحة مش موجودة</h1>', { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  },
};

export class Chat {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.clients = new Map();   // id -> client
    this.byToken = new Map();   // token -> client
    this.pairs = new Map();
    this.queue = [];
    this.notes = new Map();
    this.recent = [];
    this.reports = [];
    this.pollId = todayPoll().id;
    this.pollVotes = new Map();
    this.pollVoters = new Map();
  }

  // ---------- helpers ----------
  roomMembers(roomId) {
    return [...this.clients.values()].filter((c) => c.roomId === roomId && c.writer);
  }
  roomList() {
    return ROOMS.map((r) => ({ id: r.id, name: r.name, emoji: r.emoji, desc: r.desc, topic: r.topic, online: this.roomMembers(r.id).length }));
  }
  send(client, event, data) {
    if (!client || !client.writer) return;
    try {
      client.writer.write(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)).catch(() => {});
    } catch (_) {}
  }
  broadcastRoom(roomId, event, data, exceptId) {
    for (const c of this.roomMembers(roomId)) {
      if (exceptId && c.id === exceptId) continue;
      if (data && data.fromId && c.blocked.has(data.fromId)) continue;
      this.send(c, event, data);
    }
  }
  pushRooms() {
    const rooms = this.roomList();
    const online = this.clients.size;
    const strangers = this.queue.length;
    for (const c of this.clients.values()) this.send(c, 'rooms', { rooms, online, strangers });
  }
  pollSnapshot(client) {
    const p = todayPoll();
    if (this.pollId !== p.id) { this.pollId = p.id; this.pollVotes = new Map(); this.pollVoters = new Map(); }
    const counts = p.options.map((o) => this.pollVotes.get(o.id) || 0);
    const total = counts.reduce((a, b) => a + b, 0);
    return {
      id: p.id, question: p.question,
      options: p.options.map((o, i) => ({ ...o, votes: counts[i], pct: total ? Math.round((counts[i] / total) * 100) : 0 })),
      total, myVote: client ? (this.pollVoters.get(client.id) ?? null) : null,
    };
  }
  pairOf(c) { return c.pairId ? this.pairs.get(c.pairId) : null; }
  peerOf(c) {
    const p = this.pairOf(c);
    if (!p) return null;
    return this.clients.get(p.a === c.id ? p.b : p.a) || null;
  }
  armPairTimer(pair) {
    clearTimeout(pair.timer);
    clearTimeout(pair.giveup);
    pair.timer = setTimeout(() => {
      const p = this.pairs.get(pair.id);
      if (!p) return;
      for (const id of [p.a, p.b]) {
        const c = this.clients.get(id);
        if (c) this.send(c, 'time-up', { pairId: p.id, seconds: PAIR_SECONDS });
      }
      p.giveup = setTimeout(() => { if (this.pairs.has(p.id)) this.endPair(p.id, 'timeout'); }, PAIR_GIVEUP);
    }, Math.max(0, pair.expiresAt - Date.now()));
  }
  endPair(pairId, reason) {
    const p = this.pairs.get(pairId);
    if (!p) return;
    clearTimeout(p.timer); clearTimeout(p.giveup);
    this.pairs.delete(pairId);
    for (const id of [p.a, p.b]) {
      const c = this.clients.get(id);
      if (!c) continue;
      if (c.pairId === pairId) c.pairId = null;
      this.send(c, 'peer-left', { reason: reason || 'left' });
    }
  }
  tryMatch() {
    while (this.queue.length >= 2) {
      const a = this.clients.get(this.queue.shift());
      const b = this.clients.get(this.queue.shift());
      if (!a || !b || a === b || !a.writer || !b.writer) continue;
      if (a.pairId || b.pairId) continue;
      if (a.blocked.has(b.id) || b.blocked.has(a.id)) continue;
      const pairId = rid();
      a.pairId = pairId; b.pairId = pairId; a.roomId = null; b.roomId = null;
      const pair = { id: pairId, a: a.id, b: b.id, expiresAt: Date.now() + PAIR_SECONDS * 1000, keep: {} };
      this.pairs.set(pairId, pair);
      this.armPairTimer(pair);
      const topic = TOPICS[Math.floor(Math.random() * TOPICS.length)];
      this.send(a, 'matched', { pairId, peer: { nick: b.nick }, topic, expiresAt: pair.expiresAt, seconds: PAIR_SECONDS });
      this.send(b, 'matched', { pairId, peer: { nick: a.nick }, topic, expiresAt: pair.expiresAt, seconds: PAIR_SECONDS });
    }
    this.pushRooms();
  }
  leaveEverything(c) {
    const i = this.queue.indexOf(c.id);
    if (i >= 0) this.queue.splice(i, 1);
    if (c.pairId) this.endPair(c.pairId, 'left');
    if (c.roomId) { const r = c.roomId; c.roomId = null; this.broadcastRoom(r, 'system', { text: `${c.nick} خرج من الغرفة`, ts: Date.now() }); }
    this.pushRooms();
  }

  json(data, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === '/api/health') {
        return this.json({ ok: true, online: this.clients.size, rooms: this.roomList(), strangers: this.queue.length, pairs: this.pairs.size, uptime: Math.round(Date.now() / 1000) });
      }
      if (path === '/api/nickname') return this.json({ nick: randomNickname() });
      if (path === '/api/poll') return this.json(this.pollSnapshot(null));
      if (path === '/api/config') return this.json({ baseUrl: baseUrl(request) });

      if (path === '/api/stream') {
        const token = url.searchParams.get('token') || '';
        const c = this.byToken.get(token);
        if (!c || c.kicked) return this.json({ error: 'الجلسة انتهت. ابدأ من جديد.' }, 401);

        const { readable, writable } = new TransformStream();
        const writer = writable.getWriter();
        if (c.writer) { try { c.writer.close(); } catch (_) {} }
        c.writer = writer;
        c.lastSeen = Date.now();

        this.send(c, 'hello', {
          you: { nick: c.nick, id: c.id }, rooms: this.roomList(), online: this.clients.size,
          strangers: this.queue.length,
          scope: c.pairId ? 'pair' : (c.roomId ? 'room' : 'home'),
          room: c.roomId ? roomById(c.roomId) : null,
          peer: this.peerOf(c) ? { nick: this.peerOf(c).nick } : null,
          poll: this.pollSnapshot(c),
        });
        if (c.pairId) { const p = this.pairOf(c); if (p) this.send(c, 'timer', { expiresAt: p.expiresAt }); }

        const cleanup = () => {
          if (c.writer === writer) {
            c.writer = null;
            this.leaveEverything(c);
            this.byToken.delete(c.token);
            this.clients.delete(c.id);
          }
        };
        request.signal.addEventListener('abort', cleanup);
        // إغلاق ناعم لو الاتصال اتقطع من غير abort
        writer.closed.then(cleanup).catch(cleanup);

        return new Response(readable, {
          headers: {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache, no-transform',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          },
        });
      }

      const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};

      if (path === '/api/join') {
        if (body.ageConfirmed !== true) return this.json({ error: 'لازم تأكد إن سنك 18 سنة أو أكتر.' }, 403);
        const raw = String(body.nickname || '').trim();
        if (!validNickname(raw)) return this.json({ error: 'الاسم المستعار لازم يكون من 2 لـ 20 حرف (حروف أو أرقام)، وبدون كلام مسيء.' }, 400);
        let nick = raw;
        const taken = new Set([...this.clients.values()].map((c) => c.nick.toLowerCase()));
        let n = 2;
        while (taken.has(nick.toLowerCase())) { nick = `${raw}${n}`; n += 1; }
        const token = rid() + rid();
        const client = {
          id: rid(), token, nick, writer: null, roomId: null, pairId: null,
          blocked: new Set(), msgTimes: [], lastText: '', repeat: 0, kicked: false, noteSeen: new Set(), lastSeen: Date.now(),
        };
        this.clients.set(client.id, client);
        this.byToken.set(token, client);
        this.pushRooms();
        return this.json({ token, nick, id: client.id, rooms: this.roomList(), online: this.clients.size, strangers: this.queue.length, poll: this.pollSnapshot(client) });
      }

      const c = this.byToken.get(String(body.token || ''));
      if (!c || c.kicked) return this.json({ error: 'الجلسة انتهت. اعمل تحديث للصفحة وابدأ من جديد.' }, 401);
      c.lastSeen = Date.now();

      if (path === '/api/message') {
        const text = String(body.text || '').trim();
        if (!text) return this.json({ error: 'الرسالة فاضية.' }, 400);
        if (text.length > MAX_MSG_LEN) return this.json({ error: `الرسالة طويلة أوي (${MAX_MSG_LEN} حرف كحد أقصى).` }, 400);
        if (isSpam(text)) return this.json({ error: 'اللينكات وأرقام التليفون ممنوعة في الشات.' }, 400);
        const t = Date.now();
        c.msgTimes = c.msgTimes.filter((x) => t - x < RATE_WINDOW);
        if (c.msgTimes.length >= RATE_MAX) return this.json({ error: 'بتبعت بسرعة أوي. استنى ثانية وحاول تاني.' }, 429);
        c.msgTimes.push(t);
        const norm = text.replace(/\s+/g, ' ');
        if (norm === c.lastText) { c.repeat += 1; if (c.repeat >= 2) return this.json({ error: 'متبعتش نفس الرسالة مرارًا.' }, 429); } else c.repeat = 0;
        c.lastText = norm;

        const msg = { id: rid(), from: c.nick, fromId: c.id, text: censor(text), ts: t, scope: c.pairId ? 'pair' : 'room', room: c.roomId, pair: c.pairId };
        this.recent.push(msg);
        if (this.recent.length > 300) this.recent.shift();

        if (c.pairId) {
          const peer = this.peerOf(c);
          this.send(c, 'msg', { ...msg, mine: true });
          if (peer && !peer.blocked.has(c.id)) this.send(peer, 'msg', { ...msg, mine: false });
          return this.json({ ok: true, message: msg });
        }
        if (c.roomId) {
          for (const m of this.roomMembers(c.roomId)) {
            if (m.blocked.has(c.id)) continue;
            this.send(m, 'msg', { ...msg, mine: m.id === c.id });
          }
          return this.json({ ok: true, message: msg });
        }
        return this.json({ error: 'أنت مش في غرفة ولا في محادثة.' }, 400);
      }

      if (path === '/api/typing') {
        if (c.pairId) { const p = this.peerOf(c); if (p && !p.blocked.has(c.id)) this.send(p, 'typing', { nick: c.nick }); }
        else if (c.roomId) this.broadcastRoom(c.roomId, 'typing', { nick: c.nick }, c.id);
        return this.json({ ok: true });
      }

      if (path === '/api/report') {
        const target = String(body.target || '').slice(0, 40);
        const targetId = String(body.targetId || '').slice(0, 40);
        const reason = String(body.reason || 'غير محدد').slice(0, 120);
        const ctx = this.recent.filter((m) => (targetId ? m.fromId === targetId : m.from === target)).slice(-20);
        console.log('REPORT', JSON.stringify({ ts: new Date().toISOString(), reporter: c.nick, target, reason, ctx }));
        this.reports.push({ targetId, target, ts: Date.now(), reporterId: c.id });
        const against = this.reports.filter((r) => r.ts > Date.now() - KICK_WINDOW && (targetId ? r.targetId === targetId : r.target === target) && r.reporterId !== c.id);
        if (against.length + 1 >= KICK_REPORTS) {
          for (const other of this.clients.values()) {
            if (other.id === targetId) {
              other.kicked = true;
              this.send(other, 'kicked', { text: 'تم إيقاف الجلسة بعد بلاغات متكررة.' });
              this.leaveEverything(other);
              try { other.writer && other.writer.close(); } catch (_) {}
            }
          }
        }
        this.send(c, 'system', { text: 'تم إرسال البلاغ، شكرًا. البلاغات بتتراجع.', ts: Date.now() });
        return this.json({ ok: true });
      }

      if (path === '/api/block') {
        const targetId = String(body.targetId || '').slice(0, 40);
        const targetNick = String(body.target || '').slice(0, 40);
        if (targetId) c.blocked.add(targetId);
        if (targetNick) c.blocked.add(targetNick);
        const peer = this.peerOf(c);
        if (peer && peer.id === targetId) this.endPair(c.pairId, 'blocked');
        return this.json({ ok: true, blocked: targetNick || targetId });
      }

      if (path === '/api/note') {
        const text = String(body.text || '').trim();
        if (text.length < 3) return this.json({ error: 'الرسالة قصيرة أوي.' }, 400);
        if (text.length > 200) return this.json({ error: 'الرسالة طويلة أوي (200 حرف).' }, 400);
        if (isSpam(text)) return this.json({ error: 'اللينكات وأرقام التليفون ممنوعة.' }, 400);
        const room = c.roomId || 'general';
        const list = this.notes.get(room) || [];
        list.push({ text: censor(text), ts: Date.now(), fromId: c.id });
        if (list.length > 200) list.shift();
        this.notes.set(room, list);
        return this.json({ ok: true, count: list.length });
      }

      if (path === '/api/poll/vote') {
        const opt = Number(body.option);
        const p = todayPoll();
        if (this.pollId !== p.id) { this.pollId = p.id; this.pollVotes = new Map(); this.pollVoters = new Map(); }
        if (!Number.isInteger(opt) || opt < 0 || opt >= p.options.length) return this.json({ error: 'اختيار غير صحيح.' }, 400);
        const prev = this.pollVoters.get(c.id);
        if (prev !== undefined) this.pollVotes.set(prev, Math.max(0, (this.pollVotes.get(prev) || 0) - 1));
        this.pollVoters.set(c.id, opt);
        this.pollVotes.set(opt, (this.pollVotes.get(opt) || 0) + 1);
        for (const other of this.clients.values()) this.send(other, 'poll', this.pollSnapshot(other));
        return this.json(this.pollSnapshot(c));
      }

      if (path === '/api/room/enter') {
        const roomId = String(body.room || '');
        if (!ROOM_IDS.has(roomId)) return this.json({ error: 'الغرفة مش موجودة.' }, 400);
        if (c.pairId) this.endPair(c.pairId, 'left');
        const qi = this.queue.indexOf(c.id);
        if (qi >= 0) this.queue.splice(qi, 1);
        if (c.roomId && c.roomId !== roomId) { const old = c.roomId; c.roomId = null; this.broadcastRoom(old, 'system', { text: `${c.nick} خرج من الغرفة`, ts: Date.now() }); }
        c.roomId = roomId;
        const room = roomById(roomId);
        this.send(c, 'room-joined', { room, online: this.roomMembers(roomId).length, poll: this.pollSnapshot(c) });
        this.broadcastRoom(roomId, 'system', { text: `${c.nick} دخل الغرفة`, ts: Date.now() });
        const list = this.notes.get(roomId) || [];
        const cands = list.filter((n) => n.fromId !== c.id && !c.noteSeen.has(n.ts + n.text));
        if (cands.length) {
          const pick = cands[Math.floor(Math.random() * cands.length)];
          c.noteSeen.add(pick.ts + pick.text);
          this.send(c, 'note', { text: pick.text, room: roomId });
        }
        this.pushRooms();
        return this.json({ ok: true, room, online: this.roomMembers(roomId).length, poll: this.pollSnapshot(c) });
      }

      if (path === '/api/room/leave') {
        if (c.roomId) { const r = c.roomId; c.roomId = null; this.broadcastRoom(r, 'system', { text: `${c.nick} خرج من الغرفة`, ts: Date.now() }); }
        this.pushRooms();
        return this.json({ ok: true });
      }

      if (path === '/api/random/start') {
        if (c.roomId) { const r = c.roomId; c.roomId = null; this.broadcastRoom(r, 'system', { text: `${c.nick} خرج من الغرفة`, ts: Date.now() }); }
        if (c.pairId) this.endPair(c.pairId, 'next');
        if (!this.queue.includes(c.id)) this.queue.push(c.id);
        this.send(c, 'queued', { position: this.queue.length });
        this.pushRooms();
        this.tryMatch();
        return this.json({ ok: true, queued: true, position: this.queue.length });
      }

      if (path === '/api/random/leave') {
        const qi = this.queue.indexOf(c.id);
        if (qi >= 0) this.queue.splice(qi, 1);
        if (c.pairId) this.endPair(c.pairId, 'left');
        this.pushRooms();
        return this.json({ ok: true });
      }

      if (path === '/api/pair/keep') {
        const p = this.pairOf(c);
        if (!p) return this.json({ error: 'مفيش محادثة شغالة.' }, 400);
        p.keep[c.id] = true;
        const peer = this.peerOf(c);
        const both = peer && p.keep[peer.id];
        if (both) {
          p.keep = {};
          p.expiresAt = Date.now() + PAIR_EXTEND * 1000;
          clearTimeout(p.giveup);
          this.armPairTimer(p);
          this.send(c, 'extended', { expiresAt: p.expiresAt, seconds: PAIR_EXTEND });
          this.send(peer, 'extended', { expiresAt: p.expiresAt, seconds: PAIR_EXTEND });
        } else this.send(c, 'keep-waiting', {});
        return this.json({ ok: true, both: !!both });
      }

      if (path === '/api/luck') {
        const room = ROOMS[Math.floor(Math.random() * ROOMS.length)];
        return this.json({ ok: true, room, topic: room.topic });
      }

      if (path === '/api/logout') {
        this.leaveEverything(c);
        this.byToken.delete(c.token);
        this.clients.delete(c.id);
        try { c.writer && c.writer.close(); } catch (_) {}
        this.pushRooms();
        return this.json({ ok: true });
      }

      return this.json({ error: 'مسار غير معروف' }, 404);
    } catch (err) {
      console.log('ERROR', err && err.stack || String(err));
      return this.json({ error: 'حصل خطأ غير متوقع' }, 500);
    }
  }
}
