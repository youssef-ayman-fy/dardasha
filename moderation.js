'use strict';

// ===== فلتر الكلمات =====
// الكلمات مخزّنة بعد التطبيع: أ/إ/آ→ا، ى→ي، ة→ه، بدون تشكيل ولا تطويل.
const BAD_WORDS = [
  // سب وقذف شائع
  'شرموط', 'شرموطه', 'شراميط', 'قحبه', 'قحاب', 'عرص', 'عرصه', 'معرص',
  'خول', 'خوله', 'ديوث', 'دياثه', 'زانيه', 'زاني', 'عاهر', 'عاهره',
  'كسمك', 'كسك', 'كسم', 'طيز', 'طيزك', 'زب', 'زبي', 'نيك', 'منيك', 'نياك',
  'متناك', 'لبوه', 'لبوه', 'حمار', 'حماره', 'غبي', 'غبيه', 'كلب', 'كلبه',
  'تافه', 'تافهه', 'حقير', 'حقيره', 'وسخ', 'وسخه', 'قذر', 'قذره',
  'يلعن', 'لعنه', 'اللعنه', 'خرا', 'خرايه', 'براز',
  // إنجليزي
  'fuck', 'fucking', 'shit', 'bitch', 'asshole', 'dick', 'pussy', 'cunt',
  'whore', 'slut', 'nigger', 'rape', 'retard',
];

// كلمات ممنوعة قصيرة (≤4 حروف) تتطابق ككلمة كاملة فقط، عشان "كسب" مايتحجبش بسبب "كس".
const SHORT_WORDS = ['كس', 'زب', 'طيز', 'خرا', 'نيك', 'غبي', 'كلب'];

function normalize(text) {
  return String(text || '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // تشكيل + تطويل
    .replace(/[\u0623\u0625\u0622\u0627]/g, 'ا')
    .replace(/[\u0649\u064A]/g, 'ي')
    .replace(/\u0629/g, 'ه')
    .toLowerCase();
}

function cleanWord(word) {
  return normalize(word).replace(/[^\p{L}\p{N}]+/gu, '');
}

function hasBadWord(text) {
  const n = normalize(text);
  if (!n) return false;
  for (const w of BAD_WORDS) {
    if (w.length >= 5 && n.includes(w)) return true;
  }
  for (const token of n.split(/[^\p{L}\p{N}]+/u)) {
    if (!token) continue;
    if (SHORT_WORDS.includes(token)) return true;
  }
  return false;
}

function censor(text) {
  return String(text || '')
    .split(/(\s+)/)
    .map((chunk) => {
      if (!chunk || /^\s+$/.test(chunk)) return chunk;
      const w = cleanWord(chunk);
      if (!w) return chunk;
      let hit = SHORT_WORDS.includes(w);
      if (!hit) {
        for (const bad of BAD_WORDS) {
          if (bad.length >= 5 && w.includes(bad)) { hit = true; break; }
        }
      }
      return hit ? '●'.repeat(Math.min(Math.max(chunk.length, 3), 7)) : chunk;
    })
    .join('');
}

// لينكات وأرقام تليفونات = سبام
function isSpam(text) {
  const t = String(text || '').toLowerCase();
  if (/(https?:\/\/|www\.|\.com\b|\.net\b|\.org\b|t\.me|wa\.me|bit\.ly|discord\.gg)/i.test(t)) return true;
  if (/(تليجرام|تلجرام|واتساب|واتس اب|انستجرام|سناب|تيك توك)/.test(t)) return true;
  if (/(?:\+?\d[\d\s\-]{8,}\d)/.test(t)) return true;
  return false;
}

// اسم مستعار مقبول؟
function validNickname(nick) {
  const n = String(nick || '').trim();
  if (n.length < 2 || n.length > 20) return false;
  if (!/^[\p{L}\p{N} _.\-]+$/u.test(n)) return false;
  if (hasBadWord(n)) return false;
  return true;
}

module.exports = { normalize, hasBadWord, censor, isSpam, validNickname, BAD_WORDS, SHORT_WORDS };
