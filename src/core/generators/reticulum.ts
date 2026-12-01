import type { Skeleton, Vec3 } from '../types';
import { RNG } from '../rng';
import { cross, dist, norm, sub } from '../vec';

export interface ReticulumParams {
  envelope: number;
  height: number;
  width: number;
  depth: number;
  cells: number;
  beta: number;
  radius: number;
  gradient: number;
  waist: number;
  bow: number;
  feet: number;
}

export const ENVELOPES = ['Ovoid', 'Column', 'Arch', 'Ring', 'Wave', 'Cloud'];

type Inside = (u: number, v: number, t: number) => boolean;

function envelopeFn(kind: number, rng: RNG): Inside {
  switch (Math.round(kind)) {
    case 1: // column with a waist
      return (u, v, t) => {
        const s = 0.55 + 0.45 * (2 * t - 1) * (2 * t - 1);
        return t > 0.08 && u * u + v * v <= s * s;
      };
    case 2: // arch spanning in x
      return (u, v, t) => {
        const rho = Math.hypot(u, t * 1.05);
        const q = (rho - 0.78) / 0.24;
        return q * q + v * v <= 1;
      };
    case 3: // upright ring
      return (u, v, t) => {
        const rho = Math.hypot(u, (t - 0.5) * 2);
        const q = (rho - 0.72) / 0.28;
        return q * q + v * v <= 1;
      };
    case 4: // undulating wall
      return (u, v, t) => {
        const c = 0.55 * Math.sin(Math.PI * u * 1.15);
        const top = 0.6 + 0.4 * Math.cos(Math.PI * u * 1.4 + 0.8);
        return Math.abs(v - c) <= 0.42 && t >= 0.06 && t <= top;
      };
    case 5: {
      // cloud: union of a few seeded balls
      const balls: number[][] = [];
      const n = 4;
      for (let i = 0; i < n; i++) balls.push([rng.range(-0.5, 0.5), rng.range(-0.5, 0.5), rng.range(0.3, 0.72), rng.range(0.3, 0.5)]);
      return (u, v, t) => {
        if (t < 0.08) return false;
        for (const b of balls) {
          const dx = u - b[0];
          const dy = v - b[1];
          const dz = (t - b[2]) * 2;
          if (dx * dx + dy * dy + dz * dz <= (b[3] * 2) * (b[3] * 2) * 0.55) return true;
        }
        return false;
      };
    }
    default: // ovoid
      return (u, v, t) => {
        const w = (t - 0.52) / 0.48;
        return t > 0.07 && u * u + v * v + w * w <= 1;
      };
  }
}

/**
 * "Reticulum": joints scattered through an envelope and wired up with a beta-skeleton
 * (beta = 1 Gabriel graph ... beta = 2 relative-neighbourhood graph). The result is a porous,
 * bone-like network full of holes - every joint a multi-way branch.
 */
