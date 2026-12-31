'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const state = {
  token: null,
  nick: '',
  id: null,
  rooms: [],
  online: 0,
  strangers: 0,
  scope: null,          // 'room' | 'pair' | null
  room: null,
  peer: null,
  pairExpires: 0,
  blocked: new Set(),
  es: null,
  typingUntil: 0,
  lastTypingSent: 0,
  target: null,         // {nick, id, text, mine}
  poll: null,
  esFails: 0,
  baseUrl: location.origin,
  pendingRoom: new URLSearchParams(location.search).get('room'),
};

const fmtTime = (ts) => new Intl.DateTimeFormat('ar-EG', { hour: '2-digit', minute: '2-digit' }).format(new Date(ts));

function showView(name) {
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
}

function toast(text, kind = 'info') {
  const box = $('#toasts');
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = text;
  box.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 320); }, 3400);
}

async function api(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'حصل خطأ، حاول تاني.');
  return data;
}

// ================= الترحيب =================
async function loadNickname() {
  try {
    const r = await fetch('/api/nickname');
    const d = await r.json();
    if (d.nick) $('#nick').value = d.nick;
  } catch (_) {}
}

$('#dice').addEventListener('click', async () => {
  const input = $('#nick');
  input.classList.add('spin');
  try {
    const r = await fetch('/api/nickname');
    const d = await r.json();
    input.value = d.nick;
  } catch (_) { toast('مش قادر أجيب اسم، اكتبه بنفسك'); }
  setTimeout(() => input.classList.remove('spin'), 300);
});

$('#join-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const nickname = $('#nick').value.trim();
  if (!$('#adult').checked) return toast('لازم تأكد إن سنك 18 سنة أو أكتر', 'err');
  if (nickname.length < 2) return toast('اكتب اسم من حرفين على الأقل', 'err');

  const btn = $('#join-btn');
  btn.classList.add('loading');
  btn.textContent = 'ثانية…';
  try {
    const data = await api('/api/join', { nickname, ageConfirmed: true });
    state.token = data.token;
    state.nick = data.nick;
    state.id = data.id;
    state.rooms = data.rooms;
    state.online = data.online;
    state.poll = data.poll;
    localStorage.setItem('dardasha_nick', data.nick);
    connect();
    renderHome();
    showView('home');
    if (state.pendingRoom && state.rooms.some((r) => r.id === state.pendingRoom)) {
      enterRoom(state.pendingRoom);
    }
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.classList.remove('loading');
    btn.textContent = 'ابدأ الدردشة';
  }
});

// ================= SSE =================
function connect() {
  if (state.es) state.es.close();
  const es = new EventSource(`/api/stream?token=${encodeURIComponent(state.token)}`);
  state.es = es;

  const on = (name, fn) => es.addEventListener(name, (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch (_) {}
    fn(d);
  });

  es.onopen = () => { state.esFails = 0; };
  es.onerror = () => {
    state.esFails += 1;
    if (state.esFails === 3) toast('الاتصال ضعيف… بنحاول نرجعك', 'err');
  };

  on('hello', (d) => {
    state.nick = d.you.nick;
    state.id = d.you.id;
    state.rooms = d.rooms;
    state.online = d.online;
    state.strangers = d.strangers;
    if (d.poll) setPoll(d.poll);
    if (d.scope === 'home') { state.scope = null; }
    if (d.scope === 'room' && d.room) { state.scope = 'room'; state.room = d.room; setChatHeader(); }
    if (d.scope === 'pair' && d.peer) { state.scope = 'pair'; state.peer = d.peer; setChatHeader(); }
    renderHome();
  });

  on('rooms', (d) => {
    state.rooms = d.rooms;
    state.online = d.online;
    state.strangers = d.strangers;
    renderRooms();
    renderHome();
    if (state.scope === 'room' && state.room) {
      const r = state.rooms.find((x) => x.id === state.room.id);
      if (r) { state.room = { ...state.room, online: r.online }; setChatHeader(); }
    }
  });

  on('msg', (d) => addMessage(d));

  on('system', (d) => addSystem(d.text));

  on('note', (d) => addNote(d.text));

  on('typing', (d) => {
    if (state.scope === 'pair') setTyping(`${d.nick} بيكتب…`);
    else setTyping(`${d.nick} بيكتب…`);
  });

  on('queued', () => {
    showSearching('بندور على غريب…');
  });

  on('matched', (d) => {
    state.scope = 'pair';
    state.peer = d.peer;
    state.pairExpires = d.expiresAt;
    hideSearching();
    $('#messages').innerHTML = '';
    setChatHeader();
    addTopic(`الموضوع: ${d.topic} — عندكم ٦٠ ثانية، بعدها تختاروا تكملوا ولا تسيبوا.`);
    startTimer();
    $('#msg-input').focus();
  });

  on('timer', (d) => { state.pairExpires = d.expiresAt; startTimer(); });

  on('extended', (d) => {
    state.pairExpires = d.expiresAt;
    $('#timeup').classList.add('hidden');
    addSystem('كملتوا — دقيقتين كمان.');
    startTimer();
  });

  on('keep-waiting', () => toast('الطرف التاني هيسأل برضه'));

  on('time-up', () => {
    stopTimer();
    showTimeUp();
  });

  on('peer-left', (d) => {
    stopTimer();
    $('#timer-chip').classList.add('hidden');
    $('#timeup').classList.add('hidden');
    state.peer = null;
    state.scope = 'pair';
    if (d.reason === 'blocked') addSystem('حجبت المستخدم.');
    else if (d.reason === 'timeout') addSystem('انتهت المحادثة.');
    else addSystem('الطرف التاني ساب المحادثة.');
    showSearching('تحب تدور على غريب جديد؟');
    $('#new-stranger').classList.remove('hidden');
  });

  on('kicked', (d) => {
    toast(d.text || 'تم إيقاف الجلسة', 'err');
    state.token = null;
    setTimeout(() => location.reload(), 1500);
  });

  on('poll', (d) => setPoll(d));
}

