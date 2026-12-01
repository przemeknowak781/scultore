import { type Project, STEEL, type Skeleton, type Vec3 } from './types';
import { defaultParams, getGenerator } from './generators/index';
import { type SkinResult, buildSkin } from './skin';
import { type Topology, buildTopology, faceArea, meshBounds, meshVolume } from './mesh';
import { type Unfolding, unfold } from './unfold';
import { type Nesting, nest } from './nest';
import { type SheetDrawing, drawSheets } from './sheets';
import { type AssemblyPlan, planAssembly } from './assembly';
import { type Analysis, DEFAULT_LOADS, analyse } from './fea/analyse';

export interface Model {
  skin: SkinResult;
  topo: Topology;
  bounds: { min: Vec3; max: Vec3 };
  /** Steel surface in m2. */
  area: number;
  /** Enclosed volume in m3. */
  volume: number;
  /** Skin area attributed to each skeleton edge (m2). */
  edgeArea: Map<number, number>;
}

export interface Fabrication {
  unf: Unfolding;
  nesting: Nesting;
  sheets: SheetDrawing[];
  plan: AssemblyPlan;
}

export interface Summary {
  width: number;
  depth: number;
  height: number;
  plates: number;
  area: number;
  weight: number;
  parts?: number;
  seams?: number;
  weldM?: number;
  folds?: number;
  foldM?: number;
  sheets?: number;
  nestEff?: number;
  util?: number;
  drift?: number;
}

export function defaultProject(type = 'arbor', seed = 4): Project {
  const gen = { type, seed, params: defaultParams(type) };
  const p: Project = {
    version: 1,
    name: 'Untitled sculpture',
    generator: gen,
    skeleton: { nodes: [], edges: [] },
    skin: { blend: 0.5, plates: 360, regularity: 0.3, noise: 0.12, noiseScale: 0.6, detail: 110 },
    material: { thickness: 3, grade: 'Corten', finish: 'corten', color: '#e2492e' },
    fab: { sheetW: 1500, sheetH: 3000, margin: 10, gap: 8, maxFaces: 12, maxFold: 95, maxPart: 1500, scale: 1, tabs: false, markSide: 'inside', labelSize: 14, setback: true },
    loads: { ...DEFAULT_LOADS },
  };
  p.skeleton = generateSkeleton(p);
  return p;
}

export function generateSkeleton(project: Project): Skeleton {
  const g = getGenerator(project.generator.type);
  const params = { ...defaultParams(g.type), ...project.generator.params };
  return g.generate(params, project.generator.seed);
}

/** Longest plate edge (m) that still fits the stock and the handling limit. */
export function maxPlateEdge(project: Project): number {
  const f = project.fab;
  const tab = f.tabs ? f.labelSize * 2.2 : 0;
  const short = Math.min(f.sheetW, f.sheetH) - 2 * f.margin - 2 * tab - 12;
  const long = Math.max(f.sheetW, f.sheetH) - 2 * f.margin - 2 * tab - 12;
  // a triangle's shortest altitude is at most sqrt(3)/2 of its longest edge, so this always fits
  return Math.min(f.maxPart, long, short * 1.15) / (1000 * f.scale);
}

export function buildModel(project: Project, draft = false): Model {
  const skin = buildSkin(project.skeleton, project.skin, { seed: project.generator.seed, draft, maxEdge: maxPlateEdge(project) });
  const topo = buildTopology(skin.mesh);
  const edgeArea = new Map<number, number>();
  let area = 0;
  for (let f = 0; f < topo.nF; f++) {
    const a = faceArea(skin.mesh, f);
    area += a;
    edgeArea.set(skin.faceEdge[f], (edgeArea.get(skin.faceEdge[f]) ?? 0) + a);
  }
  const bounds = topo.nF ? meshBounds(skin.mesh) : { min: [0, 0, 0] as Vec3, max: [1, 1, 1] as Vec3 };
  return { skin, topo, bounds, area, volume: topo.nF ? meshVolume(skin.mesh) : 0, edgeArea };
}

export function buildFabrication(project: Project, model: Model): Fabrication {
  const f = project.fab;
  const tabDepth = f.tabs ? f.labelSize * 2.2 : 0;
  const unf = unfold(model.skin.mesh, model.topo, {
    maxFaces: f.maxFaces,
    maxFold: f.maxFold,
    maxPart: f.maxPart,
    sheetW: f.sheetW - 2 * f.margin - 2 * tabDepth - 12,
    sheetH: f.sheetH - 2 * f.margin - 2 * tabDepth - 12,
    scale: f.scale,
    mirror: f.markSide === 'inside',
    group: model.skin.faceChain,
    base: model.skin.faceBase,
  });
  const nesting = nest(unf.parts, { sheetW: f.sheetW, sheetH: f.sheetH, margin: f.margin + tabDepth, gap: f.gap + 2 * tabDepth });
  const sheets = drawSheets(unf, nesting, { labelSize: f.labelSize, tabs: f.tabs, name: project.name, setback: f.setback && f.scale === 1 && !f.tabs ? project.material.thickness : 0 });
  const perStep = Math.max(1, Math.ceil(unf.parts.length / 120));
  const plan = planAssembly(model.skin.mesh, unf, project.skeleton, model.skin.chains, model.skin.faceChain, perStep);
  return { unf, nesting, sheets, plan };
}

export function runAnalysis(project: Project, model?: Model | null): Analysis {
  return analyse(project.skeleton, project.material, project.loads, { edgeArea: model?.edgeArea, keepRaw: true });
}

export function summarise(project: Project, model: Model, fab?: Fabrication | null, analysis?: Analysis | null): Summary {
  const b = model.bounds;
  const steel = STEEL[project.material.grade];
  const s: Summary = {
    width: b.max[0] - b.min[0],
    depth: b.max[1] - b.min[1],
    height: b.max[2] - b.min[2],
    plates: model.topo.nF,
    area: model.area,
    weight: model.area * (project.material.thickness / 1000) * steel.rho,
  };
  if (fab) {
    s.parts = fab.unf.stats.parts;
    s.seams = fab.unf.stats.seams;
    s.weldM = fab.unf.stats.weldMM / 1000;
    s.folds = fab.unf.stats.folds;
    s.foldM = fab.unf.stats.foldMM / 1000;
    s.sheets = fab.nesting.sheets.length;
    s.nestEff = fab.nesting.efficiency;
  }
  if (analysis?.ok) {
    s.util = analysis.maxUtil;
    s.drift = analysis.maxDisp;
  }
  return s;
}
