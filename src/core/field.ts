import { edgeTable, triTable } from 'three/examples/jsm/objects/MarchingCubes.js';
import type { Mesh, Skeleton } from './types';
import { makeNoise3 } from './rng';
import { type Chain, type SkIndex, skeletonBounds } from './skeleton';

export interface Grid {
  nx: number;
  ny: number;
  nz: number;
  h: number;
  ox: number;
  oy: number;
  oz: number;
  f: Float32Array;
}

export interface FieldOptions {
  /** Cell size in metres. */
  h: number;
  /** Smooth-union length in metres. */
  k: number;
  noiseAmp: number;
  noiseFreq: number;
  seed: number;
}

/**
 * Sample the implicit skin on a regular grid.
 *
 * Every chain (limb) is a sweep of round cones; inside a chain the union is hard, so a limb keeps
 * its section through its joints, and between chains it is an exponential smooth union, which
 * fillets and swells the junctions. Only cells near the skeleton are touched, so cost follows the
 * amount of steel rather than the volume of the bounding box.
 *
 * The ground (z < 0) is cut away. Grid layers straddle z = 0 so the cut lands exactly on the plane.
 */
export function sampleField(sk: Skeleton, chains: Chain[], ix: SkIndex, o: FieldOptions): Grid {
  const { h, k } = o;
  const margin = k * 6.5 + 2 * h;
  const b = skeletonBounds(sk);
  const pad = margin + h * 2;
  const ox = b.min[0] - pad;
  const oy = b.min[1] - pad;
  const oz = -1.5 * h;
  const nx = Math.max(4, Math.ceil((b.max[0] + pad - ox) / h) + 1);
  const ny = Math.max(4, Math.ceil((b.max[1] + pad - oy) / h) + 1);
  const nz = Math.max(4, Math.ceil((b.max[2] + pad - oz) / h) + 1);
  const n = nx * ny * nz;
  const nxy = nx * ny;
  const acc = new Float32Array(n);
  const scratch = new Float32Array(n).fill(Infinity);
  const useNoise = o.noiseAmp > 1e-4;
  const noise = useNoise ? makeNoise3(o.seed + 101) : null;
  const ncache = useNoise ? new Float32Array(n).fill(NaN) : null;
  const touched: number[] = [];
  const ik = 1 / k;
  const amp = Math.min(0.6, o.noiseAmp);

  const piece = (ax: number, ay: number, az: number, ar: number, bx: number, by: number, bz: number, br: number) => {
    const rm = Math.max(ar, br) * (1 + amp) + margin;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - rm - ox) / h));
    const i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx) + rm - ox) / h));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by) - rm - oy) / h));
    const j1 = Math.min(ny - 1, Math.ceil((Math.max(ay, by) + rm - oy) / h));
    const k0 = Math.max(0, Math.floor((Math.min(az, bz) - rm - oz) / h));
    const k1 = Math.min(nz - 1, Math.ceil((Math.max(az, bz) + rm - oz) / h));
    const ex = bx - ax;
    const ey = by - ay;
    const ez = bz - az;
    const l2 = ex * ex + ey * ey + ez * ez;
    const il2 = l2 > 1e-18 ? 1 / l2 : 0;
    for (let kk = k0; kk <= k1; kk++) {
      const pz = oz + kk * h - az;
      for (let jj = j0; jj <= j1; jj++) {
        const py = oy + jj * h - ay;
        let idx = i0 + jj * nx + kk * nxy;
        for (let ii = i0; ii <= i1; ii++, idx++) {
          const px = ox + ii * h - ax;
          let t = (px * ex + py * ey + pz * ez) * il2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const dx = px - ex * t;
          const dy = py - ey * t;
          const dz = pz - ez * t;
          let r = ar + (br - ar) * t;
          const dc = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dc - r * (1 + amp) > margin) continue;
          if (noise) {
            let nv = ncache![idx];
            if (nv !== nv) {
              nv = noise((px + ax) * o.noiseFreq, (py + ay) * o.noiseFreq, (pz + az) * o.noiseFreq);
              ncache![idx] = nv;
            }
            r *= 1 + amp * nv;
          }
          const d = dc - r;
          const cur = scratch[idx];
          if (d < cur) {
            if (cur === Infinity) touched.push(idx);
            scratch[idx] = d;
          }
        }
      }
    }
  };

  for (const ch of chains) {
    const ids = ch.closed ? [...ch.nodes, ch.nodes[0]] : ch.nodes;
    for (let s = 0; s + 1 < ids.length; s++) {
      const a = ix.node.get(ids[s])!;
      const c = ix.node.get(ids[s + 1])!;
      const L = Math.hypot(c.p[0] - a.p[0], c.p[1] - a.p[1], c.p[2] - a.p[2]);
      // cut long diagonal segments so their bounding boxes stay tight
      const parts = Math.max(1, Math.ceil(L / (4 * (Math.max(a.r, c.r) + margin))));
      for (let q = 0; q < parts; q++) {
        const t0 = q / parts;
        const t1 = (q + 1) / parts;
        piece(
          a.p[0] + (c.p[0] - a.p[0]) * t0,
          a.p[1] + (c.p[1] - a.p[1]) * t0,
          a.p[2] + (c.p[2] - a.p[2]) * t0,
          a.r + (c.r - a.r) * t0,
          a.p[0] + (c.p[0] - a.p[0]) * t1,
          a.p[1] + (c.p[1] - a.p[1]) * t1,
          a.p[2] + (c.p[2] - a.p[2]) * t1,
          a.r + (c.r - a.r) * t1,
        );
      }
    }
    for (let q = 0; q < touched.length; q++) {
      const idx = touched[q];
      const d = scratch[idx];
      scratch[idx] = Infinity;
      if (d < margin) acc[idx] += Math.exp(-Math.max(d, -40 * k) * ik);
    }
    touched.length = 0;
  }
  // Isolated joints (no edges) still read as a ball.
  for (const nd of sk.nodes) {
    if (ix.adj.get(nd.id)!.length) continue;
    piece(nd.p[0], nd.p[1], nd.p[2], nd.r, nd.p[0], nd.p[1], nd.p[2] + 1e-6, nd.r);
    for (let q = 0; q < touched.length; q++) {
      const idx = touched[q];
      const d = scratch[idx];
      scratch[idx] = Infinity;
      if (d < margin) acc[idx] += Math.exp(-Math.max(d, -40 * k) * ik);
    }
    touched.length = 0;
  }

  const f = scratch; // reuse the buffer
  let idx = 0;
  for (let kk = 0; kk < nz; kk++) {
    const z = oz + kk * h;
    for (let jj = 0; jj < ny; jj++) {
      for (let ii = 0; ii < nx; ii++, idx++) {
        const a = acc[idx];
        let v = a > 0 ? -k * Math.log(a) : margin;
        if (v > margin) v = margin;
        if (-z > v) v = -z; // ground cut
        // keep the hull of the grid outside so the surface is always closed
        if (ii === 0 || jj === 0 || kk === 0 || ii === nx - 1 || jj === ny - 1 || kk === nz - 1) v = Math.max(v, h);
        f[idx] = v;
      }
    }
  }
  return { nx, ny, nz, h, ox, oy, oz, f };
}