// ================= الرئيسية =================
function renderHome() {
  $('#me-nick').textContent = state.nick || '—';
  $('#me-avatar').textContent = (state.nick || '؟').trim().charAt(0);
  $('#online-count').textContent = state.online;
  $('#w-online').textContent = state.online;
  $('#strangers-note').textContent = state.strangers ? `${state.strangers} بيدوروا على غريب` : '';
  renderRooms();
}

function renderRooms() {
  const list = $('#rooms-list');
  if (!list) return;
  list.innerHTML = '';
  for (const r of state.rooms) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'room';
    btn.innerHTML = `
      <span class="room-emoji" data-room="${r.id}"></span>
      <span class="room-info"><strong></strong><small></small></span>
      <span class="room-online"><span class="dot"></span><span></span></span>`;
    $('.room-emoji', btn).textContent = r.name.trim().charAt(0);
    $('.room-info strong', btn).textContent = r.name;
    $('.room-info small', btn).textContent = r.desc;
    $('.room-online span:last-child', btn).textContent = r.online ? `${r.online}` : '';
    if (!r.online) $('.dot', btn).style.opacity = '.25';
    btn.addEventListener('click', () => enterRoom(r.id));
    li.appendChild(btn);
    list.appendChild(li);
  }
}

// ================= الغرف =================
async function enterRoom(roomId, opts = {}) {
  try {
    const data = await api('/api/room/enter', { token: state.token, room: roomId });
    state.scope = 'room';
    state.room = data.room;
    state.peer = null;
    stopTimer();
    $('#timer-chip').classList.add('hidden');
    $('#timeup').classList.add('hidden');
    hideSearching();
    $('#messages').innerHTML = '';
    setChatHeader();
    setPoll(data.poll);
    showView('chat');
    $('#msg-input').focus();
    if (opts.topic) addTopic(`موضوع الغرفة النهاردة: ${opts.topic}`);
  } catch (err) { toast(err.message, 'err'); }
}

function setChatHeader() {
  if (state.scope === 'pair') {
    $('#chat-title').textContent = state.peer ? `غريب: ${state.peer.nick}` : 'دردشة مع غريب';
    $('#chat-sub').textContent = 'محادثة عشوائية — اتكلم براحتك';
    $('#skip-btn').classList.remove('hidden');
    $('#invite-btn').classList.add('hidden');
  } else if (state.scope === 'room' && state.room) {
    $('#chat-title').textContent = state.room.name;
    $('#chat-sub').textContent = `${state.room.online || 0} متصل الآن`;
    $('#skip-btn').classList.add('hidden');
    $('#invite-btn').classList.remove('hidden');
  }
}

