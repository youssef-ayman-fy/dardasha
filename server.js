'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { censor, isSpam, validNickname, hasBadWord } = require('./moderation');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = __dirname;
const STATIC_ALLOW = new Set(['index.html', 'app.js', 'style.css', 'room.css', 'privacy.html', 'favicon.svg', 'og.png']);
const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const REPORTS_FILE = path.join(DATA_DIR, 'reports.jsonl');

const SESSION_TTL = 6 * 60 * 60 * 1000;
const DISCONNECT_GRACE = 15 * 1000;
const MAX_MSG_LEN = 500;
const RATE_WINDOW = 10 * 1000;
const RATE_MAX = 8;
const KICK_REPORTS = 3;
const KICK_WINDOW = 30 * 60 * 1000;
const PAIR_SECONDS = Number(process.env.PAIR_SECONDS || 60);
const PAIR_EXTEND = Number(process.env.PAIR_EXTEND || 120);
const PAIR_GIVEUP = 30 * 1000;

// ================= الغرف =================
const ROOMS = [
  {
    id: 'general', name: 'الدردشة العامة', emoji: '💬',
    desc: 'اتكلم في أي حاجة', topic: 'قول حاجة حلوة حصلتلك النهاردة',
    seoTitle: 'غرفة الدردشة العامة — اتكلم مع ناس من كل مكان',
    seoDesc: 'غرفة دردشة عربية عامة مجانية بالاسم المستعار، من غير تسجيل. اتكلم في أي موضوع مع ناس أونلاين دلوقتي.',
    tags: ['دردشة', 'شات عربي', 'تعارف', 'دردشة عامة'],
  },
  {
    id: 'sport', name: 'كورة', emoji: '⚽',
    desc: 'ماتشات وتحليلات', topic: 'مين أحسن لاعب في الدوري المصري دلوقتي؟',
    seoTitle: 'غرفة كورة — دردشة عن الماتشات والدوري',
    seoDesc: 'اتكلم في الكورة مع مشجعين: الدوري المصري، الأهلي والزمالك، الماتشات النهاردة. غرفة شات مجانية بدون تسجيل.',
    tags: ['كورة', 'الدوري المصري', 'الأهلي', 'الزمالك', 'ماتشات'],
  },
  {
    id: 'feelings', name: 'فضفضة', emoji: '💭',
    desc: 'اتكلم براحتك', topic: 'إيه الحاجة اللي مضايقاك ومش قلتلها لحد؟',
    seoTitle: 'غرفة فضفضة — اتكلم براحتك مع حد بيسمعك',
    seoDesc: 'غرفة فضفضة مجانية بالاسم المستعار. احكي اللي مضايقك من غير ما حد يعرف مين أنت.',
    tags: ['فضفضة', 'دعم نفسي', 'كلام من القلب'],
  },
  {
    id: 'exams', name: 'امتحانات', emoji: '📚',
    desc: 'مذاكرة وأسئلة', topic: 'إيه أصعب مادة عندك؟',
    seoTitle: 'غرفة امتحانات — مذاكرة وأسئلة ومساعدة',
    seoDesc: 'غرفة للطلاب: اسأل في أي مادة، لاقي حد يذاكر معاك، وشارك هم الامتحانات. مجانًا وبدون تسجيل.',
    tags: ['امتحانات', 'ثانوية عامة', 'جامعة', 'مذاكرة'],
  },
  {
    id: 'dala3', name: 'دلع', emoji: '🍬',
    desc: 'كلام لطيف وضحك', topic: 'إيه أحلى كومبليمنت سمعته؟',
    seoTitle: 'غرفة دلع — كلام لطيف وضحك',
    seoDesc: 'غرفة دردشة لطيفة للضحك والكلام الحلو، بالاسم المستعار ومن غير تسجيل.',
    tags: ['دلع', 'ضحك', 'كلام لطيف'],
  },
  {
    id: 'food', name: 'أكل', emoji: '🍕',
    desc: 'أكلات ومطاعم', topic: 'إيه أحسن أكلة أكلتها الأسبوع ده؟',
    seoTitle: 'غرفة أكل — أحلى أكلات ومطاعم',
    seoDesc: 'اتكلم في الأكل: وصفات، مطاعم، وأحلى أكلة في مصر. غرفة شات مجانية.',
    tags: ['أكل', 'مطاعم', 'وصفات'],
  },
];
const ROOM_IDS = new Set(ROOMS.map((r) => r.id));
const roomById = (id) => ROOMS.find((r) => r.id === id);

