import type { Mesh, Skeleton, SkinParams } from './types';
import { type Chain, chainsOf, indexSkeleton, skeletonBounds } from './skeleton';
import { marchingCubes, sampleField } from './field';
import { decimate } from './decimate';
import { faceCentroid, keepMainShells, meshBounds } from './mesh';
import { segParam } from './vec';

export interface SkinResult {
  mesh: Mesh;
  chains: Chain[];
  /** Nearest skeleton edge id for every face (drives stress colouring and assembly grouping). */
  faceEdge: Int32Array;
  /** Chain (limb) index for every face. */
  faceChain: Int32Array;
  /** Position 0..1 of the face along its skeleton edge (from edge.a to edge.b). */
  faceT: Float32Array;
  /** 1 for faces lying on the ground plane (base plates). */
  faceBase: Uint8Array;
  info: { cell: number; rawFaces: number; faces: number; ms: number };
  /** The smooth surface before it was reduced to plates (only with `keepRaw`). */
  raw?: Mesh;
}

export interface SkinOptions {
  /** Draft = coarser sampling for interactive dragging. */
  draft?: boolean;
  seed?: number;
  /** Longest plate edge in metres (sheet size limit). */
  maxEdge?: number;
  /** Also return the smooth surface the plates were reduced from (documentation). */
  keepRaw?: boolean;
}

/** Skeleton -> watertight low-poly plate mesh. */
export function buildSkin(sk: Skeleton, sp: SkinParams, opt: SkinOptions = {}): SkinResult {
  const t0 = Date.now();
  const ix = indexSkeleton(sk);
  const chains = chainsOf(sk, ix);
  const empty: SkinResult = {
    mesh: { pos: new Float64Array(0), tri: new Uint32Array(0) },
    chains,
    faceEdge: new Int32Array(0),
    faceChain: new Int32Array(0),
    faceT: new Float32Array(0),
    faceBase: new Uint8Array(0),
    info: { cell: 0, rawFaces: 0, faces: 0, ms: 0 },
  };
  if (!sk.nodes.length) return empty;

  const b = skeletonBounds(sk);
  const dim = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2], 1e-3);
  let rMin = Infinity;
  let rSum = 0;
  for (const n of sk.nodes) {
    rMin = Math.min(rMin, n.r);
    rSum += n.r;
  }
  const rMean = rSum / sk.nodes.length;
  const detail = opt.draft ? Math.min(sp.detail, 72) : sp.detail;
  // Cell size: fine enough to resolve the thinnest limb, but never an unbounded grid.
  let h = Math.min(dim / detail, (rMin * (1 - Math.min(0.5, sp.noise))) / 1.25);
  h = Math.max(h, dim / (opt.draft ? 110 : 230));
  const k = Math.max(0.3 * h, sp.blend * 0.6 * rMean);

  const grid = sampleField(sk, chains, ix, { h, k, noiseAmp: sp.noise, noiseFreq: 1 / Math.max(0.05, sp.noiseScale), seed: opt.seed ?? 1 });
  let raw = marchingCubes(grid);
  if (!raw.tri.length) return empty;
  raw = keepMainShells(raw);
  const rawFaces = raw.tri.length / 3;
  const mb = meshBounds(raw);
  const diag = Math.hypot(mb.max[0] - mb.min[0], mb.max[1] - mb.min[1], mb.max[2] - mb.min[2]);
  const mesh = decimate(raw, {
    target: Math.max(8, Math.round(sp.plates)),
    regularity: sp.regularity,
    lockZ: 0,
    lockTol: 0.49 * h,
    maxEdge: opt.maxEdge,
    scale: diag,
  });

  // map faces back to the skeleton
  const nF = mesh.tri.length / 3;
  const faceEdge = new Int32Array(nF).fill(-1);
  const faceChain = new Int32Array(nF).fill(-1);
  const faceT = new Float32Array(nF);
  const faceBase = new Uint8Array(nF);
  const edgeChain = new Map<number, number>();
  chains.forEach((c, ci) => c.edges.forEach((e) => edgeChain.set(e, ci)));
  const segs = sk.edges
    .map((e) => ({ e, a: ix.node.get(e.a)!, b: ix.node.get(e.b)! }))
    .filter((s) => s.a && s.b);
  for (let f = 0; f < nF; f++) {
    const c = faceCentroid(mesh, f);
    let best = Infinity;
    for (const s of segs) {
      const q = segParam(c, s.a.p, s.b.p);
      // distance relative to the local radius, so thick limbs own their own skin
      const r = s.a.r + (s.b.r - s.a.r) * q.t;
      const d = Math.sqrt(q.d2) - r;
      if (d < best) {
        best = d;
        faceEdge[f] = s.e.id;
        faceT[f] = q.t;
      }
    }
    faceChain[f] = edgeChain.get(faceEdge[f]) ?? -1;
    const z0 = mesh.pos[mesh.tri[f * 3] * 3 + 2];
    const z1 = mesh.pos[mesh.tri[f * 3 + 1] * 3 + 2];
    const z2 = mesh.pos[mesh.tri[f * 3 + 2] * 3 + 2];
    if (Math.abs(z0) < 1e-9 && Math.abs(z1) < 1e-9 && Math.abs(z2) < 1e-9) faceBase[f] = 1;
  }
  return { mesh, chains, faceEdge, faceChain, faceT, faceBase, info: { cell: h, rawFaces, faces: nF, ms: Date.now() - t0 }, ...(opt.keepRaw ? { raw } : {}) };
}
