import type { Vec2 } from './types';
import type { Part, Unfolding } from './unfold';
import { type Nesting, type Placed, placePoint } from './nest';
import { escapeXml } from './render-svg';

export type Layer = 'SHEET' | 'CUT' | 'FOLD_UP' | 'FOLD_DOWN' | 'ETCH' | 'TAB';

export interface DrawPoly {
  pts: Vec2[];
  closed: boolean;
  layer: Layer;
  part?: number;
}
export interface DrawText {
  x: number;
  y: number;
  /** Cap height in mm. */
  h: number;
  /** Degrees, counter-clockwise. */
  rot: number;
  text: string;
  layer: Layer;
  kind: 'part' | 'seam' | 'fold' | 'sheet';
}
export interface SheetDrawing {
  index: number;
  w: number;
  h: number;
  polys: DrawPoly[];
  texts: DrawText[];
  parts: number[];
  title: string;
}

export interface DrawOptions {
  labelSize: number;
  tabs: boolean;
  /** Plate thickness in drawing millimetres; when given, convex seams are set back for the weld. */
  setback?: number;
  /** Fold angles below this are not worth a bend line label. */
  flatAngle?: number;
  name?: string;
}

export const partLabel = (id: number): string => `P${id + 1}`;
export const seamLabel = (id: number): string => `${id + 1}`;