// ================= مولد النكات =================
const NICK_ROLES = ['قهوجي', 'سواق ميكروباص', 'فكهاني', 'بواب', 'جدع', 'معلم', 'حارس', 'ممرض',
  'طالب', 'مهندس', 'صاحب', 'واحد من', 'عروسة', 'عريس', 'مدام', 'كابتن', 'شيخ الحارة',
  'بتاع', 'أسطى', 'خال', 'عم', 'شبشب', 'كشري', 'حلاق', 'جزار', 'نجار'];
const NICK_PLACES = ['التحرير', 'إمبابة', 'المنصورة', 'شبرا', 'السيدة', 'المعادي', 'فيصل',
  'الهرم', 'طنطا', 'الزقازيق', 'أسوان', 'الإسكندرية', 'بورسعيد', 'المنيا', 'أسيوط',
  'حلوان', 'المطرية', 'المرج', 'دمنهور', 'بنها', 'سوهاج', 'قنا', 'دمياط', 'العجوزة'];

function randomNickname() {
  const r = NICK_ROLES[Math.floor(Math.random() * NICK_ROLES.length)];
  const p = NICK_PLACES[Math.floor(Math.random() * NICK_PLACES.length)];
  return `${r} ${p}`.slice(0, 20);
}

// ================= سؤال اليوم =================
const POLL_QUESTIONS = [
  { q: 'إيه أكتر حاجة بتضايقك في الشات؟', options: ['الناس اللي بتسيب من غير ما ترد', 'الإعلانات واللينكات', 'السب والقلة أدب', 'الغش في الكلام'] },
  { q: 'لو عندك ساعة فاضية، هتعمل إيه؟', options: ['أنام', 'أتفرج على حاجة', 'أتكلم مع حد', 'أخرج أمشي'] },
  { q: 'أحلى حاجة في مصر؟', options: ['الأكل', 'الناس', 'البحر', 'التاريخ'] },
  { q: 'بتذاكر إمتى؟', options: ['آخر يوم', 'قبلها بيومين', 'كل يوم شوية', 'أنا مش بذاكر'] },
  { q: 'قهوة ولا شاي؟', options: ['قهوة', 'شاي', 'الاتنين', 'ولا حاجة'] },
  { q: 'إيه أحسن وقت للدردشة؟', options: ['الصبح', 'بعد الضهر', 'بالليل', 'بعد نص الليل'] },
  { q: 'لو سافرت بكرة، هتروح فين؟', options: ['الساحل', 'أسوان', 'دبي', 'أي حتة برة مصر'] },
];

function todayPoll() {
  const day = Math.floor(Date.now() / 86400000);
  const base = POLL_QUESTIONS[day % POLL_QUESTIONS.length];
  return { id: `d${day}`, question: base.q, options: base.options.map((t, i) => ({ id: i, text: t })) };
}

const pollState = { id: todayPoll().id, votes: new Map(), voters: new Map() };

function pollSnapshot(client) {
  const p = todayPoll();
  if (pollState.id !== p.id) { pollState.id = p.id; pollState.votes = new Map(); pollState.voters = new Map(); }
  const counts = p.options.map((o) => pollState.votes.get(o.id) || 0);
  const total = counts.reduce((a, b) => a + b, 0);
  return {
    id: p.id,
    question: p.question,
    options: p.options.map((o, i) => ({ ...o, votes: counts[i], pct: total ? Math.round((counts[i] / total) * 100) : 0 })),
    total,
    myVote: client ? (pollState.voters.get(client.id) ?? null) : null,
  };
}

