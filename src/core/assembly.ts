import type { Mesh, Skeleton, Vec3 } from './types';
import { faceArea, faceCentroid, faceNormal } from './mesh';
import type { Chain } from './skeleton';
import { FLAT_ANGLE, type Unfolding } from './unfold';

export interface AssemblyStep {
  index: number;
  /** Parts added in this step. */
  parts: number[];
  /** Sub-assembly (limb) this step belongs to. */
  group: number;
  /** Seams that can be welded once these parts are in place. */
  welds: number[];
  weldMM: number;
  /** Bends to make on the new parts before fitting them. */
  folds: number;
}

export interface SubAssembly {
  id: number;
  label: string;
  chain: number;
  parts: number[];
  firstStep: number;
  lastStep: number;
}

export interface AssemblyPlan {
  steps: AssemblyStep[];
  groups: SubAssembly[];
  /** Step index in which each part is added. */
  partStep: Int32Array;
  partCentroid: Vec3[];
  partNormal: Vec3[];
}

const letters = (i: number): string => {
  let s = '';
  i++;
  while (i > 0) {
    s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
};

/**
 * Build sequence. The sculpture goes together limb by limb, starting with the base plates and the
 * limbs that stand on the ground and working outwards through the junctions - so there is always
 * something to tack the next part to. Inside a limb, parts follow the limb from its supported end,
 * each one touching what is already there.
 */
export function planAssembly(mesh: Mesh, unf: Unfolding, sk: Skeleton, chains: Chain[], faceChain: Int32Array, perStep = 1): AssemblyPlan {
  const nP = unf.parts.length;
  const centroid: Vec3[] = [];
  const normal: Vec3[] = [];
  for (const p of unf.parts) {
    let ax = 0, ay = 0, az = 0, aw = 0, nx = 0, ny = 0, nz = 0;
    for (const f of p.faces) {
      const a = faceArea(mesh, f);
      const c = faceCentroid(mesh, f);
      const n = faceNormal(mesh, f);
      ax += c[0] * a;
      ay += c[1] * a;
      az += c[2] * a;
      nx += n[0] * a;
      ny += n[1] * a;
      nz += n[2] * a;
      aw += a;
    }
    centroid.push([ax / aw, ay / aw, az / aw]);
    const l = Math.hypot(nx, ny, nz) || 1;
    normal.push([nx / l, ny / l, nz / l]);
  }
  // part -> limb (majority of its faces)
  const partChain = new Int32Array(nP).fill(-1);
  unf.parts.forEach((p, i) => {
    const votes = new Map<number, number>();
    for (const f of p.faces) votes.set(faceChain[f], (votes.get(faceChain[f]) ?? 0) + 1);
    let best = -1;
    let bv = 0;
    for (const [c, v] of votes) if (v > bv) {
      bv = v;
      best = c;
    }
    partChain[i] = best;
  });

  // limb order: breadth-first from the ground through shared joints
  const support = new Set(sk.nodes.filter((n) => n.support).map((n) => n.id));
  const nodeZ = new Map(sk.nodes.map((n) => [n.id, n.p[2]]));
  const chainOrder: number[] = [];
  const seen = new Uint8Array(chains.length);
  const ends = (c: Chain) => (c.closed ? c.nodes : [c.nodes[0], c.nodes[c.nodes.length - 1]]);
  const minZ = (c: Chain) => Math.min(...c.nodes.map((id) => nodeZ.get(id) ?? 0));
  let frontier = chains
    .map((c, i) => i)
    .filter((i) => chains[i].nodes.some((id) => support.has(id)))
    .sort((a, b) => minZ(chains[a]) - minZ(chains[b]));
  if (!frontier.length && chains.length) frontier = [chains.map((_, i) => i).sort((a, b) => minZ(chains[a]) - minZ(chains[b]))[0]];
  while (frontier.length) {
    const next: number[] = [];
    for (const ci of frontier) {
      if (seen[ci]) continue;
      seen[ci] = 1;
      chainOrder.push(ci);
    }
    const reached = new Set<number>();
    for (const ci of chainOrder) for (const id of ends(chains[ci])) reached.add(id);
    for (let i = 0; i < chains.length; i++) {
      if (seen[i]) continue;
      if (chains[i].nodes.some((id) => reached.has(id))) next.push(i);
    }
    next.sort((a, b) => minZ(chains[a]) - minZ(chains[b]));
    frontier = next;
    if (!frontier.length) {
      // disconnected leftovers
      const rest = chains.map((_, i) => i).filter((i) => !seen[i]);
      if (rest.length) frontier = [rest.sort((a, b) => minZ(chains[a]) - minZ(chains[b]))[0]];
    }
  }
  const chainRank = new Int32Array(chains.length + 1).fill(chains.length);
  chainOrder.forEach((c, i) => (chainRank[c] = i));

  // part adjacency through seams
  const nb: Set<number>[] = Array.from({ length: nP }, () => new Set<number>());
  for (const s of unf.seams) {
    if (s.parts[0] !== s.parts[1]) {
      nb[s.parts[0]].add(s.parts[1]);
      nb[s.parts[1]].add(s.parts[0]);
    }
  }

  const placed = new Uint8Array(nP);
  const order: number[] = [];
  const rank = (p: number) => (partChain[p] >= 0 ? chainRank[partChain[p]] : chains.length);
  // base plates first
  const bases = unf.parts.filter((p) => p.base).map((p) => p.id).sort((a, b) => centroid[a][0] - centroid[b][0]);
  for (const b of bases) {
    placed[b] = 1;
    order.push(b);
  }
  // Then always the next part that touches steel already in place: first within the limb being
  // built, otherwise in the earliest limb that can be reached, lowest part first. The plate mesh is
  // one connected surface, so after the base plates no part ever has to be held in mid-air.
  const remaining = new Set<number>();
  for (const p of unf.parts) if (!placed[p.id]) remaining.add(p.id);
  let current = -1;
  while (remaining.size) {
    let best = -1;
    let bestKey = Infinity;
    for (const p of remaining) {
      let touches = false;
      for (const q of nb[p]) if (placed[q]) {
        touches = true;
        break;
      }
      const r = rank(p);
      const key = (touches ? 0 : 1e12) + (r === current ? 0 : 1e8 + r * 1e4) + centroid[p][2];
      if (key < bestKey) {
        bestKey = key;
        best = p;
      }
    }
    remaining.delete(best);
    placed[best] = 1;
    order.push(best);
    current = rank(best);
  }

  // steps
  const partStep = new Int32Array(nP).fill(-1);
  const steps: AssemblyStep[] = [];
  const groups: SubAssembly[] = [];
  const groupOf = new Map<number, SubAssembly>();
  let i = 0;
  while (i < order.length) {
    const first = order[i];
    const isBase = unf.parts[first].base;
    const g = isBase ? -1 : rank(first);
    const chunk: number[] = [];
    while (i < order.length && chunk.length < (isBase ? 999 : perStep)) {
      const p = order[i];
      if (unf.parts[p].base !== isBase || (!isBase && rank(p) !== g)) break;
      chunk.push(p);
      i++;
    }
    let sub = groupOf.get(g);
    if (sub && sub.lastStep !== steps.length - 1) sub = undefined; // the limb is resumed later: a new run
    if (!sub) {
      sub = { id: groups.length, label: isBase ? 'Base' : letters(groups.filter((x) => x.chain !== -2).length), chain: isBase ? -2 : partChain[first], parts: [], firstStep: steps.length, lastStep: steps.length };
      groups.push(sub);
      groupOf.set(g, sub);
    }
    for (const p of chunk) {
      partStep[p] = steps.length;
      sub.parts.push(p);
    }
    sub.lastStep = steps.length;
    steps.push({ index: steps.length, parts: chunk, group: sub.id, welds: [], weldMM: 0, folds: chunk.reduce((s, p) => s + unf.parts[p].folds.filter((f) => Math.abs(f.angle) >= FLAT_ANGLE).length, 0) });
  }
  for (const s of unf.seams) {
    const st = Math.max(partStep[s.parts[0]], partStep[s.parts[1]]);
    if (st < 0) continue;
    steps[st].welds.push(s.id);
    steps[st].weldMM += s.length;
  }
  return { steps, groups, partStep, partCentroid: centroid, partNormal: normal };
}