export function generateReticulum(p: ReticulumParams, seed: number): Skeleton {
  const rng = new RNG(seed);
  const inside = envelopeFn(p.envelope, rng);
  const W = p.width;
  const D = p.depth;
  const H = p.height;
  const target = Math.max(4, Math.round(p.cells));

  // Poisson-disc style scattering by dart throwing with a shrinking exclusion radius.
  let hits = 0;
  const probes = 4000;
  for (let i = 0; i < probes; i++) if (inside(rng.range(-1, 1), rng.range(-1, 1), rng.next())) hits++;
  const vol = (W * D * H * Math.max(hits, 1)) / probes;
  let spacing = 0.92 * Math.cbrt(vol / target) * 1.25;
  const pts: Vec3[] = [];
  for (let round = 0; round < 40 && pts.length < target; round++) {
    for (let a = 0; a < target * 40 && pts.length < target; a++) {
      const u = rng.range(-1, 1);
      const v = rng.range(-1, 1);
      const t = rng.next();
      if (!inside(u, v, t)) continue;
      const q: Vec3 = [(u * W) / 2, (v * D) / 2, t * H];
      let ok = true;
      for (const o of pts)
        if (dist(o, q) < spacing) {
          ok = false;
          break;
        }
      if (ok) pts.push(q);
    }
    spacing *= 0.9;
  }

  const sk: Skeleton = { nodes: [], edges: [] };
  const rAt = (z: number) => p.radius * (1 + p.gradient * 1.2 * (1 - z / H)) * rng.jitter(0.15);
  pts.forEach((q, i) => sk.nodes.push({ id: i, p: q, r: rAt(q[2]), tag: 'gen' }));
  let nid = pts.length;
  let eid = 0;

  // beta-skeleton (lune based)
  const n = pts.length;
  const beta = Math.min(2, Math.max(1, p.beta));
  const pairs: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = pts[i];
      const b = pts[j];
      const d = dist(a, b);
      const R = (beta * d) / 2;
      const c1: Vec3 = [a[0] + (b[0] - a[0]) * (beta / 2), a[1] + (b[1] - a[1]) * (beta / 2), a[2] + (b[2] - a[2]) * (beta / 2)];
      const c2: Vec3 = [b[0] + (a[0] - b[0]) * (beta / 2), b[1] + (a[1] - b[1]) * (beta / 2), b[2] + (a[2] - b[2]) * (beta / 2)];
      let empty = true;
      for (let k = 0; k < n && empty; k++) {
        if (k === i || k === j) continue;
        if (dist(pts[k], c1) < R * 0.999 && dist(pts[k], c2) < R * 0.999) empty = false;
      }
      if (empty) pairs.push([i, j]);
    }
  }

  const addStrut = (ia: number, ib: number) => {
    const a = sk.nodes[ia];
    const b = sk.nodes[ib];
    const L = dist(a.p, b.p);
    if (p.bow < 0.02 && p.waist < 0.02) {
      sk.edges.push({ id: eid++, a: a.id, b: b.id, tag: 'gen' });
      return;
    }
    const axis = norm(sub(b.p, a.p));
    const side = norm(cross(axis, rng.unit()));
    const off = p.bow * 0.22 * L * rng.range(0.4, 1);
    const mid: Vec3 = [
      (a.p[0] + b.p[0]) / 2 + side[0] * off,
      (a.p[1] + b.p[1]) / 2 + side[1] * off,
      Math.max((a.p[2] + b.p[2]) / 2 + side[2] * off, 0.05 * H),
    ];
    const rm = ((a.r + b.r) / 2) * (1 - 0.5 * p.waist);
    sk.nodes.push({ id: nid, p: mid, r: rm, tag: 'gen' });
    sk.edges.push({ id: eid++, a: a.id, b: nid, tag: 'gen' });
    sk.edges.push({ id: eid++, a: nid, b: b.id, tag: 'gen' });
    nid++;
  };
  for (const [i, j] of pairs) addStrut(i, j);

  // feet: lowest, well separated joints get a leg to the ground
  const byZ = pts.map((q, i) => i).sort((a, b) => pts[a][2] - pts[b][2]);
  const feet: number[] = [];
  const minSep = Math.min(W, D) * 0.28;
  for (const i of byZ) {
    if (feet.length >= Math.round(p.feet)) break;
    let ok = true;
    for (const f of feet) if (Math.hypot(pts[i][0] - pts[f][0], pts[i][1] - pts[f][1]) < minSep) ok = false;
    if (ok) feet.push(i);
  }
  for (const i of feet) {
    const q = pts[i];
    const out = norm([q[0], q[1], 0]);
    const reach = q[2] * 0.25;
    const foot: Vec3 = [q[0] + out[0] * reach, q[1] + out[1] * reach, 0];
    const r = sk.nodes[i].r;
    if (q[2] > r * 6) {
      const mid: Vec3 = [q[0] + out[0] * reach * 0.8, q[1] + out[1] * reach * 0.8, q[2] * 0.45];
      sk.nodes.push({ id: nid, p: mid, r: r * 0.95, tag: 'gen' });
      sk.edges.push({ id: eid++, a: i, b: nid, tag: 'gen' });
      sk.nodes.push({ id: nid + 1, p: foot, r: r * 1.15, tag: 'gen', support: true });
      sk.edges.push({ id: eid++, a: nid, b: nid + 1, tag: 'gen' });
      nid += 2;
    } else {
      sk.nodes.push({ id: nid, p: foot, r: r * 1.15, tag: 'gen', support: true });
      sk.edges.push({ id: eid++, a: i, b: nid, tag: 'gen' });
      nid++;
    }
  }
  return sk;
}