// ================= الحالة =================
const clients = new Map();
const byId = new Map();
const pairs = new Map();
const queue = [];
const recent = [];
const reportLog = [];
const notes = new Map(); // roomId -> [{text, ts}]

function rid() { return crypto.randomBytes(8).toString('hex'); }
function now() { return Date.now(); }

function send(client, event, data) {
  if (!client || !client.res) return;
  try { client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch (_) {}
}

function roomMembers(roomId) {
  const list = [];
  for (const c of clients.values()) if (c.roomId === roomId) list.push(c);
  return list;
}
function roomList() { return ROOMS.map((r) => ({ id: r.id, name: r.name, emoji: r.emoji, desc: r.desc, topic: r.topic, online: roomMembers(r.id).length })); }

let roomsTimer = null;
function pushRooms() {
  if (roomsTimer) return;
  roomsTimer = setTimeout(() => {
    roomsTimer = null;
    const rooms = roomList();
    for (const c of clients.values()) send(c, 'rooms', { rooms, online: clients.size, strangers: queue.length });
  }, 300);
}

function broadcastRoom(roomId, event, data, exceptId) {
  for (const c of roomMembers(roomId)) {
    if (exceptId && c.id === exceptId) continue;
    if (data && data.fromId && c.blocked.has(data.fromId)) continue;
    send(c, event, data);
  }
}
function broadcastAll(event, data) { for (const c of clients.values()) send(c, event, data); }
function systemToRoom(roomId, text) { broadcastRoom(roomId, 'system', { text, ts: now() }); }

// ================= الأزواج =================
function pairOf(c) { return c.pairId ? pairs.get(c.pairId) : null; }
function peerOf(c) {
  const p = pairOf(c);
  if (!p) return null;
  return byId.get(p.a === c.id ? p.b : p.a) || null;
}

function armPairTimer(pair) {
  clearTimeout(pair.timer);
  clearTimeout(pair.giveup);
  const ms = Math.max(0, pair.expiresAt - now());
  pair.timer = setTimeout(() => {
    const p = pairs.get(pair.id);
    if (!p) return;
    for (const id of [p.a, p.b]) {
      const c = byId.get(id);
      if (c) send(c, 'time-up', { pairId: p.id, seconds: PAIR_SECONDS });
    }
    p.giveup = setTimeout(() => {
      if (pairs.has(p.id)) endPair(p.id, 'timeout');
    }, PAIR_GIVEUP);
  }, ms);
}

function endPair(pairId, reason) {
  const p = pairs.get(pairId);
  if (!p) return;
  clearTimeout(p.timer);
  clearTimeout(p.giveup);
  pairs.delete(pairId);
  for (const id of [p.a, p.b]) {
    const c = byId.get(id);
    if (!c) continue;
    if (c.pairId === pairId) c.pairId = null;
    send(c, 'peer-left', { reason: reason || 'left' });
  }
}

function tryMatch() {
  while (queue.length >= 2) {
    const a = clients.get(queue.shift());
    const b = clients.get(queue.shift());
    if (!a || !b || a === b) continue;
    if (!a.res || !b.res) { if (b && b.res) queue.unshift(b.token); continue; }
    if (a.pairId || b.pairId) continue;
    if (a.blocked.has(b.id) || b.blocked.has(a.id)) continue;

    const pairId = rid();
    a.pairId = pairId; b.pairId = pairId;
    a.roomId = null; b.roomId = null;
    const pair = { id: pairId, a: a.id, b: b.id, ts: now(), expiresAt: now() + PAIR_SECONDS * 1000, keep: {} };
    pairs.set(pairId, pair);
    armPairTimer(pair);

    const topic = TOPICS[Math.floor(Math.random() * TOPICS.length)];
    send(a, 'matched', { pairId, peer: { nick: b.nick }, topic, expiresAt: pair.expiresAt, seconds: PAIR_SECONDS });
    send(b, 'matched', { pairId, peer: { nick: a.nick }, topic, expiresAt: pair.expiresAt, seconds: PAIR_SECONDS });
  }
  pushRooms();
}

const TOPICS = [
  'آخر حاجة ضحكتك', 'إيه أكتر حاجة نفسك تعملها السنة الجاية؟', 'أحسن فيلم شفته آخر مرة',
  'لو تسافر بكرة، هتروح فين؟', 'حاجة صغيرة بتحسّن يومك', 'أكلة مش هتقدر تستغنى عنها',
  'حاجة اتعلمتها الشهر ده', 'أغنية بتسمعها على طول',
];

function leaveEverything(c) {
  const i = queue.indexOf(c.token);
  if (i >= 0) queue.splice(i, 1);
  if (c.pairId) endPair(c.pairId, 'left');
  if (c.roomId) {
    const room = c.roomId;
    c.roomId = null;
    systemToRoom(room, `${c.nick} خرج من الغرفة`);
  }
  pushRooms();
}

// ================= الجلسات =================
function handleJoin(body) {
  if (body.ageConfirmed !== true) { const e = new Error('لازم تأكد إن سنك 18 سنة أو أكتر.'); e.status = 403; throw e; }
  const raw = String(body.nickname || '').trim();
  if (!validNickname(raw)) { const e = new Error('الاسم المستعار لازم يكون من 2 لـ 20 حرف (حروف أو أرقام)، وبدون كلام مسيء.'); e.status = 400; throw e; }
  let nick = raw;
  const taken = new Set([...clients.values()].map((c) => c.nick.toLowerCase()));
  let n = 2;
  while (taken.has(nick.toLowerCase())) { nick = `${raw}${n}`; n += 1; }

  const token = crypto.randomBytes(24).toString('hex');
  const client = {
    id: rid(), token, nick, createdAt: now(), lastSeen: now(), res: null,
    roomId: null, pairId: null, blocked: new Set(), msgTimes: [], lastText: '', repeat: 0,
    kicked: false, noteSeen: new Set(),
  };
  clients.set(token, client);
  byId.set(client.id, client);
  pushRooms();
  return { token, nick, id: client.id, rooms: roomList(), online: clients.size, strangers: queue.length, poll: pollSnapshot(client) };
}

function cleanupDisconnected(c) {
  if (c.res) return;
  if (now() - c.lastSeen < DISCONNECT_GRACE) return;
  leaveEverything(c);
  clients.delete(c.token);
  byId.delete(c.id);
  pushRooms();
}

setInterval(() => {
  for (const c of clients.values()) cleanupDisconnected(c);
  for (const [token, c] of clients) if (now() - c.lastSeen > SESSION_TTL && !c.res) { clients.delete(token); byId.delete(c.id); }
}, 5000);

// ================= الرسائل =================
function handleMessage(c, body) {
  const text = String(body.text || '').trim();
  if (!text) { const e = new Error('الرسالة فاضية.'); e.status = 400; throw e; }
  if (text.length > MAX_MSG_LEN) { const e = new Error(`الرسالة طويلة أوي (${MAX_MSG_LEN} حرف كحد أقصى).`); e.status = 400; throw e; }
  if (isSpam(text)) { const e = new Error('اللينكات وأرقام التليفون ممنوعة في الشات.'); e.status = 400; throw e; }

  const t = now();
  c.msgTimes = c.msgTimes.filter((x) => t - x < RATE_WINDOW);
  if (c.msgTimes.length >= RATE_MAX) { const e = new Error('بتبعت بسرعة أوي. استنى ثانية وحاول تاني.'); e.status = 429; throw e; }
  c.msgTimes.push(t);

  const norm = text.replace(/\s+/g, ' ');
  if (norm === c.lastText) {
    c.repeat += 1;
    if (c.repeat >= 2) { const e = new Error('متبعتش نفس الرسالة مرارًا.'); e.status = 429; throw e; }
  } else c.repeat = 0;
  c.lastText = norm;

  const msg = { id: rid(), from: c.nick, fromId: c.id, text: censor(text), ts: t, scope: c.pairId ? 'pair' : 'room', room: c.roomId, pair: c.pairId };
  recent.push(msg);
  if (recent.length > 300) recent.shift();

  if (c.pairId) {
    const peer = peerOf(c);
    send(c, 'msg', { ...msg, mine: true });
    if (peer && !peer.blocked.has(c.id)) send(peer, 'msg', { ...msg, mine: false });
    return msg;
  }
  if (c.roomId) {
    for (const m of roomMembers(c.roomId)) {
      if (m.blocked.has(c.id)) continue;
      send(m, 'msg', { ...msg, mine: m.id === c.id });
    }
    return msg;
  }
  const e = new Error('أنت مش في غرفة ولا في محادثة.'); e.status = 400; throw e;
}

function handleTyping(c) {
  if (c.pairId) {
    const peer = peerOf(c);
    if (peer && !peer.blocked.has(c.id)) send(peer, 'typing', { nick: c.nick });
    return;
  }
  if (c.roomId) broadcastRoom(c.roomId, 'typing', { nick: c.nick }, c.id);
}

function handleReport(c, body) {
  const targetNick = String(body.target || '').trim().slice(0, 40);
  const reason = String(body.reason || 'غير محدد').slice(0, 120);
  const targetId = String(body.targetId || '').slice(0, 40);
  const ctx = recent.filter((m) => (targetId ? m.fromId === targetId : m.from === targetNick)).slice(-20)
    .map((m) => ({ ts: m.ts, from: m.from, text: m.text }));
  const entry = {
    ts: new Date().toISOString(), reporter: c.nick, reporterId: c.id, target: targetNick, targetId,
    scope: c.pairId ? 'pair' : (c.roomId || 'home'), reason, context: ctx,
  };
  fs.appendFileSync(REPORTS_FILE, JSON.stringify(entry) + '\n');
  reportLog.push({ targetId, targetNick, ts: now(), reporterId: c.id });
  const against = reportLog.filter((r) => r.ts > now() - KICK_WINDOW && (targetId ? r.targetId === targetId : r.targetNick === targetNick) && r.reporterId !== c.id);
  if (against.length + 1 >= KICK_REPORTS) {
    for (const other of clients.values()) {
      if (other.id === targetId) {
        other.kicked = true;
        send(other, 'kicked', { text: 'تم إيقاف الجلسة بعد بلاغات متكررة.' });
        leaveEverything(other);
        if (other.res) other.res.end();
      }
    }
  }
  send(c, 'system', { text: 'تم إرسال البلاغ، شكرًا. البلاغات بتتراجع.', ts: now() });
  return { ok: true };
}

function handleBlock(c, body) {
  const targetId = String(body.targetId || '').slice(0, 40);
  const targetNick = String(body.target || '').slice(0, 40);
  if (targetId) c.blocked.add(targetId);
  if (targetNick) c.blocked.add(targetNick);
  const peer = peerOf(c);
  if (peer && peer.id === targetId) endPair(c.pairId, 'blocked');
  return { ok: true, blocked: targetNick || targetId };
}

// ================= الورقة والملاحظات =================
function handleNote(c, body) {
  const text = String(body.text || '').trim();
  if (text.length < 3) { const e = new Error('الرسالة قصيرة أوي.'); e.status = 400; throw e; }
  if (text.length > 200) { const e = new Error('الرسالة طويلة أوي (200 حرف).'); e.status = 400; throw e; }
  if (isSpam(text)) { const e = new Error('اللينكات وأرقام التليفون ممنوعة.'); e.status = 400; throw e; }
  const room = c.roomId || 'general';
  const list = notes.get(room) || [];
  list.push({ text: censor(text), ts: now(), fromId: c.id });
  if (list.length > 200) list.shift();
  notes.set(room, list);
  return { ok: true, count: list.length };
}

function deliverNote(c, roomId) {
  const list = notes.get(roomId) || [];
  const candidates = list.filter((n) => n.fromId !== c.id && !c.noteSeen.has(n.ts + n.text));
  if (!candidates.length) return;
  const pick = candidates[Math.floor(Math.random() * candidates.length)];
  c.noteSeen.add(pick.ts + pick.text);
  send(c, 'note', { text: pick.text, room: roomId });
}

// ================= HTTP =================
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) { reject(Object.assign(new Error('الطلب كبير أوي'), { status: 413 })); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (_) { reject(Object.assign(new Error('صيغة الطلب غير صحيحة'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  if (!STATIC_ALLOW.has(rel.replace(/^\//, ''))) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1 dir="rtl">الصفحة مش موجودة</h1>');
    return;
  }
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<h1 dir="rtl">الصفحة مش موجودة</h1>'); return; }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff', 'Content-Length': data.length,
    });
    res.end(data);
  });
}

function proto(req) {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (forwarded === 'https' || forwarded === 'http') return forwarded;
  return req.socket && req.socket.encrypted ? 'https' : 'http';
}

function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  return `${proto(req)}://${req.headers.host || 'localhost'}`;
}

function roomPage(req, res, room) {
  const base = baseUrl(req);
  const online = roomMembers(room.id).length;
  const others = ROOMS.filter((r) => r.id !== room.id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(room.seoTitle)} | دردشة</title>
<meta name="description" content="${esc(room.seoDesc)}">
<meta name="keywords" content="${esc(room.tags.join(', '))}">
<link rel="canonical" href="${base}/room/${room.id}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="دردشة">
<meta property="og:title" content="${esc(room.seoTitle)}">
<meta property="og:description" content="${esc(room.seoDesc)}">
<meta property="og:url" content="${base}/room/${room.id}">
<meta property="og:image" content="${base}/og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(room.seoTitle)}">
<meta name="twitter:description" content="${esc(room.seoDesc)}">
<meta name="twitter:image" content="${base}/og.png">
<meta name="theme-color" content="#0a0d14">
<link rel="icon" href="/favicon.svg">
<link rel="stylesheet" href="/room.css">
<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'WebPage', name: room.seoTitle, description: room.seoDesc,
    inLanguage: 'ar', url: `${base}/room/${room.id}`, isPartOf: { '@type': 'WebSite', name: 'دردشة', url: base },
  })}</script>
