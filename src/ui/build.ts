import type { Project } from '../core/types';
import { type Fabrication, type Model, buildFabrication, buildModel, runAnalysis } from '../core/pipeline';
import type { Analysis } from '../core/fea/analyse';

export interface BuildRequest {
  project: Project;
  /** Coarse, fast skin while the user is dragging. */
  draft: boolean;
  wantFab: boolean;
}

export interface BuildResult {
  model: Model;
  analysis: Analysis;
  fab: Fabrication | null;
  draft: boolean;
  ms: number;
}

/** The whole pipeline for one project state. Runs in a worker (or inline as a fallback). */
export function runBuild(req: BuildRequest): BuildResult {
  const t0 = Date.now();
  const model = buildModel(req.project, req.draft);
  const analysis = runAnalysis(req.project, model);
  const fab = req.wantFab && model.topo.nF > 0 ? buildFabrication(req.project, model) : null;
  return { model, analysis, fab, draft: req.draft, ms: Date.now() - t0 };
}