/** Marching cubes with one shared vertex per grid edge -> indexed, closed, outward-oriented mesh. */
export function marchingCubes(g: Grid, iso = 0): Mesh {
  const { nx, ny, nz, f, h, ox, oy, oz } = g;
  const nxy = nx * ny;
  const n = nx * ny * nz;
  const cx = new Int32Array(n).fill(-1);
  const cy = new Int32Array(n).fill(-1);
  const cz = new Int32Array(n).fill(-1);
  const pos: number[] = [];
  const tris: number[] = [];
  const e = new Int32Array(12);

  const vert = (cache: Int32Array, idx: number, i: number, j: number, k: number, axis: number): number => {
    let v = cache[idx];
    if (v >= 0) return v;
    const a = f[idx] - iso;
    const b = f[idx + (axis === 0 ? 1 : axis === 1 ? nx : nxy)] - iso;
    let t = a / (a - b);
    if (!(t > 0.02)) t = 0.02;
    else if (t > 0.98) t = 0.98;
    pos.push(ox + (i + (axis === 0 ? t : 0)) * h, oy + (j + (axis === 1 ? t : 0)) * h, oz + (k + (axis === 2 ? t : 0)) * h);
    v = pos.length / 3 - 1;
    cache[idx] = v;
    return v;
  };

  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      let idx = j * nx + k * nxy;
      for (let i = 0; i < nx - 1; i++, idx++) {
        let ci = 0;
        if (f[idx] < iso) ci |= 1;
        if (f[idx + 1] < iso) ci |= 2;
        if (f[idx + 1 + nx] < iso) ci |= 4;
        if (f[idx + nx] < iso) ci |= 8;
        if (f[idx + nxy] < iso) ci |= 16;
        if (f[idx + 1 + nxy] < iso) ci |= 32;
        if (f[idx + 1 + nx + nxy] < iso) ci |= 64;
        if (f[idx + nx + nxy] < iso) ci |= 128;
        const bits = edgeTable[ci];
        if (bits === 0) continue;
        if (bits & 1) e[0] = vert(cx, idx, i, j, k, 0);
        if (bits & 2) e[1] = vert(cy, idx + 1, i + 1, j, k, 1);
        if (bits & 4) e[2] = vert(cx, idx + nx, i, j + 1, k, 0);
        if (bits & 8) e[3] = vert(cy, idx, i, j, k, 1);
        if (bits & 16) e[4] = vert(cx, idx + nxy, i, j, k + 1, 0);
        if (bits & 32) e[5] = vert(cy, idx + 1 + nxy, i + 1, j, k + 1, 1);
        if (bits & 64) e[6] = vert(cx, idx + nx + nxy, i, j + 1, k + 1, 0);
        if (bits & 128) e[7] = vert(cy, idx + nxy, i, j, k + 1, 1);
        if (bits & 256) e[8] = vert(cz, idx, i, j, k, 2);
        if (bits & 512) e[9] = vert(cz, idx + 1, i + 1, j, k, 2);
        if (bits & 1024) e[10] = vert(cz, idx + 1 + nx, i + 1, j + 1, k, 2);
        if (bits & 2048) e[11] = vert(cz, idx + nx, i, j + 1, k, 2);
        for (let t = ci * 16; triTable[t] !== -1; t += 3) tris.push(e[triTable[t]], e[triTable[t + 1]], e[triTable[t + 2]]);
      }
    }
  }
  const mesh: Mesh = { pos: Float64Array.from(pos), tri: Uint32Array.from(tris) };
  // orient outward
  let vol = 0;
  const P = mesh.pos;
  const T = mesh.tri;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3;
    const b = T[t + 1] * 3;
    const c = T[t + 2] * 3;
    vol +=
      P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) -
      P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) +
      P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  if (vol < 0) for (let t = 0; t < T.length; t += 3) {
    const x = T[t + 1];
    T[t + 1] = T[t + 2];
    T[t + 2] = x;
  }
  return mesh;
}
