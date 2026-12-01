import type { Vec3 } from '../types';
import { cross, norm, perp, sub } from '../vec';

/**
 * Linear 3D frame analysis: 12-DOF Euler-Bernoulli beam elements, direct stiffness method,
 * skyline Cholesky with reverse Cuthill-McKee ordering. Small, dependency-free and fast enough to
 * re-run on every edit (a few hundred joints solve in milliseconds).
 */
export interface FNode {
  p: Vec3;
  /** All six DOF restrained. */
  fixed: boolean;
}

export interface FElem {
  a: number;
  b: number;
  E: number;
  G: number;
  A: number;
  I: number;
  J: number;
}

export interface FrameSolution {
  ok: boolean;
  reason?: string;
  /** Per load case: 6 displacements per node (global axes). */
  u: Float64Array[];
  /** Per load case: 12 end forces per element in local axes (forces acting on the element ends). */
  forces: Float64Array[];
  /** Per element: 3x3 rotation (rows = local x, y, z in global coordinates). */
  rot: Float64Array;
  len: Float64Array;
}

/** Local stiffness matrix of a prismatic beam (symmetric, row-major 12x12). */
export function beamStiffness(E: number, G: number, A: number, I: number, J: number, L: number, k = new Float64Array(144)): Float64Array {
  k.fill(0);
  const set = (i: number, j: number, v: number) => {
    k[i * 12 + j] = v;
    k[j * 12 + i] = v;
  };
  const ea = (E * A) / L;
  const gj = (G * J) / L;
  const b1 = (12 * E * I) / (L * L * L);
  const b2 = (6 * E * I) / (L * L);
  const b3 = (4 * E * I) / L;
  const b4 = (2 * E * I) / L;
  set(0, 0, ea);
  set(6, 6, ea);
  set(0, 6, -ea);
  set(3, 3, gj);
  set(9, 9, gj);
  set(3, 9, -gj);
  // bending in the local x-y plane (rotation about z)
  set(1, 1, b1);
  set(7, 7, b1);
  set(1, 7, -b1);
  set(1, 5, b2);
  set(1, 11, b2);
  set(5, 7, -b2);
  set(7, 11, -b2);
  set(5, 5, b3);
  set(11, 11, b3);
  set(5, 11, b4);
  // bending in the local x-z plane (rotation about y)
  set(2, 2, b1);
  set(8, 8, b1);
  set(2, 8, -b1);
  set(2, 4, -b2);
  set(2, 10, -b2);
  set(4, 8, b2);
  set(8, 10, b2);
  set(4, 4, b3);
  set(10, 10, b3);
  set(4, 10, b4);
  return k;
}

/** Reverse Cuthill-McKee ordering of the free nodes; returns position per node (-1 for fixed). */
function rcmOrder(nodes: FNode[], elems: FElem[]): Int32Array {
  const n = nodes.length;
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const e of elems) {
    if (nodes[e.a].fixed || nodes[e.b].fixed) continue;
    adj[e.a].push(e.b);
    adj[e.b].push(e.a);
  }
  const order: number[] = [];
  const seen = new Uint8Array(n);
  const free: number[] = [];
  for (let i = 0; i < n; i++) if (!nodes[i].fixed) free.push(i);
  free.sort((a, b) => adj[a].length - adj[b].length);
  for (const start of free) {
    if (seen[start]) continue;
    // pseudo-peripheral start: walk to the far end of the component twice
    let root = start;
    for (let rep = 0; rep < 2; rep++) {
      const dist = new Map<number, number>([[root, 0]]);
      const q = [root];
      let last = root;
      for (let h = 0; h < q.length; h++) {
        const v = q[h];
        last = v;
        for (const w of adj[v]) if (!dist.has(w) && !seen[w]) {
          dist.set(w, dist.get(v)! + 1);
          q.push(w);
        }
      }
      root = last;
    }
    const q = [root];
    seen[root] = 1;
    for (let h = 0; h < q.length; h++) {
      const v = q[h];
      order.push(v);
      const nb = adj[v].filter((w) => !seen[w]).sort((a, b) => adj[a].length - adj[b].length);
      for (const w of nb) {
        if (seen[w]) continue;
        seen[w] = 1;
        q.push(w);
      }
    }
  }
  order.reverse();
  const pos = new Int32Array(n).fill(-1);
  order.forEach((v, i) => (pos[v] = i));
  return pos;
}

