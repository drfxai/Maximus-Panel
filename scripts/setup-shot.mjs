import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/workspace/tools/chrome/chrome/linux_arm-158.0.8127.36/chrome-linux-arm64/chrome', headless: true, args: ['--no-sandbox'] });
for (const theme of ['light','dark']) {
  const p = await b.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true });
  await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await p.goto(''+(process.env.MX_BASE||'http://127.0.0.1:8788')+'/__mx/ping');
  await p.evaluate((t) => { localStorage.setItem('mx.lang','fa'); localStorage.setItem('mx.theme', t); }, theme);
  await p.goto(''+(process.env.MX_BASE||'http://127.0.0.1:8788')+'/panel', { waitUntil: 'networkidle0' });
  await new Promise(r=>setTimeout(r,600));
  await p.screenshot({ path: `out/screens/setup-fa-${theme}-mobile.png` });
  if (theme === 'dark') {
    await p.type('#pw', 'Gladiator#2026'); await p.type('#pw2', 'Gladiator#2026');
    await p.click('button[type=submit]');
    await new Promise(r=>setTimeout(r,2500));
    await p.screenshot({ path: 'out/screens/after-setup-fa-dark-mobile.png' });
    await p.setViewport({ width: 1440, height: 900 });
    await new Promise(r=>setTimeout(r,800));
    await p.screenshot({ path: 'out/screens/after-setup-fa-dark-desktop.png', fullPage: true });
  }
  await p.close();
}
await b.close(); console.log('ok');
