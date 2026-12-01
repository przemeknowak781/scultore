// Dev helper: full pipeline -> tmp/dossier.html (+ model exports in tmp/)
import { writeFileSync } from 'node:fs';
import { buildFabrication, buildModel, defaultProject, runAnalysis, summarise } from '../src/core/pipeline';
import { buildDossier } from '../src/core/dossier';
import { exportDxf3d, exportObj, exportStl } from '../src/core/exporters';
import { sheetsDxf } from '../src/core/sheets';

const type = process.argv[2] ?? 'arbor';
const seed = +(process.argv[3] ?? 4);
const project = defaultProject(type, seed);
project.name = 'Arbor No. 4';
let t = Date.now();
const model = buildModel(project);
console.log('model ms', Date.now() - t, model.skin.info);
t = Date.now();
const analysis = runAnalysis(project, model);
console.log('analysis ms', Date.now() - t, analysis.ok, analysis.maxUtil.toFixed(3), analysis.message ?? '');
t = Date.now();
const fab = buildFabrication(project, model);
console.log('fab ms', Date.now() - t, fab.unf.stats, 'steps', fab.plan.steps.length, 'groups', fab.plan.groups.length);
console.log(summarise(project, model, fab, analysis));
t = Date.now();
const html = buildDossier(project, model, fab, analysis);
console.log('dossier ms', Date.now() - t, 'bytes', html.length);
writeFileSync('tmp/dossier.html', html);
writeFileSync('tmp/model.obj', exportObj(model.skin.mesh, fab.unf));
writeFileSync('tmp/model.stl', exportStl(model.skin.mesh));
writeFileSync('tmp/model3d.dxf', exportDxf3d(model.skin.mesh, fab.unf));
writeFileSync('tmp/sheets.dxf', sheetsDxf(fab.sheets));
