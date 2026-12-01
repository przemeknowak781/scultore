import type { Mesh, Vec3 } from './types';
import { cross, dot, norm } from './vec';

/**
 * Tiny vector renderer (orthographic, painter's algorithm) used for everything that goes on paper:
 * elevations, part maps and the assembly steps. It needs no WebGL, so documentation can be
 * generated anywhere - in the browser, in a worker, or on the command line.
 */
export interface View {
  /** Unit vector from the scene towards the viewer. */
  dir: Vec3;
  up?: Vec3;
  width: number;
  height: number;
  pad?: number;
  /** Fit to these bounds instead of the mesh's own (keeps a sequence of images registered). */
  bounds?: { min: Vec3; max: Vec3 };
}

export interface Projector {
  width: number;
  height: number;
  scale: number;
  dir: Vec3;
  right: Vec3;
  up: Vec3;
  project(p: Vec3 | ArrayLike<number>, offset?: number): [number, number, number];
}

export type RGB = [number, number, number];

export interface RenderStyle {
  /** Base colour per face, or null to skip the face. */
  color: (f: number) => RGB | null;
  ambient?: number;
  stroke?: string | ((f: number) => string);
  strokeWidth?: number | ((f: number) => number);
  opacity?: (f: number) => number;
  /** Flat colours without shading (diagrams). */
  flat?: boolean;
  /** Faces drawn even when they face away (e.g. base plates seen from above). */
  doubleSided?: (f: number) => boolean;
  /** Colour for the far side of a double-sided face (the inside of an open strip). */
  backColor?: (f: number) => RGB;
}

export function viewDir(azimuthDeg: number, elevationDeg: number): Vec3 {
  const a = (azimuthDeg * Math.PI) / 180;
  const e = (elevationDeg * Math.PI) / 180;
  return [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)];
}

export function makeProjector(view: View, bounds: { min: Vec3; max: Vec3 }): Projector {
  const dir = norm(view.dir);
  let upHint: Vec3 = view.up ?? [0, 0, 1];
  if (Math.abs(dot(dir, upHint)) > 0.999) upHint = [0, 1, 0];
  const right = norm(cross(upHint, dir));
  const up = cross(dir, right);
  const b = view.bounds ?? bounds;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let c = 0; c < 8; c++) {
    const p: Vec3 = [c & 1 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 4 ? b.max[2] : b.min[2]];
    const x = dot(p, right);
    const y = dot(p, up);
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const pad = view.pad ?? 12;
  const scale = Math.min((view.width - 2 * pad) / Math.max(x1 - x0, 1e-9), (view.height - 2 * pad) / Math.max(y1 - y0, 1e-9));
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return {
    width: view.width,
    height: view.height,
    scale,
    dir,
    right,
    up,
    project(p) {
      const x = p[0] * right[0] + p[1] * right[1] + p[2] * right[2];
      const y = p[0] * up[0] + p[1] * up[1] + p[2] * up[2];
      const z = p[0] * dir[0] + p[1] * dir[1] + p[2] * dir[2];
      return [view.width / 2 + (x - cx) * scale, view.height / 2 - (y - cy) * scale, z];
    },
  };
}

const n1 = (v: number) => (Math.round(v * 10) / 10).toString();

export function rgbCss(c: RGB, shade = 1): string {
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * shade)));
  return `rgb(${f(c[0])},${f(c[1])},${f(c[2])})`;
}

