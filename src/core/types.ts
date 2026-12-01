// Shared data model. Geometry is in metres, Z up. Fabrication output is converted to millimetres.

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];

export type Tag = 'gen' | 'user' | 'fea';

/** A skeleton joint: position + outer radius of the skin around it. */
export interface SkNode {
  id: number;
  p: Vec3;
  r: number;
  /** Anchored to the foundation (all 6 DOF fixed in the analysis). */
  support?: boolean;
  /** Extra point load in newtons (global axes). */
  load?: Vec3;
  tag?: Tag;
}

export interface SkEdge {
  id: number;
  a: number;
  b: number;
  tag?: Tag;
}

/** The editable definition of a sculpture: a graph that the skin is wrapped around. */
export interface Skeleton {
  nodes: SkNode[];
  edges: SkEdge[];
}

/** Indexed triangle mesh (closed, outward-oriented, 2-manifold after skinning). */
export interface Mesh {
  pos: Float64Array;
  tri: Uint32Array;
}

export interface SkinParams {
  /** Smooth-union radius as a fraction of the mean skeleton radius. 0 = hard joints, 1 = webbed. */
  blend: number;
  /** Target number of triangular facets (plates before folding). */
  plates: number;
  /** 0 = long facets following the branches, 1 = even, crystal-like facets. */
  regularity: number;
  /** Cross-section irregularity (0..1). */
  noise: number;
  /** Feature size of the irregularity in metres. */
  noiseScale: number;
  /** Sampling density of the implicit surface (cells along the longest side). */
  detail: number;
}

export interface MaterialParams {
  /** Plate thickness in millimetres. */
  thickness: number;
  grade: 'S235' | 'S355' | 'Corten' | 'Inox304';
  finish: 'corten' | 'raw' | 'stainless' | 'painted';
  color: string;
}

export interface FabParams {
  sheetW: number; // mm
  sheetH: number; // mm
  margin: number; // mm, sheet edge margin
  gap: number; // mm, spacing between parts
  /** Max faces folded into one part (1 = every plate is cut separately and welded). */
  maxFaces: number;
  /** Largest fold angle the workshop bends (degrees). Sharper edges become welded seams. */
  maxFold: number;
  /** Largest part dimension in mm (handling / press brake limit). */
  maxPart: number;
  /** Drawing scale: 1 = full size steel; e.g. 0.1 = 1:10 paper maquette. */
  scale: number;
  /** Add glue tabs (paper maquette mode). */
  tabs: boolean;
  /** Side of the plate the etched labels are on. */
  markSide: 'inside' | 'outside';
  /**
   * Trim convex seam edges by t * tan(fold / 2) so the inner corners of the two plates meet and an
   * open V-groove is left on the outside for the weld (the mesh is the outer face of the steel).
   */
  setback?: boolean;
  labelSize: number; // mm text height
}

export interface LoadParams {
  /** Peak wind pressure in kN/m2. */
  wind: number;
  /** Wind azimuth in degrees (direction the wind blows towards, from +X counter-clockwise). */
  windDir: number;
  /** Check all 8 wind directions and keep the worst. */
  windEnvelope: boolean;
  /** Extra vertical load on every tip in kN (ice, climbing, maintenance). */
  tipLoad: number;
  /** Partial factors. */
  gammaG: number;
  gammaQ: number;
  gammaM: number;
  /** Target utilisation for automatic sizing. */
  target: number;
}

export interface GeneratorState {
  type: string;
  seed: number;
  params: Record<string, number | string>;
}

export interface Project {
  version: 1;
  name: string;
  generator: GeneratorState;
  skeleton: Skeleton;
  skin: SkinParams;
  material: MaterialParams;
  fab: FabParams;
  loads: LoadParams;
}

export const STEEL: Record<MaterialParams['grade'], { E: number; G: number; rho: number; fy: number; label: string }> = {
  S235: { E: 210e9, G: 81e9, rho: 7850, fy: 235e6, label: 'S235 structural steel' },
  S355: { E: 210e9, G: 81e9, rho: 7850, fy: 355e6, label: 'S355 structural steel' },
  Corten: { E: 210e9, G: 81e9, rho: 7850, fy: 355e6, label: 'S355J2W weathering steel' },
  Inox304: { E: 200e9, G: 77e9, rho: 7900, fy: 210e6, label: '1.4301 stainless steel' },
};
