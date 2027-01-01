// ============================================================================
// Third Place — conversational reaction engine.
//
// Reads the meaning of a chat message (Arabic + English + emoji) and picks the
// animation the *receiving* character should play, with an intensity level.
// It is a semantic scorer, not a random picker: lexicon + negation + intensifier
// + punctuation + conversational context (what was just played, message length,
// sentiment trend), so reactions stay consistent instead of bouncing around.
// ============================================================================

const AR_DIACRITICS = /[\u0617-\u061A\u064B-\u0652\u0670\u06D6-\u06ED\u0640]/g;

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(AR_DIACRITICS, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064a')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u0626/g, '\u064a')
    .replace(/[^\p{L}\p{N}\s!?.,:;'"()\-_/؟،]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// phrase -> [weight, anim]
const PHRASES = [
  // laughter / amusement
  ['هههههه', 3, 'laugh'], ['هههه', 3, 'laugh'], ['ههه', 2.4, 'laugh'], ['هها', 2, 'laugh'],
  ['بضحك', 2.6, 'laugh'], ['ضحكت', 2.2, 'laugh'], ['ضحك', 2, 'laugh'], ['مضحك', 2.4, 'laugh'],
  ['بتضحكني', 2.8, 'laugh'], ['فطسني', 2.4, 'laugh'], ['موتني من الضحك', 3, 'laugh'],
  ['lol', 2.6, 'laugh'], ['lmao', 3, 'laugh'], ['haha', 2.6, 'laugh'], ['hahaha', 3, 'laugh'],
  ['funny', 2.4, 'laugh'], ['hilarious', 2.8, 'laugh'], ['made me laugh', 2.8, 'laugh'],

  // warmth / agreement / positive
  ['حبيبي', 2, 'smile'], ['حبيبتي', 2, 'smile'], ['جميل', 1.8, 'smile'], ['حلو', 1.6, 'smile'],
  ['عظيم', 1.8, 'smile'], ['رائع', 2, 'smile'], ['تمام', 1.2, 'smile'], ['مبسوط', 2, 'smile'],
  ['سعيد', 2, 'smile'], ['فرحان', 2.2, 'smile'], ['يسعدني', 1.8, 'smile'],
  ['تحفه', 2.2, 'smile'], ['جميله', 1.8, 'smile'], ['روعه', 2, 'smile'], ['حلوه', 1.6, 'smile'],
  ['nice', 1.5, 'smile'], ['great', 1.6, 'smile'], ['love it', 2, 'smile'], ['love', 1.4, 'smile'],
  ['beautiful', 1.8, 'smile'], ['awesome', 1.8, 'smile'], ['happy', 1.8, 'smile'],
  ['متفق', 2.4, 'nod'], ['متافقه', 2.4, 'nod'], ['بالظبط', 2.2, 'nod'], ['اكيد', 1.8, 'nod'],
  ['طبعا', 1.8, 'nod'], ['صح', 1.6, 'nod'], ['معاك حق', 2.6, 'nod'], ['بالفعل', 1.6, 'nod'],
  ['agree', 2.4, 'nod'], ['exactly', 2.2, 'nod'], ['of course', 1.8, 'nod'], ['definitely', 2, 'nod'],
  ['you are right', 2.6, 'nod'], ['true', 1.5, 'nod'], ['same here', 2, 'nod'], ['me too', 2, 'nod'],

  // sympathy / difficult day
  ['تعبان', 2.4, 'sympathy'], ['تعبت', 2, 'sympathy'], ['زعلان', 2.6, 'sympathy'],
  ['زعلانه', 2.6, 'sympathy'], ['مضايق', 2.6, 'sympathy'], ['مضايقه', 2.6, 'sympathy'],
  ['مش قادر', 2.4, 'sympathy'], ['يوم صعب', 3, 'sympathy'], ['يوم وحش', 2.8, 'sympathy'],
  ['مش يومي', 2.2, 'sympathy'], ['قلقان', 2.2, 'sympathy'], ['متوتر', 2, 'sympathy'],
  ['محتاج اتكلم', 2.6, 'sympathy'], ['صعب', 1.9, 'sympathy'], ['صعبه', 1.9, 'sympathy'],
  ['يومى', 1.6, 'sympathy'], ['تعبانه', 2.4, 'sympathy'], ['زعلانه', 2.6, 'sympathy'],
  ['مش مبسوط', 2.6, 'sympathy'], ['مخنوق', 2.6, 'sympathy'], ['ضايق', 2.4, 'sympathy'],
  ['مش لطيف', 2.2, 'sympathy'], ['حزينه', 2.8, 'sad'], ['مش قادره', 2.4, 'sympathy'], ['اسف', 1.6, 'sympathy'], ['معلش', 1.8, 'sympathy'],
  ['hard day', 3, 'sympathy'], ['difficult day', 3, 'sympathy'], ['tough day', 2.8, 'sympathy'],
  ['tired', 2, 'sympathy'], ['exhausted', 2.4, 'sympathy'], ['i am sad', 2.8, 'sad'],
  ["i'm sad", 2.8, 'sad'], ['feel bad', 2.2, 'sympathy'], ['stress', 2, 'sympathy'],
  ['sorry to hear', 3, 'sympathy'], ['that sucks', 2.4, 'sympathy'], ['are you okay', 2.6, 'sympathy'],

  // sadness
  ['حزين', 2.8, 'sad'], ['حزينه', 2.8, 'sad'], ['مكتئب', 3, 'sad'], ['بكيت', 2.8, 'sad'],
  ['ببكي', 2.6, 'sad'], ['وحيد', 2.4, 'sad'], ['وحيده', 2.4, 'sad'], ['فقدت', 3, 'sad'],
  ['مات', 2.6, 'sad'], ['sad', 2.4, 'sad'], ['depressed', 3, 'sad'], ['crying', 2.8, 'sad'],
  ['lonely', 2.4, 'sad'], ['miss you', 2, 'sad'], ['lost', 2, 'sad'],

  // surprise
  ['بجد', 2.2, 'surprise'], ['بجد؟', 2.6, 'surprise'], ['ازاي', 2, 'surprise'],
  ['مستحيل', 2.6, 'surprise'], ['مفاجأه', 2.4, 'surprise'], ['مش معقول', 2.6, 'surprise'],
  ['seriously', 2.4, 'surprise'], ['seriously?', 2.8, 'surprise'], ['no way', 2.6, 'surprise'],
  ['wow', 2.2, 'surprise'], ['omg', 2.2, 'surprise'], ['what?', 2.2, 'surprise'],
  ['really?', 2.4, 'surprise'], ['shocked', 2.6, 'surprise'],

  // thinking / confusion
  ['مش فاهم', 2.6, 'confusion'], ['مش فاهمه', 2.6, 'confusion'], ['تايه', 2.4, 'confusion'],
  ['مش واضح', 2.2, 'confusion'], ['مش متأكد', 2.2, 'think'], ['مش متاكد', 2.2, 'think'],
  ['ليه', 1.6, 'think'], ['ممكن', 1.2, 'think'], ['بفكر', 1.8, 'think'], ['رأيك ايه', 2, 'think'],
  ['confused', 2.6, 'confusion'], ['i do not get it', 2.4, 'confusion'], ["i don't get it", 2.4, 'confusion'],
  ['maybe', 1.4, 'think'], ['hmm', 1.8, 'think'], ['why', 1.5, 'think'], ['let me think', 2, 'think'],
  ['what do you think', 2.2, 'think'],

  // disagreement
  ['مش متفق', 2.8, 'disagree'], ['لا اوافق', 2.8, 'disagree'], ['غلط', 2.2, 'disagree'],
  ['مش صح', 2.2, 'disagree'], ['بالعكس', 2.4, 'disagree'], ['مش هينفع', 2, 'disagree'],
  ['disagree', 2.8, 'disagree'], ['wrong', 2.2, 'disagree'], ['not true', 2.4, 'disagree'],
  ['i don\'t think so', 2.6, 'disagree'], ['actually no', 2.6, 'disagree'],

  // greeting / gesture
  ['سلام', 2.4, 'gesture'], ['اهلا', 2.4, 'gesture'], ['هاي', 2.2, 'gesture'],
  ['مرحبا', 2.4, 'gesture'], ['ازيك', 2.4, 'gesture'], ['اخبارك', 2.2, 'gesture'],
  ['باي', 2.2, 'gesture'], ['hello', 2.2, 'gesture'], ['hi', 1.8, 'gesture'],
  ['hey', 2, 'gesture'], ['bye', 2.2, 'gesture'], ['good morning', 2.2, 'gesture'],
  ['good night', 2.2, 'gesture'], ['how are you', 2.4, 'gesture']
];

const EMOJI = [
  [/[\u{1F602}\u{1F923}\u{1F606}\u{1F604}\u{1F605}]/u, 3, 'laugh'],
  [/[\u{1F60A}\u{1F60D}\u{1F642}\u{1F60C}\u{2764}\u{1F495}\u{1F44D}]/u, 2, 'smile'],
  [/[\u{1F622}\u{1F62D}\u{1F614}\u{1F625}\u{1F494}]/u, 2.4, 'sad'],
  [/[\u{1F62E}\u{1F631}\u{1F632}\u{1F633}]/u, 2.4, 'surprise'],
  [/[\u{1F914}\u{1F615}]/u, 2.2, 'think'],
  [/[\u{1F44B}\u{1F44B}\u{1F919}]/u, 2, 'gesture'],
  [/[\u{1F970}\u{1F60F}\u{1F609}]/u, 1.8, 'smile']
];

const NEGATIONS = ['مش', 'ما', 'لا', 'مب', 'غير', 'not', 'no', 'never', "don't", 'dont', 'isnt', "isn't", 'without'];
const INTENSIFIERS = ['جدا', 'اوى', 'اوي', 'خالص', 'فشخ', 'موت', 'كتير', 'very', 'so', 'really', 'super', 'extremely', 'too'];

const BASE_INTENSITY = {
  laugh: 0.9, smile: 0.55, sympathy: 0.7, sad: 0.65, nod: 0.6,
  disagree: 0.6, surprise: 0.85, think: 0.5, confusion: 0.55, gesture: 0.75
};

// Two-step fallbacks keep a run of identical reactions from looking mechanical.
const SOFTEN = {
  laugh: 'smile', smile: 'smile', sympathy: 'nod', sad: 'sympathy', nod: 'smile',
  disagree: 'nod', surprise: 'smile', think: 'nod', confusion: 'think', gesture: 'smile'
};

/**
 * @param {string} text raw message
 * @param {{history?: string[], mood?: number}} ctx recent anims + running sentiment
 * @returns {{anim: string, intensity: number, sentiment: number, score: number, reason: string}}
 */
export function classify(text, ctx = {}) {
  const raw = String(text || '');
  const n = norm(raw);
  const words = n.split(' ').filter(Boolean);
  const history = Array.isArray(ctx.history) ? ctx.history.slice(-3) : [];

  const scores = {};
  const reasons = [];
  const bump = (anim, w, why) => {
    if (w <= 0) return;
    scores[anim] = (scores[anim] || 0) + w;
    reasons.push(why);
  };

  // phrase matching (longest first so "مش متفق" beats "متفق")
  const sorted = PHRASES.slice().sort((a, b) => b[0].length - a[0].length);
  const consumed = new Array(n.length).fill(false);
  for (const [phrase, weight, anim] of sorted) {
    const p = norm(phrase);
    if (!p) continue;
    let idx = n.indexOf(p);
    while (idx !== -1) {
      let free = true;
      for (let i = idx; i < idx + p.length; i++) if (consumed[i]) { free = false; break; }
      if (free) {
        for (let i = idx; i < idx + p.length; i++) consumed[i] = true;
        // negation within the two words before the phrase flips its meaning
        const before = n.slice(Math.max(0, idx - 18), idx).trim().split(' ').slice(-3);
        const negated = before.some((w) => NEGATIONS.includes(w));
        if (negated) {
          const flip = anim === 'smile' || anim === 'nod' ? 'disagree' : anim === 'sympathy' || anim === 'sad' ? 'nod' : 'confusion';
          bump(flip, weight * 0.8, `~${phrase}`);
        } else {
          bump(anim, weight, phrase);
        }
        // intensity boost from a nearby intensifier
        const around = n.slice(Math.max(0, idx - 20), idx + p.length + 20);
        if (INTENSIFIERS.some((w) => around.includes(w))) {
          scores[anim] = (scores[anim] || 0) * 1.25;
        }
      }
      idx = n.indexOf(p, idx + 1);
    }
  }

  for (const [re, weight, anim] of EMOJI) {
    if (re.test(raw)) bump(anim, weight, `emoji:${anim}`);
  }

  // punctuation / shape of the message
  const bangs = (raw.match(/[!]/g) || []).length;
  const questions = (raw.match(/[?؟]/g) || []).length;
  if (bangs >= 2 && Object.keys(scores).length === 0) bump('surprise', 1.2, 'exclaim');
  if (questions && !scores.surprise && !scores.confusion && !scores.think) bump('think', 1.0, 'question');
  if (words.length <= 2 && !Object.keys(scores).length) bump('nod', 0.9, 'short-reply');

  // Nothing recognisable: acknowledge with a small nod so the character is never frozen.
  if (!Object.keys(scores).length) {
    return { anim: 'nod', intensity: 0.32, sentiment: 0, score: 0, reason: 'neutral-ack' };
  }

  let best = null;
  let bestScore = -1;
  for (const [anim, s] of Object.entries(scores)) {
    if (s > bestScore) { bestScore = s; best = anim; }
  }

  // Context: soften a third identical reaction in a row.
  let anim = best;
  const sameRun = history.length >= 2 && history[history.length - 1] === best && history[history.length - 2] === best;
  if (sameRun) anim = SOFTEN[best] || 'nod';
  if (history.length && history[history.length - 1] === anim && (anim === 'nod' || anim === 'smile') && scores[best] < 1.6) {
    anim = best === 'nod' ? 'think' : 'nod';
  }

  let intensity = BASE_INTENSITY[anim] || 0.6;
  intensity += Math.min(0.18, bangs * 0.06);
  intensity = Math.max(0.28, Math.min(1, intensity));

  const positive = (scores.smile || 0) + (scores.laugh || 0) + (scores.nod || 0);
  const negative = (scores.sad || 0) + (scores.sympathy || 0) + (scores.disagree || 0);
  const sentiment = Math.max(-1, Math.min(1, (positive - negative) / 3));

  return {
    anim,
    intensity: Number(intensity.toFixed(2)),
    sentiment: Number(sentiment.toFixed(2)),
    score: Number(bestScore.toFixed(2)),
    reason: reasons.slice(0, 4).join('|')
  };
}