function pointInPoly(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

const textWidth = (text: string, h: number) => text.length * h * 0.62;

/** Largest inscribed circle among the part's facets: centre and radius (a safe spot for the part number). */
function labelSpot(part: Part): { c: Vec2; r: number } {
  let best = { c: [0, 0] as Vec2, r: -1 };
  for (let i = 0; i < part.faces.length; i++) {
    const ax = part.uv[i * 6], ay = part.uv[i * 6 + 1], bx = part.uv[i * 6 + 2], by = part.uv[i * 6 + 3], cx = part.uv[i * 6 + 4], cy = part.uv[i * 6 + 5];
    const la = Math.hypot(bx - cx, by - cy);
    const lb = Math.hypot(ax - cx, ay - cy);
    const lc = Math.hypot(ax - bx, ay - by);
    const per = la + lb + lc;
    const area = Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
    const r = (2 * area) / per;
    if (r > best.r) best = { c: [(la * ax + lb * bx + lc * cx) / per, (la * ay + lb * by + lc * cy) / per], r };
  }
  return best;
}

/** Turn an unfolding + nesting into layered drawings (one per sheet), ready for SVG or DXF. */
export function drawSheets(unf: Unfolding, nesting: Nesting, o: DrawOptions): SheetDrawing[] {
  const flat = o.flatAngle ?? 2;
  const out: SheetDrawing[] = nesting.sheets.map((s) => ({
    index: s.index,
    w: s.w,
    h: s.h,
    polys: [{ pts: [[0, 0], [s.w, 0], [s.w, s.h], [0, s.h]], closed: true, layer: 'SHEET' as Layer }],
    texts: [],
    parts: s.parts.slice(),
    title: `${o.name ?? 'Sheet'} ${s.index + 1}/${nesting.sheets.length}`,
  }));
  for (const part of unf.parts) {
    const pl: Placed | undefined = nesting.placed[part.id];
    if (!pl) continue;
    const d = out[pl.sheet];
    const tp = (p: Vec2) => placePoint(pl, p);
    const rotDeg = (pl.rot * 180) / Math.PI;
    const cut = o.setback && o.setback > 0 && !part.base ? setbackOutline(part, unf, o.setback) : part.outline;
    d.polys.push({ pts: cut.map(tp), closed: true, layer: 'CUT', part: part.id });

    // part number
    const spot = labelSpot(part);
    const name = partLabel(part.id);
    let ph = Math.min(o.labelSize * 1.8, (spot.r * 1.5) / (0.62 * name.length), spot.r * 1.1);
    ph = Math.max(ph, o.labelSize * 0.3);
    const pc = tp(spot.c);
    d.texts.push({ x: pc[0], y: pc[1], h: ph, rot: 0, text: name, layer: 'ETCH', kind: 'part' });

    // seam numbers along the outline, just inside the cut
    const n = part.outline.length;
    for (let i = 0; i < n; i++) {
      const a = part.outline[i];
      const b = part.outline[(i + 1) % n];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const text = seamLabel(part.outlineSeam[i]);
      let h = o.labelSize;
      if (textWidth(text, h) + h > L) h = (L / (0.62 * text.length + 1)) * 0.9;
      if (h < o.labelSize * 0.35) continue;
      const nx = -(b[1] - a[1]) / L;
      const ny = (b[0] - a[0]) / L;
      const c: Vec2 = [(a[0] + b[0]) / 2 + nx * h * 0.95, (a[1] + b[1]) / 2 + ny * h * 0.95];
      if (!pointInPoly([c[0] + nx * h * 0.4, c[1] + ny * h * 0.4], part.outline)) continue;
      if (Math.hypot(c[0] - spot.c[0], c[1] - spot.c[1]) < 0.31 * name.length * ph + 0.31 * text.length * h + 0.4 * h) continue;
      let ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI + rotDeg;
      ang = ((ang % 360) + 360) % 360;
      if (ang > 90 && ang <= 270) ang -= 180;
      const q = tp(c);
      d.texts.push({ x: q[0], y: q[1], h, rot: ang, text, layer: 'ETCH', kind: 'seam' });
    }

    // fold lines
    for (const f of part.folds) {
      const a = tp(f.a);
      const b = tp(f.b);
      const isFlat = Math.abs(f.angle) < flat;
      d.polys.push({ pts: [a, b], closed: false, layer: f.angle >= 0 ? 'FOLD_DOWN' : 'FOLD_UP', part: part.id });
      if (isFlat) continue;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const text = `${Math.round(Math.abs(f.angle))}°`;
      const h = Math.min(o.labelSize * 0.8, L / (0.62 * text.length + 1.5));
      if (h < o.labelSize * 0.3) continue;
      let ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
      ang = ((ang % 360) + 360) % 360;
      if (ang > 90 && ang <= 270) ang -= 180;
      const nx = -(b[1] - a[1]) / L;
      const ny = (b[0] - a[0]) / L;
      d.texts.push({ x: (a[0] + b[0]) / 2 + nx * h * 0.75, y: (a[1] + b[1]) / 2 + ny * h * 0.75, h, rot: ang, text, layer: 'ETCH', kind: 'fold' });
    }

    // glue tabs for paper maquettes: one side of every seam
    if (o.tabs) {
      for (let i = 0; i < n; i++) {
        const seam = unf.seams[part.outlineSeam[i]];
        const a = part.outline[i];
        const b = part.outline[(i + 1) % n];
        // the tab goes on the first of the two outline edges that share this seam
        const mate = seam.parts[0] === part.id ? seam.parts[1] : seam.parts[0];
        const mine = seam.parts[0] === part.id && seam.parts[1] === part.id ? firstOccurrence(part, part.outlineSeam[i]) === i : part.id < mate;
        if (!mine) continue;
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const depth = Math.min(o.labelSize * 2.2, L * 0.3);
        const ux = (b[0] - a[0]) / L;
        const uy = (b[1] - a[1]) / L;
        const ox = uy * depth;
        const oy = -ux * depth;
        const inset = Math.min(depth, L * 0.3);
        d.polys.push({
          pts: [tp(a), tp([a[0] + ux * inset + ox, a[1] + uy * inset + oy]), tp([b[0] - ux * inset + ox, b[1] - uy * inset + oy]), tp(b)],
          closed: false,
          layer: 'TAB',
          part: part.id,
        });
      }
    }
  }
  return out;
}

/**
 * Weld preparation. The mesh is the outer face of the steel, so at a convex seam two plates of
 * thickness t would run into each other on the inside. Trimming each by t * tan(fold / 2) lets
 * their inner corners meet and leaves an open V on the outside for the weld. Concave seams and
 * bends need nothing. Falls back to the theoretical outline if a corner would move too far.
 */
export function setbackOutline(part: Part, unf: Unfolding, t: number): Vec2[] {
  const n = part.outline.length;
  const off = new Float64Array(n);
  let any = false;
  for (let i = 0; i < n; i++) {
    const ang = unf.seams[part.outlineSeam[i]].angle;
    if (ang > 1) {
      off[i] = Math.min(2 * t, t * Math.tan(((Math.min(ang, 150) * Math.PI) / 180) / 2));
      any = true;
    }
  }
  if (!any) return part.outline;
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = part.outline[(i + n - 1) % n];
    const p1 = part.outline[i];
    const p2 = part.outline[(i + 1) % n];
    // inward normals of the edge arriving at p1 and the edge leaving it (outline is counter-clockwise)
    const l1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
    const l2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) || 1;
    const n1: Vec2 = [-(p1[1] - p0[1]) / l1, (p1[0] - p0[0]) / l1];
    const n2: Vec2 = [-(p2[1] - p1[1]) / l2, (p2[0] - p1[0]) / l2];
    const d1 = off[(i + n - 1) % n];
    const d2 = off[i];
    // solve q . n1 = p1 . n1 + d1, q . n2 = p1 . n2 + d2
    const det = n1[0] * n2[1] - n1[1] * n2[0];
    let q: Vec2;
    if (Math.abs(det) < 0.05) {
      // nearly straight corner: the two trimmed edges do not meet, so step from one to the other
      if (Math.abs(d1 - d2) > 1e-9) {
        out.push([p1[0] + n1[0] * d1, p1[1] + n1[1] * d1], [p1[0] + n2[0] * d2, p1[1] + n2[1] * d2]);
        continue;
      }
      q = [p1[0] + n1[0] * d1, p1[1] + n1[1] * d1];
    } else {
      const c1 = d1;
      const c2 = d2;
      q = [p1[0] + (c1 * n2[1] - c2 * n1[1]) / det, p1[1] + (n1[0] * c2 - n2[0] * c1) / det];
    }
    if (Math.hypot(q[0] - p1[0], q[1] - p1[1]) > 0.35 * Math.min(l1, l2)) return part.outline;
    out.push(q);
  }
  return out;
}

