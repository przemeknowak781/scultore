// Drive the built app in headless Chromium and take screenshots.
// usage: node scripts/app-shot.cjs <out.png> [js-to-run] [width] [height] [scale]
const { chromium } = require('playwright');
(async () => {
  const [, , out, js = '', w = '1600', h = '960', scale = '1'] = process.argv;
  const base = process.env.APP_URL || 'http://localhost:4173/';
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +scale });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[${m.type()}]`, m.text().slice(0, 300)); });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(base + '?fresh', { waitUntil: 'load' });
  await page.waitForFunction(() => window.scultore && window.scultore.model, null, { timeout: 60000 });
  await page.evaluate(() => window.scultore.whenIdle());
  if (js) {
    const r = await page.evaluate(`(async () => { const app = window.scultore; ${js}; await app.whenIdle(); })()`);
    if (r !== undefined) console.log('result', r);
  }
  await page.waitForTimeout(400);
  await page.screenshot({ path: out });
  await browser.close();
  console.log('wrote', out);
})().catch((e) => { console.error(e); process.exit(1); });
