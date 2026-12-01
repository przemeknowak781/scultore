import type { SkEdge, SkNode, Skeleton, Tag, Vec3 } from './types';
import { dist } from './vec';

export interface Chain {
  /** Node ids along the chain. For a closed loop the first id is not repeated. */
  nodes: number[];
  edges: number[];
  closed: boolean;
}

export interface SkIndex {
  node: Map<number, SkNode>;
  adj: Map<number, { edge: SkEdge; other: number }[]>;
}

export function indexSkeleton(sk: Skeleton): SkIndex {
  const node = new Map<number, SkNode>();
  const adj = new Map<number, { edge: SkEdge; other: number }[]>();
  for (const n of sk.nodes) {
    node.set(n.id, n);
    adj.set(n.id, []);
  }
  for (const e of sk.edges) {
    if (!node.has(e.a) || !node.has(e.b) || e.a === e.b) continue;
    adj.get(e.a)!.push({ edge: e, other: e.b });
    adj.get(e.b)!.push({ edge: e, other: e.a });
  }
  return { node, adj };
}

/**
 * Split the graph into chains: maximal paths running through degree-2 joints.
 * A chain is one "branch" - it is skinned as a single limb and built as one sub-assembly.
 */
export function chainsOf(sk: Skeleton, ix: SkIndex = indexSkeleton(sk)): Chain[] {
  const chains: Chain[] = [];
  const seen = new Set<number>();
  const deg = (id: number) => ix.adj.get(id)!.length;
  const walk = (start: number, first: { edge: SkEdge; other: number }): Chain => {
    const nodes = [start];
    const edges: number[] = [];
    let prev = start;
    let cur = first.other;
    let e = first.edge;
    for (;;) {
      seen.add(e.id);
      edges.push(e.id);
      if (cur === start) return { nodes, edges, closed: true };
      nodes.push(cur);
      if (deg(cur) !== 2) break;
      const nb = ix.adj.get(cur)!;
      const nx = nb[0].edge.id === e.id ? nb[1] : nb[0];
      if (seen.has(nx.edge.id)) break;
      prev = cur;
      e = nx.edge;
      cur = nx.other;
    }
    void prev;
    return { nodes, edges, closed: false };
  };
  for (const n of sk.nodes) {
    if (deg(n.id) === 2 || deg(n.id) === 0) continue;
    for (const nb of ix.adj.get(n.id)!) if (!seen.has(nb.edge.id)) chains.push(walk(n.id, nb));
  }
  // Remaining edges belong to isolated rings.
  for (const n of sk.nodes) {
    for (const nb of ix.adj.get(n.id)!) if (!seen.has(nb.edge.id)) chains.push(walk(n.id, nb));
  }
  return chains;
}

export function nextNodeId(sk: Skeleton): number {
  let m = 0;
  for (const n of sk.nodes) if (n.id >= m) m = n.id + 1;
  return m;
}
export function nextEdgeId(sk: Skeleton): number {
  let m = 0;
  for (const e of sk.edges) if (e.id >= m) m = e.id + 1;
  return m;
}

export function addNode(sk: Skeleton, p: Vec3, r: number, tag: Tag = 'user'): SkNode {
  const n: SkNode = { id: nextNodeId(sk), p: [p[0], p[1], p[2]], r, tag };
  sk.nodes.push(n);
  return n;
}

export function addEdge(sk: Skeleton, a: number, b: number, tag: Tag = 'user'): SkEdge | null {
  if (a === b) return null;
  for (const e of sk.edges) if ((e.a === a && e.b === b) || (e.a === b && e.b === a)) return null;
  const e: SkEdge = { id: nextEdgeId(sk), a, b, tag };
  sk.edges.push(e);
  return e;
}

export function removeNode(sk: Skeleton, id: number): void {
  sk.nodes = sk.nodes.filter((n) => n.id !== id);
  sk.edges = sk.edges.filter((e) => e.a !== id && e.b !== id);
}

export function removeEdge(sk: Skeleton, id: number): void {
  sk.edges = sk.edges.filter((e) => e.id !== id);
}

/** Insert a joint in the middle of an edge (to bend a limb or to branch from its middle). */
export function splitEdge(sk: Skeleton, edgeId: number, t = 0.5): SkNode | null {
  const e = sk.edges.find((x) => x.id === edgeId);
  if (!e) return null;
  const ix = indexSkeleton(sk);
  const a = ix.node.get(e.a)!;
  const b = ix.node.get(e.b)!;
  const n = addNode(
    sk,
    [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t, a.p[2] + (b.p[2] - a.p[2]) * t],
    a.r + (b.r - a.r) * t,
    e.tag ?? 'user',
  );
  const oldB = e.b;
  e.b = n.id;
  sk.edges.push({ id: nextEdgeId(sk), a: n.id, b: oldB, tag: e.tag });
  return n;
}

/** Drop everything that is not connected to a support (floating pieces cannot be built). */
export function pruneFloating(sk: Skeleton): Skeleton {
  const ix = indexSkeleton(sk);
  const keep = new Set<number>();
  const stack: number[] = [];
  for (const n of sk.nodes) if (n.support) stack.push(n.id);
  if (!stack.length) return sk;
  while (stack.length) {
    const id = stack.pop()!;
    if (keep.has(id)) continue;
    keep.add(id);
    for (const nb of ix.adj.get(id)!) if (!keep.has(nb.other)) stack.push(nb.other);
  }
  return {
    nodes: sk.nodes.filter((n) => keep.has(n.id)),
    edges: sk.edges.filter((e) => keep.has(e.a) && keep.has(e.b)),
  };
}

export function skeletonBounds(sk: Skeleton): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const n of sk.nodes) {
    for (let k = 0; k < 3; k++) {
      if (n.p[k] - n.r < min[k]) min[k] = n.p[k] - n.r;
      if (n.p[k] + n.r > max[k]) max[k] = n.p[k] + n.r;
    }
  }
  if (!sk.nodes.length) return { min: [0, 0, 0], max: [1, 1, 1] };
  return { min, max };
}

export function cloneSkeleton(sk: Skeleton): Skeleton {
  return {
    nodes: sk.nodes.map((n) => ({ ...n, p: [n.p[0], n.p[1], n.p[2]] as Vec3, load: n.load ? ([...n.load] as Vec3) : undefined })),
    edges: sk.edges.map((e) => ({ ...e })),
  };
}

export function totalLength(sk: Skeleton): number {
  const ix = indexSkeleton(sk);
  let s = 0;
  for (const e of sk.edges) {
    const a = ix.node.get(e.a);
    const b = ix.node.get(e.b);
    if (a && b) s += dist(a.p, b.p);
  }
  return s;
}

/** Graph distance (in edges) from a node to every other node, capped at maxHops. */
export function hopDistances(ix: SkIndex, from: number, maxHops = 1e9): Map<number, number> {
  const d = new Map<number, number>([[from, 0]]);
  let frontier = [from];
  let h = 0;
  while (frontier.length && h < maxHops) {
    h++;
    const next: number[] = [];
    for (const id of frontier)
      for (const nb of ix.adj.get(id)!)
        if (!d.has(nb.other)) {
          d.set(nb.other, h);
          next.push(nb.other);
        }
    frontier = next;
  }
  return d;
}
