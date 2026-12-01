import type { Mesh, Vec3 } from './types';

export interface Topology {
  nV: number;
  nF: number;
  nE: number;
  /** 2 vertex ids per edge (lower id first). */
  edgeV: Uint32Array;
  /** 2 face ids per edge; -1 where a face is missing. */
  edgeF: Int32Array;
  /** 3 edge ids per face: edge k joins corner k and corner k+1. */
  faceE: Uint32Array;
  /** Edges that are not shared by exactly two faces (0 for a watertight manifold mesh). */
  bad: number;
}

export function buildTopology(m: Mesh): Topology {
  const nV = m.pos.length / 3;
  const nF = m.tri.length / 3;
  const map = new Map<number, number>();
  const ev: number[] = [];
  const ef: number[] = [];
  const faceE = new Uint32Array(nF * 3);
  const count: number[] = [];
  for (let f = 0; f < nF; f++) {
    for (let k = 0; k < 3; k++) {
      const a = m.tri[f * 3 + k];
      const b = m.tri[f * 3 + ((k + 1) % 3)];
      const key = a < b ? a * nV + b : b * nV + a;
      let e = map.get(key);
      if (e === undefined) {
        e = ev.length / 2;
        map.set(key, e);
        ev.push(Math.min(a, b), Math.max(a, b));
        ef.push(f, -1);
        count.push(1);
      } else {
        if (ef[e * 2 + 1] === -1) ef[e * 2 + 1] = f;
        count[e]++;
      }
      faceE[f * 3 + k] = e;
    }
  }
  let bad = 0;
  for (const c of count) if (c !== 2) bad++;
  return { nV, nF, nE: ev.length / 2, edgeV: Uint32Array.from(ev), edgeF: Int32Array.from(ef), faceE, bad };
}

export function faceNormal(m: Mesh, f: number): Vec3 {
  const P = m.pos;
  const a = m.tri[f * 3] * 3;
  const b = m.tri[f * 3 + 1] * 3;
  const c = m.tri[f * 3 + 2] * 3;
  const ux = P[b] - P[a];
  const uy = P[b + 1] - P[a + 1];
  const uz = P[b + 2] - P[a + 2];
  const vx = P[c] - P[a];
  const vy = P[c + 1] - P[a + 1];
  const vz = P[c + 2] - P[a + 2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

export function faceArea(m: Mesh, f: number): number {
  const P = m.pos;
  const a = m.tri[f * 3] * 3;
  const b = m.tri[f * 3 + 1] * 3;
  const c = m.tri[f * 3 + 2] * 3;
  const ux = P[b] - P[a];
  const uy = P[b + 1] - P[a + 1];
  const uz = P[b + 2] - P[a + 2];
  const vx = P[c] - P[a];
  const vy = P[c + 1] - P[a + 1];
  const vz = P[c + 2] - P[a + 2];
  return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

export function faceCentroid(m: Mesh, f: number): Vec3 {
  const P = m.pos;
  const a = m.tri[f * 3] * 3;
  const b = m.tri[f * 3 + 1] * 3;
  const c = m.tri[f * 3 + 2] * 3;
  return [(P[a] + P[b] + P[c]) / 3, (P[a + 1] + P[b + 1] + P[c + 1]) / 3, (P[a + 2] + P[b + 2] + P[c + 2]) / 3];
}

export function vertex(m: Mesh, v: number): Vec3 {
  return [m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]];
}

export function meshArea(m: Mesh): number {
  let s = 0;
  for (let f = 0; f < m.tri.length / 3; f++) s += faceArea(m, f);
  return s;
}

export function meshVolume(m: Mesh): number {
  const P = m.pos;
  const T = m.tri;
  let vol = 0;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3;
    const b = T[t + 1] * 3;
    const c = T[t + 2] * 3;
    vol +=
      P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) -
      P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) +
      P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return vol / 6;
}

export function meshBounds(m: Mesh): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.pos.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const v = m.pos[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  return { min, max };
}

/**
 * Fold angle across an edge in degrees: 0 = flat, positive = convex ridge (mountain seen from
 * outside), negative = concave valley.
 */
export function foldAngle(m: Mesh, t: Topology, e: number): number {
  const f0 = t.edgeF[e * 2];
  const f1 = t.edgeF[e * 2 + 1];
  if (f0 < 0 || f1 < 0) return 0;
  const n0 = faceNormal(m, f0);
  const n1 = faceNormal(m, f1);
  const c0 = faceCentroid(m, f0);
  const c1 = faceCentroid(m, f1);
  const d = Math.max(-1, Math.min(1, n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2]));
  const ang = (Math.acos(d) * 180) / Math.PI;
  const s = n0[0] * (c1[0] - c0[0]) + n0[1] * (c1[1] - c0[1]) + n0[2] * (c1[2] - c0[2]);
  return s <= 0 ? ang : -ang;
}

/** Connected components over shared edges. Returns a component id per face and the count. */
export function faceComponents(m: Mesh, t: Topology): { comp: Int32Array; count: number } {
  const comp = new Int32Array(t.nF).fill(-1);
  let count = 0;
  const stack: number[] = [];
  for (let s = 0; s < t.nF; s++) {
    if (comp[s] >= 0) continue;
    comp[s] = count;
    stack.push(s);
    while (stack.length) {
      const f = stack.pop()!;
      for (let k = 0; k < 3; k++) {
        const e = t.faceE[f * 3 + k];
        const g = t.edgeF[e * 2] === f ? t.edgeF[e * 2 + 1] : t.edgeF[e * 2];
        if (g >= 0 && comp[g] < 0) {
          comp[g] = count;
          stack.push(g);
        }
      }
    }
    count++;
  }
  return { comp, count };
}

/** Keep only the listed faces and drop unused vertices. */
export function submesh(m: Mesh, keep: (f: number) => boolean): Mesh {
  const nV = m.pos.length / 3;
  const remap = new Int32Array(nV).fill(-1);
  const pos: number[] = [];
  const tri: number[] = [];
  for (let f = 0; f < m.tri.length / 3; f++) {
    if (!keep(f)) continue;
    for (let k = 0; k < 3; k++) {
      const v = m.tri[f * 3 + k];
      if (remap[v] < 0) {
        remap[v] = pos.length / 3;
        pos.push(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]);
      }
      tri.push(remap[v]);
    }
  }
  return { pos: Float64Array.from(pos), tri: Uint32Array.from(tri) };
}

/** Remove enclosed cavities and stray crumbs: keep outward shells of meaningful size. */
export function keepMainShells(m: Mesh): Mesh {
  const t = buildTopology(m);
  const { comp, count } = faceComponents(m, t);
  if (count <= 1) return m;
  const vol = new Float64Array(count);
  const P = m.pos;
  for (let f = 0; f < t.nF; f++) {
    const a = m.tri[f * 3] * 3;
    const b = m.tri[f * 3 + 1] * 3;
    const c = m.tri[f * 3 + 2] * 3;
    vol[comp[f]] +=
      (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) -
        P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) +
        P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) /
      6;
  }
  let big = 0;
  for (let c = 0; c < count; c++) big = Math.max(big, vol[c]);
  return submesh(m, (f) => vol[comp[f]] > big * 0.02);
}