$('#random-card').addEventListener('click', startRandom);
$('#skip-btn').addEventListener('click', startRandom);
$('#new-stranger').addEventListener('click', startRandom);
$('#cancel-search').addEventListener('click', goHome);

$('#luck-btn').addEventListener('click', async () => {
  try {
    const d = await api('/api/luck', { token: state.token });
    await enterRoom(d.room.id, { topic: d.topic });
  } catch (err) { toast(err.message, 'err'); }
});

async function startRandom() {
  try {
    $('#messages').innerHTML = '';
    $('#timeup').classList.add('hidden');
    $('#new-stranger').classList.add('hidden');
    state.scope = 'pair';
    state.peer = null;
    state.room = null;
    setChatHeader();
    showView('chat');
    showSearching('بندور على غريب…');
    await api('/api/random/start', { token: state.token });
  } catch (err) { toast(err.message, 'err'); }
}

function showSearching(text) {
  $('#searching-text').textContent = text || 'بندور على غريب…';
  $('#searching').classList.remove('hidden');
  $('#messages').classList.add('hidden');
  $('#composer').classList.add('hidden');
  $('#poll').classList.add('hidden');
  $('#new-stranger').classList.toggle('hidden', text !== 'تحب تدور على غريب جديد؟');
}

function hideSearching() {
  $('#searching').classList.add('hidden');
  $('#messages').classList.remove('hidden');
  $('#composer').classList.remove('hidden');
}

async function goHome() {
  try {
    if (state.scope === 'pair') await api('/api/random/leave', { token: state.token });
    else if (state.scope === 'room') await api('/api/room/leave', { token: state.token });
  } catch (_) {}
  state.scope = null;
  state.room = null;
  state.peer = null;
  stopTimer();
  $('#timer-chip').classList.add('hidden');
  $('#timeup').classList.add('hidden');
  hideSearching();
  $('#messages').innerHTML = '';
  showView('home');
  renderHome();
}

$('#back-btn').addEventListener('click', goHome);
$('#leave-btn').addEventListener('click', goHome);

$('#logout-btn').addEventListener('click', async () => {
  try { await api('/api/logout', { token: state.token }); } catch (_) {}
  state.token = null;
  if (state.es) state.es.close();
  showView('welcome');
});

// ================= المؤقت =================
let timerInt = null;
function startTimer() {
  stopTimer();
  const tick = () => {
    const left = Math.max(0, Math.round((state.pairExpires - Date.now()) / 1000));
    const chip = $('#timer-chip');
    chip.classList.remove('hidden');
    chip.textContent = left >= 60 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : String(left);
    chip.classList.toggle('warn', left <= 10);
    if (left <= 0) { stopTimer(); showTimeUp(); }
  };
  tick();
  timerInt = setInterval(tick, 1000);
}
function stopTimer() { if (timerInt) clearInterval(timerInt); timerInt = null; }

$('#keep-btn').addEventListener('click', async () => {
  try {
    const d = await api('/api/pair/keep', { token: state.token });
    $('#timeup').classList.add('hidden');
    if (!d.both) toast('قلنالهم إنك عايز تكمل — مستنيين الطرف التاني');
  } catch (err) { toast(err.message, 'err'); }
});
$('#bye-btn').addEventListener('click', () => {
  $('#timeup').classList.add('hidden');
  startRandom();
});

function showTimeUp() {
  $('#timer-chip').classList.add('hidden');
  $('#searching').classList.add('hidden');
  $('#messages').classList.remove('hidden');
  $('#composer').classList.remove('hidden');
  $('#timeup').classList.remove('hidden');
  $('#keep-btn').disabled = false;
  $('#keep-btn').textContent = 'نكمل';
}

// ================= الرسايل =================
function addMessage(m) {
  const box = $('#messages');
  const wrap = document.createElement('div');
  wrap.className = `msg ${m.mine ? 'out' : 'in'} tappable`;
  if (!m.mine) {
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = m.from;
    wrap.appendChild(who);
  }
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = m.text;
  wrap.appendChild(bubble);
  const time = document.createElement('span');
  time.className = 'time';
  time.textContent = fmtTime(m.ts);
  wrap.appendChild(time);

  wrap.addEventListener('click', () => openSheet({ nick: m.from, id: m.fromId, text: m.text, mine: m.mine }));
  box.appendChild(wrap);
  box.scrollTop = box.scrollHeight;
  setTyping('');
}

