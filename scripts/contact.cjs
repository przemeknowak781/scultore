// Contact sheet of WebGL renders: node scripts/contact.cjs <type> <seeds comma> <out.png> [paramsJson]
const { chromium } = require('playwright');
(async () => {
  const [, , type, seedsArg, out, paramsJson = '{}'] = process.argv;
  const seeds = seedsArg.split(',').map(Number);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 420, height: 500 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto((process.env.APP_URL || 'http://localhost:4173/') + '?fresh');
  await page.waitForFunction(() => window.scultore && window.scultore.model);
  await page.evaluate(() => { window.scultore.capture(true); window.scultore.vp.setView({ showFigure: true }); });
  const shots = [];
  for (const seed of seeds) {
    await page.evaluate(async ([type, seed, params]) => { const app = window.scultore; app.preset({ type, seed, ...JSON.parse(params) }); await app.whenIdle(); app.vp.fit(32, 12); await app.whenIdle(); }, [type, seed, paramsJson]);
    await page.waitForTimeout(250);
    shots.push({ seed, b64: (await page.screenshot()).toString('base64') });
  }
  const sheet = await browser.newPage({ viewport: { width: 420 * Math.min(6, seeds.length), height: 520 * Math.ceil(seeds.length / 6) } });
  await sheet.setContent(`<body style="margin:0;display:grid;grid-template-columns:repeat(${Math.min(6, seeds.length)},420px);background:#000;font:14px sans-serif;color:#fff">${shots.map((s) => `<div style="position:relative"><img src="data:image/png;base64,${s.b64}" width="420"><b style="position:absolute;left:8px;top:6px">${type} ${s.seed}</b></div>`).join('')}</body>`);
  await sheet.screenshot({ path: out, fullPage: true });
  await browser.close();
  console.log('wrote', out);
})().catch((e) => { console.error(e); process.exit(1); });
