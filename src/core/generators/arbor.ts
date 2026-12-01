import type { Skeleton, Vec3 } from '../types';
import { RNG, makeNoise3 } from '../rng';
import { add, dist, lerp, mix, mul, norm, perp, rotAxis, sub } from '../vec';
import { hopDistances, indexSkeleton } from '../skeleton';

export interface ArborParams {
  height: number;
  spread: number;
  legs: number;
  coreHeight: number;
  levels: number;
  splits: number;
  angle: number;
  lengthRatio: number;
  radius: number;
  taper: number;
  twist: number;
  wander: number;
  lift: number;
  fusion: number;
  roots: number;
  bulge: number;
}

/**
 * "Arbor": legs rise from the ground into a knot, limbs split recursively, wander, and then
 * - unlike a tree - fuse back into other limbs or dive to the ground as extra legs.
 * Those closed loops are what makes the form read as sculpture rather than as a plant.
 */
export function generateArbor(p: ArborParams, seed: number): Skeleton {
  const rng = new RNG(seed);
  const noise = makeNoise3(seed);
  const sk: Skeleton = { nodes: [], edges: [] };
  let nid = 0;
  let eid = 0;
  const node = (pt: Vec3, r: number, support = false): number => {
    sk.nodes.push({ id: nid, p: [pt[0], pt[1], pt[2]], r, tag: 'gen', ...(support ? { support: true } : {}) });
    return nid++;
  };
  const edge = (a: number, b: number) => {
    sk.edges.push({ id: eid++, a, b, tag: 'gen' });
  };
  const H = p.height;
  const R = p.radius;
  const zc = H * p.coreHeight;
  const levels = Math.max(1, Math.round(p.levels));
  const nf = 1.9 / H; // noise frequency: about two undulations over the height

  const core: Vec3 = [rng.range(-1, 1) * 0.05 * H, rng.range(-1, 1) * 0.05 * H, zc];
  const coreId = node(core, R * 1.05);

  // --- legs -------------------------------------------------------------------------------
  const legs = Math.max(1, Math.round(p.legs));
  const phi0 = rng.range(0, Math.PI * 2);
  for (let i = 0; i < legs; i++) {
    let foot: Vec3;
    let ctrl: Vec3;
    if (legs === 1) {
      foot = [core[0] * 0.3 + rng.range(-1, 1) * 0.04 * H, core[1] * 0.3 + rng.range(-1, 1) * 0.04 * H, 0];
      ctrl = [foot[0] + rng.range(-1, 1) * 0.12 * H * p.wander, foot[1] + rng.range(-1, 1) * 0.12 * H * p.wander, zc * 0.5];
    } else {
      const phi = phi0 + (Math.PI * 2 * i) / legs + rng.range(-0.3, 0.3) * ((Math.PI * 2) / legs);
      const rad = p.spread * H * rng.range(0.78, 1.18);
      foot = [Math.cos(phi) * rad, Math.sin(phi) * rad, 0];
      const bow = rng.range(0.5, 1.1);
      ctrl = [foot[0] * bow + core[0] * (1 - bow), foot[1] * bow + core[1] * (1 - bow), zc * rng.range(0.55, 1.0)];
    }
    const rFoot = R * rng.range(0.72, 0.95);
    const nSeg = zc > 1.2 ? 4 : 3;
    let prev = node(foot, rFoot * 1.12, true);
    for (let s = 1; s < nSeg; s++) {
      const t = s / nSeg;
      const a = lerp(foot, ctrl, t);
      const b = lerp(ctrl, core, t);
      const q = lerp(a, b, t);
      const wob = p.wander * 0.05 * H;
      q[0] += noise(q[0] * nf + 3.1, q[1] * nf, q[2] * nf) * wob;
      q[1] += noise(q[0] * nf, q[1] * nf + 9.7, q[2] * nf) * wob;
      const r = mix(rFoot, R, t) * (1 + p.bulge * 0.35 * noise(q[0] * nf * 2 + 40, q[1] * nf * 2, q[2] * nf * 2));
      const id = node(q, r);
      edge(prev, id);
      prev = id;
    }
    edge(prev, coreId);
  }

  // --- limbs ------------------------------------------------------------------------------
  let geo = 0;
  for (let i = 0; i < levels; i++) geo += Math.pow(p.lengthRatio, i);
  const L1 = (H - zc) / (geo * 0.78);
  const tips: { id: number; dir: Vec3; len: number; r: number }[] = [];

  const split = (from: number, d: Vec3, length: number, r: number, level: number) => {
    const whole = Math.floor(p.splits);
    const k = Math.max(1, whole + (rng.chance(p.splits - whole) ? 1 : 0));
    const u = perp(d);
    const az0 = ((p.twist * Math.PI) / 180) * level + rng.range(-0.45, 0.45);
    for (let c = 0; c < k; c++) {
      const axis = rotAxis(u, d, az0 + (c * Math.PI * 2) / k);
      const ang = ((p.angle * Math.PI) / 180) * rng.range(0.7, 1.25) * (k === 1 ? 0.5 : 1);
      grow(from, rotAxis(d, axis, ang), length * rng.range(0.8, 1.2), r, level);
    }
  };

  const grow = (from: number, dir: Vec3, length: number, r0: number, level: number) => {
    const r1 = r0 * p.taper;
    const nSeg = length > 0.9 ? 4 : 3;
    let prev = from;
    let pos = sk.nodes[from].p.slice() as Vec3;
    let d = dir;
    for (let s = 1; s <= nSeg; s++) {
      const nx = noise(pos[0] * nf + 11.3, pos[1] * nf, pos[2] * nf);
      const ny = noise(pos[0] * nf, pos[1] * nf + 27.1, pos[2] * nf);
      const nz = noise(pos[0] * nf, pos[1] * nf, pos[2] * nf + 5.7);
      d = norm([d[0] + p.wander * 0.8 * nx, d[1] + p.wander * 0.8 * ny, d[2] + p.wander * 0.8 * nz + p.lift * 0.24]);
      pos = add(pos, mul(d, length / nSeg));
      const floor = r1 * 1.6 + 0.02 * H;
      if (pos[2] < floor) {
        pos[2] = floor;
        d = norm([d[0], d[1], Math.abs(d[2]) + 0.35]);
      }
      const t = s / nSeg;
      const r = mix(r0, r1, t) * (1 + p.bulge * 0.4 * noise(pos[0] * nf * 2.3 + 71, pos[1] * nf * 2.3, pos[2] * nf * 2.3));
      const id = node(pos, r);
      edge(prev, id);
      prev = id;
    }
    if (level < levels) split(prev, d, length * p.lengthRatio, r1 * 0.94, level + 1);
    else tips.push({ id: prev, dir: d, len: length, r: sk.nodes[prev].r });
  };

  const up: Vec3 = norm([rng.range(-0.25, 0.25), rng.range(-0.25, 0.25), 1]);
  split(coreId, up, L1, R * 0.95, 1);

  // --- fusion: tips grow into neighbouring limbs (closed loops) -------------------------------
  const used = new Set<number>();
  const fused = new Set<number>();
  const order = tips.map((_, i) => i).sort(() => rng.next() - 0.5);
  for (const ti of order) {
    const tip = tips[ti];
    if (!rng.chance(p.fusion)) continue;
    const ix = indexSkeleton(sk);
    const hops = hopDistances(ix, tip.id, 5);
    const tp = sk.nodes[tip.id].p;
    let best = -1;
    let bestD = tip.len * 2.4 + 0.15 * H;
    for (const n of sk.nodes) {
      if (hops.has(n.id) || used.has(n.id) || n.support) continue;
      const dd = dist(n.p, tp);
      // prefer targets ahead of the tip so the bridge continues the limb's gesture
      const ahead = 1 - 0.35 * Math.max(0, norm(sub(n.p, tp))[0] * tip.dir[0] + norm(sub(n.p, tp))[1] * tip.dir[1] + norm(sub(n.p, tp))[2] * tip.dir[2]);
      if (dd * ahead < bestD && dd > tip.r * 2) {
        bestD = dd * ahead;
        best = n.id;
      }
    }
    if (best < 0) continue;
    const target = sk.nodes[best];
    const d = dist(tp, target.p);
    const mid = add(lerp(tp, target.p, 0.5), mul(tip.dir, d * 0.28));
    const rm = Math.min(tip.r, target.r) * 0.95;
    if (d > tip.r * 5) {
      const m = node(mid, rm);
      edge(tip.id, m);
      edge(m, best);
    } else edge(tip.id, best);
    used.add(best);
    fused.add(ti);
  }

  // --- aerial roots: tips dive to the ground and become extra supports ---------------------------
  for (let ti = 0; ti < tips.length; ti++) {
    if (fused.has(ti)) continue;
    const tip = tips[ti];
    if (!rng.chance(p.roots)) continue;
    const tp = sk.nodes[tip.id].p;
    if (tp[2] > 0.8 * H) continue;
    const out = norm([tp[0] - core[0] + tip.dir[0] * 0.5, tp[1] - core[1] + tip.dir[1] * 0.5, 0]);
    const reach = tp[2] * rng.range(0.35, 0.7);
    const foot: Vec3 = [tp[0] + out[0] * reach, tp[1] + out[1] * reach, 0];
    const ctrl: Vec3 = [tp[0] + tip.dir[0] * tp[2] * 0.45 + out[0] * reach * 0.8, tp[1] + tip.dir[1] * tp[2] * 0.45 + out[1] * reach * 0.8, tp[2] * 0.75];
    const nSeg = tp[2] > 1.4 ? 4 : 3;
    let prev = tip.id;
    for (let s = 1; s <= nSeg; s++) {
      const t = s / nSeg;
      const q = lerp(lerp(tp, ctrl, t), lerp(ctrl, foot, t), t);
      const r = Math.max(tip.r, R * 0.3) * mix(1, 1.3, t);
      const id = node(q, r, s === nSeg);
      edge(prev, id);
      prev = id;
    }
  }

  // --- normalise overall height -----------------------------------------------------------------
  let top = 0;
  for (const n of sk.nodes) top = Math.max(top, n.p[2] + n.r);
  const s = top > 1e-6 ? H / top : 1;
  for (const n of sk.nodes) {
    n.p = [n.p[0] * s, n.p[1] * s, n.p[2] * s];
    n.r = Math.max(n.r, 0.012 * H);
  }
  return sk;
}
