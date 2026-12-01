// Headless generation: the whole pipeline without a browser.
//
//   npx tsx scripts/generate.ts [generator] [seed] [outDir]
//   npx tsx scripts/generate.ts flux 5 out/flux-5
//
// Writes the model (OBJ, STL, 3D DXF), the cut sheets (DXF + SVG), the parts schedule (CSV),
// the fabrication dossier (HTML, print to PDF) and the project file that reopens in the app.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildFabrication, buildModel, defaultProject, runAnalysis, summarise } from '../src/core/pipeline';
import { buildDossier } from '../src/core/dossier';
import { exportDxf3d, exportObj, exportPartsCsv, exportStl } from '../src/core/exporters';
import { sheetSvg, sheetsDxf } from '../src/core/sheets';
import { STEEL } from '../src/core/types';
import { GENERATORS } from '../src/core/generators/index';

const [type = 'arbor', seedArg = '4', out = `out/${type}-${seedArg}`] = process.argv.slice(2);
if (!GENERATORS.some((g) => g.type === type)) {
  console.error(`Unknown generator "${type}". Available: ${GENERATORS.map((g) => g.type).join(', ')}`);
  process.exit(1);
}
const project = defaultProject(type, Number(seedArg) || 1);
project.name = `${type[0].toUpperCase()}${type.slice(1)} No. ${project.generator.seed}`;

const t0 = Date.now();
const model = buildModel(project);
const analysis = runAnalysis(project, model);
const fab = buildFabrication(project, model);
const s = summarise(project, model, fab, analysis);

mkdirSync(join(out, 'cut'), { recursive: true });
const base = project.name.replace(/[^\w-]+/g, '-').toLowerCase();
writeFileSync(join(out, `${base}.obj`), exportObj(model.skin.mesh, fab.unf, project.name));
writeFileSync(join(out, `${base}.stl`), exportStl(model.skin.mesh));
writeFileSync(join(out, `${base}-3d.dxf`), exportDxf3d(model.skin.mesh, fab.unf));
writeFileSync(join(out, 'cut', `${base}-sheets.dxf`), sheetsDxf(fab.sheets));
fab.sheets.forEach((sh, i) => writeFileSync(join(out, 'cut', `sheet-${String(i + 1).padStart(2, '0')}.svg`), sheetSvg(sh, { width: 1500 })));
writeFileSync(join(out, `${base}-parts.csv`), exportPartsCsv(fab.unf, project.material.thickness, STEEL[project.material.grade].rho));
writeFileSync(join(out, `${base}-dossier.html`), buildDossier(project, model, fab, analysis));
writeFileSync(join(out, `${base}.scultore.json`), JSON.stringify(project, null, 1));

console.log(`${project.name}: ${s.height.toFixed(2)} m tall, ${s.plates} plates, ${Math.round(s.weight)} kg`);
console.log(`  ${s.parts} parts, ${s.weldM?.toFixed(1)} m of weld, ${s.folds} bends, ${s.sheets} sheets (${Math.round((s.nestEff ?? 0) * 100)} % yield)`);
console.log(analysis.ok ? `  utilisation ${Math.round(analysis.maxUtil * 100)} %, drift ${(analysis.maxDisp * 1000).toFixed(1)} mm (${analysis.governing})` : `  analysis: ${analysis.message}`);
console.log(`  written to ${out} in ${Date.now() - t0} ms`);
