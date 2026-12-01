// Graphics for the five primer boards (how the tool works, from scratch).
// Everything is drawn from the real pipeline with the same vector renderer the dossier uses:
//
//   npx tsx scripts/primer.ts        -> docs/boards/img/primer.json
//
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildFabrication, buildModel, defaultProject, maxPlateEdge, summarise } from '../src/core/pipeline';
import { buildSkin } from '../src/core/skin';
import { foldedPart, FLAT_ANGLE } from '../src/core/unfold';
import { type Projector, type RGB, makeProjector, renderMesh, viewDir } from '../src/core/render-svg';
import { partLabel, partSvg, sheetSvg } from '../src/core/sheets';
import { analyse } from '../src/core/fea/analyse';
import { autoSize } from '../src/core/fea/optimize';
import { utilColor } from '../src/core/colors';
import { indexSkeleton } from '../src/core/skeleton';
import { faceArea, faceNormal } from '../src/core/mesh';
import { humanFigure } from '../src/core/dossier';
import type { Mesh, Skeleton, Vec3 } from '../src/core/types';

const VIEW = viewDir(32 - 90, 12);
const STEEL: RGB = [198, 203, 210];
const HOT: RGB = [255, 120, 54];
const HOT_IN: RGB = [176, 78, 30];
const LINE = '#14171b';
const n1 = (v: number) => v.toFixed(1);

/** Screen-space box of a set of points, optionally grown by a radius per point. */
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const emptyBox = (): Box => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
function grow(b: Box, x: number, y: number, r = 0): void {
  if (x - r < b.x0) b.x0 = x - r;
  if (x + r > b.x1) b.x1 = x + r;
  if (y - r < b.y0) b.y0 = y - r;
  if (y + r > b.y1) b.y1 = y + r;
}
function boxOfMesh(pr: Projector, pos: ArrayLike<number>, b: Box = emptyBox()): Box {
  for (let i = 0; i < pos.length; i += 3) {
    const q = pr.project([pos[i], pos[i + 1], pos[i + 2]]);
    grow(b, q[0], q[1]);
  }
  return b;
}
function boxOfSkeleton(pr: Projector, sk: Skeleton, b: Box = emptyBox()): Box {
  for (const n of sk.nodes) {
    const q = pr.project(n.p);
    grow(b, q[0], q[1], Math.max(4, n.r * pr.scale));
  }
  return b;
}
/** Wrap drawing content so that exactly `box` (plus a margin) fills the picture. */
function crop(inner: string, box: Box, pad = 10): string {
  const x = box.x0 - pad, y = box.y0 - pad, w = box.x1 - box.x0 + 2 * pad, h = box.y1 - box.y0 + 2 * pad;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n1(x)} ${n1(y)} ${n1(w)} ${n1(h)}" width="${Math.round(w)}" height="${Math.round(h)}" font-family="Inter, 'Helvetica Neue', Arial, sans-serif">${inner}</svg>`;
}

const project = defaultProject('arbor', 4);
project.name = 'Arbor No. 4';
const model = buildModel(project);
const fab = buildFabrication(project, model);
const mesh = model.skin.mesh;
const topo = model.topo;
const B = model.bounds;

// --- the part that is followed through the story: many facets, well seen from the view ---------------
const seen = (faces: number[]) => faces.reduce((s, f) => s + Math.max(0, faceNormal(mesh, f)[0] * VIEW[0] + faceNormal(mesh, f)[1] * VIEW[1] + faceNormal(mesh, f)[2] * VIEW[2]) * faceArea(mesh, f), 0);
const part = fab.unf.parts
  .filter((p) => !p.base && p.faces.length >= 8)
  .sort((a, b) => seen(b.faces) - seen(a.faces))[0];
const inPart = new Set(part.faces);
const bends = part.folds.filter((f) => Math.abs(f.angle) >= FLAT_ANGLE).length;

const steelStyle = (highlight: boolean) => ({
  color: (f: number): RGB => (highlight && inPart.has(f) ? HOT : STEEL),
  stroke: LINE,
  strokeWidth: 0.7,
  ambient: 0.5,
});

