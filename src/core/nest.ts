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
  /** Part area / stock consumed (full sheets plus the used length of the last sheet). */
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
  /** Raster size in cells (the part grown by half the spacing on every side). */
  cw: number;
  ch: number;
  /** Per row: start index into `spans`; spans are [first, last] cell pairs. */
  rowStart: Int32Array;
  spans: Int16Array;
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
 * True-shape nesting on a raster: every part is tried in several orientations (each long hull
 * edge laid flat, both ways up, plus its tightest bounding box) and dropped at the lowest, then
 * left-most position where its rasterised outline - grown by half the part spacing - is free.
 * Unlike a skyline, the raster remembers the holes between parts, so small parts fill them later.
 */
export function nest(parts: Part[], o: NestOptions): Nesting {
  // the order parts arrive in matters; try a few and keep the packing that uses least stock
  const dim = (p: Part) => Math.max(p.width, p.height);
  const orders: ((a: Part, b: Part) => number)[] = [(a, b) => dim(b) - dim(a) || b.area - a.area, (a, b) => b.area - a.area, (a, b) => Math.min(b.width, b.height) - Math.min(a.width, a.height) || b.area - a.area];
  let best: Nesting | null = null;
  const stock = (n: Nesting) => (n.sheets.length ? n.sheets.length - 1 + n.sheets[n.sheets.length - 1].usedHeight / o.sheetH : 0);
  for (const cmp of parts.length > 220 ? orders.slice(0, 1) : orders) {
    const n = pack(parts, o, parts.map((_, i) => i).sort((a, b) => cmp(parts[a], parts[b])));
    if (!best || stock(n) < stock(best) - 1e-9) best = n;
  }
  return best!;
}