function addSystem(text) {
  const box = $('#messages');
  const el = document.createElement('div');
  el.className = 'system';
  el.textContent = text;
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
}

function addTopic(text) {
  const box = $('#messages');
  const el = document.createElement('div');
  el.className = 'topic';
  el.textContent = text;
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
}

function addNote(text) {
  const box = $('#messages');
  const el = document.createElement('div');
  el.className = 'note';
  const label = document.createElement('strong');
  label.textContent = 'رسالة من اللي كان قبلك';
  const body = document.createElement('span');
  body.textContent = text;
  el.append(label, body);
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
}

let typingTimer = null;
function setTyping(text) {
  let el = $('#typing-line');
  if (!el) {
    el = document.createElement('div');
    el.id = 'typing-line';
    el.className = 'typing';
    $('#view-chat').insertBefore(el, $('#composer'));
  }
  el.textContent = text;
  clearTimeout(typingTimer);
  if (text) typingTimer = setTimeout(() => { el.textContent = ''; }, 2600);
}

$('#composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#msg-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  try {
    await api('/api/message', { token: state.token, text });
  } catch (err) {
    input.value = text;
    toast(err.message, 'err');
  }
});

$('#msg-input').addEventListener('input', () => {
  const t = Date.now();
  if (t - state.lastTypingSent < 1800) return;
  state.lastTypingSent = t;
  api('/api/typing', { token: state.token }).catch(() => {});
});

// ================= سؤال اليوم =================
function setPoll(p) {
  if (!p) return;
  state.poll = p;
  $('#poll').classList.remove('hidden');
  $('#poll-q').textContent = `سؤال اليوم: ${p.question}`;
  $('#poll-count').textContent = p.total ? `${p.total} صوت` : '';
  const body = $('#poll-body');
  body.innerHTML = '';
  for (const o of p.options) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'poll-opt';
    if (p.myVote === o.id) btn.classList.add('voted');
    const label = document.createElement('span');
    label.className = 'poll-label';
    label.textContent = o.text;
    const pct = document.createElement('span');
    pct.className = 'poll-pct';
    pct.textContent = p.total ? `${o.pct}%` : '';
    const bar = document.createElement('span');
    bar.className = 'poll-bar';
    bar.style.width = `${p.total ? o.pct : 0}%`;
    btn.append(label, pct, bar);
    btn.addEventListener('click', async () => {
      try {
        const np = await api('/api/poll/vote', { token: state.token, option: o.id });
        setPoll(np);
      } catch (err) { toast(err.message, 'err'); }
    });
    body.appendChild(btn);
  }
}

$('#poll-toggle').addEventListener('click', () => {
  $('#poll-body').classList.toggle('hidden');
  $('#poll').classList.toggle('open');
});

// ================= الإجراءات =================
function openSheet(target) {
  state.target = target;
  $('#sheet-head').textContent = target.mine ? 'رسالتك' : target.nick;
  $$('#sheet .sheet-item').forEach((b) => {
    const act = b.dataset.act;
    if (act === 'report' || act === 'block') b.classList.toggle('hidden', target.mine);
  });
  $('#sheet').classList.remove('hidden');
}

$$('.sheet-wrap').forEach((w) => {
  w.addEventListener('click', (e) => { if (e.target === w) w.classList.add('hidden'); });
});
$$('[data-act="close"]').forEach((b) => b.addEventListener('click', () => b.closest('.sheet-wrap').classList.add('hidden')));

$$('#sheet [data-act]').forEach((b) => {
  b.addEventListener('click', async () => {
    const act = b.dataset.act;
    $('#sheet').classList.add('hidden');
    const t = state.target;
    if (!t) return;
    if (act === 'shot') return makeShot(t.text);
    if (act === 'report') return $('#report-modal').classList.remove('hidden');
    if (act === 'block') {
      try {
        await api('/api/block', { token: state.token, targetId: t.id, target: t.nick });
        toast('تم الحجب — رسايله مش هتظهرلك', 'ok');
        $$('#messages .msg').forEach((el) => {
          const who = $('.who', el);
          if (who && who.textContent === t.nick) el.remove();
        });
      } catch (err) { toast(err.message, 'err'); }
    }
  });
});

