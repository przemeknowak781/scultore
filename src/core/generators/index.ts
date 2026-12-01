import type { Skeleton } from '../types';
import { type ArborParams, generateArbor } from './arbor';
import { ENVELOPES, type ReticulumParams, generateReticulum } from './reticulum';
import { type FluxParams, generateFlux } from './flux';

export interface ParamDef {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  def: number;
  unit?: string;
  /** Named choices (value = index). */
  options?: string[];
  group?: string;
}

export interface GeneratorDef {
  type: string;
  label: string;
  blurb: string;
  params: ParamDef[];
  generate(params: Record<string, number | string>, seed: number): Skeleton;
}

const arbor: GeneratorDef = {
  type: 'arbor',
  label: 'Arbor',
  blurb: 'Legs, a knot, limbs that split, wander and fuse back together',
  params: [
    { key: 'height', label: 'Height', min: 1, max: 8, step: 0.1, def: 3.4, unit: 'm', group: 'Size' },
    { key: 'spread', label: 'Footprint', min: 0.08, max: 0.6, step: 0.01, def: 0.3, group: 'Size' },
    { key: 'radius', label: 'Trunk radius', min: 0.05, max: 0.4, step: 0.005, def: 0.17, unit: 'm', group: 'Size' },
    { key: 'legs', label: 'Legs', min: 1, max: 6, step: 1, def: 3, group: 'Base' },
    { key: 'coreHeight', label: 'Knot height', min: 0.12, max: 0.7, step: 0.01, def: 0.34, group: 'Base' },
    { key: 'levels', label: 'Generations', min: 1, max: 4, step: 1, def: 3, group: 'Branching' },
    { key: 'splits', label: 'Splits', min: 1, max: 3, step: 0.1, def: 2, group: 'Branching' },
    { key: 'angle', label: 'Split angle', min: 10, max: 85, step: 1, def: 40, unit: '°', group: 'Branching' },
    { key: 'twist', label: 'Twist', min: 0, max: 180, step: 1, def: 90, unit: '°', group: 'Branching' },
    { key: 'lengthRatio', label: 'Length ratio', min: 0.45, max: 1, step: 0.01, def: 0.8, group: 'Branching' },
    { key: 'taper', label: 'Taper', min: 0.45, max: 1, step: 0.01, def: 0.74, group: 'Branching' },
    { key: 'wander', label: 'Wander', min: 0, max: 1, step: 0.01, def: 0.5, group: 'Character' },
    { key: 'lift', label: 'Droop / Lift', min: -1, max: 1, step: 0.01, def: 0.15, group: 'Character' },
    { key: 'bulge', label: 'Bulge', min: 0, max: 1, step: 0.01, def: 0.35, group: 'Character' },
    { key: 'fusion', label: 'Fusion', min: 0, max: 1, step: 0.01, def: 0.55, group: 'Loops' },
    { key: 'roots', label: 'Aerial roots', min: 0, max: 1, step: 0.01, def: 0.25, group: 'Loops' },
  ],
  generate: (p, seed) => generateArbor(p as unknown as ArborParams, seed),
};

const reticulum: GeneratorDef = {
  type: 'reticulum',
  label: 'Reticulum',
  blurb: 'A porous, bone-like network grown inside an envelope',
  params: [
    { key: 'envelope', label: 'Envelope', min: 0, max: ENVELOPES.length - 1, step: 1, def: 0, options: ENVELOPES, group: 'Envelope' },
    { key: 'height', label: 'Height', min: 1, max: 8, step: 0.1, def: 3.2, unit: 'm', group: 'Envelope' },
    { key: 'width', label: 'Width', min: 0.6, max: 8, step: 0.1, def: 2.6, unit: 'm', group: 'Envelope' },
    { key: 'depth', label: 'Depth', min: 0.6, max: 8, step: 0.1, def: 2.2, unit: 'm', group: 'Envelope' },
    { key: 'cells', label: 'Joints', min: 5, max: 70, step: 1, def: 16, group: 'Network' },
    { key: 'beta', label: 'Sparsity', min: 1, max: 2, step: 0.01, def: 1.55, group: 'Network' },
    { key: 'feet', label: 'Feet', min: 2, max: 8, step: 1, def: 3, group: 'Network' },
    { key: 'radius', label: 'Radius', min: 0.03, max: 0.3, step: 0.005, def: 0.09, unit: 'm', group: 'Members' },
    { key: 'gradient', label: 'Heavier base', min: 0, max: 1, step: 0.01, def: 0.5, group: 'Members' },
    { key: 'waist', label: 'Waist', min: 0, max: 1, step: 0.01, def: 0.45, group: 'Members' },
    { key: 'bow', label: 'Bow', min: 0, max: 1, step: 0.01, def: 0.5, group: 'Members' },
  ],
  generate: (p, seed) => generateReticulum(p as unknown as ReticulumParams, seed),
};

const flux: GeneratorDef = {
  type: 'flux',
  label: 'Flux',
  blurb: 'Drawn by forces: a ground structure thinned down to its load paths',
  params: [
    { key: 'height', label: 'Height', min: 1, max: 8, step: 0.1, def: 3.6, unit: 'm', group: 'Envelope' },
    { key: 'width', label: 'Width', min: 0.8, max: 8, step: 0.1, def: 3.0, unit: 'm', group: 'Envelope' },
    { key: 'depth', label: 'Depth', min: 0.8, max: 8, step: 0.1, def: 2.6, unit: 'm', group: 'Envelope' },
    { key: 'feet', label: 'Feet', min: 2, max: 6, step: 1, def: 3, group: 'Boundary conditions' },
    { key: 'crowns', label: 'Crowns (loads)', min: 1, max: 8, step: 1, def: 4, group: 'Boundary conditions' },
    { key: 'crownSpread', label: 'Crown spread', min: 0.2, max: 1.4, step: 0.01, def: 0.9, group: 'Boundary conditions' },
    { key: 'sway', label: 'Sideways load', min: 0, max: 1.5, step: 0.01, def: 0.6, group: 'Boundary conditions' },
    { key: 'joints', label: 'Candidate joints', min: 8, max: 80, step: 1, def: 34, group: 'Optimisation' },
    { key: 'keep', label: 'Redundancy', min: 0, max: 1, step: 0.01, def: 0.3, group: 'Optimisation' },
    { key: 'radius', label: 'Heaviest radius', min: 0.05, max: 0.35, step: 0.005, def: 0.16, unit: 'm', group: 'Members' },
    { key: 'slender', label: 'Slenderest', min: 0.12, max: 0.7, step: 0.01, def: 0.3, group: 'Members' },
    { key: 'bow', label: 'Bow', min: 0, max: 1, step: 0.01, def: 0.4, group: 'Members' },
  ],
  generate: (p, seed) => generateFlux(p as unknown as FluxParams, seed),
};

export const GENERATORS: GeneratorDef[] = [arbor, reticulum, flux];

export function registerGenerator(g: GeneratorDef): void {
  if (!GENERATORS.find((x) => x.type === g.type)) GENERATORS.push(g);
}

export function getGenerator(type: string): GeneratorDef {
  return GENERATORS.find((g) => g.type === type) ?? GENERATORS[0];
}

export function defaultParams(type: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of getGenerator(type).params) out[p.key] = p.def;
  return out;
}
