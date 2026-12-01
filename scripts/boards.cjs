// Showcase boards: drives the built app in headless Chromium, captures real output for every
// feature and composes docs/boards/board-NN.jpg.
//
//   npm run build && npx vite preview --port 4173 &
//   npx tsx scripts/primer.ts                # vector graphics of the primer boards (no browser)
//   node scripts/boards.cjs capture [list]   # e.g. "1,2,7" - default all (0 = the primer's six tabs)
//   node scripts/boards.cjs compose          # docs/boards/index.html -> board-NN.jpg (+ gfx/ for the slide deck)
//
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'boards');
const IMG = path.join(OUT, 'img');
const DATA = path.join(IMG, 'data.json');
const BASE = process.env.APP_URL || 'http://localhost:4173/';
fs.mkdirSync(IMG, { recursive: true });

const HERO = { type: 'arbor', seed: 4, name: 'Arbor No. 4' };
const data = fs.existsSync(DATA) ? JSON.parse(fs.readFileSync(DATA, 'utf8')) : {};
const save = () => fs.writeFileSync(DATA, JSON.stringify(data, null, 1));

async function open(browser) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' && !/GPU stall/.test(t)) console.log('[error]', t.slice(0, 1600));
  });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(BASE + '?fresh', { waitUntil: 'load' });
  await page.waitForFunction(() => window.scultore && window.scultore.model, null, { timeout: 120000 });
  await page.evaluate(() => window.scultore.whenIdle());
  return page;
}

/** Run a snippet with `app`, `vp`, `api` in scope, wait for the pipeline, return its value. */
async function run(page, js) {
  return page.evaluate(`(async () => { const app = window.scultore; const vp = app.vp; const api = window.scultoreApi; const __r = await (async () => { ${js} })(); await app.whenIdle(); return __r; })()`);
}

async function shot(page, name, size) {
  if (size) {
    await page.setViewportSize({ width: size[0], height: size[1] });
    await run(page, 'vp.fit(); return 0;');
  }
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(IMG, name), type: name.endsWith('.jpg') ? 'jpeg' : 'png', quality: name.endsWith('.jpg') ? 92 : undefined });
  console.log('  ', name);
}

const preset = (o) => `app.preset(${JSON.stringify(o)}); await app.whenIdle();`;
const STATS = `(() => { const s = api.summarise(app.project, app.model, app.fab, app.analysis); return { facets: s.plates, weight: s.weight, parts: s.parts, weld: s.weldM, bends: s.folds, foldM: s.foldM, sheets: s.sheets, util: s.util, drift: s.drift, height: s.height, eff: s.nestEff }; })()`;

