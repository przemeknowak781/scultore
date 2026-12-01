import type { Skeleton, Vec3 } from '../types';
import { RNG } from '../rng';
import { cross, dist, norm, sub } from '../vec';
import { type FElem, type FNode, solveFrame } from '../fea/frame';

export interface FluxParams {
  height: number;
  width: number;
  depth: number;
  joints: number;
  feet: number;
  crowns: number;
  crownSpread: number;
  sway: number;
  keep: number;
  radius: number;
  slender: number;
  bow: number;
}

/**
 * "Flux": the form is the answer to a structural question.
 *
 * A dense ground structure of candidate members is strung between feet on the ground and "crown"
 * points in the air. Each crown carries a load, pushed sideways from several directions in turn.
 * The frame is analysed, every member is resized towards uniform stress, and the loop repeats:
 * members that carry little wither away, the ones on a load path thicken. What survives is the
 * sculpture - a branching skeleton whose layout and thicknesses were drawn by the forces.
 */
export interface FluxStage {
  label: string;
  members: { a: Vec3; b: Vec3; r: number }[];
  feet: Vec3[];
  crowns: Vec3[];
}

export function generateFlux(p: FluxParams, seed: number, trace?: FluxStage[]): Skeleton {
  const rng = new RNG(seed);
  const H = p.height;
  const W = p.width;
  const D = p.depth;
  const pts: Vec3[] = [];
  const kind: number[] = []; // 0 interior, 1 support, 2 crown

  const nS = Math.max(2, Math.round(p.feet));
  const phi0 = rng.range(0, Math.PI * 2);
  for (let i = 0; i < nS; i++) {
    const a = phi0 + (i / nS) * Math.PI * 2 + rng.range(-0.3, 0.3) * ((Math.PI * 2) / nS);
    const rr = rng.range(0.8, 1.05);
    pts.push([Math.cos(a) * W * 0.4 * rr, Math.sin(a) * D * 0.4 * rr, 0]);
    kind.push(1);
  }
  const nC = Math.max(1, Math.round(p.crowns));
  const crowns: Vec3[] = [];
  for (let i = 0; i < nC; i++) {
    let best: Vec3 = [0, 0, H];
    let bestD = -1;
    for (let tries = 0; tries < 30; tries++) {
      const a = rng.range(0, Math.PI * 2);
      const rr = Math.sqrt(rng.next()) * p.crownSpread;
      const q: Vec3 = [Math.cos(a) * rr * W * 0.5, Math.sin(a) * rr * D * 0.5, i === 0 ? H : H * rng.range(0.6, 0.98)];
      let dmin = Infinity;
      for (const c of crowns) dmin = Math.min(dmin, dist(c, q));
      if (dmin > bestD) {
        bestD = dmin;
        best = q;
      }
    }
    crowns.push(best);
    pts.push(best);
    kind.push(2);
  }

  // interior candidates: scattered through an hourglass-shaped volume between feet and crowns
  const target = Math.max(6, Math.round(p.joints));
  const inside = (u: number, v: number, t: number) => {
    const s = 0.42 + 0.58 * Math.pow(Math.abs(2 * t - 0.9), 1.4) * (t > 0.45 ? Math.max(0.35, p.crownSpread) : 1);
    return t > 0.07 && t < 0.93 && u * u + v * v <= s * s;
  };
  let spacing = Math.cbrt((W * D * H * 0.3) / target) * 1.1;
  const first = pts.length;
  for (let round = 0; round < 40 && pts.length - first < target; round++) {
    for (let a = 0; a < target * 40 && pts.length - first < target; a++) {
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
      if (ok) {
        pts.push(q);
        kind.push(0);
      }
    }
    spacing *= 0.9;
  }

  // ground structure: every joint wired to its nearest neighbours
  const n = pts.length;
  const kNear = 7;
  const key = new Set<number>();
  const members: { a: number; b: number; r: number; L: number }[] = [];
  for (let i = 0; i < n; i++) {
    const order = Array.from({ length: n }, (_, j) => j)
      .filter((j) => j !== i)
      .sort((x, y) => dist(pts[i], pts[x]) - dist(pts[i], pts[y]));
    let taken = 0;
    for (const j of order) {
      if (taken >= kNear) break;
      if (kind[i] === 1 && kind[j] === 1) continue;
      const a = Math.min(i, j);
      const b = Math.max(i, j);
      taken++;
      if (key.has(a * n + b)) continue;
      key.add(a * n + b);
      members.push({ a, b, r: p.radius * 0.6, L: dist(pts[a], pts[b]) });
    }
  }

  // load cases: gravity alone, then gravity + sway from six directions
  const dirs = 6;
  const loadCase = (c: number, index: Int32Array, count: number): Float64Array => {
    const f = new Float64Array(count * 6);
    for (let i = 0; i < n; i++) {
      if (kind[i] !== 2 || index[i] < 0) continue;
      const o = index[i] * 6;
      f[o + 2] = -1000;
      if (c > 0) {
        const a = ((c - 1) / dirs) * Math.PI * 2;
        f[o] = Math.cos(a) * 1000 * p.sway;
        f[o + 1] = Math.sin(a) * 1000 * p.sway;
      }
    }
    return f;
  };
  const t = 0.004;
  const rFloor = p.radius * 0.02;
  const E = 210e9;
  const G = 81e9;
  const alive: boolean[] = members.map(() => true);
  let aliveCount = members.length;

  /** True if every crown still reaches a foot through live members (optionally ignoring one). */
  const connected = (skip: number): boolean => {
    const adj: number[][] = Array.from({ length: n }, () => []);
    members.forEach((m, e) => {
      if (alive[e] && e !== skip) {
        adj[m.a].push(m.b);
        adj[m.b].push(m.a);
      }
    });
    const seen = new Uint8Array(n);
    const stack: number[] = [];
    for (let i = 0; i < n; i++) if (kind[i] === 1) stack.push(i);
    while (stack.length) {
      const v = stack.pop()!;
      if (seen[v]) continue;
      seen[v] = 1;
      for (const w of adj[v]) if (!seen[w]) stack.push(w);
    }
    for (let i = 0; i < n; i++) if (kind[i] === 2 && !seen[i]) return false;
    // every foot stays part of the structure: a sculpture on one leg is not what was asked for
    for (let i = 0; i < n; i++) if (kind[i] === 1 && adj[i].length === 0) return false;
    return true;
  };
  const snapshot = (label: string) => {
    if (!trace) return;
    trace.push({
      label,
      members: members.filter((_, e) => alive[e]).map((m) => ({ a: pts[m.a], b: pts[m.b], r: m.r })),
      feet: pts.filter((_, i) => kind[i] === 1),
      crowns: pts.filter((_, i) => kind[i] === 2),
    });
  };
  /** Drop stubs that end in mid-air and anything no longer attached to a foot. */
  const tidy = () => {
    for (let changed = true; changed; ) {
      changed = false;
      const deg = new Int32Array(n);
      members.forEach((m, e) => {
        if (alive[e]) {
          deg[m.a]++;
          deg[m.b]++;
        }
      });
      members.forEach((m, e) => {
        if (!alive[e]) return;
        if ((deg[m.a] === 1 && kind[m.a] !== 2) || (deg[m.b] === 1 && kind[m.b] !== 2)) {
          // a stub: a foot or interior joint that leads nowhere
          if ((deg[m.a] === 1 && kind[m.a] === 1 && deg[m.b] > 1) || (deg[m.b] === 1 && kind[m.b] === 1 && deg[m.a] > 1)) return; // feet are legitimate ends
          alive[e] = false;
          aliveCount--;
          changed = true;
        }
      });
    }
  };

  const analyseAndResize = (): boolean => {
    const index = new Int32Array(n).fill(-1);
    let count = 0;
    members.forEach((m, e) => {
      if (!alive[e]) return;
      if (index[m.a] < 0) index[m.a] = count++;
      if (index[m.b] < 0) index[m.b] = count++;
    });
    const nodes: FNode[] = new Array(count);
    for (let i = 0; i < n; i++) if (index[i] >= 0) nodes[index[i]] = { p: pts[i], fixed: kind[i] === 1 };
    const live: number[] = [];
    const elems: FElem[] = [];
    members.forEach((m, e) => {
      if (!alive[e]) return;
      live.push(e);
      const A = 2 * Math.PI * m.r * t;
      const I = Math.PI * m.r ** 3 * t;
      elems.push({ a: index[m.a], b: index[m.b], E, G, A, I, J: 2 * I });
    });
    const cases: Float64Array[] = [];
    for (let c = 0; c <= dirs; c++) cases.push(loadCase(c, index, count));
    const sol = solveFrame(nodes, elems, cases, cases.map(() => null));
    if (!sol.ok) return false;
    const stress = new Float64Array(live.length);
    let smax = 0;
    for (let k = 0; k < live.length; k++) {
      const m = members[live[k]];
      const A = elems[k].A;
      const Wm = elems[k].I / m.r;
      let sv = 0;
      for (const f of sol.forces) {
        const o = k * 12;
        sv = Math.max(sv, Math.abs(f[o]) / A + Math.hypot(f[o + 4], f[o + 5]) / Wm, Math.abs(f[o + 6]) / A + Math.hypot(f[o + 10], f[o + 11]) / Wm);
      }
      stress[k] = sv;
      if (m.r > rFloor * 1.5 && sv > smax) smax = sv;
    }
    if (smax <= 0) return false;
    // resize towards uniform stress; the hardest-working member defines the scale
    let rmax = 0;
    for (let k = 0; k < live.length; k++) {
      const m = members[live[k]];
      m.r = Math.max(rFloor, m.r * Math.pow(Math.min(1.5, stress[k] / smax), 0.5));
      rmax = Math.max(rmax, m.r);
    }
    for (const e of live) members[e].r = Math.max(rFloor, (members[e].r * p.radius) / rmax);
    return true;
  };

  // evolutionary thinning: analyse, resize, retire the members that carry least, repeat
  const keep = Math.min(1, Math.max(0, p.keep));
  const targetCount = Math.round((nS + nC) * 1.3 + 2 + keep * keep * members.length * 0.4);
  snapshot('ground structure');
  for (let it = 0; it < 4; it++) analyseAndResize();
  snapshot('sized by stress');
  const half = Math.round((members.length + targetCount) / 2.6);
  let halfDone = false;
  for (let it = 0; it < 90 && aliveCount > targetCount; it++) {
    if (!analyseAndResize()) break;
    if (!halfDone && aliveCount <= half) {
      halfDone = true;
      snapshot('thinning');
    }
    const order = members.map((_, e) => e).filter((e) => alive[e]).sort((x, y) => members[x].r - members[y].r);
    let budget = Math.max(1, Math.round(aliveCount * 0.07));
    for (const e of order) {
      if (budget <= 0 || aliveCount <= targetCount) break;
      if (!connected(e)) continue;
      alive[e] = false;
      aliveCount--;
      budget--;
    }
    tidy();
  }
  for (let it = 0; it < 5; it++) analyseAndResize();
  snapshot('load paths');
  const rSlender = p.radius * Math.max(0.12, p.slender);

  // skeleton: joints take the heaviest member that meets them; each member keeps its own waist
  const sk: Skeleton = { nodes: [], edges: [] };
  const rNode = new Float64Array(n);
  members.forEach((m, e) => {
    if (!alive[e]) return;
    const r = Math.max(rSlender, Math.min(p.radius, m.r));
    rNode[m.a] = Math.max(rNode[m.a], r);
    rNode[m.b] = Math.max(rNode[m.b], r);
  });
  const idOf = new Int32Array(n).fill(-1);
  let nid = 0;
  let eid = 0;
  for (let i = 0; i < n; i++) {
    if (rNode[i] <= 0) continue;
    idOf[i] = nid;
    sk.nodes.push({ id: nid++, p: [pts[i][0], pts[i][1], pts[i][2]], r: rNode[i] * (kind[i] === 1 ? 1.12 : 1), tag: 'gen', ...(kind[i] === 1 ? { support: true } : {}) });
  }
  members.forEach((m, e) => {
    if (!alive[e]) return;
    const r = Math.max(rSlender, Math.min(p.radius, m.r));
    const a = pts[m.a];
    const b = pts[m.b];
    const axis = norm(sub(b, a));
    const side = norm(cross(axis, rng.unit()));
    const off = p.bow * 0.16 * m.L * rng.range(0.3, 1);
    const mid: Vec3 = [(a[0] + b[0]) / 2 + side[0] * off, (a[1] + b[1]) / 2 + side[1] * off, Math.max((a[2] + b[2]) / 2 + side[2] * off, 0.04 * H)];
    sk.nodes.push({ id: nid, p: mid, r, tag: 'gen' });
    sk.edges.push({ id: eid++, a: idOf[m.a], b: nid, tag: 'gen' });
    sk.edges.push({ id: eid++, a: nid, b: idOf[m.b], tag: 'gen' });
    nid++;
  });
  return sk;
}
