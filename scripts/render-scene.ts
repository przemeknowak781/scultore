// Scene file for the photoreal render (scripts/render.py, Blender Cycles).
//
//   npx tsx scripts/render-scene.ts [generator | project.scultore.json] [seed] [out.json]
//
// Besides the plate mesh it carries what makes steel look fabricated: which plate belongs to
// which part, and every weld seam as a line, so the renderer can lay a bead along it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildFabrication, buildModel, defaultProject } from '../src/core/pipeline';
import { meshBounds } from '../src/core/mesh';
import type { Project } from '../src/core/types';

const [what = 'arbor', seedArg = '4', outArg] = process.argv.slice(2);
let project: Project;
if (what.endsWith('.json')) project = JSON.parse(readFileSync(what, 'utf8')) as Project;
else {
  project = defaultProject(what, Number(seedArg) || 1);
  project.name = `${what[0].toUpperCase()}${what.slice(1)} No. ${project.generator.seed}`;
}
const out = outArg ?? `out/render/${project.name.replace(/[^\w-]+/g, '-').toLowerCase()}.scene.json`;

const model = buildModel(project);
const fab = buildFabrication(project, model);
const { mesh, faceBase } = model.skin;
const topo = model.topo;
const r5 = (v: number) => Math.round(v * 1e5) / 1e5;

const seams: number[][] = [];
for (const s of fab.unf.seams) {
  const a = topo.edgeV[s.edge * 2];
  const b = topo.edgeV[s.edge * 2 + 1];
  // seams along the ground are under the base plates: nothing to see
  if (Math.abs(mesh.pos[a * 3 + 2]) < 1e-6 && Math.abs(mesh.pos[b * 3 + 2]) < 1e-6) continue;
  seams.push([r5(mesh.pos[a * 3]), r5(mesh.pos[a * 3 + 1]), r5(mesh.pos[a * 3 + 2]), r5(mesh.pos[b * 3]), r5(mesh.pos[b * 3 + 1]), r5(mesh.pos[b * 3 + 2]), Math.round(s.angle)]);
}

// feet: where the base plates touch the ground (for rust run-off on the paving)
const feet: number[][] = [];
for (const n of project.skeleton.nodes) if (Math.abs(n.p[2]) < 0.02) feet.push([r5(n.p[0]), r5(n.p[1]), r5(n.r)]);

const b = meshBounds(mesh);
const scene = {
  name: project.name,
  thickness: project.material.thickness,
  bounds: { min: b.min.map(r5), max: b.max.map(r5) },
  verts: Array.from(mesh.pos, r5),
  tris: Array.from(mesh.tri),
  facePart: Array.from(fab.unf.facePart),
  faceBase: Array.from(faceBase),
  parts: fab.unf.parts.length,
  seams,
  feet,
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(scene));
console.log(`${project.name}: ${mesh.tri.length / 3} plates, ${fab.unf.parts.length} parts, ${seams.length} visible seams, ${feet.length} feet -> ${out}`);