export function solveFrame(nodes: FNode[], elems: FElem[], nodal: Float64Array[], dist: (Vec3[] | null)[]): FrameSolution {
  const nN = nodes.length;
  const nE = elems.length;
  const nCase = nodal.length;
  const rot = new Float64Array(nE * 9);
  const len = new Float64Array(nE);
  const fail = (reason: string): FrameSolution => ({ ok: false, reason, u: [], forces: [], rot, len });

  const pos = rcmOrder(nodes, elems);
  let nFree = 0;
  for (let i = 0; i < nN; i++) if (pos[i] >= 0) nFree++;
  const n = nFree * 6;
  if (n === 0) return fail('Nothing to analyse: every joint is a support.');

  // skyline profile
  const top = new Int32Array(n);
  for (let i = 0; i < nFree; i++) for (let d = 0; d < 6; d++) top[i * 6 + d] = i * 6;
  for (const e of elems) {
    const pa = pos[e.a];
    const pb = pos[e.b];
    if (pa < 0 || pb < 0) continue;
    const lo = Math.min(pa, pb) * 6;
    const hi = Math.max(pa, pb) * 6;
    for (let d = 0; d < 6; d++) if (top[hi + d] > lo) top[hi + d] = lo;
  }
  const ptr = new Int32Array(n + 1);
  for (let j = 0; j < n; j++) ptr[j + 1] = ptr[j] + (j - top[j] + 1);
  const K = new Float64Array(ptr[n]);
  const at = (i: number, j: number) => ptr[j] + (i - top[j]); // i <= j

  const kl = new Float64Array(144);
  const kg = new Float64Array(144);
  const tmp = new Float64Array(144);
  const elemK: Float64Array[] = [];
  const dof = new Int32Array(12);

  for (let ei = 0; ei < nE; ei++) {
    const e = elems[ei];
    const d = sub(nodes[e.b].p, nodes[e.a].p);
    const L = Math.hypot(d[0], d[1], d[2]);
    if (L < 1e-9) return fail('Two joints coincide.');
    len[ei] = L;
    const x = norm(d);
    const y = perp(x);
    const z = cross(x, y);
    rot.set([x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]], ei * 9);
    beamStiffness(e.E, e.G, e.A, e.I, e.J, L, kl);
    elemK.push(Float64Array.from(kl));
    // kg = T^T kl T with T = blockdiag(R, R, R, R)
    for (let i = 0; i < 12; i++)
      for (let j = 0; j < 12; j++) {
        const bj = Math.floor(j / 3) * 3;
        const cj = j % 3;
        let s = 0;
        for (let m = 0; m < 3; m++) s += kl[i * 12 + bj + m] * rot[ei * 9 + m * 3 + cj];
        tmp[i * 12 + j] = s;
      }
    for (let i = 0; i < 12; i++) {
      const bi = Math.floor(i / 3) * 3;
      const ci = i % 3;
      for (let j = 0; j < 12; j++) {
        let s = 0;
        for (let m = 0; m < 3; m++) s += rot[ei * 9 + m * 3 + ci] * tmp[(bi + m) * 12 + j];
        kg[i * 12 + j] = s;
      }
    }
    for (let d2 = 0; d2 < 6; d2++) {
      dof[d2] = pos[e.a] >= 0 ? pos[e.a] * 6 + d2 : -1;
      dof[6 + d2] = pos[e.b] >= 0 ? pos[e.b] * 6 + d2 : -1;
    }
    for (let i = 0; i < 12; i++) {
      const gi = dof[i];
      if (gi < 0) continue;
      for (let j = 0; j < 12; j++) {
        const gj = dof[j];
        if (gj < 0 || gi > gj) continue;
        K[at(gi, gj)] += kg[i * 12 + j];
      }
    }
  }

  // Cholesky K = U^T U in place
  for (let j = 0; j < n; j++) {
    const tj = top[j];
    const pj = ptr[j] - tj;
    for (let i = tj; i < j; i++) {
      const ti = top[i];
      const pi = ptr[i] - ti;
      let s = K[pj + i];
      for (let k = Math.max(ti, tj); k < i; k++) s -= K[pi + k] * K[pj + k];
      K[pj + i] = s / K[pi + i];
    }
    const diag0 = K[pj + j];
    let s = diag0;
    for (let k = tj; k < j; k++) s -= K[pj + k] * K[pj + k];
    if (!(s > 1e-11 * Math.abs(diag0)) || !(diag0 > 0)) return fail('The structure is a mechanism: part of it is not held by any support.');
    K[pj + j] = Math.sqrt(s);
  }

  const u: Float64Array[] = [];
  const forces: Float64Array[] = [];
  const b = new Float64Array(n);
  const feq = new Float64Array(12);
  const ue = new Float64Array(12);
  for (let c = 0; c < nCase; c++) {
    b.fill(0);
    const P = nodal[c];
    for (let i = 0; i < nN; i++) {
      if (pos[i] < 0) continue;
      for (let d = 0; d < 6; d++) b[pos[i] * 6 + d] += P[i * 6 + d];
    }
    const q = dist[c];
    if (q) {
      for (let ei = 0; ei < nE; ei++) {
        equivalentLoad(q[ei], rot, ei, len[ei], feq);
        const e = elems[ei];
        // to global
        for (let blk = 0; blk < 4; blk++) {
          const node = blk < 2 ? e.a : e.b;
          if (pos[node] < 0) continue;
          for (let cc = 0; cc < 3; cc++) {
            let s = 0;
            for (let m = 0; m < 3; m++) s += rot[ei * 9 + m * 3 + cc] * feq[blk * 3 + m];
            b[pos[node] * 6 + (blk % 2) * 3 + cc] += s;
          }
        }
      }
    }
    // forward / backward substitution
    for (let j = 0; j < n; j++) {
      const pj = ptr[j] - top[j];
      let s = b[j];
      for (let k = top[j]; k < j; k++) s -= K[pj + k] * b[k];
      b[j] = s / K[pj + j];
    }
    for (let j = n - 1; j >= 0; j--) {
      const pj = ptr[j] - top[j];
      const xj = b[j] / K[pj + j];
      b[j] = xj;
      for (let k = top[j]; k < j; k++) b[k] -= K[pj + k] * xj;
    }
    const uc = new Float64Array(nN * 6);
    for (let i = 0; i < nN; i++) if (pos[i] >= 0) for (let d = 0; d < 6; d++) uc[i * 6 + d] = b[pos[i] * 6 + d];
    u.push(uc);
    // element end forces in local axes
    const fc = new Float64Array(nE * 12);
    for (let ei = 0; ei < nE; ei++) {
      const e = elems[ei];
      for (let blk = 0; blk < 4; blk++) {
        const node = blk < 2 ? e.a : e.b;
        const o = node * 6 + (blk % 2) * 3;
        for (let m = 0; m < 3; m++) ue[blk * 3 + m] = rot[ei * 9 + m * 3] * uc[o] + rot[ei * 9 + m * 3 + 1] * uc[o + 1] + rot[ei * 9 + m * 3 + 2] * uc[o + 2];
      }
      const ke = elemK[ei];
      if (q) equivalentLoad(q[ei], rot, ei, len[ei], feq);
      else feq.fill(0);
      for (let i = 0; i < 12; i++) {
        let s = 0;
        for (let j = 0; j < 12; j++) s += ke[i * 12 + j] * ue[j];
        fc[ei * 12 + i] = s - feq[i];
      }
    }
    forces.push(fc);
  }
  return { ok: true, u, forces, rot, len };
}

/** Consistent nodal loads (local axes) of a uniform line load q given in global axes [N/m]. */
function equivalentLoad(q: Vec3, rot: Float64Array, ei: number, L: number, out: Float64Array): void {
  const o = ei * 9;
  const qx = rot[o] * q[0] + rot[o + 1] * q[1] + rot[o + 2] * q[2];
  const qy = rot[o + 3] * q[0] + rot[o + 4] * q[1] + rot[o + 5] * q[2];
  const qz = rot[o + 6] * q[0] + rot[o + 7] * q[1] + rot[o + 8] * q[2];
  const h = L / 2;
  const m = (L * L) / 12;
  out[0] = qx * h;
  out[1] = qy * h;
  out[2] = qz * h;
  out[3] = 0;
  out[4] = -qz * m;
  out[5] = qy * m;
  out[6] = qx * h;
  out[7] = qy * h;
  out[8] = qz * h;
  out[9] = 0;
  out[10] = qz * m;
  out[11] = -qy * m;
}
