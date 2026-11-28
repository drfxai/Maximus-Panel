// Screenshot tour (requires wrangler dev running + a completed setup).
// CHROME=/path/to/chrome node scripts/screens.mjs
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const BASE = process.env.MX_BASE || 'http://127.0.0.1:8787';
const PASS = process.env.MX_PASS || 'Gladiator#2026';
const CHROME = process.env.CHROME || '/workspace/tools/chrome/chrome/linux_arm-158.0.8127.36/chrome-linux-arm64/chrome';
const only = process.argv[2];
mkdirSync('out/screens', { recursive: true });

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--font-render-hinting=none'] });
const shots = [];
for (const theme of ['dark', 'light']) {
  for (const [dev, width, height, mobile] of [['desktop', 1440, 900, false], ['mobile', 390, 844, true]]) {
    for (const view of ['login', 'dashboard', 'users', 'settings']) {
      if (only && !`${view}-${theme}-${dev}`.includes(only)) continue;
      const ctx = await browser.createBrowserContext();
      const page = await ctx.newPage();
      await page.setViewport({ width, height, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
      await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
      await page.goto(`${BASE}/__mx/ping`, { waitUntil: 'domcontentloaded' });
      await page.evaluate((t) => { localStorage.setItem('mx.lang', 'fa'); localStorage.setItem('mx.theme', t); }, theme);
      if (view !== 'login') {
        await page.evaluate(async (pw) => {
          await fetch('/panel/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: pw }) });
        }, PASS);
      }
      await page.goto(`${BASE}/panel#${view === 'login' ? '' : view}`, { waitUntil: 'networkidle0' });
      await page.evaluate(() => document.fonts.ready);
      await new Promise((r) => setTimeout(r, 700));
      const file = `out/screens/${view}-fa-${theme}-${dev}.png`;
      await page.screenshot({ path: file, fullPage: view !== 'login' && !mobile });
      if (mobile && view !== 'login') {
        // Extra full-length capture with the fixed bottom bar hidden, to review the whole page.
        await page.evaluate(() => { const n = document.querySelector('.nav'); if (n) n.style.display = 'none'; });
        await page.screenshot({ path: file.replace('.png', '-full.png'), fullPage: true });
      }
      shots.push(file);
      await ctx.close();
    }
  }
}
await browser.close();
console.log(shots.join('\n'));
