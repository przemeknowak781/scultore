import type { Mesh, Vec2 } from './types';
import { type Topology, foldAngle } from './mesh';

/** One steel part: a strip of facets cut as a single outline, bent on its fold lines. */
export interface Part {
  id: number;
  faces: number[];
  /** Corner coordinates (mm) of every face, 6 numbers per face, same order as `faces`. */
  uv: Float64Array;
  /** Closed outline, counter-clockwise, mm. */
  outline: Vec2[];
  /** Seam id for each outline segment i (outline[i] -> outline[i+1]). */
  outlineSeam: number[];
  folds: Fold[];
  area: number;
  width: number;
  height: number;
  /** Limb (chain) the part belongs to, -1 if mixed. */
  chain: number;
  base: boolean;
}

export interface Fold {
  edge: number;
  a: Vec2;
  b: Vec2;
  /** Fold angle in degrees as seen on the drawing: > 0 bend the flaps away from you, < 0 towards you. */
  angle: number;
}

/** A welded joint: one mesh edge whose two sides sit on part outlines. */
export interface Seam {
  id: number;
  edge: number;
  parts: [number, number];
  faces: [number, number];
  /** mm */
  length: number;
  /** Signed fold angle between the plates (deg): + convex ridge, - concave valley. */
  angle: number;
}

export interface Unfolding {
  parts: Part[];
  seams: Seam[];
  facePart: Int32Array;
  /** Seam id per mesh edge, -1 for fold lines. */
  edgeSeam: Int32Array;
  /** `folds` counts real bends; coplanar facets joined inside a part are `flats` (no work needed). */
  stats: { parts: number; folds: number; flats: number; seams: number; weldMM: number; foldMM: number; areaMM2: number };
}

export interface UnfoldOptions {
  /** Max facets per part (1 = every plate separate). */
  maxFaces: number;
  /** Largest fold angle that may be bent, degrees. */
  maxFold: number;
  /** Largest part dimension, mm. */
  maxPart: number;
  /** Usable sheet size, mm. */
  sheetW: number;
  sheetH: number;
  /** Drawing scale (1 = full size). */
  scale: number;
  /** Mirror the patterns (labels end up on the inside face). */
  mirror: boolean;
  /** Faces may only be folded together inside one group (limb), if given. */
  group?: Int32Array;
  base?: Uint8Array;
}

const CLEAR = 1.2; // mm: smallest slit between two flaps of one part
/** Folds flatter than this (degrees) need no bending. */
export const FLAT_ANGLE = 2;

/** Largest separation of two triangles along any of their edge normals (negative = they overlap). */
function satSeparation(a: Float64Array, ao: number, b: Float64Array, bo: number): number {
  let best = -Infinity;
  for (let pass = 0; pass < 2; pass++) {
    const t = pass === 0 ? a : b;
    const o = pass === 0 ? ao : bo;
    for (let k = 0; k < 3; k++) {
      const x0 = t[o + k * 2];
      const y0 = t[o + k * 2 + 1];
      const x1 = t[o + ((k + 1) % 3) * 2];
      const y1 = t[o + ((k + 1) % 3) * 2 + 1];
      let nx = y1 - y0;
      let ny = x0 - x1;
      const l = Math.hypot(nx, ny);
      if (l < 1e-12) continue;
      nx /= l;
      ny /= l;
      let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
      for (let c = 0; c < 3; c++) {
        const pa = a[ao + c * 2] * nx + a[ao + c * 2 + 1] * ny;
        const pb = b[bo + c * 2] * nx + b[bo + c * 2 + 1] * ny;
        if (pa < amin) amin = pa;
        if (pa > amax) amax = pa;
        if (pb < bmin) bmin = pb;
        if (pb > bmax) bmax = pb;
      }
      const gap = Math.max(amin - bmax, bmin - amax);
      if (gap > best) best = gap;
    }
  }
  return best;
}

function sharesCorner(a: Float64Array, ao: number, b: Float64Array, bo: number, tol: number): boolean {
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) if (Math.abs(a[ao + i * 2] - b[bo + j * 2]) < tol && Math.abs(a[ao + i * 2 + 1] - b[bo + j * 2 + 1]) < tol) return true;
  return false;
}

