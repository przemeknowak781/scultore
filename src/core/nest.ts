import type { Vec2 } from './types';
import type { Part } from './unfold';

export interface Placed {
  part: number;
  sheet: number;
  /** p' = R(rot) * p + (x, y), millimetres, origin at the sheet's lower-left corner. */
  rot: number;
  x: number;
  y: number;
}

export interface Sheet {
  index: number;
  w: number;
  h: number;
  parts: number[];
  /** Area of steel on the sheet, mm2. */
  used: number;
  /** Height of the sheet actually occupied, mm (offcut above it stays usable). */
  usedHeight: number;
  oversize?: boolean;
}

export interface Nesting {
  sheets: Sheet[];
  placed: Placed[];
  /** Part area / area of full sheets. */
  efficiency: number;
}

export interface NestOptions {
  sheetW: number;
  sheetH: number;
  margin: number;
  gap: number;
}

interface Pose {
  rot: number;
  mx: number;
  my: number;
  w: number;
  h: number;
  wc: number;
  bottom: Float32Array;
  top: Float32Array;
}

function hullOf(pts: Vec2[]): Vec2[] {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const h: Vec2[] = [];
  for (const q of p) {
    while (h.length >= 2 && cr(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
    h.push(q);
  }
  const lower = h.length + 1;
  for (let i = p.length - 2; i >= 0; i--) {
    while (h.length >= lower && cr(h[h.length - 2], h[h.length - 1], p[i]) <= 0) h.pop();
    h.push(p[i]);
  }
  h.pop();
  return h;
}

/**
 * True-shape nesting with a skyline of height profiles: every part is tried in several
 * orientations (each long hull edge laid flat, both ways up) and dropped where its lower profile
 * settles lowest on the current skyline - so triangles interlock tip-to-tail instead of each
 * taking a full bounding box.
 */
export function nest(parts: Part[], o: NestOptions): Nesting {
  const usableW = o.sheetW - 2 * o.margin;
  const cell = Math.min(8, Math.max(1.5, usableW / 420));
  const cols = Math.max(1, Math.floor(usableW / cell));
  const g2 = o.gap / 2;
  const dil = Math.ceil(g2 / cell);
  const limitY = o.sheetH - o.margin;

  const poses = (part: Part): Pose[] => {
    const hull = hullOf(part.outline);
    const cand: { a: number; l: number }[] = [];
    for (let i = 0; i < hull.length; i++) {
      const p = hull[i];
      const q = hull[(i + 1) % hull.length];
      cand.push({ a: Math.atan2(q[1] - p[1], q[0] - p[0]), l: Math.hypot(q[0] - p[0], q[1] - p[1]) });
    }
    cand.sort((a, b) => b.l - a.l);
    const angles: number[] = [];
    // the tightest enclosing rectangle is aligned with a hull edge: make sure that pose is tried
    let tight = cand[0];
    let tightArea = Infinity;
    for (const c of cand) {
      const cs = Math.cos(-c.a), sn = Math.sin(-c.a);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const q of hull) {
        const x = q[0] * cs - q[1] * sn;
        const y = q[0] * sn + q[1] * cs;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      if ((x1 - x0) * (y1 - y0) < tightArea) {
        tightArea = (x1 - x0) * (y1 - y0);
        tight = c;
      }
    }
    for (const c of [tight, { a: tight.a + Math.PI / 2, l: 0 }, ...cand.slice(0, 5)]) {
      for (const add of [0, Math.PI]) {
        let a = (-c.a + add) % (Math.PI * 2);
        if (a < 0) a += Math.PI * 2;
        if (!angles.some((x) => Math.abs(x - a) < 0.02 || Math.abs(Math.abs(x - a) - Math.PI * 2) < 0.02)) angles.push(a);
      }
    }
    const out: Pose[] = [];
    for (const rot of angles) {
      const cs = Math.cos(rot), sn = Math.sin(rot);
      const pts = part.outline.map((p) => [p[0] * cs - p[1] * sn, p[0] * sn + p[1] * cs] as Vec2);
      let mx = Infinity, my = Infinity, Mx = -Infinity, My = -Infinity;
      for (const p of pts) {
        if (p[0] < mx) mx = p[0];
        if (p[0] > Mx) Mx = p[0];
        if (p[1] < my) my = p[1];
        if (p[1] > My) My = p[1];
      }
      const w = Mx - mx;
      const h = My - my;
      const inner = Math.max(1, Math.ceil(w / cell));
      const wc = inner + 2 * dil;
      const bot = new Float32Array(inner).fill(Infinity);
      const top = new Float32Array(inner).fill(-Infinity);
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const q = pts[(i + 1) % pts.length];
        const xa = Math.min(p[0], q[0]) - mx;
        const xb = Math.max(p[0], q[0]) - mx;
        const c0 = Math.max(0, Math.min(inner - 1, Math.floor(xa / cell)));
        const c1 = Math.max(0, Math.min(inner - 1, Math.floor((xb - 1e-9) / cell)));
        for (let c = c0; c <= c1; c++) {
          const l = Math.max(xa, c * cell);
          const r = Math.min(xb, (c + 1) * cell);
          const yAt = (x: number) => {
            const dx = q[0] - p[0];
            if (Math.abs(dx) < 1e-9) return [Math.min(p[1], q[1]), Math.max(p[1], q[1])];
            const t = (x + mx - p[0]) / dx;
            const y = p[1] + (q[1] - p[1]) * Math.max(0, Math.min(1, t));
            return [y, y];
          };
          const a = yAt(l);
          const b = yAt(r);
          const lo = Math.min(a[0], b[0]) - my;
          const hi = Math.max(a[1], b[1]) - my;
          if (lo < bot[c]) bot[c] = lo;
          if (hi > top[c]) top[c] = hi;
        }
      }
      for (let c = 0; c < inner; c++) {
        if (bot[c] === Infinity) bot[c] = 0;
        if (top[c] === -Infinity) top[c] = h;
      }
      const bottom = new Float32Array(wc);
      const topD = new Float32Array(wc);
      for (let c = 0; c < wc; c++) {
        let lo = Infinity, hi = -Infinity;
        for (let d = -dil; d <= dil; d++) {
          const k = c - dil + d;
          if (k < 0 || k >= inner) continue;
          if (bot[k] < lo) lo = bot[k];
          if (top[k] > hi) hi = top[k];
        }
        bottom[c] = lo - g2;
        topD[c] = hi + g2;
      }
      out.push({ rot, mx, my, w, h, wc, bottom, top: topD });
    }
    return out;
  };

  const sheets: Sheet[] = [];
  const skylines: Float32Array[] = [];
  const placed: Placed[] = new Array(parts.length);
  const order = parts.map((_, i) => i).sort((a, b) => Math.min(parts[b].width, parts[b].height) - Math.min(parts[a].width, parts[a].height) || parts[b].area - parts[a].area);

  const newSheet = (): number => {
    sheets.push({ index: sheets.length, w: o.sheetW, h: o.sheetH, parts: [], used: 0, usedHeight: 0 });
    skylines.push(new Float32Array(cols).fill(o.margin - g2));
    return sheets.length - 1;
  };

  for (const pi of order) {
    const ps = poses(parts[pi]);
    let done = false;
    for (let s = 0; s <= sheets.length && !done; s++) {
      if (s === sheets.length) {
        if (sheets.length && sheets[sheets.length - 1].parts.length === 0) break;
        newSheet();
      }
      const sky = skylines[s];
      let best = Infinity;
      let bx = 0, by = 0;
      let bp: Pose | null = null;
      for (const p of ps) {
        if (p.wc > cols + 2 * dil) continue;
        const maxX = cols - (p.wc - dil);
        for (let x0 = -dil; x0 <= maxX; x0++) {
          let y = -Infinity;
          const limit = best - p.h;
          for (let c = 0; c < p.wc; c++) {
            const k = x0 + c;
            if (k < 0 || k >= cols) continue;
            const v = sky[k] - p.bottom[c];
            if (v > y) {
              y = v;
              if (y >= limit) break;
            }
          }
          if (y === -Infinity) y = o.margin;
          if (y < o.margin) y = o.margin;
          const score = y + p.h;
          if (score < best - 1e-6 && score <= limitY + 1e-6) {
            best = score;
            bx = x0;
            by = y;
            bp = p;
          }
        }
      }
      if (!bp) continue;
      for (let c = 0; c < bp.wc; c++) {
        const k = bx + c;
        if (k < 0 || k >= cols) continue;
        const v = by + bp.top[c];
        if (v > sky[k]) sky[k] = v;
      }
      placed[pi] = { part: pi, sheet: s, rot: bp.rot, x: o.margin + (bx + dil) * cell - bp.mx, y: by - bp.my };
      sheets[s].parts.push(pi);
      sheets[s].used += parts[pi].area;
      sheets[s].usedHeight = Math.max(sheets[s].usedHeight, by + bp.h);
      done = true;
    }
    if (!done) {
      // larger than a sheet: give it its own, flagged for the user
      const s = sheets.length && sheets[sheets.length - 1].parts.length === 0 ? sheets.length - 1 : newSheet();
      sheets[s].oversize = true;
      sheets[s].parts.push(pi);
      sheets[s].used += parts[pi].area;
      sheets[s].usedHeight = o.sheetH;
      placed[pi] = { part: pi, sheet: s, rot: 0, x: o.margin, y: o.margin };
      newSheet();
    }
  }
  while (sheets.length && sheets[sheets.length - 1].parts.length === 0) {
    sheets.pop();
    skylines.pop();
  }
  let used = 0;
  for (const s of sheets) used += s.used;
  return { sheets, placed, efficiency: sheets.length ? used / (sheets.length * o.sheetW * o.sheetH) : 0 };
}

/** Apply a placement to a point of the part's local pattern. */
export function placePoint(pl: Placed, p: Vec2): Vec2 {
  const cs = Math.cos(pl.rot), sn = Math.sin(pl.rot);
  return [p[0] * cs - p[1] * sn + pl.x, p[0] * sn + p[1] * cs + pl.y];
}
