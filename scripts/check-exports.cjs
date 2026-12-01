// Click every export button in the built app and validate the files that come out.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
(async () => {
  const out = path.resolve(__dirname, '..', 'tmp', 'exports');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 960 }, acceptDownloads: true });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto((process.env.APP_URL || 'http://localhost:4173/') + '?fresh');
  await page.waitForFunction(() => window.scultore && window.scultore.model);
  await page.evaluate(async () => { const app = window.scultore; await app.whenIdle(); app.setMode('export'); await app.whenIdle(); });
  const grab = async (label) => {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.locator('#sidebar button', { hasText: label }).first().click()]);
    const file = path.join(out, dl.suggestedFilename());
    await dl.saveAs(file);
    return file;
  };
  const results = [];
  for (const label of ['OBJ', 'STL', 'GLB', 'DXF 3D', 'DXF sheets', 'SVG sheets', 'Parts CSV', 'Dossier HTML', 'Save .json', 'Download package']) {
    const f = await grab(label);
    const buf = fs.readFileSync(f);
    let check = 'ok';
    const name = path.basename(f);
    if (name.endsWith('.obj')) check = `${buf.toString().split('\n').filter((l) => l.startsWith('f ')).length} faces, ${buf.toString().split('\n').filter((l) => l.startsWith('g ')).length} groups`;
    else if (name.endsWith('.stl')) check = `${buf.readUInt32LE(80)} triangles, size ${buf.length === 84 + buf.readUInt32LE(80) * 50 ? 'consistent' : 'WRONG'}`;
    else if (name.endsWith('.glb')) check = `magic ${buf.toString('ascii', 0, 4)}, v${buf.readUInt32LE(4)}, length ${buf.readUInt32LE(8) === buf.length ? 'consistent' : 'WRONG'}, ${JSON.parse(buf.toString('utf8', 20, 20 + buf.readUInt32LE(12))).meshes.length} meshes`;
    else if (name.endsWith('.dxf')) { const t = buf.toString(); check = `${(t.match(/\n3DFACE\n/g) || []).length} 3DFACE, ${(t.match(/\nPOLYLINE\n/g) || []).length} POLYLINE, ${(t.match(/\nTEXT\n/g) || []).length} TEXT, ends ${t.trimEnd().endsWith('EOF') ? 'EOF' : 'WRONG'}`; }
    else if (name.endsWith('.zip')) check = execSync(`unzip -l "${f}" | tail -n +4 | head -n -2 | awk '{print $4}' | tr '\\n' ' '`).toString().trim();
    else if (name.endsWith('.csv')) check = `${buf.toString().trim().split('\n').length - 1} rows`;
    else if (name.endsWith('.html')) check = `${(buf.toString().match(/class="page"/g) || []).length} pages`;
    else if (name.endsWith('.json')) check = `version ${JSON.parse(buf.toString()).version}, ${JSON.parse(buf.toString()).skeleton.nodes.length} joints`;
    results.push(`${label.padEnd(18)} ${name.padEnd(34)} ${String(buf.length).padStart(8)} B  ${check}`);
  }
  console.log(results.join('\n'));
  // round trip: load the saved project again
  await page.setInputFiles('#sidebar input[type=file]', path.join(out, fs.readdirSync(out).find((f) => f.endsWith('.scultore.json'))));
  await page.evaluate(() => window.scultore.whenIdle());
  console.log('reloaded project:', await page.evaluate(() => window.scultore.project.name + ', ' + window.scultore.model.topo.nF + ' facets'));
  await page.screenshot({ path: path.resolve(__dirname, '..', 'tmp', 'app-export.png') });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