const boards = {
  // 0 ---- primer: the same sculpture seen through each of the six tabs -----------------------------------
  0: async (page) => {
    await run(page, `app.capture(true); ${preset(HERO)} app.setMode('form'); vp.setView({ showFigure: false, utilTop: 0 }); app.deform = 0;`);
    await page.setViewportSize({ width: 420, height: 800 });
    await run(page, 'vp.fit(32, 10, 0.86); return 0;');
    await shot(page, 'p-form.jpg');
    await run(
      page,
      `app.setMode('edit'); const sk = app.project.skeleton; let H = 0; for (const n of sk.nodes) H = Math.max(H, n.p[2]);
       let best = null, bd = -1; for (const n of sk.nodes) { if (n.support || n.p[2] < 0.45 * H || n.p[2] > 0.7 * H) continue; const d = Math.hypot(n.p[0], n.p[1]); if (d > bd) { bd = d; best = n; } }
       app.pickNode(best.id);`,
    );
    await shot(page, 'p-edit.jpg');
    await run(page, `app.setMode('structure'); vp.setView({ utilTop: 0 });`);
    await shot(page, 'p-structure.jpg');
    await run(page, `app.setMode('fabricate'); app.highlightPart = -1; app.applyView();`);
    await shot(page, 'p-fabricate.jpg');
    const st = await run(page, `app.setMode('assemble'); const n = app.fab.plan.steps.length; app.setStep(Math.round(n * 0.55)); return { step: app.step + 1, total: n };`);
    await shot(page, 'p-assemble.jpg');
    data.b00 = st;
  },

  // 1 ---- live configurator ----------------------------------------------------------------------------
  1: async (page) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await run(page, `app.capture(false); ${preset(HERO)} app.setMode('form'); vp.setView({ showFigure: true }); vp.fit(32, 12);`);
    await shot(page, 'b01-ui.jpg');
  },

  // 2 ---- three generators -------------------------------------------------------------------------------
  2: async (page) => {
    const rows = [
      ['arbor', [4, 10, 16, 18, 12], {}],
      ['reticulum', [1, 4, 7, 9, 11], { skin: { plates: 520 } }],
      ['flux', [3, 5, 7, 8, 10], {}],
    ];
    await run(page, `app.capture(true); app.setMode('form'); vp.setView({ showFigure: true });`);
    await page.setViewportSize({ width: 560, height: 520 });
    data.b02 = [];
    for (const [type, seeds, extra] of rows)
      for (const seed of seeds) {
        await run(page, `${preset({ type, seed, ...extra })} vp.fit(32, 10);`);
        await shot(page, `b02-${type}-${seed}.jpg`);
        data.b02.push({ type, seed });
      }
  },

  // 3 ---- fusion: from a tree to a knot of loops -------------------------------------------------------------
  3: async (page) => {
    await run(page, `app.capture(true); app.setMode('form'); vp.setView({ showFigure: false });`);
    await page.setViewportSize({ width: 700, height: 860 });
    const steps = [
      { fusion: 0, roots: 0 },
      { fusion: 0.45, roots: 0 },
      { fusion: 1, roots: 0 },
      { fusion: 0.45, roots: 1 },
    ];
    data.b03 = [];
    for (let i = 0; i < steps.length; i++) {
      const loops = await run(page, `${preset({ type: 'arbor', seed: 16, params: steps[i] })} vp.fit(32, 10); const sk = app.project.skeleton; return sk.edges.length - sk.nodes.length + 1;`);
      await shot(page, `b03-${i}.jpg`);
      data.b03.push({ ...steps[i], loops });
    }
  },

  // 4 ---- plate budget ---------------------------------------------------------------------------------------------
  4: async (page) => {
    await run(page, `app.capture(true); app.setMode('form'); vp.setView({ showFigure: false });`);
    await page.setViewportSize({ width: 700, height: 860 });
    data.b04 = [];
    for (const plates of [120, 360, 1000]) {
      const st = await run(page, `${preset({ ...HERO, skin: { plates } })} vp.fit(32, 10); if (${process.env.DEBUG ? 1 : 0}) { const sk = app.project.skeleton; let h = 0; for (const n of sk.nodes) h += n.p[0] * 3 + n.p[1] * 5 + n.p[2] * 7 + n.r * 11; console.error('DBG ' + JSON.stringify({ plates: ${plates}, nodes: sk.nodes.length, h: h.toFixed(4), gen: app.project.generator, skin: app.project.skin, fab: app.project.fab, mat: app.project.material, cell: app.model.skin.info })); } return ${STATS};`);
      await shot(page, `b04-${plates}.jpg`);
      data.b04.push({ plates, ...st });
    }
  },

  // 5 ---- direct editing ---------------------------------------------------------------------------------------------
  5: async (page) => {
    await run(page, `app.capture(true); ${preset(HERO)} app.setMode('edit'); vp.setView({ showFigure: false });`);
    await page.setViewportSize({ width: 700, height: 860 });
    // pick an outer mid-height joint
    const a = await run(
      page,
      `const sk = app.project.skeleton; let H = 0; for (const n of sk.nodes) H = Math.max(H, n.p[2]);
       let best = null, bd = -1;
       for (const n of sk.nodes) { if (n.support || n.p[2] < 0.45 * H || n.p[2] > 0.7 * H) continue; const d = Math.hypot(n.p[0], n.p[1]); if (d > bd) { bd = d; best = n; } }
       app.pickNode(best.id); vp.fit(32, 10); return best.id;`,
    );
    await shot(page, 'b05-0.jpg');
    await run(
      page,
      `const sk = app.project.skeleton; const A = sk.nodes.find((n) => n.id === ${a});
       const out = [A.p[0], A.p[1]]; const ol = Math.hypot(out[0], out[1]) || 1;
       const n1 = app.growBranch(${a}); await app.whenIdle();
       const N1 = app.project.skeleton.nodes.find((n) => n.id === n1); N1.p = [A.p[0] + out[0] / ol * 0.55, A.p[1] + out[1] / ol * 0.55, A.p[2] + 0.45];
       const n2 = app.growBranch(n1); await app.whenIdle();
       const N2 = app.project.skeleton.nodes.find((n) => n.id === n2); N2.p = [A.p[0] + out[0] / ol * 0.5, A.p[1] + out[1] / ol * 0.5, A.p[2] + 1.15]; N2.r = 0.05;
       app.rebuild(false); await app.whenIdle(); app.pickNode(n2); window.__n2 = n2;`,
    );
    await shot(page, 'b05-1.jpg');
    await run(
      page,
      `const sk = app.project.skeleton; const N2 = sk.nodes.find((n) => n.id === window.__n2);
       let best = null, bd = 1e9;
       for (const n of sk.nodes) { if (n.tag === 'user' || n.id === ${a} || n.support) continue; const d = Math.hypot(n.p[0] - N2.p[0], n.p[1] - N2.p[1], n.p[2] - N2.p[2]); if (d < bd && n.p[2] > N2.p[2] - 0.2) { bd = d; best = n; } }
       app.connect(N2.id, best.id); await app.whenIdle(); app.pickNode(N2.id);`,
    );
    await shot(page, 'b05-2.jpg');
    await run(page, `app.setMode('form');`);
    await shot(page, 'b05-3.jpg');
  },

  // 6 ---- structural check ----------------------------------------------------------------------------------------------
  6: async (page) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    data.b06 = await run(
      page,
      `app.capture(false); ${preset({ ...HERO, material: { thickness: 2 }, loads: { wind: 1.2 } })}
       app.setMode('structure'); vp.setView({ showFigure: true });
       const a = app.analysis; app.deform = Math.max(10, Math.round(0.28 / a.maxDisp / 10) * 10);
       app.renderSidebar(); app.applyView(); app.updateLegend(); vp.fit(32, 12);
       return { util: a.maxUtil, drift: a.maxDisp, deform: app.deform, governing: a.governing };`,
    );
    await shot(page, 'b06-ui.jpg');
  },

  // 7 ---- auto-size --------------------------------------------------------------------------------------------------------
  7: async (page) => {
    await run(page, `app.capture(true); ${preset(HERO)} app.setMode('structure'); vp.setView({ showFigure: false, utilTop: 0.6 }); app.deform = 0; app.applyView();`);
    await page.setViewportSize({ width: 860, height: 860 });
    const before = await run(page, `vp.fit(32, 10); return ${STATS};`);
    await shot(page, 'b07-before.jpg');
    const after = await run(page, `app.runAutoSize(); await app.whenIdle(); vp.setView({ utilTop: 0.6 }); return ${STATS};`);
    await shot(page, 'b07-after.jpg');
    data.b07 = { before, after, target: 0.6 };
  },

  // 8 ---- analysis-placed struts ---------------------------------------------------------------------------------------------
  8: async (page) => {
    await run(page, `app.capture(true); ${preset(HERO)} app.runAutoSize(); await app.whenIdle(); app.setMode('structure'); app.deform = 0; app.applyView();`);
    await page.setViewportSize({ width: 700, height: 860 });
    const before = await run(page, `const top = app.analysis.maxUtil; window.__top = top; vp.setView({ showFigure: false, utilTop: top }); vp.fit(32, 10); return ${STATS};`);
    await shot(page, 'b08-before.jpg');
    const added = await run(page, `app.runAutoBrace(false, 3); await app.whenIdle(); app.setMode('edit'); return app.project.skeleton.edges.filter((e) => e.tag === 'fea').length / 2;`);
    await shot(page, 'b08-struts.jpg');
    const after = await run(page, `app.setMode('structure'); vp.setView({ utilTop: window.__top }); return ${STATS};`);
    await shot(page, 'b08-after.jpg');
    data.b08 = { before, after, added };
  },

  // 9 ---- Flux: form from analysis -----------------------------------------------------------------------------------------------
  9: async (page) => {
    const seed = 5;
    await run(page, `app.capture(true); ${preset({ type: 'flux', seed })} app.setMode('form'); vp.setView({ showFigure: false });`);
    await page.setViewportSize({ width: 700, height: 860 });
    await run(page, 'vp.fit(32, 10); return 0;');
    await shot(page, 'b09-final.jpg');
    // the optimisation history as line drawings, in the same view
    data.b09 = await run(
      page,
      `const trace = []; const p = Object.assign({}, app.project.generator.params);
       api.generateFlux(p, ${seed}, trace);
       const b = app.model.bounds;
       const pr = api.makeProjector({ dir: api.viewDir(32 - 90, 10), width: 1000, height: 1000, pad: 0 }, { min: [b.min[0], b.min[1], 0], max: b.max });
       // one common frame for all stages: fit the projected joints of the ground structure
       let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
       for (const m of trace[0].members) for (const q of [pr.project(m.a), pr.project(m.b)]) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
       const W = 700, Hh = 860, padX = 70, padTop = 110, padBot = 70;
       const sc = Math.min((W - 2 * padX) / (x1 - x0), (Hh - padTop - padBot) / (y1 - y0));
       const ox = (W - (x1 - x0) * sc) / 2 - x0 * sc, oy = padTop + ((Hh - padTop - padBot) - (y1 - y0) * sc) / 2 - y0 * sc;
       const P = (v) => { const q = pr.project(v); return [q[0] * sc + ox, q[1] * sc + oy]; };
       const n1 = (v) => v.toFixed(1);
       return trace.map((st, si) => {
         const rmax = Math.max(...st.members.map((m) => m.r));
         let s = '';
         for (const m of st.members) { const a = P(m.a), c = P(m.b); const w = si === 0 ? 1.3 : Math.max(0.8, (m.r / rmax) * 18); const op = si === 0 ? 0.5 : 0.3 + 0.7 * m.r / rmax; s += '<line x1="' + n1(a[0]) + '" y1="' + n1(a[1]) + '" x2="' + n1(c[0]) + '" y2="' + n1(c[1]) + '" stroke="#e8eaed" stroke-opacity="' + op.toFixed(2) + '" stroke-width="' + w.toFixed(1) + '" stroke-linecap="round"/>'; }
         for (const f of st.feet) { const q = P(f); s += '<path d="M' + n1(q[0] - 15) + ' ' + n1(q[1] + 24) + 'L' + n1(q[0]) + ' ' + n1(q[1]) + 'L' + n1(q[0] + 15) + ' ' + n1(q[1] + 24) + 'Z" fill="#ff6a2b"/>'; }
         for (const c of st.crowns) { const q = P(c); s += '<circle cx="' + n1(q[0]) + '" cy="' + n1(q[1]) + '" r="8" fill="#ff6a2b"/><path d="M' + n1(q[0]) + ' ' + n1(q[1] - 70) + 'V' + n1(q[1] - 17) + 'm-9 -13l9 13l9 -13" fill="none" stroke="#ff6a2b" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>'; }
         return { label: st.label, members: st.members.length, svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 700 860">' + s + '</svg>' };
       });`,
    );
  },

  // 10 ---- unfolding: every part has a flat twin ------------------------------------------------------------------------------------
  10: async (page) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    data.b10 = await run(
      page,
      `app.capture(false); ${preset(HERO)} app.setMode('fabricate'); vp.setView({ showFigure: false });
       const parts = app.fab.unf.parts.filter((p) => !p.base && p.faces.length >= 8).sort((a, b) => b.area - a.area);
       const part = parts[Math.min(2, parts.length - 1)];
       app.highlightPart = part.id; app.sheetZoom = app.fab.nesting.placed[part.id].sheet; app.applyView(); app.renderDock(); vp.fit(32, 12);
       return { part: api.partLabel(part.id), facets: part.faces.length, ...${STATS} };`,
    );
    await shot(page, 'b10-ui.jpg');
  },

  // 11 ---- fold or weld -----------------------------------------------------------------------------------------------------------------
  11: async (page) => {
    await run(page, `app.capture(true); app.setMode('fabricate'); vp.setView({ showFigure: false });`);
    await page.setViewportSize({ width: 620, height: 640 });
    data.b11 = [];
    for (const maxFaces of [1, 5, 30]) {
      const r = await run(
        page,
        `${preset({ ...HERO, fab: { maxFaces } })} app.highlightPart = -1; app.applyView(); vp.fit(32, 10);
         const fill = (p) => api.rgbHex(api.partColor(p, 0.5, 0.8));
         return { ...${STATS}, sheetSvgs: app.fab.sheets.slice(0, 6).map((s) => api.sheetSvg(s, { width: 240, fill, showTitle: false, labels: false })) };`,
      );
      await shot(page, `b11-${maxFaces}.jpg`);
      data.b11.push({ maxFaces, ...r });
    }
  },

  // 12 ---- cut files ------------------------------------------------------------------------------------------------------------------------
  12: async (page) => {
    data.b12 = await run(
      page,
      `app.capture(true); ${preset(HERO)}
       const fill = (p) => api.rgbHex(api.partColor(p, 0.42, 0.88));
       const dxf = api.sheetsDxf(app.fab.sheets);
       return { ...${STATS}, sheets: app.fab.sheets.map((s) => api.sheetSvg(s, { width: 1500, fill, showTitle: false })), dxfBytes: dxf.length, texts: app.fab.sheets.reduce((n, s) => n + s.texts.length, 0), thickness: app.project.material.thickness };`,
    );
  },

  // 13 ---- build sequence ------------------------------------------------------------------------------------------------------------------------
  13: async (page) => {
    await run(page, `app.capture(true); ${preset(HERO)} app.setMode('assemble'); vp.setView({ showFigure: false });`);
    await page.setViewportSize({ width: 560, height: 620 });
    const n = await run(page, 'vp.fit(32, 10); return app.fab.plan.steps.length;');
    const steps = [0.06, 0.2, 0.38, 0.58, 0.8, 1].map((f) => Math.min(n - 1, Math.round(f * (n - 1))));
    data.b13 = { total: n, steps: [] };
    for (const st of steps) {
      const info = await run(page, `app.setStep(${st}); const s = app.fab.plan.steps[${st}]; const p0 = s.parts[0]; const part = app.fab.unf.parts[p0]; return { step: ${st} + 1, parts: s.parts.map((p) => api.partLabel(p)), group: app.fab.plan.groups[s.group].label, welds: s.welds.length, bends: s.folds, pattern: api.partSvg(app.fab.unf, p0, { labelSize: Math.max(part.width, part.height) / 36, width: 520, fill: '#ffd9c4' }) };`);
      await shot(page, `b13-${st}.jpg`);
      data.b13.steps.push({ file: `b13-${st}.jpg`, ...info });
    }
  },

  // 14 ---- fabrication dossier ------------------------------------------------------------------------------------------------------------------------
  14: async (page, browser) => {
    const html = await run(page, `app.capture(true); ${preset(HERO)} return app.dossier();`);
    const file = path.join(IMG, 'dossier.html');
    fs.writeFileSync(file, html);
    const p2 = await browser.newPage({ viewport: { width: 1700, height: 1200 }, deviceScaleFactor: 1 });
    await p2.goto('file://' + file);
    const count = await p2.locator('.page').count();
    const titles = await p2.locator('.page footer span:nth-of-type(1)').allTextContents();
    const pick = (re) => Math.max(0, titles.findIndex((t) => re.test(t)));
    const want = [0, 1, 2, pick(/^Cut sheets/), pick(/^Parts schedule/), pick(/^Assembly/)];
    data.b14 = { pages: count, shown: [] };
    for (const i of want) {
      const name = `b14-p${String(i + 1).padStart(2, '0')}.png`;
      await p2.locator('.page').nth(i).screenshot({ path: path.join(IMG, name) });
      data.b14.shown.push({ file: name, page: i + 1, title: titles[i] });
      console.log('  ', name);
    }
    await p2.close();
    fs.unlinkSync(file);
  },

  // 15 ---- model files and card maquette ------------------------------------------------------------------------------------------------------------------------
  15: async (page) => {
    await run(page, `app.capture(true); ${preset(HERO)} app.setMode('fabricate'); vp.setView({ showFigure: false }); app.highlightPart = -1; app.applyView();`);
    await page.setViewportSize({ width: 1000, height: 720 });
    const files = await run(
      page,
      `vp.fit(32, 10);
       const m = app.model.skin.mesh, u = app.fab.unf;
       const glb = await api.exportGlb(app.model, app.fab, app.project);
       return { obj: api.exportObj(m, u).length, stl: api.exportStl(m).byteLength, glb: glb.byteLength, dxf3d: api.exportDxf3d(m, u).length, sheetsDxf: api.sheetsDxf(app.fab.sheets).length, dossier: app.dossier().length, json: JSON.stringify(app.project).length, parts: u.parts.length };`,
    );
    await shot(page, 'b15-model.jpg');
    const maq = await run(
      page,
      `${preset({ ...HERO, fab: { scale: 0.1, sheetW: 297, sheetH: 420, margin: 6, gap: 3, labelSize: 2.6, tabs: true, maxPart: 400, maxFaces: 8, markSide: 'inside' } })}
       const fill = () => '#fbf7ef';
       return { sheets: app.fab.sheets.length, parts: app.fab.unf.parts.length, svgs: app.fab.sheets.slice(0, 3).map((s) => api.sheetSvg(s, { width: 900, fill, showTitle: false })) };`,
    );
    data.b15 = { files, maquette: maq };
  },
};