/** True if two flattened triangles may coexist in one part. */
function compatible(a: Float64Array, ao: number, b: Float64Array, bo: number): boolean {
  // quick reject on bounding boxes
  const ax0 = Math.min(a[ao], a[ao + 2], a[ao + 4]), ax1 = Math.max(a[ao], a[ao + 2], a[ao + 4]);
  const bx0 = Math.min(b[bo], b[bo + 2], b[bo + 4]), bx1 = Math.max(b[bo], b[bo + 2], b[bo + 4]);
  if (ax0 > bx1 + CLEAR || bx0 > ax1 + CLEAR) return true;
  const ay0 = Math.min(a[ao + 1], a[ao + 3], a[ao + 5]), ay1 = Math.max(a[ao + 1], a[ao + 3], a[ao + 5]);
  const by0 = Math.min(b[bo + 1], b[bo + 3], b[bo + 5]), by1 = Math.max(b[bo + 1], b[bo + 3], b[bo + 5]);
  if (ay0 > by1 + CLEAR || by0 > ay1 + CLEAR) return true;
  const sep = satSeparation(a, ao, b, bo);
  if (sharesCorner(a, ao, b, bo, 1e-4)) return sep > -1e-3;
  return sep >= CLEAR;
}

function convexHull(pts: number[]): number[] {
  const n = pts.length / 2;
  const idx = Array.from({ length: n }, (_, i) => i).sort((p, q) => pts[p * 2] - pts[q * 2] || pts[p * 2 + 1] - pts[q * 2 + 1]);
  const cr = (o: number, a: number, b: number) => (pts[a * 2] - pts[o * 2]) * (pts[b * 2 + 1] - pts[o * 2 + 1]) - (pts[a * 2 + 1] - pts[o * 2 + 1]) * (pts[b * 2] - pts[o * 2]);
  const h: number[] = [];
  for (const i of idx) {
    while (h.length >= 2 && cr(h[h.length - 2], h[h.length - 1], i) <= 0) h.pop();
    h.push(i);
  }
  const lower = h.length + 1;
  for (let k = idx.length - 2; k >= 0; k--) {
    const i = idx[k];
    while (h.length >= lower && cr(h[h.length - 2], h[h.length - 1], i) <= 0) h.pop();
    h.push(i);
  }
  h.pop();
  const out: number[] = [];
  for (const i of h) out.push(pts[i * 2], pts[i * 2 + 1]);
  return out;
}

/** Smallest enclosing rectangle over all hull-edge orientations: [width, height, angle]. */
export function minRect(pts: number[]): [number, number, number] {
  const h = convexHull(pts);
  const n = h.length / 2;
  if (n < 2) return [0, 0, 0];
  let best: [number, number, number] = [Infinity, Infinity, 0];
  let bestArea = Infinity;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    let ux = h[j * 2] - h[i * 2];
    let uy = h[j * 2 + 1] - h[i * 2 + 1];
    const l = Math.hypot(ux, uy);
    if (l < 1e-9) continue;
    ux /= l;
    uy /= l;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let k = 0; k < n; k++) {
      const a = h[k * 2] * ux + h[k * 2 + 1] * uy;
      const b = -h[k * 2] * uy + h[k * 2 + 1] * ux;
      if (a < a0) a0 = a;
      if (a > a1) a1 = a;
      if (b < b0) b0 = b;
      if (b > b1) b1 = b;
    }
    const w = a1 - a0;
    const hh = b1 - b0;
    if (w * hh < bestArea) {
      bestArea = w * hh;
      best = [w, hh, Math.atan2(uy, ux)];
    }
  }
  return best;
}

/**
 * Unfold a closed plate mesh into flat parts.
 *
 * Greedy growth over the dual graph: start from a facet and keep folding neighbours out across the
 * longest edges, as long as the fold can be bent, the pattern does not overlap itself, the part
 * stays inside one limb and still fits the sheet. A second pass merges whole parts across remaining
 * seams. Every edge that is not a fold becomes a numbered weld seam.
 */