function sculpture(w: number, h: number, highlight: boolean, figure: boolean): string {
  const margin = figure ? 0.9 : 0;
  const bounds = { min: [B.min[0] - margin, B.min[1] - margin, 0] as Vec3, max: [B.max[0], B.max[1], B.max[2]] as Vec3 };
  const pr = makeProjector({ dir: VIEW, width: w, height: h, pad: 24, bounds }, bounds);
  let s = '';
  const box = boxOfMesh(pr, mesh.pos);
  if (figure) {
    const at: Vec3 = [B.min[0] - 0.55, B.min[1] - 0.1, 0];
    s += humanFigure(pr, at, 1.75, '#69727d');
    for (const dx of [-0.3, 0.3]) for (const z of [0, 1.8]) {
      const q = pr.project([at[0] + pr.right[0] * dx, at[1] + pr.right[1] * dx, z]);
      grow(box, q[0], q[1]);
    }
  }
  s += renderMesh(mesh, pr, steelStyle(highlight));
  return crop(s, box);
}

/** A part on its own, from corner positions (9 numbers per facet). */
function strip(pos: Float64Array, pr: Projector, size?: [number, number]): string {
  const tri = new Uint32Array(pos.length / 3);
  for (let i = 0; i < tri.length; i++) tri[i] = i;
  const m: Mesh = { pos, tri };
  const box = boxOfMesh(pr, pos);
  if (size) {
    // same scale for every state of a sequence: equal boxes, each centred on its own drawing
    const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
    box.x0 = cx - size[0] / 2;
    box.x1 = cx + size[0] / 2;
    box.y0 = cy - size[1] / 2;
    box.y1 = cy + size[1] / 2;
  }
  return crop(renderMesh(m, pr, { color: () => HOT, backColor: () => HOT_IN, doubleSided: () => true, stroke: LINE, strokeWidth: 0.9, ambient: 0.5 }), box, 6);
}
function boundsOf(sets: Float64Array[]): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of sets) for (let i = 0; i < p.length; i++) {
    const k = i % 3;
    if (p[i] < min[k]) min[k] = p[i];
    if (p[i] > max[k]) max[k] = p[i];
  }
  return { min, max };
}

// --- A: sheet -> cut -> bend -> weld ---------------------------------------------------------------------
const placed = fab.nesting.placed[part.id];
const sheet = fab.sheets[placed.sheet];
const A = {
  sheet: sheetSvg(sheet, { width: 500, fill: (p) => (p === part.id ? '#ff8a4c' : '#dfe3e8'), showTitle: false, labels: false }),
  flat: partSvg(fab.unf, part.id, { labelSize: Math.max(part.width, part.height) / 60, width: 640, fill: '#ffb089', frame: false }),
  folded: (() => {
    const built = foldedPart(mesh, topo, part, 1);
    const b = boundsOf([built]);
    return strip(built, makeProjector({ dir: VIEW, width: 520, height: 640, pad: 40, bounds: b }, b));
  })(),
  sculpture: sculpture(620, 760, true, true),
  sheetOf: fab.sheets.length,
};

// --- C: skeleton -> skin -> plates ---------------------------------------------------------------------------
const raw = buildSkin(project.skeleton, project.skin, { seed: project.generator.seed, maxEdge: maxPlateEdge(project), keepRaw: true }).raw!;
const W3 = 560;
const H3 = 700;
const pr3 = makeProjector({ dir: VIEW, width: W3, height: H3, pad: 26 }, B);

function skeletonSvg(sk: Skeleton, pr: Projector, w: number, h: number): string {
  const ix = indexSkeleton(sk);
  const items: { z: number; s: string }[] = [];
  for (const e of sk.edges) {
    const a = ix.node.get(e.a)!;
    const b = ix.node.get(e.b)!;
    const pa = pr.project(a.p);
    const pb = pr.project(b.p);
    items.push({ z: (pa[2] + pb[2]) / 2 - 1e-3, s: `<line x1="${n1(pa[0])}" y1="${n1(pa[1])}" x2="${n1(pb[0])}" y2="${n1(pb[1])}" stroke="#aeb6c0" stroke-width="2.4" stroke-linecap="round"/>` });
  }
  for (const n of sk.nodes) {
    const q = pr.project(n.p);
    const r = Math.max(3.5, n.r * pr.scale);
    const c = n.support ? '#ff6a2b' : '#ffffff';
    items.push({
      z: q[2],
      s: `<circle cx="${n1(q[0])}" cy="${n1(q[1])}" r="${n1(r)}" fill="${n.support ? 'rgba(255,106,43,0.16)' : 'rgba(255,255,255,0.07)'}" stroke="${n.support ? 'rgba(255,106,43,0.9)' : 'rgba(255,255,255,0.42)'}" stroke-width="1.1"/><circle cx="${n1(q[0])}" cy="${n1(q[1])}" r="3" fill="${c}"/>`,
    });
  }
  items.sort((p, q) => p.z - q.z);
  void w;
  void h;
  return items.map((i) => i.s).join('');
}
const boxC = boxOfSkeleton(pr3, project.skeleton, boxOfMesh(pr3, mesh.pos));
const C = {
  skeleton: crop(skeletonSvg(project.skeleton, pr3, W3, H3), boxC),
  skin: crop(renderMesh(raw, pr3, { color: () => [214, 218, 224], strokeWidth: 0.8, ambient: 0.42 }), boxC),
  plates: crop(renderMesh(mesh, pr3, steelStyle(false)), boxC),
  joints: project.skeleton.nodes.length,
  rawFaces: raw.tri.length / 3,
  plateCount: topo.nF,
};