$('#send-report').addEventListener('click', async () => {
  const t = state.target;
  if (!t) return;
  const reason = ($('input[name="reason"]:checked') || {}).value || 'غير محدد';
  try {
    await api('/api/report', { token: state.token, target: t.nick, targetId: t.id, reason });
    $('#report-modal').classList.add('hidden');
  } catch (err) { toast(err.message, 'err'); }
});

// ================= اللقطة =================
function wrapText(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

async function makeShot(text) {
  if (document.fonts && document.fonts.ready) { try { await document.fonts.ready; } catch (_) {} }
  const W = 1200, H = 630;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');

  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#0a0d14');
  g.addColorStop(0.55, '#101a2e');
  g.addColorStop(1, '#0b1220');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  const glow = (x, y, r, color) => {
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, color);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);
  };
  glow(1080, 90, 420, 'rgba(99,102,241,0.35)');
  glow(120, 560, 380, 'rgba(34,211,238,0.25)');

  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, W - 48, H - 48);

  // علامة اقتباس
  ctx.fillStyle = 'rgba(34,211,238,0.9)';
  ctx.font = '800 140px Cairo, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('”', W - 70, 170);

  // نص الاقتباس
  const maxW = W - 220;
  let size = 58;
  let lines = [];
  do {
    ctx.font = `700 ${size}px Cairo, "Segoe UI", Tahoma, sans-serif`;
    lines = wrapText(ctx, text, maxW);
    if (lines.length <= 4) break;
    size -= 4;
  } while (size > 26);

  ctx.fillStyle = '#f2f6ff';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const lineH = size * 1.55;
  const startY = H / 2 - ((lines.length - 1) * lineH) / 2 - 10;
  lines.forEach((l, i) => ctx.fillText(l, W - 110, startY + i * lineH));

  // فوتر
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(110, H - 118, W - 220, 2);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#22d3ee';
  ctx.font = '800 34px Cairo, sans-serif';
  ctx.fillText('دردشة', W - 110, H - 58);

  ctx.fillStyle = 'rgba(233,238,252,0.72)';
  ctx.font = '600 24px Cairo, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('ادخل واتكلم مع حد جديد', 110, H - 58);

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(233,238,252,0.45)';
  ctx.font = '600 20px Cairo, sans-serif';
  ctx.fillText(String(state.baseUrl).replace(/^https?:\/\//, ''), W - 110, H - 24);

  const url = cv.toDataURL('image/png');
  $('#shot-img').src = url;
  $('#shot-modal').classList.remove('hidden');

  $('#shot-download').onclick = () => {
    const a = document.createElement('a');
    a.href = url;
    a.download = 'dardasha-snap.png';
    a.click();
  };
  $('#shot-share').onclick = async () => {
    try {
      const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
      const file = new File([blob], 'dardasha-snap.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text: `من دردشة — ${location.href}` });
      } else {
        toast('المشاركة مش مدعومة هنا — نزّل الصورة وارفعها', 'err');
      }
    } catch (_) {}
  };
}

// ================= الدعوة =================
$('#invite-btn').addEventListener('click', () => {
  if (!state.room) return;
  const link = `${state.baseUrl}/room/${state.room.id}`;
  $('#invite-link').value = link;
  $('#invite-modal').classList.remove('hidden');
});

$('#copy-invite').addEventListener('click', async () => {
  const input = $('#invite-link');
  input.select();
  try {
    await navigator.clipboard.writeText(input.value);
    toast('اتنسخ ✅', 'ok');
  } catch (_) {
    document.execCommand('copy');
    toast('اتنسخ ✅', 'ok');
  }
});

$('#share-invite').addEventListener('click', async () => {
  const link = $('#invite-link').value;
  if (navigator.share) {
    try { await navigator.share({ title: 'دردشة', text: 'تعالى نتكلم في الغرفة', url: link }); } catch (_) {}
  } else {
    toast('انسخ اللينك وابعته', 'err');
  }
});

// ================= بدء =================
$('#nick').value = localStorage.getItem('dardasha_nick') || '';
if (!$('#nick').value) loadNickname();
fetch('/api/health').then((r) => r.json()).then((d) => {
  $('#w-online').textContent = d.online;
}).catch(() => {});
fetch('/api/config').then((r) => r.json()).then((d) => {
  if (d && d.baseUrl) state.baseUrl = d.baseUrl;
}).catch(() => {});
