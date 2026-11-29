// Renders public/og-image.png — the 1200×630 social-share card used as the
// default og:image / twitter:image (src/lib/seo/config.ts DEFAULT_OG_IMAGE).
// The old default was the square 1024×1024 icon, which WhatsApp/Facebook/X
// crop awkwardly. Run manually when the brand look changes:
//   node scripts/generate-og-image.mjs
// Not part of `npm run build` — the PNG is committed.
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const logoSvg = await readFile(join(ROOT, 'public/logo.svg'), 'utf8');

// Colours and type mirror the landing hero (index.css: --lp-navy dark,
// lp-gradient-text, lp-display = DM Sans 300).
const html = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,300..700&display=swap" rel="stylesheet">
<style>
  html,body{margin:0;width:1200px;height:630px;}
  body{background:#07061F;font-family:'DM Sans',sans-serif;color:#fff;position:relative;overflow:hidden;
       display:flex;flex-direction:column;justify-content:center;padding:0 96px;box-sizing:border-box;}
  .glow1{position:absolute;left:50%;top:-30%;width:1100px;height:620px;transform:translateX(-50%);border-radius:50%;background:rgba(79,70,229,.32);filter:blur(140px);}
  .glow2{position:absolute;right:-6%;bottom:-10%;width:420px;height:420px;border-radius:50%;background:rgba(249,115,22,.18);filter:blur(120px);}
  .logo{position:relative;height:72px;margin-bottom:44px}
  .logo svg{height:72px;width:auto}
  h1{position:relative;margin:0;font-weight:300;font-size:76px;line-height:1.06;letter-spacing:-0.012em;}
  .g{font-weight:600;background-image:linear-gradient(90deg,#F97316 0%,#C04FD0 45%,#6366F1 75%,#4F46E5 100%);-webkit-background-clip:text;background-clip:text;color:transparent;}
  .sub{position:relative;margin-top:36px;font-size:30px;font-weight:300;color:rgba(255,255,255,.8);display:flex;justify-content:space-between;}
  .url{color:rgba(255,255,255,.6)}
</style></head><body>
  <div class="glow1"></div><div class="glow2"></div>
  <div class="logo">${logoSvg}</div>
  <h1>Nepal's <span class="g">Creator Collaboration</span><br>Platform</h1>
  <div class="sub"><span>Create. Connect. Collaborate.</span><span class="url">kolab.com.np</span></div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html, { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: join(ROOT, 'public/og-image.png') });
await browser.close();
console.log('[og-image] wrote public/og-image.png (1200×630)');
