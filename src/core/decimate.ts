import type { Mesh } from './types';

export interface DecimateOptions {
  /** Stop when this many triangles remain. */
  target: number;
  /** 0 = pure shape fidelity (long facets along limbs), 1 = evenly sized facets. */
  regularity?: number;
  /** Smallest interior angle between neighbouring plates that may be created (weld torch access). */
  minInteriorDeg?: number;
  /** Vertices with z below lockTol are snapped to lockZ and stay on that plane (flat base). */
  lockZ?: number | null;
  lockTol?: number;
  /** Longest plate edge allowed, metres. */
  maxEdge?: number;
  /** Characteristic model size (bounding-box diagonal), used to scale the penalties. */
  scale: number;
}

/**
 * Quadric-error edge collapse (Garland & Heckbert) with fabrication-aware guards:
 *  - link condition, so the result stays a watertight 2-manifold whatever the genus;
 *  - no flipped facets and no knife-sharp interior angles (a welder has to reach the seam);
 *  - sliver, edge-length and regularity penalties so plates stay cuttable;
 *  - a locked ground plane so feet stay flat.
 */
export function decimate(mesh: Mesh, opt: DecimateOptions): Mesh {
  const nV = mesh.pos.length / 3;
  const nF = mesh.tri.length / 3;
  const P = Float64Array.from(mesh.pos);
  const F = Int32Array.from(mesh.tri);
  const fAlive = new Uint8Array(nF).fill(1);
  const vAlive = new Uint8Array(nV).fill(1);
  const ver = new Int32Array(nV);
  const base = new Uint8Array(nV);
  const vf: number[][] = new Array(nV);
  for (let v = 0; v < nV; v++) vf[v] = [];
  for (let f = 0; f < nF; f++) {
    vf[F[f * 3]].push(f);
    vf[F[f * 3 + 1]].push(f);
    vf[F[f * 3 + 2]].push(f);
  }
  const scale = opt.scale;
  const lockZ = opt.lockZ ?? null;
  if (lockZ !== null) {
    const tol = opt.lockTol ?? 1e-9;
    for (let v = 0; v < nV; v++)
      if (P[v * 3 + 2] < lockZ + tol) {
        base[v] = 1;
        P[v * 3 + 2] = lockZ;
      }
  }
  const lz = lockZ ?? 0;

  // --- quadrics -------------------------------------------------------------------------------
  const Q = new Float64Array(nV * 10);
  for (let f = 0; f < nF; f++) {
    const a = F[f * 3] * 3;
    const b = F[f * 3 + 1] * 3;
    const c = F[f * 3 + 2] * 3;
    const ux = P[b] - P[a];
    const uy = P[b + 1] - P[a + 1];
    const uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a];
    const vy = P[c + 1] - P[a + 1];
    const vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-20) continue;
    nx /= l;
    ny /= l;
    nz /= l;
    const d = -(nx * P[a] + ny * P[a + 1] + nz * P[a + 2]);
    const w = l * 0.5;
    for (let k = 0; k < 3; k++) {
      const q = F[f * 3 + k] * 10;
      Q[q] += w * nx * nx;
      Q[q + 1] += w * nx * ny;
      Q[q + 2] += w * nx * nz;
      Q[q + 3] += w * nx * d;
      Q[q + 4] += w * ny * ny;
      Q[q + 5] += w * ny * nz;
      Q[q + 6] += w * ny * d;
      Q[q + 7] += w * nz * nz;
      Q[q + 8] += w * nz * d;
      Q[q + 9] += w * d * d;
    }
  }

  const reg = (opt.regularity ?? 0.3) ** 2 * 6e-5 * scale * scale;
  const tiny = 1e-11 * scale ** 4;
  const maxEdge2 = (opt.maxEdge ?? Infinity) ** 2;
  const cosLim = -Math.cos(((opt.minInteriorDeg ?? 28) * Math.PI) / 180);

  // --- scratch -----------------------------------------------------------------------------------
  const mark = new Int32Array(nV);
  const mark2 = new Int32Array(nV);
  const seenIdx = new Int32Array(nV);
  let stamp = 0;
  const out = new Float64Array(3);
  let fanN = new Float64Array(64 * 3);
  let fanU = new Int32Array(64);
  let fanV = new Int32Array(64);
  let fanCount = 0;
  let q0 = 0, q1 = 0, q2 = 0, q3 = 0, q4 = 0, q5 = 0, q6 = 0, q7 = 0, q8 = 0, q9 = 0;

  const hasVert = (f: number, v: number) => F[f * 3] === v || F[f * 3 + 1] === v || F[f * 3 + 2] === v;

  /** Check the fan of faces around i and j with the merged vertex at (x,y,z). Returns cost or -1. */
  const tryPos = (i: number, j: number, x: number, y: number, z: number, full: boolean): number => {
    let maxLen2 = 0;
    let minQ = 1;
    fanCount = 0;
    for (let side = 0; side < 2; side++) {
      const me = side === 0 ? i : j;
      const other = side === 0 ? j : i;
      const list = vf[me];
      for (let t = 0; t < list.length; t++) {
        const f = list[t];
        if (hasVert(f, other)) continue;
        let a = F[f * 3];
        let b = F[f * 3 + 1];
        let c = F[f * 3 + 2];
        // rotate so that `me` is first
        if (b === me) {
          const tmp = a;
          a = b;
          b = c;
          c = tmp;
        } else if (c === me) {
          const tmp = a;
          a = c;
          c = b;
          b = tmp;
        }
        const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
        const bx = P[b * 3], by = P[b * 3 + 1], bz = P[b * 3 + 2];
        const cx = P[c * 3], cy = P[c * 3 + 1], cz = P[c * 3 + 2];
        // old normal
        const ox = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
        const oy = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        const oz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        // new normal
        const e1x = bx - x, e1y = by - y, e1z = bz - z;
        const e2x = cx - x, e2y = cy - y, e2z = cz - z;
        const nx = e1y * e2z - e1z * e2y;
        const ny = e1z * e2x - e1x * e2z;
        const nz = e1x * e2y - e1y * e2x;
        const l0 = Math.hypot(ox, oy, oz);
        const l1 = Math.hypot(nx, ny, nz);
        if (l1 < 1e-12 * scale * scale) return -1;
        if (l0 > 1e-12 * scale * scale && ox * nx + oy * ny + oz * nz < 0.25 * l0 * l1) return -1;
        const la = e1x * e1x + e1y * e1y + e1z * e1z;
        const lb = e2x * e2x + e2y * e2y + e2z * e2z;
        const lc = (cx - bx) * (cx - bx) + (cy - by) * (cy - by) + (cz - bz) * (cz - bz);
        if (la > maxLen2) maxLen2 = la;
        if (lb > maxLen2) maxLen2 = lb;
        const qual = (3.4641016 * l1) / (la + lb + lc);
        if (qual < minQ) minQ = qual;
        if (full) {
          if (fanCount >= fanU.length) {
            const nn = new Float64Array(fanN.length * 2);
            nn.set(fanN);
            fanN = nn;
            const nu = new Int32Array(fanU.length * 2);
            nu.set(fanU);
            fanU = nu;
            const nv = new Int32Array(fanV.length * 2);
            nv.set(fanV);
            fanV = nv;
          }
          fanN[fanCount * 3] = nx / l1;
          fanN[fanCount * 3 + 1] = ny / l1;
          fanN[fanCount * 3 + 2] = nz / l1;
          fanU[fanCount] = b;
          fanV[fanCount] = c;
          fanCount++;
        }
      }
    }
    if (maxLen2 > maxEdge2) return -1;
    let cost = q0 * x * x + 2 * q1 * x * y + 2 * q2 * x * z + 2 * q3 * x + q4 * y * y + 2 * q5 * y * z + 2 * q6 * y + q7 * z * z + 2 * q8 * z + q9;
    if (cost < 0) cost = 0;
    const sliver = minQ < 0.14 ? (0.14 / Math.max(minQ, 1e-4) - 1) * 2 : 0;
    cost = cost * (1 + sliver) + sliver * tiny * 50 + reg * maxLen2 + tiny;

    if (full) {
      // interior angles between the new plates, and between them and the plates just outside
      stamp++;
      let newMin = 1;
      for (let t = 0; t < fanCount; t++) {
        for (let s = 0; s < 2; s++) {
          const w = s === 0 ? fanU[t] : fanV[t];
          if (mark2[w] === stamp) {
            const o = seenIdx[w];
            const d = fanN[t * 3] * fanN[o * 3] + fanN[t * 3 + 1] * fanN[o * 3 + 1] + fanN[t * 3 + 2] * fanN[o * 3 + 2];
            if (d < newMin) newMin = d;
          } else {
            mark2[w] = stamp;
            seenIdx[w] = t;
          }
        }
        const u = fanU[t];
        const v = fanV[t];
        const lu = vf[u];
        for (let s = 0; s < lu.length; s++) {
          const g = lu[s];
          if (!hasVert(g, v) || hasVert(g, i) || hasVert(g, j)) continue;
          const a = F[g * 3] * 3, b = F[g * 3 + 1] * 3, c = F[g * 3 + 2] * 3;
          const gx = (P[b + 1] - P[a + 1]) * (P[c + 2] - P[a + 2]) - (P[b + 2] - P[a + 2]) * (P[c + 1] - P[a + 1]);
          const gy = (P[b + 2] - P[a + 2]) * (P[c] - P[a]) - (P[b] - P[a]) * (P[c + 2] - P[a + 2]);
          const gz = (P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[c] - P[a]);
          const gl = Math.hypot(gx, gy, gz);
          if (gl < 1e-20) continue;
          const d = (fanN[t * 3] * gx + fanN[t * 3 + 1] * gy + fanN[t * 3 + 2] * gz) / gl;
          if (d < newMin) newMin = d;
        }
      }
      if (newMin < cosLim) return -1;
    }
    out[0] = x;
    out[1] = y;
    out[2] = z;
    return cost;
  };

  /** Cost of collapsing edge (i,j); the merged position is left in `out`. -1 if not allowed. */
  const evaluate = (i: number, j: number, full: boolean): number => {
    const fi = vf[i];
    const fj = vf[j];
    // link condition: exactly two common neighbours, each keeping valence >= 3 afterwards
    stamp++;
    for (let t = 0; t < fi.length; t++) {
      const f = fi[t] * 3;
      mark[F[f]] = stamp;
      mark[F[f + 1]] = stamp;
      mark[F[f + 2]] = stamp;
    }
    let common = 0;
    let shared = 0;
    for (let t = 0; t < fj.length; t++) {
      const f = fj[t] * 3;
      let hasI = false;
      for (let k = 0; k < 3; k++) {
        const v = F[f + k];
        if (v === i) hasI = true;
        else if (v !== j && mark[v] === stamp && mark2[v] !== stamp) {
          mark2[v] = stamp;
          common++;
          if (vf[v].length < 4) return -1;
        }
      }
      if (hasI) shared++;
    }
    if (common !== 2 || shared !== 2) return -1;
    if (fi.length + fj.length - 4 < 3) return -1;

    const a = i * 10;
    const b = j * 10;
    q0 = Q[a] + Q[b];
    q1 = Q[a + 1] + Q[b + 1];
    q2 = Q[a + 2] + Q[b + 2];
    q3 = Q[a + 3] + Q[b + 3];
    q4 = Q[a + 4] + Q[b + 4];
    q5 = Q[a + 5] + Q[b + 5];
    q6 = Q[a + 6] + Q[b + 6];
    q7 = Q[a + 7] + Q[b + 7];
    q8 = Q[a + 8] + Q[b + 8];
    q9 = Q[a + 9] + Q[b + 9];
    const ix = P[i * 3], iy = P[i * 3 + 1], iz = P[i * 3 + 2];
    const jx = P[j * 3], jy = P[j * 3 + 1], jz = P[j * 3 + 2];
    const mx = (ix + jx) / 2;
    const my = (iy + jy) / 2;
    const mz = (iz + jz) / 2;
    const el2 = (ix - jx) ** 2 + (iy - jy) ** 2 + (iz - jz) ** 2;
    const isBase = base[i] === 1 || base[j] === 1;
    // optimum of the quadric, pulled faintly towards the midpoint so flat regions stay well posed
    const eps = 1e-3 * (q0 + q4 + q7) + 1e-30;
    let x = mx, y = my, z = mz;
    if (isBase) {
      const a00 = q0 + eps, a01 = q1, a11 = q4 + eps;
      const r0 = -q3 - q2 * lz + eps * mx;
      const r1 = -q6 - q5 * lz + eps * my;
      const det = a00 * a11 - a01 * a01;
      if (Math.abs(det) > 1e-30) {
        x = (r0 * a11 - r1 * a01) / det;
        y = (a00 * r1 - a01 * r0) / det;
      }
      z = lz;
    } else {
      const a00 = q0 + eps, a01 = q1, a02 = q2, a11 = q4 + eps, a12 = q5, a22 = q7 + eps;
      const r0 = -q3 + eps * mx;
      const r1 = -q6 + eps * my;
      const r2 = -q8 + eps * mz;
      const c00 = a11 * a22 - a12 * a12;
      const c01 = a02 * a12 - a01 * a22;
      const c02 = a01 * a12 - a02 * a11;
      const det = a00 * c00 + a01 * c01 + a02 * c02;
      if (Math.abs(det) > 1e-30) {
        const c11 = a00 * a22 - a02 * a02;
        const c12 = a01 * a02 - a00 * a12;
        const c22 = a00 * a11 - a01 * a01;
        x = (c00 * r0 + c01 * r1 + c02 * r2) / det;
        y = (c01 * r0 + c11 * r1 + c12 * r2) / det;
        z = (c02 * r0 + c12 * r1 + c22 * r2) / det;
      }
    }
    if ((x - mx) ** 2 + (y - my) ** 2 + (z - mz) ** 2 > 9 * el2 + 1e-12 * scale * scale) {
      x = mx;
      y = my;
      z = mz;
      if (isBase) z = lz;
    }
    let cost = tryPos(i, j, x, y, z, full);
    if (cost >= 0) return cost;
    // fall back to the end points (subset placement is the most forgiving)
    let best = -1;
    let bx = 0, by = 0, bz = 0;
    if (!isBase || base[i] === 1) {
      const c = tryPos(i, j, ix, iy, iz, full);
      if (c >= 0) {
        best = c;
        bx = ix;
        by = iy;
        bz = iz;
      }
    }
    if (!isBase || base[j] === 1) {
      const c = tryPos(i, j, jx, jy, jz, full);
      if (c >= 0 && (best < 0 || c < best)) {
        best = c;
        bx = jx;
        by = jy;
        bz = jz;
      }
    }
    if (best < 0) return -1;
    out[0] = bx;
    out[1] = by;
    out[2] = bz;
    cost = best;
    return cost;
  };

  // --- heap --------------------------------------------------------------------------------------
  let cap = 1 << 16;
  let hCost = new Float64Array(cap);
  let hI = new Int32Array(cap);
  let hJ = new Int32Array(cap);
  let hVi = new Int32Array(cap);
  let hVj = new Int32Array(cap);
  let hn = 0;
  const push = (cost: number, i: number, j: number) => {
    if (hn >= cap) {
      cap *= 2;
      const a = new Float64Array(cap);
      a.set(hCost);
      hCost = a;
      const g = (o: Int32Array) => {
        const r = new Int32Array(cap);
        r.set(o);
        return r;
      };
      hI = g(hI);
      hJ = g(hJ);
      hVi = g(hVi);
      hVj = g(hVj);
    }
    let k = hn++;
    const vi = ver[i];
    const vj = ver[j];
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (hCost[p] <= cost) break;
      hCost[k] = hCost[p];
      hI[k] = hI[p];
      hJ[k] = hJ[p];
      hVi[k] = hVi[p];
      hVj[k] = hVj[p];
      k = p;
    }
    hCost[k] = cost;
    hI[k] = i;
    hJ[k] = j;
    hVi[k] = vi;
    hVj[k] = vj;
  };
  let pc = 0, pi = 0, pj = 0, pvi = 0, pvj = 0;
  const pop = () => {
    pc = hCost[0];
    pi = hI[0];
    pj = hJ[0];
    pvi = hVi[0];
    pvj = hVj[0];
    hn--;
    if (hn > 0) {
      const cost = hCost[hn];
      const i = hI[hn], j = hJ[hn], vi = hVi[hn], vj = hVj[hn];
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= hn) break;
        if (c + 1 < hn && hCost[c + 1] < hCost[c]) c++;
        if (hCost[c] >= cost) break;
        hCost[k] = hCost[c];
        hI[k] = hI[c];
        hJ[k] = hJ[c];
        hVi[k] = hVi[c];
        hVj[k] = hVj[c];
        k = c;
      }
      hCost[k] = cost;
      hI[k] = i;
      hJ[k] = j;
      hVi[k] = vi;
      hVj[k] = vj;
    }
  };

  let faces = nF;
  const target = Math.max(4, opt.target);

  const pushAround = (i: number) => {
    const list = vf[i];
    // collect the neighbours first: evaluate() reuses the mark arrays
    const nb: number[] = [];
    for (let t = 0; t < list.length; t++) {
      const f = list[t] * 3;
      for (let k = 0; k < 3; k++) {
        const v = F[f + k];
        if (v !== i && nb.indexOf(v) < 0) nb.push(v);
      }
    }
    for (const v of nb) {
      const c = evaluate(i, v, false);
      if (c >= 0) push(c, i, v);
    }
  };

  for (let pass = 0; pass < 8 && faces > target; pass++) {
    hn = 0;
    for (let f = 0; f < nF; f++) {
      if (!fAlive[f]) continue;
      for (let k = 0; k < 3; k++) {
        const a = F[f * 3 + k];
        const b = F[f * 3 + ((k + 1) % 3)];
        if (a < b) {
          const c = evaluate(a, b, false);
          if (c >= 0) push(c, a, b);
        }
      }
    }
    let done = 0;
    while (hn > 0 && faces > target) {
      pop();
      const i = pi;
      const j = pj;
      if (!vAlive[i] || !vAlive[j] || ver[i] !== pvi || ver[j] !== pvj) continue;
      const cost = evaluate(i, j, true);
      if (cost < 0) continue;
      if (cost > pc * 1.25 + tiny) {
        push(cost, i, j);
        continue;
      }
      const x = out[0], y = out[1], z = out[2];
      // collapse j into i
      const fj = vf[j];
      for (let t = 0; t < fj.length; t++) {
        const f = fj[t];
        if (hasVert(f, i)) {
          fAlive[f] = 0;
          faces--;
          for (let k = 0; k < 3; k++) {
            const v = F[f * 3 + k];
            if (v !== j) {
              const l = vf[v];
              const at = l.indexOf(f);
              if (at >= 0) {
                l[at] = l[l.length - 1];
                l.pop();
              }
            }
          }
        } else {
          for (let k = 0; k < 3; k++) if (F[f * 3 + k] === j) F[f * 3 + k] = i;
          vf[i].push(f);
        }
      }
      vf[j] = [];
      vAlive[j] = 0;
      P[i * 3] = x;
      P[i * 3 + 1] = y;
      P[i * 3 + 2] = z;
      const a = i * 10;
      const b = j * 10;
      for (let k = 0; k < 10; k++) Q[a + k] += Q[b + k];
      if (base[j]) base[i] = 1;
      ver[i]++;
      done++;
      pushAround(i);
    }
    if (!done) break;
  }

  // --- compact -----------------------------------------------------------------------------------
  const remap = new Int32Array(nV).fill(-1);
  const pos: number[] = [];
  const tri: number[] = [];
  for (let f = 0; f < nF; f++) {
    if (!fAlive[f]) continue;
    for (let k = 0; k < 3; k++) {
      const v = F[f * 3 + k];
      if (remap[v] < 0) {
        remap[v] = pos.length / 3;
        pos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
      }
      tri.push(remap[v]);
    }
  }
  return { pos: Float64Array.from(pos), tri: Uint32Array.from(tri) };
}
