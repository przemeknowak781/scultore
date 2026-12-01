import type { LoadParams, MaterialParams, Skeleton, Vec3 } from '../types';
import { cloneSkeleton, hopDistances, indexSkeleton, nextEdgeId, nextNodeId, skeletonBounds } from '../skeleton';
import { segParam } from '../vec';
import { type Analysis, analyse } from './analyse';

export interface SizeOptions {
  /** Target utilisation (0..1). */
  target: number;
  rMin: number;
  rMax: number;
  iterations?: number;
  /** Serviceability: keep the largest displacement below height / driftRatio (default 150). */
  driftRatio?: number;
}

export interface SizeResult {
  skeleton: Skeleton;
  before: Analysis;
  after: Analysis;
  history: { util: number; weight: number }[];
  /** True if the drift limit, not the stress target, decided the final sizes. */
  driftGoverned?: boolean;
}

/**
 * Fully-stressed sizing: every joint's radius is scaled until the steel around it works at the
 * target utilisation - the way a tree lays down wood where it is stressed (Mattheck's axiom of
 * uniform stress). Thick where it carries, slender where it only reaches.
 */
export function autoSize(sk: Skeleton, material: MaterialParams, loads: LoadParams, o: SizeOptions): SizeResult {
  const cur = cloneSkeleton(sk);
  const before = analyse(cur, material, loads);
  const history: { util: number; weight: number }[] = [];
  if (!before.ok) return { skeleton: cur, before, after: before, history };
  let a = before;
  const iterations = o.iterations ?? 14;
  for (let it = 0; it < iterations; it++) {
    history.push({ util: a.maxUtil, weight: a.weight });
    const ix = indexSkeleton(cur);
    let change = 0;
    const next = new Map<number, number>();
    for (const n of cur.nodes) {
      const u = a.nodeUtil.get(n.id);
      if (u === undefined) continue;
      let f = Math.sqrt(Math.max(u, 1e-4) / o.target);
      f = Math.min(1.35, Math.max(0.72, f));
      next.set(n.id, Math.min(o.rMax, Math.max(o.rMin, n.r * f)));
    }
    // smooth along the limbs so sections flow instead of stepping
    for (const n of cur.nodes) {
      const r = next.get(n.id);
      if (r === undefined) continue;
      const nb = ix.adj.get(n.id)!;
      let s = 0;
      let c = 0;
      for (const b of nb) {
        const rb = next.get(b.other);
        if (rb !== undefined) {
          s += rb;
          c++;
        }
      }
      const sm = c ? r * 0.7 + (s / c) * 0.3 : r;
      const nr = Math.min(o.rMax, Math.max(o.rMin, n.support ? Math.max(sm, r) : sm));
      change = Math.max(change, Math.abs(nr / n.r - 1));
      n.r = nr;
    }
    a = analyse(cur, material, loads);
    if (!a.ok) break;
    if (change < 0.02) break;
  }
  // stiffness governs slender forms: thicken uniformly until the drift limit is met (EI ~ r^3)
  const H = Math.max(skeletonBounds(cur).max[2], 1e-3);
  const limit = H / (o.driftRatio ?? 150);
  let driftGoverned = false;
  for (let it = 0; it < 6 && a.ok && a.maxDisp > limit * 1.02; it++) {
    driftGoverned = true;
    history.push({ util: a.maxUtil, weight: a.weight });
    const f = Math.min(1.5, Math.cbrt(a.maxDisp / limit) * 1.03);
    for (const n of cur.nodes) n.r = Math.min(o.rMax, n.r * f);
    a = analyse(cur, material, loads);
  }
  history.push({ util: a.maxUtil, weight: a.weight });
  return { skeleton: cur, before, after: a, history, driftGoverned };
}

export interface BraceOptions {
  /** How many struts to add at most. */
  count: number;
  /** Strut radius in metres. */
  radius: number;
  /** Allow props down to the ground (adds feet). */
  ground: boolean;
  /** Stop once utilisation and drift are below these. */
  utilLimit?: number;
  /** Deflection limit as height / n. */
  driftRatio?: number;
}

export interface BraceResult {
  skeleton: Skeleton;
  before: Analysis;
  after: Analysis;
  added: { from: number; to: number; ground: boolean; gain: number }[];
}

interface Candidate {
  a: number;
  b: number; // node id, or -1 for a ground prop
  foot?: Vec3;
  strain: number;
  len: number;
}

/**
 * Analysis-driven bracing. The governing displacement field is scanned for pairs of joints that
 * move the most relative to each other along the line between them - a strut there would be
 * strained hardest, so it is where steel does the most good. The best candidates are then tried
 * for real (full re-analysis) and the one that lowers stress and drift the most is kept.
 */
