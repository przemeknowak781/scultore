// Run a scripted session against the app: node scripts/session.cjs <steps.json> [width] [height] [scale]
// steps: [{ js?: string, out?: string, selector?: string, wait?: number, fresh?: boolean }]
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const [, , file, w = '1600', h = '960', scale = '1'] = process.argv;
  const steps = JSON.parse(fs.readFileSync(file, 'utf8'));
  const base = process.env.APP_URL || 'http://localhost:4173/';
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +scale });
  page.on('console', (m) => { const t = m.text(); if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall/.test(t)) console.log(`[${m.type()}]`, t.slice(0, 300)); });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  const open = async () => {
    await page.goto(base + '?fresh', { waitUntil: 'load' });
    await page.waitForFunction(() => window.scultore && window.scultore.model, null, { timeout: 90000 });
    await page.evaluate(() => window.scultore.whenIdle());
  };
  await open();
  for (const s of steps) {
    if (s.fresh) await open();
    if (s.size) await page.setViewportSize({ width: s.size[0], height: s.size[1] });
    if (s.js) {
      const r = await page.evaluate(`(async () => { const app = window.scultore; const vp = app.vp; ${s.js}; await app.whenIdle(); })()`);
      if (r !== undefined) console.log('result', JSON.stringify(r));
    }
    await page.waitForTimeout(s.wait ?? 350);
    if (s.out) {
      if (s.selector) await page.locator(s.selector).first().screenshot({ path: s.out });
      else await page.screenshot({ path: s.out });
      console.log('wrote', s.out);
    }
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