// --- D: one part opening flat ---------------------------------------------------------------------------------
const states = [1, 0.5, 0].map((t) => foldedPart(mesh, topo, part, t));
const rootNormal = (() => {
  let best = part.faces[0];
  for (const f of part.faces) if (faceArea(mesh, f) > faceArea(mesh, best)) best = f;
  return faceNormal(mesh, best);
})();
const side: Vec3 = (() => {
  const x = rootNormal[1], y = -rootNormal[0];
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l, 0];
})();
const dirD: Vec3 = [rootNormal[0] + side[0] * 0.42, rootNormal[1] + side[1] * 0.42, rootNormal[2] + 0.3];
const bD = boundsOf(states);
const prD = makeProjector({ dir: dirD, width: 600, height: 600, pad: 10, bounds: bD }, bD);
const sizeD: [number, number] = [0, 0];
for (const p of states) {
  const b = boxOfMesh(prD, p);
  sizeD[0] = Math.max(sizeD[0], b.x1 - b.x0);
  sizeD[1] = Math.max(sizeD[1], b.y1 - b.y0);
}
const D = {
  inplace: sculpture(420, 560, true, false),
  states: states.map((p) => strip(p, prD, sizeD)),
  pattern: partSvg(fab.unf, part.id, { labelSize: Math.max(part.width, part.height) / 44, width: 820, fill: '#ffb089', frame: false }),
  bends,
  seams: part.outline.length,
  facets: part.faces.length,
};

// --- E: the skeleton as a frame under load ------------------------------------------------------------------------
const WE = 430;
const HE = 620;
const prE = makeProjector({ dir: VIEW, width: WE, height: HE, pad: 46 }, B);
// wind blowing across the picture, left to right
const windDir = (Math.atan2(prE.right[1], prE.right[0]) * 180) / Math.PI;
const loads = { ...project.loads, windEnvelope: false, windDir };
const a1 = analyse(project.skeleton, project.material, loads, { edgeArea: model.edgeArea });
const ix = indexSkeleton(project.skeleton);

