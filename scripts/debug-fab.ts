// Dev helper: unfold + nest a sculpture and write tmp/fab.html
import { writeFileSync } from 'node:fs';
import { defaultParams, getGenerator } from '../src/core/generators/index';
import { buildSkin } from '../src/core/skin';
import { buildTopology, meshBounds } from '../src/core/mesh';
import { unfold } from '../src/core/unfold';
import { nest } from '../src/core/nest';
import { drawSheets, sheetSvg, sheetsDxf } from '../src/core/sheets';
import { makeProjector, renderMesh, svgWrap, viewDir } from '../src/core/render-svg';

const type = process.argv[2] ?? 'arbor';
const seed = +(process.argv[3] ?? 4);
const maxFaces = +(process.argv[4] ?? 12);
const maxFold = +(process.argv[5] ?? 95);
const plates = +(process.argv[6] ?? 320);
const sk = getGenerator(type).generate(defaultParams(type), seed);
const res = buildSkin(sk, { blend: 0.5, plates, regularity: 0.3, noise: 0.15, noiseScale: 0.6, detail: 120 }, { seed });
const topo = buildTopology(res.mesh);
let t0 = Date.now();
const unf = unfold(res.mesh, topo, { maxFaces, maxFold, maxPart: 2400, sheetW: 1480, sheetH: 2980, scale: 1, mirror: false, group: res.faceChain, base: res.faceBase });
const tU = Date.now() - t0;
t0 = Date.now();
const nesting = nest(unf.parts, { sheetW: 1500, sheetH: 3000, margin: 10, gap: 8 });
const tN = Date.now() - t0;
const sheets = drawSheets(unf, nesting, { labelSize: 14, tabs: false, name: 'Sheet' });
const hue = (i: number) => `hsl(${(i * 47) % 360} 62% 62%)`;
const b = meshBounds(res.mesh);
const pr = makeProjector({ dir: viewDir(35, 18), width: 520, height: 620, pad: 20 }, b);
const col = (i: number): [number, number, number] => {
  const h = ((i * 47) % 360) / 60, c = 0.55, x = c * (1 - Math.abs((h % 2) - 1)), m = 0.35;
  const [r, g, bb] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (bb + m) * 255];
};
const view = svgWrap(520, 620, renderMesh(res.mesh, pr, { color: (f) => col(unf.facePart[f]), stroke: '#222', strokeWidth: 0.6 }), '#f4f1ec');
let loops = 0;
for (const p of unf.parts) { let b2 = 0; p.faces.forEach((f) => { for (let k = 0; k < 3; k++) { const e = topo.faceE[f * 3 + k]; if (unf.edgeSeam[e] >= 0) b2++; } }); if (b2 !== p.outline.length) loops++; }
const info = `${type} seed ${seed} · faces ${res.info.faces} · parts ${unf.stats.parts} · folds ${unf.stats.folds} · seams ${unf.stats.seams} · weld ${(unf.stats.weldMM / 1000).toFixed(1)} m · fold ${(unf.stats.foldMM / 1000).toFixed(1)} m · sheets ${nesting.sheets.length} · eff ${(nesting.efficiency * 100).toFixed(0)}% · outline mismatches ${loops} · unfold ${tU} ms · nest ${tN} ms`;
console.log(info);
console.log('sheet used heights', nesting.sheets.map((s) => Math.round(s.usedHeight)).join(', '), 'oversize', nesting.sheets.filter((s) => s.oversize).length);
writeFileSync('tmp/fab.dxf', sheetsDxf(sheets));
writeFileSync('tmp/fab.html', `<html><body style="margin:0;background:#cfd3d8;font:13px sans-serif"><p style="margin:8px">${info}</p><div style="display:flex;gap:10px;padding:8px;align-items:flex-start">${view}${sheets.map((d) => sheetSvg(d, { width: 520, fill: (p) => hue(p) })).join('')}</div></body></html>`);
