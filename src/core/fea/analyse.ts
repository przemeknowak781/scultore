import { type LoadParams, type MaterialParams, STEEL, type Skeleton, type Vec3 } from '../types';
import { indexSkeleton } from '../skeleton';
import { type FElem, type FNode, solveFrame } from './frame';

export interface SectionProps {
  A: number;
  I: number;
  J: number;
  /** Elastic section modulus. */
  W: number;
  /** Capacity reduction for local buckling of the flat facets (EN 1993-1-5 effective width), 0..1. */
  rho: number;
}

/**
 * Section of a faceted limb of outer radius r built from plates of thickness t.
 * Starts from a thin-walled tube and knocks it down for faceting: a limb skinned with 3-6 flat
 * plates has less area and much less stiffness than the circle it approximates.
 */
export function limbSection(r: number, t: number, fy: number): SectionProps {
  const rm = Math.max(r - t / 2, t);
  const A = 0.9 * 2 * Math.PI * rm * t;
  const I = 0.75 * Math.PI * rm * rm * rm * t;
  const J = 0.75 * 2 * Math.PI * rm * rm * rm * t;
  const W = I / (1.1 * r);
  // flat facet width for a four-sided limb, plate slenderness per EN 1993-1-5 4.4 (k_sigma = 4)
  const b = 1.41 * r;
  const eps = Math.sqrt(235e6 / fy);
  const lp = b / t / (28.4 * eps * 2);
  const rho = lp <= 0.673 ? 1 : Math.min(1, (lp - 0.22) / (lp * lp));
  return { A, I, J, W, rho };
}

export interface Reaction {
  node: number;
  /** Envelope over all combinations, newtons / newton-metres. */
  down: number;
  uplift: number;
  shear: number;
  moment: number;
}

export interface Analysis {
  ok: boolean;
  message?: string;
  /** Utilisation (design stress / design strength) at both ends of each skeleton edge. */
  edgeUtil: Map<number, [number, number]>;
  nodeUtil: Map<number, number>;
  /** Displacement (m) under the governing serviceability combination. */
  disp: Map<number, Vec3>;
  maxUtil: number;
  maxUtilEdge: number;
  maxDisp: number;
  maxDispNode: number;
  /** Strain energy of the governing combination (J): lower = stiffer. */
  compliance: number;
  reactions: Reaction[];
  /** kg of steel in the analysis model. */
  weight: number;
  governing: string;
  /** Joints that are not held by any support (ignored by the analysis). */
  floating: number[];
  /** Per-case displacement fields for sensitivity studies (first = governing SLS). */
  raw?: { nodeIds: number[]; uSls: Float64Array };
}

export interface AnalyseOptions {
  /** Steel area (m2) of skin attributed to each edge; improves the self-weight estimate. */
  edgeArea?: Map<number, number>;
  keepRaw?: boolean;
}

const G_ACC = 9.81;
const CF = 1.3; // force coefficient of a faceted limb
const emptyAnalysis = (message: string): Analysis => ({
  ok: false,
  message,
  edgeUtil: new Map(),
  nodeUtil: new Map(),
  disp: new Map(),
  maxUtil: 0,
  maxUtilEdge: -1,
  maxDisp: 0,
  maxDispNode: -1,
  compliance: 0,
  reactions: [],
  weight: 0,
  governing: '',
  floating: [],
});

/**
 * Structural check of the skeleton as a space frame.
 * Actions: self-weight G, wind W on the projected limb area (one direction or all eight),
 * optional load on every free tip, and user point loads. Combinations follow EN 1990:
 * ULS = gammaG*G + gammaQ*(W + Q), SLS = G + W + Q. Stresses are von Mises of axial + biaxial
 * bending + torsion + shear at both ends of every member, against fy / gammaM reduced for local
 * buckling of the facets.
 */
