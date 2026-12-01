import { describe, expect, it } from 'vitest';
import { type FElem, type FNode, solveFrame } from '../src/core/fea/frame';
import { analyse, DEFAULT_LOADS } from '../src/core/fea/analyse';
import type { Skeleton, Vec3 } from '../src/core/types';
import { defaultParams, getGenerator } from '../src/core/generators/index';

const E = 210e9, G = 81e9, A = 2e-3, I = 4e-6, J = 8e-6;

/** A straight member of length L along `dir`, split into n elements, fixed at the start. */
function cantilever(L: number, n: number, dir: Vec3, fixEnd = false): { nodes: FNode[]; elems: FElem[] } {
  const l = Math.hypot(...dir);
  const d = dir.map((v) => v / l) as Vec3;
  const nodes: FNode[] = [];
  const elems: FElem[] = [];
  for (let i = 0; i <= n; i++) nodes.push({ p: [d[0] * L * i / n, d[1] * L * i / n, d[2] * L * i / n], fixed: i === 0 || (fixEnd && i === n) });
  for (let i = 0; i < n; i++) elems.push({ a: i, b: i + 1, E, G, A, I, J });
  return { nodes, elems };
}
const perpTo = (d: Vec3): Vec3 => {
  const l = Math.hypot(...d);
  const x = d.map((v) => v / l) as Vec3;
  const r: Vec3 = Math.abs(x[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const c: Vec3 = [x[1] * r[2] - x[2] * r[1], x[2] * r[0] - x[0] * r[2], x[0] * r[1] - x[1] * r[0]];
  const cl = Math.hypot(...c);
  return c.map((v) => v / cl) as Vec3;
};

describe('frame solver vs closed-form beam theory', () => {
  for (const dir of [[1, 0, 0], [0, 0, 1], [1, 2, 3], [-2, 1, 0.5]] as Vec3[]) {
    it(`cantilever tip load, axis ${dir.join(',')}`, () => {
      const L = 2.5, n = 5, P = 1200;
      const { nodes, elems } = cantilever(L, n, dir);
      const t = perpTo(dir);
      const load = new Float64Array(nodes.length * 6);
      load.set([t[0] * P, t[1] * P, t[2] * P], n * 6);
      const s = solveFrame(nodes, elems, [load], [null]);
      expect(s.ok).toBe(true);
      const u = s.u[0];
      const defl = u[n * 6] * t[0] + u[n * 6 + 1] * t[1] + u[n * 6 + 2] * t[2];
      expect(defl).toBeCloseTo((P * L ** 3) / (3 * E * I), 9);
      const rot = Math.hypot(u[n * 6 + 3], u[n * 6 + 4], u[n * 6 + 5]);
      expect(rot).toBeCloseTo((P * L * L) / (2 * E * I), 9);
      // root bending moment = P * L
      const f = s.forces[0];
      expect(Math.hypot(f[4], f[5])).toBeCloseTo(P * L, 4);
    });
  }

  it('axial stretch and torsion', () => {
    const L = 3, n = 3;
    const { nodes, elems } = cantilever(L, n, [1, 1, 1]);
    const d = 1 / Math.sqrt(3);
    const load = new Float64Array(nodes.length * 6);
    load.set([d * 5000, d * 5000, d * 5000, d * 700, d * 700, d * 700], n * 6);
    const s = solveFrame(nodes, elems, [load], [null]);
    const u = s.u[0];
    expect((u[n * 6] + u[n * 6 + 1] + u[n * 6 + 2]) * d).toBeCloseTo((5000 * L) / (E * A), 10);
    expect((u[n * 6 + 3] + u[n * 6 + 4] + u[n * 6 + 5]) * d).toBeCloseTo((700 * L) / (G * J), 9);
  });

  it('cantilever under uniform load (consistent nodal loads)', () => {
    const L = 4, n = 1, q = 350;
    const { nodes, elems } = cantilever(L, n, [1, 0, 0]);
    const s = solveFrame(nodes, elems, [new Float64Array(nodes.length * 6)], [[[0, 0, -q]]]);
    expect(s.u[0][n * 6 + 2]).toBeCloseTo(-(q * L ** 4) / (8 * E * I), 9);
    // root moment q L^2 / 2, root shear q L
    const f = s.forces[0];
    expect(Math.hypot(f[4], f[5])).toBeCloseTo((q * L * L) / 2, 5);
    expect(Math.hypot(f[1], f[2])).toBeCloseTo(q * L, 6);
  });

  it('fixed-fixed beam under uniform load', () => {
    const L = 6, n = 2, q = 500;
    const { nodes, elems } = cantilever(L, n, [0, 1, 0], true);
    const s = solveFrame(nodes, elems, [new Float64Array(nodes.length * 6)], [[[0, 0, -q], [0, 0, -q]]]);
    expect(s.u[0][1 * 6 + 2]).toBeCloseTo(-(q * L ** 4) / (384 * E * I), 9);
    expect(Math.hypot(s.forces[0][4], s.forces[0][5])).toBeCloseTo((q * L * L) / 12, 5);
  });

  it('reports a mechanism instead of returning garbage', () => {
    const nodes: FNode[] = [{ p: [0, 0, 0], fixed: true }, { p: [1, 0, 0], fixed: false }, { p: [5, 0, 0], fixed: false }, { p: [6, 0, 0], fixed: false }];
    const elems: FElem[] = [{ a: 0, b: 1, E, G, A, I, J }, { a: 2, b: 3, E, G, A, I, J }];
    const s = solveFrame(nodes, elems, [new Float64Array(24)], [null]);
    expect(s.ok).toBe(false);
  });
});

describe('sculpture analysis', () => {
  it('vertical reactions balance the factored self-weight', () => {
    const sk = getGenerator('arbor').generate(defaultParams('arbor'), 4);
    const a = analyse(sk, { thickness: 4, grade: 'S355', finish: 'corten', color: '#b5653a' }, { ...DEFAULT_LOADS, wind: 0, windEnvelope: false });
    expect(a.ok).toBe(true);
    const down = a.reactions.reduce((s, r) => s + r.down - r.uplift, 0);
    expect(down).toBeCloseTo(a.weight * 9.81 * DEFAULT_LOADS.gammaG, 3);
    expect(a.maxUtil).toBeGreaterThan(0);
    expect(a.maxDisp).toBeGreaterThan(0);
  });

  it('a simple post under wind matches hand calculation', () => {
    // 3 m vertical limb, r = 0.1 m: M_base = gammaQ * q*Cf*D * L^2/2
    const sk: Skeleton = { nodes: [{ id: 0, p: [0, 0, 0], r: 0.1, support: true }, { id: 1, p: [0, 0, 1.5], r: 0.1 }, { id: 2, p: [0, 0, 3], r: 0.1 }], edges: [{ id: 0, a: 0, b: 1 }, { id: 1, a: 1, b: 2 }] };
    const a = analyse(sk, { thickness: 4, grade: 'S355', finish: 'raw', color: '#888' }, { ...DEFAULT_LOADS, wind: 1, windEnvelope: false });
    const M = 1.5 * (1000 * 1.3 * 0.2) * 3 * 3 / 2;
    expect(a.reactions[0].moment).toBeCloseTo(M, 4);
    expect(a.reactions[0].shear).toBeCloseTo(1.5 * 1000 * 1.3 * 0.2 * 3, 4);
  });
});