/** Mesh faces as SVG polygons, back faces culled, far-to-near. */
export function renderMesh(mesh: Mesh, pr: Projector, style: RenderStyle): string {
  const P = mesh.pos;
  const T = mesh.tri;
  const nF = T.length / 3;
  const L = norm([pr.right[0] * -0.45 + pr.up[0] * 0.8 + pr.dir[0] * 0.55, pr.right[1] * -0.45 + pr.up[1] * 0.8 + pr.dir[1] * 0.55, pr.right[2] * -0.45 + pr.up[2] * 0.8 + pr.dir[2] * 0.55]);
  const amb = style.ambient ?? 0.42;
  const items: { z: number; s: string }[] = [];
  for (let f = 0; f < nF; f++) {
    const col = style.color(f);
    if (!col) continue;
    const a = T[f * 3] * 3;
    const b = T[f * 3 + 1] * 3;
    const c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const facing = nx * pr.dir[0] + ny * pr.dir[1] + nz * pr.dir[2];
    let base = col;
    if (facing <= 1e-6) {
      if (!style.doubleSided || !style.doubleSided(f)) continue;
      nx = -nx;
      ny = -ny;
      nz = -nz;
      if (style.backColor) base = style.backColor(f);
    }
    const pa = pr.project([P[a], P[a + 1], P[a + 2]]);
    const pb = pr.project([P[b], P[b + 1], P[b + 2]]);
    const pc = pr.project([P[c], P[c + 1], P[c + 2]]);
    const lam = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
    const shade = style.flat ? 1 : amb + (1 - amb) * lam;
    const fill = rgbCss(base, shade);
    const stroke = typeof style.stroke === 'function' ? style.stroke(f) : style.stroke ?? fill;
    const sw = typeof style.strokeWidth === 'function' ? style.strokeWidth(f) : style.strokeWidth ?? 0.6;
    const op = style.opacity ? style.opacity(f) : 1;
    items.push({
      z: (pa[2] + pb[2] + pc[2]) / 3,
      s: `<path d="M${n1(pa[0])} ${n1(pa[1])}L${n1(pb[0])} ${n1(pb[1])}L${n1(pc[0])} ${n1(pc[1])}Z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${op < 1 ? ` opacity="${op}"` : ''}/>`,
    });
  }
  items.sort((p, q) => p.z - q.z);
  return `<g stroke-linejoin="round">${items.map((i) => i.s).join('')}</g>`;
}

export function svgLine(pr: Projector, a: Vec3, b: Vec3, color: string, width = 1, dash = ''): string {
  const pa = pr.project(a);
  const pb = pr.project(b);
  return `<line x1="${n1(pa[0])}" y1="${n1(pa[1])}" x2="${n1(pb[0])}" y2="${n1(pb[1])}" stroke="${color}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linecap="round"/>`;
}

export function svgDot(pr: Projector, p: Vec3, r: number, fill: string, stroke = 'none', sw = 0): string {
  const q = pr.project(p);
  return `<circle cx="${n1(q[0])}" cy="${n1(q[1])}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
}

export function svgText(x: number, y: number, text: string, size: number, color: string, opts: { anchor?: string; halo?: string; weight?: number; rotate?: number } = {}): string {
  const halo = opts.halo ? ` stroke="${opts.halo}" stroke-width="${Math.max(2, size * 0.28)}" paint-order="stroke" stroke-linejoin="round"` : '';
  const rot = opts.rotate ? ` transform="rotate(${n1(opts.rotate)} ${n1(x)} ${n1(y)})"` : '';
  return `<text x="${n1(x)}" y="${n1(y)}" font-size="${size}" fill="${color}" text-anchor="${opts.anchor ?? 'middle'}" dominant-baseline="central" font-weight="${opts.weight ?? 600}"${halo}${rot}>${escapeXml(text)}</text>`;
}

export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function svgWrap(width: number, height: number, inner: string, bg?: string, extraAttrs = ''): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Inter, 'Helvetica Neue', Arial, sans-serif" ${extraAttrs}>${bg ? `<rect width="${width}" height="${height}" fill="${bg}"/>` : ''}${inner}</svg>`;
}

/** Soft elliptical ground shadow under the given bounds (purely cosmetic). */
export function groundShadow(pr: Projector, b: { min: Vec3; max: Vec3 }, color = 'rgba(0,0,0,0.16)'): string {
  const steps = 28;
  const cx = (b.min[0] + b.max[0]) / 2;
  const cy = (b.min[1] + b.max[1]) / 2;
  const rx = ((b.max[0] - b.min[0]) / 2) * 1.08;
  const ry = ((b.max[1] - b.min[1]) / 2) * 1.08;
  let d = '';
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const q = pr.project([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, 0]);
    d += `${i ? 'L' : 'M'}${n1(q[0])} ${n1(q[1])}`;
  }
  return `<path d="${d}Z" fill="${color}"/>`;
}
