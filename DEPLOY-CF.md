# النشر على Cloudflare (نسخة الوركر)

النسخة دي بتشتغل على Cloudflare Workers بنفس الكود، ومربوطة بالريبو ده تلقائيًا:
أي push على فرع `main` بيعمل build وبيعمل deploy لوحده.

- الملف الأساسي: `worker.js` (ومعاه `static.js` و`moderation.js`)
- الإعدادات: `wrangler.toml` (اسم الوركر + الـDurable Object `CHAT`)
- أمر النشر: `npx wrangler deploy`

اللينك بيكون بالشكل ده: `https://dardasha.<اسم-الحساب>.workers.dev`