function firstOccurrence(part: Part, seam: number): number {
  return part.outlineSeam.indexOf(seam);
}

const LAYER_STYLE: Record<Layer, { stroke: string; dash?: string; width: number; aci: number; ltype: string }> = {
  SHEET: { stroke: '#9aa3ad', width: 1.2, aci: 8, ltype: 'CONTINUOUS' },
  CUT: { stroke: '#101418', width: 1.4, aci: 7, ltype: 'CONTINUOUS' },
  FOLD_UP: { stroke: '#1f6fd6', dash: '9 5', width: 1.1, aci: 5, ltype: 'DASHED' },
  FOLD_DOWN: { stroke: '#d6402b', dash: '12 4 2 4', width: 1.1, aci: 1, ltype: 'DASHDOT' },
  ETCH: { stroke: '#11845b', width: 1, aci: 3, ltype: 'CONTINUOUS' },
  TAB: { stroke: '#7a8794', width: 1, aci: 9, ltype: 'CONTINUOUS' },
};

export interface SheetSvgOptions {
  /** Pixel width of the SVG. */
  width?: number;
  /** Fill colour per part (e.g. to match the 3D part map). */
  fill?: (part: number) => string | null;
  background?: string;
  sheetFill?: string;
  /** Highlight a part. */
  highlight?: number;
  showTitle?: boolean;
  /** Draw etched labels (off for small thumbnails). */
  labels?: boolean;
  /** Draw the sheet itself (off for a part shown on its own). */
  frame?: boolean;
}

const f2 = (v: number) => (Math.round(v * 100) / 100).toString();