export function unfold(mesh: Mesh, topo: Topology, o: UnfoldOptions): Unfolding {
  const nF = topo.nF;
  const nE = topo.nE;
  const s = 1000 * o.scale;
  const P = mesh.pos;
  const T = mesh.tri;
  const uv = new Float64Array(nF * 6);
  const part = new Int32Array(nF).fill(-1);
  const tree = new Uint8Array(nE);
  const angle = new Float64Array(nE);
  const elen = new Float64Array(nE);
  for (let e = 0; e < nE; e++) {
    angle[e] = foldAngle(mesh, topo, e);
    const a = topo.edgeV[e * 2] * 3;
    const b = topo.edgeV[e * 2 + 1] * 3;
    elen[e] = Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]) * s;
  }
  const limA = Math.min(Math.min(o.sheetW, o.sheetH), o.maxPart);
  const limB = Math.min(Math.max(o.sheetW, o.sheetH), o.maxPart);
  const maxFaces = Math.max(1, Math.round(o.maxFaces));
  const group = o.group;
  const base = o.base;
  const islands: number[][] = [];

  const foldable = (e: number, f: number, g: number): boolean => {
    if (Math.abs(angle[e]) > o.maxFold) return false;
    if (group && group[f] !== group[g]) return false;
    if (base && base[f] !== base[g]) return false;
    return true;
  };

  /** Flatten face g next to the already placed face f across edge e; writes 6 numbers at out[oo]. */
  const placeAcross = (f: number, e: number, g: number, out: Float64Array, oo: number): void => {
    const va = topo.edgeV[e * 2];
    const vb = topo.edgeV[e * 2 + 1];
    let ka = 0, kb = 0, kc = 0;
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k];
      if (v === va) ka = k;
      else if (v === vb) kb = k;
      else kc = k;
    }
    const ax = uv[f * 6 + ka * 2], ay = uv[f * 6 + ka * 2 + 1];
    const bx = uv[f * 6 + kb * 2], by = uv[f * 6 + kb * 2 + 1];
    const cx = uv[f * 6 + kc * 2], cy = uv[f * 6 + kc * 2 + 1];
    let ux = bx - ax, uy = by - ay;
    const l2d = Math.hypot(ux, uy) || 1;
    ux /= l2d;
    uy /= l2d;
    const side = ux * (cy - ay) - uy * (cx - ax) >= 0 ? 1 : -1;
    let ga = 0, gb = 0, gc = 0;
    for (let k = 0; k < 3; k++) {
      const v = T[g * 3 + k];
      if (v === va) ga = k;
      else if (v === vb) gb = k;
      else gc = k;
    }
    const pa = va * 3, pb = vb * 3, pc = T[g * 3 + gc] * 3;
    const ex = P[pb] - P[pa], ey = P[pb + 1] - P[pa + 1], ez = P[pb + 2] - P[pa + 2];
    const wx = P[pc] - P[pa], wy = P[pc + 1] - P[pa + 1], wz = P[pc + 2] - P[pa + 2];
    const el = Math.hypot(ex, ey, ez) || 1;
    const along = ((wx * ex + wy * ey + wz * ez) / el) * s;
    const perp = Math.sqrt(Math.max(0, (wx * wx + wy * wy + wz * wz) * s * s - along * along));
    out[oo + ga * 2] = ax;
    out[oo + ga * 2 + 1] = ay;
    out[oo + gb * 2] = bx;
    out[oo + gb * 2 + 1] = by;
    out[oo + gc * 2] = ax + ux * along + uy * side * perp;
    out[oo + gc * 2 + 1] = ay + uy * along - ux * side * perp;
  };

  const fits = (faces: number[], extra: Float64Array | null, coords: Float64Array = uv): boolean => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const pts: number[] = [];
    for (const f of faces)
      for (let k = 0; k < 3; k++) {
        const x = coords[f * 6 + k * 2];
        const y = coords[f * 6 + k * 2 + 1];
        pts.push(x, y);
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    if (extra)
      for (let k = 0; k < extra.length; k += 2) {
        pts.push(extra[k], extra[k + 1]);
        if (extra[k] < x0) x0 = extra[k];
        if (extra[k] > x1) x1 = extra[k];
        if (extra[k + 1] < y0) y0 = extra[k + 1];
        if (extra[k + 1] > y1) y1 = extra[k + 1];
      }
    if (Math.hypot(x1 - x0, y1 - y0) <= limA) return true;
    const [w, h] = minRect(pts);
    return Math.min(w, h) <= limA && Math.max(w, h) <= limB;
  };

  // --- pass 1: grow parts ----------------------------------------------------------------------
  const cz = new Float64Array(nF);
  for (let f = 0; f < nF; f++) cz[f] = (P[T[f * 3] * 3 + 2] + P[T[f * 3 + 1] * 3 + 2] + P[T[f * 3 + 2] * 3 + 2]) / 3;
  const seeds = Array.from({ length: nF }, (_, i) => i).sort((p, q) => (group ? group[p] - group[q] : 0) || cz[p] - cz[q]);
  const tmp = new Float64Array(6);

  for (const seed of seeds) {
    if (part[seed] >= 0) continue;
    const id = islands.length;
    const faces = [seed];
    islands.push(faces);
    part[seed] = id;
    {
      const a = T[seed * 3] * 3, b = T[seed * 3 + 1] * 3, c = T[seed * 3 + 2] * 3;
      const ex = P[b] - P[a], ey = P[b + 1] - P[a + 1], ez = P[b + 2] - P[a + 2];
      const wx = P[c] - P[a], wy = P[c + 1] - P[a + 1], wz = P[c + 2] - P[a + 2];
      const el = Math.hypot(ex, ey, ez) || 1;
      const along = ((wx * ex + wy * ey + wz * ez) / el) * s;
      const perp = Math.sqrt(Math.max(0, (wx * wx + wy * wy + wz * wz) * s * s - along * along));
      uv.set([0, 0, el * s, 0, along, perp], seed * 6);
    }
    if (maxFaces === 1) continue;
    const frontier: { f: number; e: number; g: number; pr: number }[] = [];
    const pushNb = (f: number) => {
      for (let k = 0; k < 3; k++) {
        const e = topo.faceE[f * 3 + k];
        const g = topo.edgeF[e * 2] === f ? topo.edgeF[e * 2 + 1] : topo.edgeF[e * 2];
        if (g < 0 || part[g] >= 0 || !foldable(e, f, g)) continue;
        frontier.push({ f, e, g, pr: elen[e] * (1.15 - Math.abs(angle[e]) / 400) });
      }
    };
    pushNb(seed);
    while (frontier.length && faces.length < maxFaces) {
      let bi = 0;
      for (let i = 1; i < frontier.length; i++) if (frontier[i].pr > frontier[bi].pr) bi = i;
      const c = frontier[bi];
      frontier[bi] = frontier[frontier.length - 1];
      frontier.pop();
      if (part[c.g] >= 0) continue;
      placeAcross(c.f, c.e, c.g, tmp, 0);
      let ok = true;
      for (let i = 0; i < faces.length && ok; i++) if (!compatible(tmp, 0, uv, faces[i] * 6)) ok = false;
      if (!ok || !fits(faces, tmp)) continue;
      uv.set(tmp, c.g * 6);
      part[c.g] = id;
      tree[c.e] = 1;
      faces.push(c.g);
      pushNb(c.g);
    }
  }

  // --- pass 2: merge whole parts across remaining seams ----------------------------------------------
  if (maxFaces > 1) {
    const scratch = new Float64Array(nF * 6);
    for (let sweep = 0; sweep < 6; sweep++) {
      const cands: number[] = [];
      for (let e = 0; e < nE; e++) {
        if (tree[e]) continue;
        const f = topo.edgeF[e * 2];
        const g = topo.edgeF[e * 2 + 1];
        if (f < 0 || g < 0 || part[f] === part[g] || !foldable(e, f, g)) continue;
        cands.push(e);
      }
      cands.sort((p, q) => elen[q] - elen[p]);
      let merged = 0;
      for (const e of cands) {
        let f = topo.edgeF[e * 2];
        let g = topo.edgeF[e * 2 + 1];
        if (part[f] === part[g]) continue;
        // keep the bigger part fixed
        if (islands[part[g]].length > islands[part[f]].length) {
          const t = f;
          f = g;
          g = t;
        }
        const A = islands[part[f]];
        const B = islands[part[g]];
        if (A.length + B.length > maxFaces) continue;
        placeAcross(f, e, g, tmp, 0);
        // rigid motion taking g's current corners onto their target
        const sx0 = uv[g * 6], sy0 = uv[g * 6 + 1], sx1 = uv[g * 6 + 2], sy1 = uv[g * 6 + 3];
        const rot = Math.atan2(tmp[3] - tmp[1], tmp[2] - tmp[0]) - Math.atan2(sy1 - sy0, sx1 - sx0);
        const cs = Math.cos(rot), sn = Math.sin(rot);
        const tx = tmp[0] - (sx0 * cs - sy0 * sn);
        const ty = tmp[1] - (sx0 * sn + sy0 * cs);
        const rx = uv[g * 6 + 4] * cs - uv[g * 6 + 5] * sn + tx;
        const ry = uv[g * 6 + 4] * sn + uv[g * 6 + 5] * cs + ty;
        if (Math.hypot(rx - tmp[4], ry - tmp[5]) > 1e-3) continue;
        for (const b of B)
          for (let k = 0; k < 3; k++) {
            const x = uv[b * 6 + k * 2];
            const y = uv[b * 6 + k * 2 + 1];
            scratch[b * 6 + k * 2] = x * cs - y * sn + tx;
            scratch[b * 6 + k * 2 + 1] = x * sn + y * cs + ty;
          }
        let ok = true;
        for (let i = 0; i < B.length && ok; i++)
          for (let j = 0; j < A.length; j++)
            if (!compatible(scratch, B[i] * 6, uv, A[j] * 6)) {
              ok = false;
              break;
            }
        if (!ok) continue;
        const ext = new Float64Array(B.length * 6);
        B.forEach((b, i) => ext.set(scratch.subarray(b * 6, b * 6 + 6), i * 6));
        if (!fits(A, ext)) continue;
        const idA = part[f];
        for (const b of B) {
          uv.set(scratch.subarray(b * 6, b * 6 + 6), b * 6);
          part[b] = idA;
          A.push(b);
        }
        B.length = 0;
        tree[e] = 1;
        merged++;
      }
      if (!merged) break;
    }
  }

  // --- finish: outlines, folds, seams ------------------------------------------------------------
  const live = islands.filter((x) => x.length > 0);
  // stable, readable order: by limb, then bottom-up
  const key = (faces: number[]) => {
    let z = 0;
    for (const f of faces) z += cz[f];
    return z / faces.length;
  };
  live.sort((p, q) => (group ? group[p[0]] - group[q[0]] : 0) || key(p) - key(q));
  const facePart = new Int32Array(nF).fill(-1);
  live.forEach((faces, i) => faces.forEach((f) => (facePart[f] = i)));
  const edgeSeam = new Int32Array(nE).fill(-1);
  const seams: Seam[] = [];
  const parts: Part[] = [];
  const inst = new Int32Array(nF * 3);
  let instCount = 0;
  const m = o.mirror ? -1 : 1;

  for (let pi = 0; pi < live.length; pi++) {
    const faces = live[pi];
    // vertex instances: walk the fold tree
    const seen = new Set<number>([faces[0]]);
    inst[faces[0] * 3] = instCount++;
    inst[faces[0] * 3 + 1] = instCount++;
    inst[faces[0] * 3 + 2] = instCount++;
    const queue = [faces[0]];
    while (queue.length) {
      const f = queue.pop()!;
      for (let k = 0; k < 3; k++) {
        const e = topo.faceE[f * 3 + k];
        if (!tree[e]) continue;
        const g = topo.edgeF[e * 2] === f ? topo.edgeF[e * 2 + 1] : topo.edgeF[e * 2];
        if (g < 0 || facePart[g] !== pi || seen.has(g)) continue;
        seen.add(g);
        for (let c = 0; c < 3; c++) {
          const v = T[g * 3 + c];
          let found = -1;
          for (let d = 0; d < 3; d++) if (T[f * 3 + d] === v) found = d;
          inst[g * 3 + c] = found >= 0 ? inst[f * 3 + found] : instCount++;
        }
        queue.push(g);
      }
    }
    // normalise the pattern: longest side horizontal, origin at the lower-left corner
    const all: number[] = [];
    for (const f of faces) for (let k = 0; k < 6; k++) all.push(uv[f * 6 + k]);
    const [rw, rh, ra] = minRect(all);
    const rotN = rw >= rh ? -ra : -ra + Math.PI / 2;
    const cs = Math.cos(rotN), sn = Math.sin(rotN);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const local = new Float64Array(faces.length * 6);
    faces.forEach((f, i) => {
      for (let k = 0; k < 3; k++) {
        const x = uv[f * 6 + k * 2];
        const y = uv[f * 6 + k * 2 + 1];
        const X = (x * cs - y * sn) * m;
        const Y = x * sn + y * cs;
        local[i * 6 + k * 2] = X;
        local[i * 6 + k * 2 + 1] = Y;
        if (X < x0) x0 = X;
        if (X > x1) x1 = X;
        if (Y < y0) y0 = Y;
        if (Y > y1) y1 = Y;
      }
    });
    for (let i = 0; i < local.length; i += 2) {
      local[i] -= x0;
      local[i + 1] -= y0;
    }
    const slot = new Map<number, number>();
    faces.forEach((f, i) => slot.set(f, i));

    // boundary half-edges -> one closed loop
    const next = new Map<number, { to: number; e: number; x: number; y: number }>();
    const folds: Fold[] = [];
    let area = 0;
    let count = 0;
    faces.forEach((f, i) => {
      const ax = local[i * 6], ay = local[i * 6 + 1], bx = local[i * 6 + 2], by = local[i * 6 + 3], cx = local[i * 6 + 4], cy = local[i * 6 + 5];
      area += Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
      for (let k = 0; k < 3; k++) {
        const e = topo.faceE[f * 3 + k];
        const k2 = (k + 1) % 3;
        const g = topo.edgeF[e * 2] === f ? topo.edgeF[e * 2 + 1] : topo.edgeF[e * 2];
        const isFold = tree[e] === 1 && g >= 0 && facePart[g] === pi;
        if (isFold) {
          if (f < g)
            folds.push({
              edge: e,
              a: [local[i * 6 + k * 2], local[i * 6 + k * 2 + 1]],
              b: [local[i * 6 + k2 * 2], local[i * 6 + k2 * 2 + 1]],
              angle: angle[e] * m,
            });
          continue;
        }
        // mirrored patterns run clockwise: swap direction so the loop stays counter-clockwise
        const from = m > 0 ? k : k2;
        const to = m > 0 ? k2 : k;
        next.set(inst[f * 3 + from], { to: inst[f * 3 + to], e, x: local[i * 6 + from * 2], y: local[i * 6 + from * 2 + 1] });
        count++;
      }
    });
    const outline: Vec2[] = [];
    const outlineEdge: number[] = [];
    const start = next.keys().next().value as number;
    let cur = start;
    for (let guard = 0; guard <= count; guard++) {
      const h = next.get(cur);
      if (!h) break;
      outline.push([h.x, h.y]);
      outlineEdge.push(h.e);
      cur = h.to;
      if (cur === start) break;
    }
    const outlineSeam: number[] = [];
    for (const e of outlineEdge) {
      if (edgeSeam[e] < 0) {
        const f = topo.edgeF[e * 2];
        const g = topo.edgeF[e * 2 + 1];
        edgeSeam[e] = seams.length;
        seams.push({ id: seams.length, edge: e, parts: [facePart[f], facePart[g]], faces: [f, g], length: elen[e], angle: angle[e] });
      }
      outlineSeam.push(edgeSeam[e]);
    }
    let chain = group ? group[faces[0]] : -1;
    if (group) for (const f of faces) if (group[f] !== chain) chain = -1;
    parts.push({
      id: pi,
      faces: faces.slice(),
      uv: local,
      outline,
      outlineSeam,
      folds,
      area,
      width: x1 - x0,
      height: y1 - y0,
      chain,
      base: base ? base[faces[0]] === 1 : false,
    });
    void slot;
  }

  let weldMM = 0;
  let foldMM = 0;
  let nFold = 0;
  let areaMM2 = 0;
  for (const sm of seams) weldMM += sm.length;
  let nFlat = 0;
  for (const p of parts) {
    areaMM2 += p.area;
    for (const f of p.folds) {
      if (Math.abs(f.angle) < FLAT_ANGLE) {
        nFlat++;
        continue;
      }
      nFold++;
      foldMM += Math.hypot(f.a[0] - f.b[0], f.a[1] - f.b[1]);
    }
  }
  return { parts, seams, facePart, edgeSeam, stats: { parts: parts.length, folds: nFold, flats: nFlat, seams: seams.length, weldMM, foldMM, areaMM2 } };
}