function tubes(sk: Skeleton, pr: Projector, color: string, opacity = 1, moved?: Map<number, Vec3>, scale = 0, fixedWidth = 0): string {
  const jx = indexSkeleton(sk);
  const items: { z: number; s: string }[] = [];
  const at = (id: number): Vec3 => {
    const n = jx.node.get(id)!;
    const u = moved?.get(id);
    return u ? [n.p[0] + u[0] * scale, n.p[1] + u[1] * scale, n.p[2] + u[2] * scale] : n.p;
  };
  for (const e of sk.edges) {
    const a = jx.node.get(e.a)!;
    const b = jx.node.get(e.b)!;
    const pa = pr.project(at(e.a));
    const pb = pr.project(at(e.b));
    const w = fixedWidth || Math.max(1.5, (a.r + b.r) * pr.scale);
    items.push({ z: (pa[2] + pb[2]) / 2, s: `<line x1="${n1(pa[0])}" y1="${n1(pa[1])}" x2="${n1(pb[0])}" y2="${n1(pb[1])}" stroke="${color}" stroke-width="${n1(w)}" stroke-linecap="round" opacity="${opacity}"/>` });
  }
  items.sort((p, q) => p.z - q.z);
  return items.map((i) => i.s).join('');
}
function feet(sk: Skeleton, pr: Projector): string {
  let s = '';
  for (const n of sk.nodes) {
    if (!n.support) continue;
    const q = pr.project([n.p[0], n.p[1], 0]);
    s += `<path d="M${n1(q[0] - 15)} ${n1(q[1] + 22)}L${n1(q[0])} ${n1(q[1] + 1)}L${n1(q[0] + 15)} ${n1(q[1] + 22)}Z" fill="#ff6a2b"/>`;
  }
  return s;
}
const arrow = (x1: number, y1: number, x2: number, y2: number, color: string, w = 2.4): string => {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const h = 8;
  return `<path d="M${n1(x1)} ${n1(y1)}L${n1(x2)} ${n1(y2)}M${n1(x2 - h * Math.cos(a - 0.5))} ${n1(y2 - h * Math.sin(a - 0.5))}L${n1(x2)} ${n1(y2)}L${n1(x2 - h * Math.cos(a + 0.5))} ${n1(y2 - h * Math.sin(a + 0.5))}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
};

const E = (() => {
  // loads
  let sLoads = tubes(project.skeleton, prE, '#8b949f') + feet(project.skeleton, prE);
  const tops = project.skeleton.nodes.filter((n) => !n.support && ix.adj.get(n.id)!.length !== 2);
  for (const n of tops) {
    const q = prE.project(n.p);
    sLoads += arrow(q[0], q[1] - 34, q[0], q[1] - 6, '#e9ecef', 2);
  }
  const top = prE.project([0, 0, B.max[2]])[1];
  const bottom = prE.project([0, 0, 0])[1];
  const left = boxOfMesh(prE, mesh.pos).x0;
  for (let i = 0; i < 6; i++) {
    const y = top + ((bottom - top) * (i + 0.5)) / 6.4;
    sLoads += arrow(left - 70, y, left - 16, y, '#5ec8ff', 2.6);
  }
  // deflection, magnified so the largest movement is about a third of a metre
  const mag = Math.max(1, Math.round(0.34 / a1.maxDisp / 10) * 10);
  const sDefl = tubes(project.skeleton, prE, '#59616b', 1, undefined, 0, 1.6) + tubes(project.skeleton, prE, '#ff7a36', 1, a1.disp, mag, 3.2) + feet(project.skeleton, prE);
  // one frame for all four pictures: the sculpture, its deflected shape and the wind arrows
  const boxE = boxOfSkeleton(prE, project.skeleton, boxOfMesh(prE, mesh.pos));
  for (const n of project.skeleton.nodes) {
    const u = a1.disp.get(n.id);
    if (!u) continue;
    const q = prE.project([n.p[0] + u[0] * mag, n.p[1] + u[1] * mag, n.p[2] + u[2] * mag]);
    grow(boxE, q[0], q[1], 4);
  }
  grow(boxE, boxE.x0 - 74, boxE.y0 - 30);
  grow(boxE, boxE.x1, boxE.y1 + 26);
  // utilisation on the plates
  const sUtil = renderMesh(mesh, prE, {
    color: (f) => {
      const u = a1.edgeUtil.get(model.skin.faceEdge[f]);
      return u ? utilColor((u[0] + (u[1] - u[0]) * model.skin.faceT[f]) / a1.maxUtil) : [140, 144, 150];
    },
    stroke: LINE,
    strokeWidth: 0.5,
    ambient: 0.72,
  }) + feet(project.skeleton, prE);
  // adapted: every joint resized to the same loads (the full check: weight + wind from all sides)
  const sized = autoSize(project.skeleton, project.material, project.loads, { target: project.loads.target, rMin: 0.035, rMax: 0.45 });
  const sAdapt = tubes(project.skeleton, prE, '#454c55') + tubes(sized.skeleton, prE, '#ff7a36') + feet(project.skeleton, prE);
  const before = summarise(project, model).weight;
  const p2 = { ...project, skeleton: sized.skeleton };
  const after = summarise(p2, buildModel(p2)).weight;
  return {
    loads: crop(sLoads, boxE, 4),
    deflection: crop(sDefl, boxE, 4),
    util: crop(sUtil, boxE, 4),
    adapted: crop(sAdapt, boxE, 4),
    mag,
    drift: a1.maxDisp * 1000,
    peak: a1.maxUtil * 100,
    members: project.skeleton.edges.length,
    before,
    after,
  };
})();

const s = summarise(project, model, fab, null);
mkdirSync('docs/boards/img', { recursive: true });
writeFileSync(
  'docs/boards/img/primer.json',
  JSON.stringify({ part: partLabel(part.id), hero: { height: s.height, plates: s.plates, weight: s.weight, parts: s.parts, sheets: s.sheets, weld: s.weldM }, A, C, D, E }),
);
console.log(`primer: part ${partLabel(part.id)} (${D.facets} facets, ${D.bends} bends, ${D.seams} seams) on sheet ${placed.sheet + 1}`);
console.log(`  skeleton ${C.joints} joints -> skin ${C.rawFaces} triangles -> ${C.plateCount} plates`);
console.log(`  frame: ${E.members} members, peak ${E.peak.toFixed(1)} %, drift ${E.drift.toFixed(1)} mm (x${E.mag}), auto-size ${Math.round(E.before)} -> ${Math.round(E.after)} kg`);