function pack(parts: Part[], o: NestOptions, order: number[]): Nesting {
  const usableW = o.sheetW - 2 * o.margin;
  const usableH = o.sheetH - 2 * o.margin;
  const cell = Math.min(10, Math.max(1.5, Math.min(usableW, usableH) / 190));
  const cols = Math.max(1, Math.floor(usableW / cell));
  const rows = Math.max(1, Math.floor(usableH / cell));
  const g2 = o.gap / 2;
  const stride = cols + 1;

  const rasterise = (part: Part, rot: number): Pose => {
    const cs = Math.cos(rot), sn = Math.sin(rot);
    const pts = part.outline.map((p) => [p[0] * cs - p[1] * sn, p[0] * sn + p[1] * cs] as Vec2);
    let mx = Infinity, my = Infinity, Mx = -Infinity, My = -Infinity;
    for (const p of pts) {
      if (p[0] < mx) mx = p[0];
      if (p[0] > Mx) Mx = p[0];
      if (p[1] < my) my = p[1];
      if (p[1] > My) My = p[1];
    }
    // local frame: the grown shape starts at (0, 0)
    const loc = pts.map((p) => [p[0] - mx + g2, p[1] - my + g2] as Vec2);
    const cw = Math.max(1, Math.ceil((Mx - mx + 2 * g2) / cell));
    const ch = Math.max(1, Math.ceil((My - my + 2 * g2) / cell));
    const rowStart = new Int32Array(ch + 1);
    const out: number[] = [];
    const n = loc.length;
    const iv: number[] = [];
    for (let r = 0; r < ch; r++) {
      const y0 = r * cell - g2;
      const y1 = (r + 1) * cell + g2;
      iv.length = 0;
      // every edge that passes through the (grown) row band contributes its x-range inside it
      for (let i = 0; i < n; i++) {
        const a = loc[i];
        const b = loc[(i + 1) % n];
        const lo = Math.min(a[1], b[1]);
        const hi = Math.max(a[1], b[1]);
        if (hi < y0 || lo > y1) continue;
        let xa = a[0], xb = b[0];
        if (hi - lo > 1e-9) {
          const ta = Math.max(0, Math.min(1, (Math.max(lo, y0) - a[1]) / (b[1] - a[1])));
          const tb = Math.max(0, Math.min(1, (Math.min(hi, y1) - a[1]) / (b[1] - a[1])));
          xa = a[0] + (b[0] - a[0]) * ta;
          xb = a[0] + (b[0] - a[0]) * tb;
        }
        iv.push(Math.min(xa, xb), Math.max(xa, xb));
      }
      // interiors on three scan lines of the band
      for (const y of [y0, (y0 + y1) / 2, y1]) {
        const xs: number[] = [];
        for (let i = 0; i < n; i++) {
          const a = loc[i];
          const b = loc[(i + 1) % n];
          if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
        }
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2) iv.push(xs[k], xs[k + 1]);
      }
      // union of the intervals, grown by half the spacing, as cell ranges
      const cellsIv: [number, number][] = [];
      for (let k = 0; k < iv.length; k += 2) {
        const c0 = Math.max(0, Math.floor((iv[k] - g2) / cell));
        const c1 = Math.min(cw - 1, Math.floor((iv[k + 1] + g2) / cell));
        if (c1 >= c0) cellsIv.push([c0, c1]);
      }
      cellsIv.sort((p, q) => p[0] - q[0]);
      rowStart[r] = out.length;
      let cur: [number, number] | null = null;
      for (const c of cellsIv) {
        if (cur && c[0] <= cur[1] + 1) cur[1] = Math.max(cur[1], c[1]);
        else {
          if (cur) out.push(cur[0], cur[1]);
          cur = [c[0], c[1]];
        }
      }
      if (cur) out.push(cur[0], cur[1]);
    }
    rowStart[ch] = out.length;
    return { rot, mx, my, cw, ch, rowStart, spans: Int16Array.from(out) };
  };

  const poses = (part: Part): Pose[] => {
    const hull = hullOf(part.outline);
    const cand: { a: number; l: number }[] = [];
    for (let i = 0; i < hull.length; i++) {
      const p = hull[i];
      const q = hull[(i + 1) % hull.length];
      cand.push({ a: Math.atan2(q[1] - p[1], q[0] - p[0]), l: Math.hypot(q[0] - p[0], q[1] - p[1]) });
    }
    if (!cand.length) cand.push({ a: 0, l: 0 });
    cand.sort((a, b) => b.l - a.l);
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
    const angles: number[] = [];
    const add = (a: number) => {
      a %= Math.PI * 2;
      if (a < 0) a += Math.PI * 2;
      if (!angles.some((x) => Math.abs(x - a) < 0.02 || Math.abs(Math.abs(x - a) - Math.PI * 2) < 0.02)) angles.push(a);
    };
    for (const q of [0, 0.5, 1, 1.5]) add(-tight.a + q * Math.PI);
    for (const c of cand.slice(0, 4)) {
      add(-c.a);
      add(-c.a + Math.PI);
    }
    return angles.map((a) => rasterise(part, a));
  };

  interface Bin {
    /** Prefix sums of occupied cells per row: pre[row * stride + x] = occupied cells in [0, x). */
    pre: Uint16Array;
    occ: Uint8Array;
    /** Lowest row that still has a free cell. */
    floor: number;
  }
  const sheets: Sheet[] = [];
  const bins: Bin[] = [];
  const placed: Placed[] = new Array(parts.length);
  const newSheet = (): number => {
    sheets.push({ index: sheets.length, w: o.sheetW, h: o.sheetH, parts: [], used: 0, usedHeight: 0 });
    bins.push({ pre: new Uint16Array(stride * rows), occ: new Uint8Array(cols * rows), floor: 0 });
    return sheets.length - 1;
  };

  /** Lowest-then-leftmost free position for a pose; returns the row, x is left in `foundX`. */
  let foundX = 0;
  const findSpot = (bin: Bin, p: Pose, limit: number): number => {
    const { pre } = bin;
    const maxY = Math.min(rows - p.ch, limit - p.ch);
    const maxX = cols - p.cw;
    for (let y = Math.max(0, bin.floor - p.ch + 1); y <= maxY; y++) {
      let x = 0;
      while (x <= maxX) {
        let jump = 0;
        for (let r = 0; r < p.ch && !jump; r++) {
          const base = (y + r) * stride + x;
          for (let k = p.rowStart[r]; k < p.rowStart[r + 1]; k += 2) {
            const a = p.spans[k];
            const b = p.spans[k + 1];
            if (pre[base + b + 1] - pre[base + a] > 0) {
              // skip past the right-most occupied cell under this span
              let c = b;
              while (pre[base + c + 1] - pre[base + c] === 0) c--;
              jump = c - a + 1;
              break;
            }
          }
        }
        if (!jump) {
          foundX = x;
          return y;
        }
        x += jump;
      }
    }
    return -1;
  };

  for (const pi of order) {
    const ps = poses(parts[pi]).filter((p) => p.cw <= cols && p.ch <= rows);
    let done = false;
    for (let s = 0; s <= sheets.length && !done && ps.length; s++) {
      if (s === sheets.length) {
        if (sheets.length && sheets[sheets.length - 1].parts.length === 0) break;
        newSheet();
      }
      const bin = bins[s];
      let best = rows + 1;
      let bx = 0, by = 0;
      let bp: Pose | null = null;
      for (const p of ps) {
        const y = findSpot(bin, p, best);
        if (y < 0) continue;
        const top = y + p.ch;
        if (top < best || (top === best && foundX < bx)) {
          best = top;
          bx = foundX;
          by = y;
          bp = p;
        }
      }
      if (!bp) continue;
      for (let r = 0; r < bp.ch; r++) {
        const row = by + r;
        for (let k = bp.rowStart[r]; k < bp.rowStart[r + 1]; k += 2) bin.occ.fill(1, row * cols + bx + bp.spans[k], row * cols + bx + bp.spans[k + 1] + 1);
        let acc = 0;
        const base = row * stride;
        for (let x = 0; x < cols; x++) {
          acc += bin.occ[row * cols + x];
          bin.pre[base + x + 1] = acc;
        }
      }
      while (bin.floor < rows && bin.pre[bin.floor * stride + cols] === cols) bin.floor++;
      placed[pi] = { part: pi, sheet: s, rot: bp.rot, x: o.margin + bx * cell + g2 - bp.mx, y: o.margin + by * cell + g2 - bp.my };
      sheets[s].parts.push(pi);
      sheets[s].used += parts[pi].area;
      sheets[s].usedHeight = Math.max(sheets[s].usedHeight, o.margin + (by + bp.ch) * cell);
      done = true;
    }
    if (!done) {
      // larger than a sheet: give it its own, flagged for the user
      const s = sheets.length && sheets[sheets.length - 1].parts.length === 0 ? sheets.length - 1 : newSheet();
      sheets[s].oversize = true;
      sheets[s].parts.push(pi);
      sheets[s].used += parts[pi].area;
      sheets[s].usedHeight = o.sheetH;
      bins[s].floor = rows;
      bins[s].pre.fill(0);
      for (let r = 0; r < rows; r++) for (let x = 0; x <= cols; x++) bins[s].pre[r * stride + x] = x;
      placed[pi] = { part: pi, sheet: s, rot: 0, x: o.margin, y: o.margin };
    }
  }
  while (sheets.length && sheets[sheets.length - 1].parts.length === 0) {
    sheets.pop();
    bins.pop();
  }
  // yield against the stock actually consumed: full sheets plus the used length of the last one
  let used = 0;
  for (const s of sheets) used += s.used;
  const consumed = sheets.length ? (sheets.length - 1) * o.sheetW * o.sheetH + o.sheetW * Math.min(o.sheetH, sheets[sheets.length - 1].usedHeight + o.margin) : 0;
  return { sheets, placed, efficiency: consumed ? used / consumed : 0 };
}

/** Apply a placement to a point of the part's local pattern. */
export function placePoint(pl: Placed, p: Vec2): Vec2 {
  const cs = Math.cos(pl.rot), sn = Math.sin(pl.rot);
  return [p[0] * cs - p[1] * sn + pl.x, p[0] * sn + p[1] * cs + pl.y];
}