</head>
<body>
<main class="wrap">
  <a class="brand" href="/"><span class="logo">${room.emoji}</span><span>دردشة</span></a>
  <h1>${esc(room.seoTitle)}</h1>
  <p class="lead">${esc(room.seoDesc)}</p>
  <div class="live"><span class="dot"></span> ${online} متصل دلوقتي في الغرفة</div>
  <a class="cta" href="/?room=${room.id}">ادخل غرفة ${esc(room.name)} مجانًا</a>
  <p class="mini">بالاسم المستعار، من غير تسجيل ولا إيميل. 18+ — ممنوع المحتوى الجنسي أو التحرش، وفيه بلاغ وحجب.</p>
  <h2>مواضيع الغرفة</h2>
  <ul class="tags">${room.tags.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
  <h2>غرف تانية</h2>
  <ul class="rooms">${others.map((r) => `<li><a href="/room/${r.id}">${r.emoji} غرفة ${esc(r.name)} — ${esc(r.desc)}</a></li>`).join('')}</ul>
  <footer><a href="/">كل الغرف</a> · <a href="/privacy.html">القواعد والخصوصية</a></footer>
</main>
</body>
</html>`;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60' });
  res.end(html);
}

function sitemap(req, res) {
  const base = baseUrl(req);
  const urls = [`${base}/`, ...ROOMS.map((r) => `${base}/room/${r.id}`), `${base}/privacy.html`];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc><changefreq>daily</changefreq><priority>${u.endsWith('/') ? '1.0' : '0.8'}</priority></url>`).join('\n')}