async function capture(list) {
  const browser = await chromium.launch();
  const page = await open(browser);
  for (const id of list) {
    console.log('board', id);
    await boards[id](page, browser);
    save();
  }
  await browser.close();
}

async function compose() {
  const { buildBoards } = require('./boards-layout.cjs');
  const primerFile = path.join(IMG, 'primer.json');
  const primer = fs.existsSync(primerFile) ? JSON.parse(fs.readFileSync(primerFile, 'utf8')) : null;
  const html = buildBoards(data, primer);
  fs.writeFileSync(path.join(OUT, 'index.html'), html);
  const browser = await chromium.launch();
  fs.mkdirSync(path.join(OUT, 'gfx'), { recursive: true });
  // each board as a picture, then its graphic area alone at double size for the slide deck
  for (const [scale, sel, dir, quality] of [[1, '', OUT, 92], [2, '.gfx', path.join(OUT, 'gfx'), 90]]) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: scale });
    page.on('pageerror', (e) => console.log('[pageerror]', e.message));
    await page.goto('file://' + path.join(OUT, 'index.html'));
    await page.waitForLoadState('networkidle');
    const n = await page.locator('.board').count();
    for (let i = 0; i < n; i++) {
      const board = page.locator('.board').nth(i);
      const name = await board.getAttribute('data-file');
      await (sel ? board.locator(sel) : board).screenshot({ path: path.join(dir, `${sel ? 'gfx-' : ''}${name}.jpg`), type: 'jpeg', quality });
    }
    if (!sel) console.log('composed', n, 'boards');
    await page.close();
  }
  await browser.close();
}

(async () => {
  const [, , cmd = 'capture', arg] = process.argv;
  if (cmd === 'capture') await capture(arg ? arg.split(',').map(Number) : Object.keys(boards).map(Number));
  else if (cmd === 'compose') await compose();
  else console.log('usage: boards.cjs capture [list] | compose');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
