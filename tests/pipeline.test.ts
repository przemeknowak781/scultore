import { describe, expect, it } from 'vitest';
import { GENERATORS } from '../src/core/generators/index';
import { buildFabrication, buildModel, defaultProject, runAnalysis } from '../src/core/pipeline';
import { faceArea, faceNormal, foldAngle } from '../src/core/mesh';
import { placePoint } from '../src/core/nest';
import { sheetsDxf } from '../src/core/sheets';
import { exportObj, exportStl } from '../src/core/exporters';
import { buildDossier } from '../src/core/dossier';
import type { Vec2 } from '../src/core/types';

function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return d1 * d2 < -1e-9 && d3 * d4 < -1e-9;
}
function inside(p: Vec2, poly: Vec2[]): boolean {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) r = !r;
  }
  return r;
}

for (const gen of GENERATORS) {
  describe(`pipeline: ${gen.type}`, () => {
    for (const seed of [1, 7]) {
      const project = defaultProject(gen.type, seed);
      project.skin.detail = 90;
      const model = buildModel(project);
      const mesh = model.skin.mesh;
      const fab = buildFabrication(project, model);

      it(`seed ${seed}: skin is a watertight, outward-oriented 2-manifold near the facet budget`, () => {
        expect(model.topo.bad).toBe(0);
        expect(model.volume).toBeGreaterThan(0);
        expect(model.topo.nF).toBeGreaterThan(20);
        expect(model.topo.nF).toBeLessThanOrEqual(Math.max(project.skin.plates * 1.6, project.skin.plates + 200));
        // Euler characteristic of a closed surface: V - E + F = 2 - 2g, even
        expect(Math.abs(model.topo.nV - model.topo.nE + model.topo.nF) % 2).toBe(0);
      });

      it(`seed ${seed}: plates are weldable (no knife edges, no degenerate facets) and feet are flat`, () => {
        let sharpest = 0;
        for (let e = 0; e < model.topo.nE; e++) sharpest = Math.max(sharpest, Math.abs(foldAngle(mesh, model.topo, e)));
        expect(sharpest).toBeLessThan(160);
        let base = 0;
        for (let f = 0; f < model.topo.nF; f++) {
          expect(faceArea(mesh, f)).toBeGreaterThan(1e-7);
          if (model.skin.faceBase[f]) {
            base++;
            expect(faceNormal(mesh, f)[2]).toBeLessThan(-0.999);
          }
        }
        expect(base).toBeGreaterThan(0);
        let zmin = Infinity;
        for (let i = 2; i < mesh.pos.length; i += 3) zmin = Math.min(zmin, mesh.pos[i]);
        expect(zmin).toBeCloseTo(0, 9);
      });

      it(`seed ${seed}: unfolding is an isometry that covers every facet exactly once`, () => {
        const { unf } = fab;
        const seen = new Uint8Array(model.topo.nF);
        let area = 0;
        for (const p of unf.parts) {
          expect(p.faces.length).toBeLessThanOrEqual(project.fab.maxFaces);
          p.faces.forEach((f, i) => {
            seen[f]++;
            for (let k = 0; k < 3; k++) {
              const k2 = (k + 1) % 3;
              const va = mesh.tri[f * 3 + k] * 3, vb = mesh.tri[f * 3 + k2] * 3;
              const l3 = Math.hypot(mesh.pos[va] - mesh.pos[vb], mesh.pos[va + 1] - mesh.pos[vb + 1], mesh.pos[va + 2] - mesh.pos[vb + 2]) * 1000;
              const l2 = Math.hypot(p.uv[i * 6 + k * 2] - p.uv[i * 6 + k2 * 2], p.uv[i * 6 + k * 2 + 1] - p.uv[i * 6 + k2 * 2 + 1]);
              expect(Math.abs(l2 - l3)).toBeLessThan(1e-6 * Math.max(1, l3));
            }
          });
          area += p.area;
          // one closed outline made of exactly the part's seam edges
          let boundary = 0;
          for (const f of p.faces) for (let k = 0; k < 3; k++) if (unf.edgeSeam[model.topo.faceE[f * 3 + k]] >= 0) boundary++;
          expect(p.outline.length).toBe(boundary);
          // no bend sharper than the workshop limit
          for (const fold of p.folds) expect(Math.abs(fold.angle)).toBeLessThanOrEqual(project.fab.maxFold + 1e-9);
        }
        expect(Array.from(seen).every((c) => c === 1)).toBe(true);
        expect(area / 1e6).toBeCloseTo(model.area, 6);
        // every seam is listed on exactly two outline edges
        const count = new Int32Array(unf.seams.length);
        for (const p of unf.parts) for (const s of p.outlineSeam) count[s]++;
        expect(Array.from(count).every((c) => c === 2)).toBe(true);
        expect(unf.seams.length + unf.stats.folds + unf.stats.flats).toBe(model.topo.nE);
      });

      it(`seed ${seed}: flat patterns do not overlap themselves`, () => {
        for (const p of fab.unf.parts) {
          const n = p.outline.length;
          for (let i = 0; i < n; i++)
            for (let j = i + 2; j < n; j++) {
              if (i === 0 && j === n - 1) continue;
              expect(segmentsCross(p.outline[i], p.outline[(i + 1) % n], p.outline[j], p.outline[(j + 1) % n])).toBe(false);
            }
        }
      });

      it(`seed ${seed}: nesting keeps every part on its sheet and apart from the others`, () => {
        const { unf, nesting } = fab;
        const m = project.fab.margin - 0.01;
        for (const sh of nesting.sheets) {
          expect(sh.oversize).toBeFalsy();
          const polys = sh.parts.map((pi) => unf.parts[pi].outline.map((q) => placePoint(nesting.placed[pi], q)));
          for (const poly of polys) for (const q of poly) {
            expect(q[0]).toBeGreaterThanOrEqual(m);
            expect(q[1]).toBeGreaterThanOrEqual(m);
            expect(q[0]).toBeLessThanOrEqual(sh.w - m);
            expect(q[1]).toBeLessThanOrEqual(sh.h - m);
          }
          for (let a = 0; a < polys.length; a++)
            for (let b = a + 1; b < polys.length; b++) {
              const A = polys[a], B = polys[b];
              let hit = inside(A[0], B) || inside(B[0], A);
              for (let i = 0; i < A.length && !hit; i++)
                for (let j = 0; j < B.length && !hit; j++) hit = segmentsCross(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length]);
              expect(hit).toBe(false);
            }
        }
      });

      it(`seed ${seed}: the build sequence places every part once and always onto something`, () => {
        const { plan, unf } = fab;
        const placed = new Set<number>();
        let loose = 0;
        for (const st of plan.steps) {
          for (const p of st.parts) {
            expect(placed.has(p)).toBe(false);
            if (placed.size && !unf.parts[p].base) {
              const touches = unf.seams.some((s) => (s.parts[0] === p && placed.has(s.parts[1])) || (s.parts[1] === p && placed.has(s.parts[0])));
              if (!touches) loose++;
            }
          }
          st.parts.forEach((p) => placed.add(p));
        }
        expect(placed.size).toBe(unf.parts.length);
        expect(plan.steps.reduce((s, st) => s + st.welds.length, 0)).toBe(unf.seams.length);
        // after the base plates, no part is ever fitted in mid-air
        expect(loose).toBe(0);
      });

      it(`seed ${seed}: analysis runs and the exports are well formed`, () => {
        const a = runAnalysis(project, model);
        expect(a.ok).toBe(true);
        expect(a.maxUtil).toBeGreaterThan(0);
        expect(Number.isFinite(a.maxDisp)).toBe(true);
        const dxf = sheetsDxf(fab.sheets);
        expect(dxf.startsWith('0\nSECTION')).toBe(true);
        expect(dxf.trimEnd().endsWith('EOF')).toBe(true);
        expect((dxf.match(/\nPOLYLINE\n/g) ?? []).length).toBeGreaterThanOrEqual(fab.unf.parts.length);
        expect(exportStl(mesh).byteLength).toBe(84 + model.topo.nF * 50);
        expect(exportObj(mesh, fab.unf).split('\n').filter((l) => l.startsWith('f ')).length).toBe(model.topo.nF);
        const html = buildDossier(project, model, fab, a);
        expect(html.includes('Assembly sequence')).toBe(true);
        expect(html.includes('NaN')).toBe(false);
      });
    }
  });
}