export function analyse(sk: Skeleton, material: MaterialParams, loads: LoadParams, opt: AnalyseOptions = {}): Analysis {
  const steel = STEEL[material.grade];
  const t = material.thickness / 1000;
  const ix = indexSkeleton(sk);
  if (!sk.nodes.some((n) => n.support)) return emptyAnalysis('No supports: mark at least one joint as anchored.');

  // keep only what hangs off a support
  const held = new Set<number>();
  const stack = sk.nodes.filter((n) => n.support).map((n) => n.id);
  while (stack.length) {
    const id = stack.pop()!;
    if (held.has(id)) continue;
    held.add(id);
    for (const nb of ix.adj.get(id)!) if (!held.has(nb.other)) stack.push(nb.other);
  }
  const floating = sk.nodes.filter((n) => !held.has(n.id)).map((n) => n.id);
  const nodeList = sk.nodes.filter((n) => held.has(n.id) && ix.adj.get(n.id)!.length > 0);
  const nIndex = new Map<number, number>();
  nodeList.forEach((n, i) => nIndex.set(n.id, i));
  const edges = sk.edges.filter((e) => nIndex.has(e.a) && nIndex.has(e.b) && e.a !== e.b);
  if (!edges.length) return emptyAnalysis('Nothing to analyse yet.');

  const nodes: FNode[] = nodeList.map((n) => ({ p: n.p, fixed: !!n.support }));
  const secA: SectionProps[] = [];
  const secB: SectionProps[] = [];
  const elems: FElem[] = edges.map((e) => {
    const a = ix.node.get(e.a)!;
    const b = ix.node.get(e.b)!;
    const sa = limbSection(a.r, t, steel.fy);
    const sb = limbSection(b.r, t, steel.fy);
    secA.push(sa);
    secB.push(sb);
    const sm = limbSection((a.r + b.r) / 2, t, steel.fy);
    return { a: nIndex.get(e.a)!, b: nIndex.get(e.b)!, E: steel.E, G: steel.G, A: sm.A, I: sm.I, J: sm.J };
  });
  const nN = nodes.length;
  const nE = elems.length;

  // --- actions -----------------------------------------------------------------------------------
  let weight = 0;
  const qG: Vec3[] = edges.map((e) => {
    const a = ix.node.get(e.a)!;
    const b = ix.node.get(e.b)!;
    const L = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]);
    const area = opt.edgeArea?.get(e.id) ?? 2 * Math.PI * ((a.r + b.r) / 2) * L;
    const kg = area * t * steel.rho * 1.04; // + welds
    weight += kg;
    return [0, 0, (-kg * G_ACC) / Math.max(L, 1e-6)] as Vec3;
  });
  const dirs: Vec3[] = [];
  const windNames: string[] = [];
  if (loads.wind > 0) {
    const count = loads.windEnvelope ? 8 : 1;
    for (let i = 0; i < count; i++) {
      const az = ((loads.windDir + (i * 360) / count) * Math.PI) / 180;
      dirs.push([Math.cos(az), Math.sin(az), 0]);
      windNames.push(`wind ${Math.round((((loads.windDir + (i * 360) / count) % 360) + 360) % 360)}°`);
    }
  }
  const qW: Vec3[][] = dirs.map((d) =>
    edges.map((e) => {
      const a = ix.node.get(e.a)!;
      const b = ix.node.get(e.b)!;
      const L = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]) || 1;
      const tx = (b.p[0] - a.p[0]) / L, ty = (b.p[1] - a.p[1]) / L, tz = (b.p[2] - a.p[2]) / L;
      const dt = d[0] * tx + d[1] * ty + d[2] * tz;
      const px = d[0] - dt * tx, py = d[1] - dt * ty, pz = d[2] - dt * tz;
      const s = Math.hypot(px, py, pz);
      const f = loads.wind * 1000 * CF * (a.r + b.r) * s; // q * Cf * D * sin
      return [px * f, py * f, pz * f] as Vec3;
    }),
  );
  const pQ = new Float64Array(nN * 6);
  let anyQ = false;
  nodeList.forEach((n, i) => {
    if (n.load) {
      pQ[i * 6] += n.load[0];
      pQ[i * 6 + 1] += n.load[1];
      pQ[i * 6 + 2] += n.load[2];
      anyQ = true;
    }
    if (loads.tipLoad > 0 && !n.support && ix.adj.get(n.id)!.length === 1) {
      pQ[i * 6 + 2] -= loads.tipLoad * 1000;
      anyQ = true;
    }
  });

  const zeroP = new Float64Array(nN * 6);
  const nodal: Float64Array[] = [zeroP, pQ, ...dirs.map(() => zeroP)];
  const dist: (Vec3[] | null)[] = [qG, null, ...qW];
  const sol = solveFrame(nodes, elems, nodal, dist);
  if (!sol.ok) return emptyAnalysis(sol.reason ?? 'Analysis failed.');

  // --- combinations ------------------------------------------------------------------------------
  const combos: { name: string; wind: number }[] = dirs.length ? dirs.map((_, i) => ({ name: `G + ${windNames[i]}${anyQ ? ' + Q' : ''}`, wind: i })) : [{ name: anyQ ? 'G + Q' : 'G', wind: -1 }];
  const edgeUtil = new Map<number, [number, number]>();
  const utilA = new Float64Array(nE);
  const utilB = new Float64Array(nE);
  const fyd = steel.fy / loads.gammaM;
  let maxUtil = 0;
  let maxUtilEdge = -1;
  let governing = combos[0].name;
  let maxDisp = 0;
  let maxDispNode = -1;
  let slsBest = 0;
  const react = nodeList.map((n) => ({ node: n.id, down: 0, uplift: 0, shear: 0, moment: 0 }));
  const F = new Float64Array(12);
  const stress = (N: number, Vy: number, Vz: number, T: number, My: number, Mz: number, s: SectionProps, r: number) => {
    const sig = Math.abs(N) / s.A + Math.hypot(My, Mz) / s.W;
    const tau = (Math.abs(T) * r) / s.J + (2 * Math.hypot(Vy, Vz)) / s.A;
    return Math.sqrt(sig * sig + 3 * tau * tau) / (s.rho * fyd);
  };

  combos.forEach((cb, ci) => {
    const fG = sol.forces[0];
    const fQ = sol.forces[1];
    const fW = cb.wind >= 0 ? sol.forces[2 + cb.wind] : null;
    const rf = new Float64Array(nN * 6);
    for (let ei = 0; ei < nE; ei++) {
      for (let k = 0; k < 12; k++) F[k] = loads.gammaG * fG[ei * 12 + k] + loads.gammaQ * (fQ[ei * 12 + k] + (fW ? fW[ei * 12 + k] : 0));
      const e = edges[ei];
      const ra = ix.node.get(e.a)!.r;
      const rb = ix.node.get(e.b)!.r;
      const ua = stress(F[0], F[1], F[2], F[3], F[4], F[5], secA[ei], ra);
      const ub = stress(F[6], F[7], F[8], F[9], F[10], F[11], secB[ei], rb);
      if (ua > utilA[ei]) utilA[ei] = ua;
      if (ub > utilB[ei]) utilB[ei] = ub;
      const m = Math.max(ua, ub);
      if (m > maxUtil) {
        maxUtil = m;
        maxUtilEdge = e.id;
        governing = cb.name;
      }
      // support reactions: element end forces rotated to global axes
      for (let blk = 0; blk < 4; blk++) {
        const node = blk < 2 ? elems[ei].a : elems[ei].b;
        if (!nodes[node].fixed) continue;
        for (let c = 0; c < 3; c++) {
          let s = 0;
          for (let mm = 0; mm < 3; mm++) s += sol.rot[ei * 9 + mm * 3 + c] * F[blk * 3 + mm];
          rf[node * 6 + (blk % 2) * 3 + c] += s;
        }
      }
    }
    for (let i = 0; i < nN; i++) {
      if (!nodes[i].fixed) continue;
      const r = react[i];
      const fz = rf[i * 6 + 2];
      if (fz > r.down) r.down = fz;
      if (-fz > r.uplift) r.uplift = -fz;
      r.shear = Math.max(r.shear, Math.hypot(rf[i * 6], rf[i * 6 + 1]));
      r.moment = Math.max(r.moment, Math.hypot(rf[i * 6 + 3], rf[i * 6 + 4], rf[i * 6 + 5]));
    }
    // serviceability
    const uG = sol.u[0];
    const uQ = sol.u[1];
    const uW = cb.wind >= 0 ? sol.u[2 + cb.wind] : null;
    let worst = 0;
    let worstNode = -1;
    for (let i = 0; i < nN; i++) {
      const dx = uG[i * 6] + uQ[i * 6] + (uW ? uW[i * 6] : 0);
      const dy = uG[i * 6 + 1] + uQ[i * 6 + 1] + (uW ? uW[i * 6 + 1] : 0);
      const dz = uG[i * 6 + 2] + uQ[i * 6 + 2] + (uW ? uW[i * 6 + 2] : 0);
      const d = Math.hypot(dx, dy, dz);
      if (d > worst) {
        worst = d;
        worstNode = i;
      }
    }
    if (worst >= maxDisp) {
      maxDisp = worst;
      maxDispNode = worstNode >= 0 ? nodeList[worstNode].id : -1;
      slsBest = ci;
    }
  });

  const cb = combos[slsBest];
  const disp = new Map<number, Vec3>();
  const uSls = new Float64Array(nN * 6);
  {
    const uG = sol.u[0];
    const uQ = sol.u[1];
    const uW = cb.wind >= 0 ? sol.u[2 + cb.wind] : null;
    for (let k = 0; k < nN * 6; k++) uSls[k] = uG[k] + uQ[k] + (uW ? uW[k] : 0);
    nodeList.forEach((n, i) => disp.set(n.id, [uSls[i * 6], uSls[i * 6 + 1], uSls[i * 6 + 2]]));
  }
  // strain energy of the governing serviceability case = 1/2 * sum over members of f . u
  let compliance = 0;
  {
    const fG = sol.forces[0];
    const fQ = sol.forces[1];
    const fW = cb.wind >= 0 ? sol.forces[2 + cb.wind] : null;
    for (let ei = 0; ei < nE; ei++) {
      const L = sol.len[ei];
      const e = elems[ei];
      // complementary energy from the end forces of a prismatic member (axial + bending + torsion)
      for (let k = 0; k < 12; k++) F[k] = fG[ei * 12 + k] + fQ[ei * 12 + k] + (fW ? fW[ei * 12 + k] : 0);
      const N = F[6];
      const T = F[9];
      const my1 = -F[4], my2 = F[10], mz1 = -F[5], mz2 = F[11];
      compliance += (N * N * L) / (2 * e.E * e.A) + (T * T * L) / (2 * e.G * e.J);
      compliance += (L / (6 * e.E * e.I)) * (my1 * my1 + my1 * my2 + my2 * my2 + mz1 * mz1 + mz1 * mz2 + mz2 * mz2);
    }
  }

  const nodeUtil = new Map<number, number>();
  edges.forEach((e, ei) => {
    edgeUtil.set(e.id, [utilA[ei], utilB[ei]]);
    nodeUtil.set(e.a, Math.max(nodeUtil.get(e.a) ?? 0, utilA[ei]));
    nodeUtil.set(e.b, Math.max(nodeUtil.get(e.b) ?? 0, utilB[ei]));
  });
  return {
    ok: true,
    edgeUtil,
    nodeUtil,
    disp,
    maxUtil,
    maxUtilEdge,
    maxDisp,
    maxDispNode,
    compliance,
    reactions: react.filter((_, i) => nodes[i].fixed),
    weight,
    governing,
    floating,
    raw: opt.keepRaw ? { nodeIds: nodeList.map((n) => n.id), uSls } : undefined,
  };
}

export const DEFAULT_LOADS: LoadParams = { wind: 0.8, windDir: 0, windEnvelope: true, tipLoad: 0, gammaG: 1.35, gammaQ: 1.5, gammaM: 1.0, target: 0.6 };
