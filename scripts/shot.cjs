// Screenshot helper: node scripts/shot.cjs <html-or-url> <out.png> [width] [height] [scale] [selector]
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const [, , src, out, w = '1600', h = '1000', scale = '1', selector] = process.argv;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +scale });
  page.on('console', (m) => { if (m.type() === 'error') console.log('[console.error]', m.text()); });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  const url = /^https?:/.test(src) ? src : 'file://' + path.resolve(src);
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(300);
  if (selector) await page.locator(selector).first().screenshot({ path: out });
  else await page.screenshot({ path: out, fullPage: true });
  await browser.close();
  console.log('wrote', out);
})().catch((e) => { console.error(e); process.exit(1); });