describe('weld-prep setback', () => {
  it('trims only convex seams, by t * tan(fold / 2), and never grows a part', async () => {
    const { setbackOutline } = await import('../src/core/sheets');
    const project = defaultProject('arbor', 4);
    project.skin.detail = 90;
    const model = buildModel(project);
    const fab = buildFabrication(project, model);
    const area = (poly: Vec2[]) => Math.abs(poly.reduce((s, p, i) => s + p[0] * poly[(i + 1) % poly.length][1] - poly[(i + 1) % poly.length][0] * p[1], 0)) / 2;
    const distToBoundary = (p: Vec2, poly: Vec2[]) => {
      let best = Infinity;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l2));
        best = Math.min(best, Math.hypot(p[0] - a[0] - t * (b[0] - a[0]), p[1] - a[1] - t * (b[1] - a[1])));
      }
      return best;
    };
    let trimmed = 0;
    for (const part of fab.unf.parts) {
      const cut = setbackOutline(part, fab.unf, 3);
      const a0 = area(part.outline);
      const a1 = area(cut);
      expect(a1).toBeLessThanOrEqual(a0 + 1e-6);
      if (a1 < a0 - 1e-6) trimmed++;
      // the trimmed outline never leaves the theoretical one
      for (const q of cut) expect(inside(q, part.outline) || distToBoundary(q, part.outline) < 1e-6).toBe(true);
      // a part without convex seams is left exactly as it was
      if (part.outlineSeam.every((sm) => fab.unf.seams[sm].angle <= 1)) expect(cut).toBe(part.outline);
    }
    expect(trimmed).toBeGreaterThan(fab.unf.parts.length / 2);
  });
});

