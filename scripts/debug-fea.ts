// Dev helper: analysis, auto-size, auto-brace and the Flux generator -> tmp/fea.html
import { writeFileSync } from 'node:fs';
import { defaultParams, getGenerator } from '../src/core/generators/index';
import { buildSkin, type SkinResult } from '../src/core/skin';
import { meshBounds } from '../src/core/mesh';
import { analyse, DEFAULT_LOADS, type Analysis } from '../src/core/fea/analyse';
import { autoBrace, autoSize } from '../src/core/fea/optimize';
import { makeProjector, renderMesh, svgWrap, viewDir, groundShadow } from '../src/core/render-svg';
import { utilColor } from '../src/core/colors';
import type { MaterialParams, Skeleton, SkinParams } from '../src/core/types';

const skinP: SkinParams = { blend: 0.5, plates: 360, regularity: 0.3, noise: 0.12, noiseScale: 0.6, detail: 110 };
const mat: MaterialParams = { thickness: 3, grade: 'S355', finish: 'corten', color: '#b5653a' };
const loads = { ...DEFAULT_LOADS, wind: 1.0 };
const cells: string[] = [];
function show(title: string, sk: Skeleton, a: Analysis | null, seed = 1) {
  const res: SkinResult = buildSkin(sk, skinP, { seed });
  const b = meshBounds(res.mesh);
  const pr = makeProjector({ dir: viewDir(35, 16), width: 420, height: 520, pad: 20 }, b);
  const color = (f: number) => {
    if (!a || !a.ok) return [196, 120, 78] as [number, number, number];
    const u = a.edgeUtil.get(res.faceEdge[f]);
    if (!u) return [150, 150, 150] as [number, number, number];
    return utilColor(u[0] + (u[1] - u[0]) * res.faceT[f]);
  };
  const svg = svgWrap(420, 520, groundShadow(pr, b) + renderMesh(res.mesh, pr, { color, stroke: '#1c1c1c', strokeWidth: 0.5, ambient: 0.6 }), '#f4f1ec');
  const info = a ? (a.ok ? `util ${a.maxUtil.toFixed(2)} · drift ${(a.maxDisp * 1000).toFixed(1)} mm · ${a.weight.toFixed(0)} kg · ${a.governing}` : a.message) : '';
  cells.push(`<div class="c">${svg}<p><b>${title}</b><br>${info}</p></div>`);
  console.log(title, '|', info);
}
const which = process.argv[2] ?? 'all';
if (which === 'all' || which === 'arbor') {
  for (const seed of [4, 2]) {
    const sk = getGenerator('arbor').generate({ ...defaultParams('arbor'), radius: 0.13 }, seed);
    let t0 = Date.now();
    const a0 = analyse(sk, mat, loads);
    console.log('analyse ms', Date.now() - t0, 'nodes', sk.nodes.length);
    show(`arbor ${seed}: as designed`, sk, a0, seed);
    t0 = Date.now();
    const sized = autoSize(sk, mat, loads, { target: 0.6, rMin: 0.04, rMax: 0.4 });
    console.log('autosize ms', Date.now() - t0, sized.history.map((h) => h.util.toFixed(2)).join(' '));
    show(`arbor ${seed}: auto-sized`, sized.skeleton, sized.after, seed);
    t0 = Date.now();
    const br = autoBrace(sk, mat, loads, { count: 3, radius: 0.05, ground: false });
    console.log('autobrace ms', Date.now() - t0, JSON.stringify(br.added));
    show(`arbor ${seed}: +${br.added.length} struts`, br.skeleton, br.after, seed);
  }
}
if (which === 'all' || which === 'flux') {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const t0 = Date.now();
    const sk = getGenerator('flux').generate({ ...defaultParams('flux'), ...(seed > 3 ? { crowns: 6, keep: 0.75, feet: 4 } : {}) }, seed);
    console.log('flux ms', Date.now() - t0, 'nodes', sk.nodes.length, 'edges', sk.edges.length);
    show(`flux ${seed}`, sk, analyse(sk, mat, loads), seed);
  }
}
writeFileSync('tmp/fea.html', `<html><body style="margin:0;background:#ddd;font:12px sans-serif"><div style="display:grid;grid-template-columns:repeat(6,1fr);gap:6px;padding:6px">${cells.join('')}</div><style>.c{background:#fff;padding:4px}p{margin:4px}svg{width:100%;height:auto}</style></body></html>`);
