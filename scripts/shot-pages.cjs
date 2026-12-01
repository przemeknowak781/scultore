// node scripts/shot-pages.cjs <html> <outPrefix> [pages comma list] [scale]
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const [, , src, prefix, list = '1', scale = '1'] = process.argv;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1700, height: 1200 }, deviceScaleFactor: +scale });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto('file://' + path.resolve(src));
  const n = await page.locator('.page').count();
  console.log('pages', n);
  for (const i of list.split(',').map(Number)) {
    if (i > n) continue;
    await page.locator('.page').nth(i - 1).screenshot({ path: `${prefix}-${i}.png` });
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