/**
 * A part caught somewhere between "as built" (t = 1) and "flat on the sheet" (t = 0): every bend of
 * its fold tree is opened by the same fraction, the largest facet staying where it is.
 * Returns 9 numbers (three corners) per facet, in the order of `part.faces`, in metres.
 */
export function foldedPart(mesh: Mesh, topo: Topology, part: Part, t: number): Float64Array {
  const P = mesh.pos;
  const T = mesh.tri;
  const faces = part.faces;
  const slot = new Map<number, number>();
  faces.forEach((f, i) => slot.set(f, i));
  const hinge = new Set(part.folds.map((f) => f.edge));
  const normal = (f: number): [number, number, number] => {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const n: [number, number, number] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  // root: the largest facet
  let root = faces[0];
  let big = -1;
  for (const f of faces) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const area = Math.hypot(
      (P[b + 1] - P[a + 1]) * (P[c + 2] - P[a + 2]) - (P[b + 2] - P[a + 2]) * (P[c + 1] - P[a + 1]),
      (P[b + 2] - P[a + 2]) * (P[c] - P[a]) - (P[b] - P[a]) * (P[c + 2] - P[a + 2]),
      (P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[c] - P[a]),
    );
    if (area > big) {
      big = area;
      root = f;
    }
  }
  // affine map per facet: p -> M p + d (row-major 3x3 + translation)
  const maps = new Map<number, Float64Array>([[root, Float64Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])]]);
  const queue = [root];
  while (queue.length) {
    const f = queue.pop()!;
    const Mf = maps.get(f)!;
    const nf = normal(f);
    for (let k = 0; k < 3; k++) {
      const e = topo.faceE[f * 3 + k];
      if (!hinge.has(e)) continue;
      const g = topo.edgeF[e * 2] === f ? topo.edgeF[e * 2 + 1] : topo.edgeF[e * 2];
      if (g < 0 || !slot.has(g) || maps.has(g)) continue;
      const a = topo.edgeV[e * 2] * 3;
      const b = topo.edgeV[e * 2 + 1] * 3;
      let ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const ul = Math.hypot(ux, uy, uz) || 1;
      ux /= ul;
      uy /= ul;
      uz /= ul;
      const ng = normal(g);
      // signed angle about the hinge that lays g into the plane of f
      const cx = ng[1] * nf[2] - ng[2] * nf[1], cy = ng[2] * nf[0] - ng[0] * nf[2], cz = ng[0] * nf[1] - ng[1] * nf[0];
      const phi = Math.atan2(cx * ux + cy * uy + cz * uz, ng[0] * nf[0] + ng[1] * nf[1] + ng[2] * nf[2]) * (1 - t);
      const c = Math.cos(phi), s2 = Math.sin(phi), v = 1 - c;
      // rotation about the hinge axis through vertex a
      const R = [
        c + ux * ux * v, ux * uy * v - uz * s2, ux * uz * v + uy * s2,
        uy * ux * v + uz * s2, c + uy * uy * v, uy * uz * v - ux * s2,
        uz * ux * v - uy * s2, uz * uy * v + ux * s2, c + uz * uz * v,
      ];
      const ax = P[a], ay = P[a + 1], az = P[a + 2];
      const tx = ax - (R[0] * ax + R[1] * ay + R[2] * az);
      const ty = ay - (R[3] * ax + R[4] * ay + R[5] * az);
      const tz = az - (R[6] * ax + R[7] * ay + R[8] * az);
      // Mg = Mf o L
      const Mg = new Float64Array(12);
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) Mg[i * 3 + j] = Mf[i * 3] * R[j] + Mf[i * 3 + 1] * R[3 + j] + Mf[i * 3 + 2] * R[6 + j];
        Mg[9 + i] = Mf[i * 3] * tx + Mf[i * 3 + 1] * ty + Mf[i * 3 + 2] * tz + Mf[9 + i];
      }
      maps.set(g, Mg);
      queue.push(g);
    }
  }
  const out = new Float64Array(faces.length * 9);
  faces.forEach((f, i) => {
    const M = maps.get(f);
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k] * 3;
      const x = P[v], y = P[v + 1], z = P[v + 2];
      if (M) {
        out[i * 9 + k * 3] = M[0] * x + M[1] * y + M[2] * z + M[9];
        out[i * 9 + k * 3 + 1] = M[3] * x + M[4] * y + M[5] * z + M[10];
        out[i * 9 + k * 3 + 2] = M[6] * x + M[7] * y + M[8] * z + M[11];
      } else {
        out[i * 9 + k * 3] = x;
        out[i * 9 + k * 3 + 1] = y;
        out[i * 9 + k * 3 + 2] = z;
      }
    }
  });
  return out;
}