/** A sheet as SVG in millimetre user units (y up is flipped for the screen). */
export function sheetSvg(d: SheetDrawing, o: SheetSvgOptions = {}): string {
  const W = d.w;
  const H = d.h;
  const px = o.width ?? 900;
  const k = W / px; // mm per pixel: keeps line weights constant on screen
  const y = (v: number) => H - v;
  let s = '';
  if (o.frame !== false) s += `<rect x="0" y="0" width="${W}" height="${H}" fill="${o.sheetFill ?? '#ffffff'}" stroke="${LAYER_STYLE.SHEET.stroke}" stroke-width="${f2(1.2 * k)}"/>`;
  for (const p of d.polys) {
    if (p.layer === 'SHEET') continue;
    const st = LAYER_STYLE[p.layer];
    const pts = p.pts.map((q) => `${f2(q[0])},${f2(y(q[1]))}`).join(' ');
    const dash = st.dash ? ` stroke-dasharray="${st.dash.split(' ').map((v) => f2(+v * k)).join(' ')}"` : '';
    if (p.closed) {
      const fill = (p.part !== undefined && o.fill ? o.fill(p.part) : null) ?? 'none';
      const hi = o.highlight !== undefined && o.highlight === p.part;
      s += `<polygon points="${pts}" fill="${fill}" stroke="${hi ? '#ff5a1f' : st.stroke}" stroke-width="${f2((hi ? 2.6 : st.width) * k)}" stroke-linejoin="round" data-part="${p.part ?? ''}"/>`;
    } else s += `<polyline points="${pts}" fill="none" stroke="${st.stroke}" stroke-width="${f2(st.width * k)}"${dash} stroke-linecap="round"/>`;
  }
  for (const t of o.labels === false ? [] : d.texts) {
    const col = t.kind === 'part' ? '#0b3d2a' : t.kind === 'fold' ? '#5b6672' : LAYER_STYLE.ETCH.stroke;
    const size = t.h * 1.35;
    s += `<text x="${f2(t.x)}" y="${f2(y(t.y))}" font-size="${f2(size)}" fill="${col}" text-anchor="middle" dominant-baseline="central" font-weight="${t.kind === 'part' ? 700 : 500}"${t.rot ? ` transform="rotate(${f2(-t.rot)} ${f2(t.x)} ${f2(y(t.y))})"` : ''}>${escapeXml(t.text)}</text>`;
  }
  if (o.showTitle !== false) {
    const th = Math.max(10 * k, H * 0.012);
    s += `<text x="${f2(th * 0.8)}" y="${f2(H - th * 0.9)}" font-size="${f2(th)}" fill="#6b7682" font-weight="600">${escapeXml(d.title)} · ${d.w} × ${d.h} mm · ${d.parts.length} parts</text>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f2(-2 * k)} ${f2(-2 * k)} ${f2(W + 4 * k)} ${f2(H + 4 * k)}" width="${px}" height="${Math.round((px * H) / W)}" font-family="Inter, 'Helvetica Neue', Arial, sans-serif"${o.background ? ` style="background:${o.background}"` : ''}>${s}</svg>`;
}

/**
 * ASCII DXF (R12 flavour, millimetres) - the lingua franca of laser, plasma and waterjet shops.
 * Layers: CUT (through cut), FOLD_UP / FOLD_DOWN (bend lines: score or mark), ETCH (part and seam
 * numbers), TAB (glue tabs of paper maquettes), SHEET (sheet border, not for cutting).
 * Sheets are laid out side by side.
 */
export function sheetsDxf(sheets: SheetDrawing[]): string {
  const o: string[] = [];
  const w = (code: number, value: string | number) => {
    o.push(String(code), typeof value === 'number' ? (Number.isInteger(value) ? String(value) : value.toFixed(4)) : value);
  };
  w(0, 'SECTION');
  w(2, 'HEADER');
  w(9, '$ACADVER');
  w(1, 'AC1009');
  w(9, '$INSUNITS');
  w(70, 4);
  w(9, '$MEASUREMENT');
  w(70, 1);
  w(0, 'ENDSEC');
  w(0, 'SECTION');
  w(2, 'TABLES');
  w(0, 'TABLE');
  w(2, 'LTYPE');
  w(70, 3);
  const ltype = (name: string, desc: string, pattern: number[]) => {
    w(0, 'LTYPE');
    w(2, name);
    w(70, 0);
    w(3, desc);
    w(72, 65);
    w(73, pattern.length);
    w(40, pattern.reduce((a, b) => a + Math.abs(b), 0) + 0.0);
    for (const p of pattern) w(49, p + 0.0);
  };
  ltype('CONTINUOUS', 'Solid line', []);
  ltype('DASHED', 'Dashed __ __ __', [12.7, -6.35]);
  ltype('DASHDOT', 'Dash dot __ . __ .', [12.7, -6.35, 0.0001, -6.35]);
  w(0, 'ENDTAB');
  w(0, 'TABLE');
  w(2, 'LAYER');
  w(70, 6);
  for (const name of Object.keys(LAYER_STYLE) as Layer[]) {
    w(0, 'LAYER');
    w(2, name);
    w(70, 0);
    w(62, LAYER_STYLE[name].aci);
    w(6, LAYER_STYLE[name].ltype);
  }
  w(0, 'ENDTAB');
  w(0, 'TABLE');
  w(2, 'STYLE');
  w(70, 1);
  w(0, 'STYLE');
  w(2, 'STANDARD');
  w(70, 0);
  w(40, 0.0);
  w(41, 1.0);
  w(50, 0.0);
  w(71, 0);
  w(42, 2.5);
  w(3, 'txt');
  w(4, '');
  w(0, 'ENDTAB');
  w(0, 'ENDSEC');
  w(0, 'SECTION');
  w(2, 'ENTITIES');
  let ox = 0;
  for (const d of sheets) {
    for (const p of d.polys) {
      if (p.pts.length === 2 && !p.closed) {
        w(0, 'LINE');
        w(8, p.layer);
        w(10, p.pts[0][0] + ox);
        w(20, p.pts[0][1] + 0.0);
        w(30, 0.0);
        w(11, p.pts[1][0] + ox);
        w(21, p.pts[1][1] + 0.0);
        w(31, 0.0);
        continue;
      }
      w(0, 'POLYLINE');
      w(8, p.layer);
      w(66, 1);
      w(70, p.closed ? 1 : 0);
      for (const q of p.pts) {
        w(0, 'VERTEX');
        w(8, p.layer);
        w(10, q[0] + ox);
        w(20, q[1] + 0.0);
        w(30, 0.0);
      }
      w(0, 'SEQEND');
      w(8, p.layer);
    }
    for (const t of d.texts) {
      w(0, 'TEXT');
      w(8, t.layer);
      w(10, t.x + ox);
      w(20, t.y + 0.0);
      w(30, 0.0);
      w(40, t.h + 0.0);
      w(1, t.text.replace('°', '%%d'));
      w(50, t.rot + 0.0);
      w(7, 'STANDARD');
      w(72, 1);
      w(73, 2);
      w(11, t.x + ox);
      w(21, t.y + 0.0);
      w(31, 0.0);
    }
    w(0, 'TEXT');
    w(8, 'SHEET');
    w(10, ox + 0.0);
    w(20, -40.0);
    w(30, 0.0);
    w(40, 25.0);
    w(1, `${d.title}  ${d.w} x ${d.h} mm`);
    ox += d.w + 200;
  }
  w(0, 'ENDSEC');
  w(0, 'EOF');
  return o.join('\n') + '\n';
}

/** A single part's flat pattern as a stand-alone drawing (used by the assembly view). */
export function partSvg(unf: Unfolding, partId: number, o: { labelSize: number; width?: number; fill?: string; frame?: boolean }): string {
  const part = unf.parts[partId];
  const pad = o.labelSize * 1.2;
  const nesting: Nesting = { sheets: [{ index: 0, w: part.width + 2 * pad, h: part.height + 2 * pad, parts: [partId], used: part.area, usedHeight: 0 }], placed: [], efficiency: 0 };
  nesting.placed[partId] = { part: partId, sheet: 0, rot: 0, x: pad, y: pad };
  const d = drawSheets({ ...unf, parts: [part] }, nesting, { labelSize: o.labelSize, tabs: false })[0];
  return sheetSvg(d, { width: o.width ?? 420, fill: () => o.fill ?? '#fde9dc', showTitle: false, sheetFill: 'none', frame: o.frame });
}
