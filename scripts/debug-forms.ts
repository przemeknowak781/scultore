// Dev helper: render a contact sheet of generated forms to tmp/forms.html
import { writeFileSync } from 'node:fs';
import { GENERATORS, defaultParams, getGenerator } from '../src/core/generators/index';
import { buildSkin } from '../src/core/skin';
import { buildTopology, meshBounds } from '../src/core/mesh';
import { makeProjector, renderMesh, svgWrap, viewDir, groundShadow } from '../src/core/render-svg';
import type { SkinParams } from '../src/core/types';

const skin: SkinParams = { blend: 0.5, plates: 320, regularity: 0.3, noise: 0.15, noiseScale: 0.6, detail: 120 };
const cells: string[] = [];
const variants: { type: string; seed: number; over?: Record<string, number>; skin?: Partial<SkinParams> }[] = [];
const arg = process.argv[2] ?? 'all';
if (arg === 'all' || arg === 'arbor') for (let s = 1; s <= 6; s++) variants.push({ type: 'arbor', seed: s });
if (arg === 'all' || arg === 'reticulum') for (let s = 1; s <= 6; s++) variants.push({ type: 'reticulum', seed: s, over: { envelope: (s - 1) % 6 } });
for (const v of variants) {
  const g = getGenerator(v.type);
  const params = { ...defaultParams(v.type), ...(v.over ?? {}) };
  const t0 = Date.now();
  const sk = g.generate(params, v.seed);
  const res = buildSkin(sk, { ...skin, ...(v.skin ?? {}) }, { seed: v.seed });
  const topo = buildTopology(res.mesh);
  const b = meshBounds(res.mesh);
  const svgs = [35, 125].map((az) => {
    const pr = makeProjector({ dir: viewDir(az, 18), width: 380, height: 460, pad: 20 }, b);
    return svgWrap(380, 460, groundShadow(pr, b) + renderMesh(res.mesh, pr, { color: () => [196, 120, 78], stroke: '#3a2418', strokeWidth: 0.7 }), '#f4f1ec');
  });
  cells.push(`<div class="c"><div class="row">${svgs.join('')}</div><p>${v.type} seed ${v.seed} · nodes ${sk.nodes.length} · raw ${res.info.rawFaces} → ${res.info.faces} faces · bad edges ${topo.bad} · cell ${(res.info.cell * 1000).toFixed(0)} mm · ${Date.now() - t0} ms</p></div>`);
  console.log(v.type, v.seed, 'nodes', sk.nodes.length, 'raw', res.info.rawFaces, 'faces', res.info.faces, 'bad', topo.bad, 'ms', Date.now() - t0);
}
writeFileSync('tmp/forms.html', `<html><body style="margin:0;background:#ddd;font:12px sans-serif"><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:8px">${cells.join('')}</div><style>.row{display:flex}.c{background:#fff;padding:4px}p{margin:4px}</style></body></html>`);
void GENERATORS;