export function autoBrace(sk: Skeleton, material: MaterialParams, loads: LoadParams, o: BraceOptions): BraceResult {
  let cur = cloneSkeleton(sk);
  const before = analyse(cur, material, loads, { keepRaw: true });
  const added: BraceResult['added'] = [];
  if (!before.ok) return { skeleton: cur, before, after: before, added };
  const bb = skeletonBounds(cur);
  const H = Math.max(bb.max[2], 1e-3);
  const driftLimit = H / (o.driftRatio ?? 150);
  const utilLimit = o.utilLimit ?? 0;
  const objective = (a: Analysis) => a.maxUtil + 0.6 * (a.maxDisp / driftLimit);
  let a = before;

  for (let round = 0; round < o.count; round++) {
    if (a.maxUtil <= utilLimit && a.maxDisp <= driftLimit && utilLimit > 0) break;
    const raw = a.raw!;
    const ix = indexSkeleton(cur);
    const U = new Map<number, Vec3>();
    raw.nodeIds.forEach((id, i) => U.set(id, [raw.uSls[i * 6], raw.uSls[i * 6 + 1], raw.uSls[i * 6 + 2]]));
    const rMean = cur.nodes.reduce((s, n) => s + n.r, 0) / cur.nodes.length;
    const minL = 3 * rMean;
    const maxL = 0.6 * H;
    const cands: Candidate[] = [];
    const ids = raw.nodeIds;
    for (let i = 0; i < ids.length; i++) {
      const ni = ix.node.get(ids[i])!;
      const ui = U.get(ni.id)!;
      const near = hopDistances(ix, ni.id, 3);
      for (let j = i + 1; j < ids.length; j++) {
        const nj = ix.node.get(ids[j])!;
        if (near.has(nj.id) || (ni.support && nj.support)) continue;
        const dx = nj.p[0] - ni.p[0], dy = nj.p[1] - ni.p[1], dz = nj.p[2] - ni.p[2];
        const L = Math.hypot(dx, dy, dz);
        if (L < minL || L > maxL) continue;
        const uj = U.get(nj.id)!;
        const strain = Math.abs((uj[0] - ui[0]) * dx + (uj[1] - ui[1]) * dy + (uj[2] - ui[2]) * dz) / (L * L);
        cands.push({ a: ni.id, b: nj.id, strain, len: L });
      }
      if (o.ground && !ni.support && ni.p[2] > 0.2 * H && ni.p[2] < 0.75 * H) {
        const rad = Math.hypot(ni.p[0], ni.p[1]) || 1;
        const reach = ni.p[2] * 0.5;
        const foot: Vec3 = [ni.p[0] + (ni.p[0] / rad) * reach, ni.p[1] + (ni.p[1] / rad) * reach, 0];
        const dx = foot[0] - ni.p[0], dy = foot[1] - ni.p[1], dz = foot[2] - ni.p[2];
        const L = Math.hypot(dx, dy, dz);
        const strain = Math.abs(ui[0] * dx + ui[1] * dy + ui[2] * dz) / (L * L);
        cands.push({ a: ni.id, b: -1, foot, strain, len: L });
      }
    }
    cands.sort((p, q) => q.strain - p.strain);
    // drop candidates that would run through another limb
    const clear = (c: Candidate): boolean => {
      const pa = ix.node.get(c.a)!.p;
      const pb = c.b >= 0 ? ix.node.get(c.b)!.p : c.foot!;
      for (const n of cur.nodes) {
        if (n.id === c.a || n.id === c.b) continue;
        const q = segParam(n.p, pa, pb);
        if (q.t > 0.12 && q.t < 0.88 && Math.sqrt(q.d2) < n.r + o.radius) return false;
      }
      return true;
    };
    const shortlist: Candidate[] = [];
    for (const c of cands) {
      if (shortlist.length >= 18) break;
      if (clear(c)) shortlist.push(c);
    }
    let best: { sk: Skeleton; a: Analysis; c: Candidate } | null = null;
    const j0 = objective(a);
    for (const c of shortlist) {
      const trial = withBrace(cur, c, o.radius);
      const ta = analyse(trial, material, loads, { keepRaw: true });
      if (!ta.ok) continue;
      // reward improvement per metre of added steel, mildly
      const score = (j0 - objective(ta)) / Math.pow(c.len, 0.35);
      if (!best || score > (j0 - objective(best.a)) / Math.pow(best.c.len, 0.35)) best = { sk: trial, a: ta, c };
    }
    if (!best || objective(best.a) > j0 * 0.985) break;
    added.push({ from: best.c.a, to: best.c.b, ground: best.c.b < 0, gain: 1 - objective(best.a) / j0 });
    cur = best.sk;
    a = best.a;
  }
  return { skeleton: cur, before, after: a, added };
}

function withBrace(sk: Skeleton, c: Candidate, radius: number): Skeleton {
  const out = cloneSkeleton(sk);
  const ix = indexSkeleton(out);
  const na = ix.node.get(c.a)!;
  let nid = nextNodeId(out);
  let eid = nextEdgeId(out);
  let endId: number;
  let pb: Vec3;
  let rb: number;
  if (c.b >= 0) {
    const nb = ix.node.get(c.b)!;
    endId = nb.id;
    pb = nb.p;
    rb = nb.r;
  } else {
    endId = nid++;
    pb = c.foot!;
    rb = radius * 1.25;
    out.nodes.push({ id: endId, p: [pb[0], pb[1], pb[2]], r: rb, support: true, tag: 'fea' });
  }
  // a mid joint keeps the strut editable and lets it waist slightly like the rest of the limbs
  const mid = nid++;
  out.nodes.push({ id: mid, p: [(na.p[0] + pb[0]) / 2, (na.p[1] + pb[1]) / 2, (na.p[2] + pb[2]) / 2], r: radius, tag: 'fea' });
  out.edges.push({ id: eid++, a: na.id, b: mid, tag: 'fea' });
  out.edges.push({ id: eid++, a: mid, b: endId, tag: 'fea' });
  void rb;
  return out;
}