</urlset>`;
  res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
  res.end(body);
}

function openStream(req, res, url) {
  const token = url.searchParams.get('token') || '';
  const c = clients.get(token);
  if (!c || c.kicked) { json(res, 401, { error: 'الجلسة انتهت. ابدأ من جديد.' }); return; }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
  });
  res.write('retry: 2000\n\n');

  if (c.res && c.res !== res) { try { c.res.end(); } catch (_) {} }
  c.res = res; c.lastSeen = now();

  send(c, 'hello', {
    you: { nick: c.nick, id: c.id }, rooms: roomList(), online: clients.size, strangers: queue.length,
    scope: c.pairId ? 'pair' : (c.roomId ? 'room' : 'home'),
    room: c.roomId ? roomById(c.roomId) : null,
    peer: peerOf(c) ? { nick: peerOf(c).nick } : null,
    poll: pollSnapshot(c),
  });
  if (c.pairId) { const p = pairOf(c); if (p) send(c, 'timer', { expiresAt: p.expiresAt }); }

  req.on('close', () => {
    if (c.res === res) c.res = null;
    c.lastSeen = now();
    pushRooms();
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    if (req.method === 'GET' && pathname === '/api/stream') return openStream(req, res, url);

    if (req.method === 'GET' && pathname === '/api/health') {
      return json(res, 200, { ok: true, online: clients.size, rooms: roomList(), strangers: queue.length, pairs: pairs.size, uptime: Math.round(process.uptime()) });
    }
    if (req.method === 'GET' && pathname === '/api/nickname') return json(res, 200, { nick: randomNickname() });
    if (req.method === 'GET' && pathname === '/api/poll') return json(res, 200, pollSnapshot(null));
    if (req.method === 'GET' && pathname === '/api/config') return json(res, 200, { baseUrl: baseUrl(req) });

    if (req.method === 'GET' && pathname === '/sitemap.xml') return sitemap(req, res);
    if (req.method === 'GET' && pathname === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(`User-agent: *\nAllow: /\nSitemap: ${baseUrl(req)}/sitemap.xml\n`);
    }
    const roomMatch = pathname.match(/^\/room\/([a-z]+)\/?$/);
    if (req.method === 'GET' && roomMatch && roomById(roomMatch[1])) return roomPage(req, res, roomById(roomMatch[1]));

    if (req.method === 'POST' && pathname.startsWith('/api/')) {
      const body = await readBody(req);

      if (pathname === '/api/join') return json(res, 200, handleJoin(body));

      const c = clients.get(String(body.token || ''));
      if (!c || c.kicked) return json(res, 401, { error: 'الجلسة انتهت. اعمل تحديث للصفحة وابدأ من جديد.' });
      c.lastSeen = now();

      if (pathname === '/api/message') return json(res, 200, { ok: true, message: handleMessage(c, body) });
      if (pathname === '/api/typing') { handleTyping(c); return json(res, 200, { ok: true }); }
      if (pathname === '/api/report') return json(res, 200, handleReport(c, body));
      if (pathname === '/api/block') return json(res, 200, handleBlock(c, body));
      if (pathname === '/api/note') return json(res, 200, handleNote(c, body));

      if (pathname === '/api/poll/vote') {
        const opt = Number(body.option);
        const p = todayPoll();
        if (pollState.id !== p.id) { pollState.id = p.id; pollState.votes = new Map(); pollState.voters = new Map(); }
        if (!Number.isInteger(opt) || opt < 0 || opt >= p.options.length) return json(res, 400, { error: 'اختيار غير صحيح.' });
        const prev = pollState.voters.get(c.id);
        if (prev !== undefined) pollState.votes.set(prev, Math.max(0, (pollState.votes.get(prev) || 0) - 1));
        pollState.voters.set(c.id, opt);
        pollState.votes.set(opt, (pollState.votes.get(opt) || 0) + 1);
        for (const other of clients.values()) send(other, 'poll', pollSnapshot(other));
        return json(res, 200, pollSnapshot(c));
      }

      if (pathname === '/api/room/enter') {
        const roomId = String(body.room || '');
        if (!ROOM_IDS.has(roomId)) return json(res, 400, { error: 'الغرفة مش موجودة.' });
        if (c.pairId) endPair(c.pairId, 'left');
        const qi = queue.indexOf(c.token);
        if (qi >= 0) queue.splice(qi, 1);
        if (c.roomId && c.roomId !== roomId) {
          const old = c.roomId;
          c.roomId = null;
          systemToRoom(old, `${c.nick} خرج من الغرفة`);
        }
        c.roomId = roomId;
        const room = roomById(roomId);
        send(c, 'room-joined', { room, online: roomMembers(roomId).length, poll: pollSnapshot(c) });
        systemToRoom(roomId, `${c.nick} دخل الغرفة`);
        deliverNote(c, roomId);
        pushRooms();
        return json(res, 200, { ok: true, room, online: roomMembers(roomId).length, poll: pollSnapshot(c) });
      }

      if (pathname === '/api/room/leave') {
        if (c.roomId) { const room = c.roomId; c.roomId = null; systemToRoom(room, `${c.nick} خرج من الغرفة`); }
        pushRooms();
        return json(res, 200, { ok: true });
      }

      if (pathname === '/api/random/start') {
        if (c.roomId) { const room = c.roomId; c.roomId = null; systemToRoom(room, `${c.nick} خرج من الغرفة`); }
        if (c.pairId) endPair(c.pairId, 'next');
        if (!queue.includes(c.token)) queue.push(c.token);
        send(c, 'queued', { position: queue.length });
        pushRooms();
        tryMatch();
        return json(res, 200, { ok: true, queued: true, position: queue.length });
      }

      if (pathname === '/api/random/leave') {
        const qi = queue.indexOf(c.token);
        if (qi >= 0) queue.splice(qi, 1);
        if (c.pairId) endPair(c.pairId, 'left');
        pushRooms();
        return json(res, 200, { ok: true });
      }

      if (pathname === '/api/pair/keep') {
        const p = pairOf(c);
        if (!p) return json(res, 400, { error: 'مفيش محادثة شغالة.' });
        p.keep[c.id] = true;
        const peer = peerOf(c);
        const both = peer && p.keep[peer.id];
        if (both) {
          p.keep = {};
          p.expiresAt = now() + PAIR_EXTEND * 1000;
          clearTimeout(p.giveup);
          armPairTimer(p);
          send(c, 'extended', { expiresAt: p.expiresAt, seconds: PAIR_EXTEND });
          send(peer, 'extended', { expiresAt: p.expiresAt, seconds: PAIR_EXTEND });
        } else {
          send(c, 'keep-waiting', {});
        }
        return json(res, 200, { ok: true, both: !!both });
      }

      if (pathname === '/api/luck') {
        const room = ROOMS[Math.floor(Math.random() * ROOMS.length)];
        return json(res, 200, { ok: true, room, topic: room.topic });
      }

      if (pathname === '/api/logout') {
        leaveEverything(c);
        clients.delete(c.token);
        byId.delete(c.id);
        if (c.res) { try { c.res.end(); } catch (_) {} }
        pushRooms();
        return json(res, 200, { ok: true });
      }

      return json(res, 404, { error: 'مسار غير معروف' });
    }

    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, pathname);
    res.writeHead(405); res.end('method not allowed');
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error('[error]', err);
    json(res, status, { error: err.message || 'حصل خطأ غير متوقع' });
  }
});

setInterval(() => {
  for (const c of clients.values()) {
    if (c.res) { try { c.res.write(': ping\n\n'); } catch (_) { c.res = null; } }
  }
}, 25000);

if (require.main === module) {
  server.listen(PORT, HOST, () => console.log(`دردشة شغالة على http://localhost:${PORT}`));
}

module.exports = { server, ROOMS };