describe('reproducibility', () => {
  it('the same seed always gives the same skeleton, whatever ran before', async () => {
    const { generateSkeleton } = await import('../src/core/pipeline');
    const sig = (type: string, seed: number) => JSON.stringify(generateSkeleton(defaultProject(type, seed)));
    for (const gen of GENERATORS) {
      const first = sig(gen.type, 4);
      for (let i = 0; i < 40; i++) {
        for (const other of GENERATORS) sig(other.type, 100 + i);
        expect(sig(gen.type, 4)).toBe(first);
      }
    }
  });

  it('no generator shuffles with a random sort comparator', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const dir = path.resolve(__dirname, '../src/core');
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const f of walk(dir)) {
      const src = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(/sort\(\s*\(\s*\)\s*=>/.test(src), f).toBe(false);
    }
  });
});

describe('folding a part between built and flat', () => {
  it('is the built shape at t = 1, a flat isometric sheet at t = 0, and rigid per facet in between', async () => {
    const { foldedPart } = await import('../src/core/unfold');
    const project = defaultProject('arbor', 4);
    project.skin.detail = 90;
    const model = buildModel(project);
    const fab = buildFabrication(project, model);
    const mesh = model.skin.mesh;
    const part = fab.unf.parts.filter((p) => !p.base).sort((a, b) => b.faces.length - a.faces.length)[0];
    expect(part.faces.length).toBeGreaterThan(4);
    const d = (q: Float64Array, i: number, j: number) => Math.hypot(q[i * 3] - q[j * 3], q[i * 3 + 1] - q[j * 3 + 1], q[i * 3 + 2] - q[j * 3 + 2]);
    // t = 1: nothing moves
    const built = foldedPart(mesh, model.topo, part, 1);
    part.faces.forEach((f, i) => {
      for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) expect(built[i * 9 + k * 3 + c]).toBeCloseTo(mesh.pos[mesh.tri[f * 3 + k] * 3 + c], 9);
    });
    for (const t of [0.6, 0.3, 0]) {
      const q = foldedPart(mesh, model.topo, part, t);
      // every facet keeps its edge lengths
      part.faces.forEach((_, i) => {
        for (let k = 0; k < 3; k++) expect(d(q, i * 3 + k, i * 3 + ((k + 1) % 3))).toBeCloseTo(d(built, i * 3 + k, i * 3 + ((k + 1) % 3)), 9);
      });
    }
    // t = 0: all corners in one plane, and every corner-to-corner distance matches the flat pattern
    const flat = foldedPart(mesh, model.topo, part, 0);
    const n = part.faces.length * 3;
    const ux = flat[3] - flat[0], uy = flat[4] - flat[1], uz = flat[5] - flat[2];
    const vx = flat[6] - flat[0], vy = flat[7] - flat[1], vz = flat[8] - flat[2];
    const nrm = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const nl = Math.hypot(nrm[0], nrm[1], nrm[2]);
    for (let i = 0; i < n; i++) expect(Math.abs((flat[i * 3] - flat[0]) * nrm[0] + (flat[i * 3 + 1] - flat[1]) * nrm[1] + (flat[i * 3 + 2] - flat[2]) * nrm[2]) / nl).toBeLessThan(1e-9);
    for (let i = 0; i < n; i += 5)
      for (let j = i + 1; j < n; j += 7) {
        const p2 = Math.hypot(part.uv[i * 2] - part.uv[j * 2], part.uv[i * 2 + 1] - part.uv[j * 2 + 1]);
        expect(d(flat, i, j) * 1000).toBeCloseTo(p2, 5);
      }
  });
});
