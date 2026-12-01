import { type Project, STEEL, type Vec3 } from './types';
import type { Fabrication, Model } from './pipeline';
import { summarise } from './pipeline';
import type { Analysis } from './fea/analyse';
import { type Projector, type RGB, escapeXml, groundShadow, makeProjector, renderMesh, svgLine, svgText, svgWrap, viewDir } from './render-svg';
import { FINISH, partColor, rgbHex, utilColor } from './colors';
import { partLabel, seamLabel, sheetSvg } from './sheets';
import { faceArea, faceNormal } from './mesh';

const INK = '#16191d';
const MUTED = '#6d7783';
const ACCENT: RGB = [236, 108, 44];
const PLACED: RGB = [206, 210, 215];

const fmt = (v: number, d = 0) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

/** A 1.75 m figure as a flat silhouette facing the viewer, standing at `base`. */
export function humanFigure(pr: Projector, base: Vec3, height = 1.75, fill = '#9aa3ad'): string {
  const body: [number, number][] = [
    [-0.035, 0], [-0.105, 0], [-0.09, 0.47], [-0.125, 0.5], [-0.15, 0.8], [-0.085, 0.86], [0.085, 0.86], [0.15, 0.8], [0.125, 0.5], [0.09, 0.47], [0.105, 0], [0.035, 0], [0.015, 0.44], [-0.015, 0.44],
  ];
  const P = (x: number, y: number) => {
    const q = pr.project([base[0] + pr.right[0] * x * height, base[1] + pr.right[1] * x * height, base[2] + y * height]);
    return `${q[0].toFixed(1)} ${q[1].toFixed(1)}`;
  };
  const d = body.map((p, i) => `${i ? 'L' : 'M'}${P(p[0], p[1])}`).join('') + 'Z';
  const head = pr.project([base[0], base[1], base[2] + 0.935 * height]);
  return `<g fill="${fill}"><path d="${d}"/><circle cx="${head[0].toFixed(1)}" cy="${head[1].toFixed(1)}" r="${(0.062 * height * pr.scale).toFixed(1)}"/></g>`;
}

/** Dimension line in screen space between two points, offset perpendicular by `off` pixels. */
export function dimension(x1: number, y1: number, x2: number, y2: number, off: number, text: string, color = MUTED): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const L = Math.hypot(dx, dy) || 1;
  const nx = -dy / L;
  const ny = dx / L;
  const ax = x1 + nx * off, ay = y1 + ny * off, bx = x2 + nx * off, by = y2 + ny * off;
  const tick = 4;
  const tk = (x: number, y: number) => `<line x1="${(x - (dx / L + nx) * tick).toFixed(1)}" y1="${(y - (dy / L + ny) * tick).toFixed(1)}" x2="${(x + (dx / L + nx) * tick).toFixed(1)}" y2="${(y + (dy / L + ny) * tick).toFixed(1)}" stroke="${color}" stroke-width="1.2"/>`;
  let ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (ang > 90 || ang < -90) ang += 180;
  const sgn = off >= 0 ? 1 : -1;
  return (
    `<g><line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${(ax + nx * 5 * sgn).toFixed(1)}" y2="${(ay + ny * 5 * sgn).toFixed(1)}" stroke="${color}" stroke-width="0.6"/>` +
    `<line x1="${x2.toFixed(1)}" y1="${y2.toFixed(1)}" x2="${(bx + nx * 5 * sgn).toFixed(1)}" y2="${(by + ny * 5 * sgn).toFixed(1)}" stroke="${color}" stroke-width="0.6"/>` +
    `<line x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}" stroke="${color}" stroke-width="0.8"/>${tk(ax, ay)}${tk(bx, by)}` +
    svgText((ax + bx) / 2 + nx * 9 * sgn, (ay + by) / 2 + ny * 9 * sgn, text, 11, INK, { rotate: ang, weight: 600 }) +
    `</g>`
  );
}

interface ViewOut {
  svg: string;
  pr: Projector;
}

function elevation(model: Model, dir: Vec3, up: Vec3, w: number, h: number, finish: RGB, title: string, withFigure: boolean): ViewOut {
  const b = model.bounds;
  // leave room for dimensions and the scale figure
  const span = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]);
  const grow = withFigure ? span * 0.22 : 0;
  const bounds = { min: [b.min[0] - grow, b.min[1] - grow, 0] as Vec3, max: [b.max[0] + grow, b.max[1] + grow, Math.max(b.max[2], 1.8)] as Vec3 };
  const pr = makeProjector({ dir, up, width: w, height: h, pad: 46, bounds }, bounds);
  let s = '';
  const top = Math.abs(dir[2]) > 0.9;
  if (!top) {
    const g0 = pr.project([bounds.min[0], bounds.min[1], 0]);
    const g1 = pr.project([bounds.max[0], bounds.max[1], 0]);
    const y = Math.max(g0[1], g1[1]);
    s += `<line x1="14" y1="${y.toFixed(1)}" x2="${w - 14}" y2="${y.toFixed(1)}" stroke="${INK}" stroke-width="1.6"/>`;
  }
  s += renderMesh(model.skin.mesh, pr, { color: () => finish, stroke: '#2a2f35', strokeWidth: 0.55, ambient: 0.62 });
  // overall dimensions from the projected extents of the true bounds
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let c = 0; c < 8; c++) {
    const q = pr.project([c & 1 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 4 ? b.max[2] : b.min[2]]);
    x0 = Math.min(x0, q[0]);
    x1 = Math.max(x1, q[0]);
    y0 = Math.min(y0, q[1]);
    y1 = Math.max(y1, q[1]);
  }
  const wMM = Math.round(((x1 - x0) / pr.scale) * 1000);
  const hMM = Math.round(((y1 - y0) / pr.scale) * 1000);
  s += dimension(x0, y1, x1, y1, 22, `${fmt(wMM)}`);
  s += dimension(x1, y1, x1, y0, 22, `${fmt(hMM)}`);
  if (withFigure && !top) {
    const side = pr.project([b.min[0], b.min[1], 0]);
    void side;
    const base: Vec3 = [
      (b.min[0] + b.max[0]) / 2 - pr.right[0] * ((x1 - x0) / pr.scale / 2 + span * 0.12),
      (b.min[1] + b.max[1]) / 2 - pr.right[1] * ((x1 - x0) / pr.scale / 2 + span * 0.12),
      0,
    ];
    s += humanFigure(pr, base);
  }
  s += svgText(16, 18, title, 12, INK, { anchor: 'start', weight: 700 });
  return { svg: svgWrap(w, h, s), pr };
}

function bestAzimuth(model: Model, faces: number[], elev: number): number {
  let best = 35;
  let bv = -1;
  for (const az of [35, 125, 215, 305]) {
    const d = viewDir(az, elev);
    let v = 0;
    for (const f of faces) {
      const n = faceNormal(model.skin.mesh, f);
      v += Math.max(0, n[0] * d[0] + n[1] * d[1] + n[2] * d[2]) * faceArea(model.skin.mesh, f);
    }
    if (v > bv * 1.15) {
      bv = v;
      best = az;
    }
  }
  return best;
}

/** One assembly step as a small vector illustration: built parts in grey, new parts in colour. */
export function stepSvg(model: Model, fab: Fabrication, step: number, w = 300, h = 300, azimuth?: number): string {
  const st = fab.plan.steps[step];
  const mesh = model.skin.mesh;
  const facePart = fab.unf.facePart;
  const isNew = new Set(st.parts);
  const newFaces: number[] = [];
  for (const p of st.parts) for (const f of fab.unf.parts[p].faces) newFaces.push(f);
  const az = azimuth ?? bestAzimuth(model, newFaces, 22);
  const pr = makeProjector({ dir: viewDir(az, 22), width: w, height: h, pad: 14 }, model.bounds);
  let s = groundShadow(pr, model.bounds, 'rgba(0,0,0,0.07)');
  s += renderMesh(mesh, pr, {
    color: (f) => {
      const ps = fab.plan.partStep[facePart[f]];
      if (ps > step) return null;
      return isNew.has(facePart[f]) ? ACCENT : PLACED;
    },
    stroke: (f) => (isNew.has(facePart[f]) ? '#7a2f0c' : '#8d949c'),
    strokeWidth: (f) => (isNew.has(facePart[f]) ? 0.9 : 0.45),
    ambient: 0.7,
    doubleSided: (f) => model.skin.faceBase[f] === 1,
  });
  // view key: where the camera stands, seen from above
  const kx = w - 22;
  const ky = 22;
  const a = (az * Math.PI) / 180;
  s += `<circle cx="${kx}" cy="${ky}" r="11" fill="none" stroke="#b9c0c8" stroke-width="1"/><circle cx="${(kx + Math.cos(a) * 11).toFixed(1)}" cy="${(ky - Math.sin(a) * 11).toFixed(1)}" r="3.2" fill="${rgbHex(ACCENT)}"/>`;
  return svgWrap(w, h, s);
}

function partMapSvg(model: Model, fab: Fabrication, az: number, w: number, h: number): string {
  const pr = makeProjector({ dir: viewDir(az, 20), width: w, height: h, pad: 18 }, model.bounds);
  const facePart = fab.unf.facePart;
  let s = groundShadow(pr, model.bounds, 'rgba(0,0,0,0.07)');
  s += renderMesh(model.skin.mesh, pr, { color: (f) => partColor(facePart[f], 0.5, 0.68), stroke: '#30363d', strokeWidth: 0.5, ambient: 0.72 });
  fab.unf.parts.forEach((p) => {
    const n = fab.plan.partNormal[p.id];
    if (n[0] * pr.dir[0] + n[1] * pr.dir[1] + n[2] * pr.dir[2] < 0.35) return;
    const q = pr.project(fab.plan.partCentroid[p.id]);
    s += svgText(q[0], q[1], partLabel(p.id), 8.5, INK, { halo: 'rgba(255,255,255,0.85)', weight: 700 });
  });
  return svgWrap(w, h, s);
}

function utilSvg(model: Model, a: Analysis, w: number, h: number, az = 35): string {
  const pr = makeProjector({ dir: viewDir(az, 18), width: w, height: h, pad: 18 }, model.bounds);
  const top = Math.max(a.maxUtil, 1e-6);
  let s = groundShadow(pr, model.bounds, 'rgba(0,0,0,0.07)');
  s += renderMesh(model.skin.mesh, pr, {
    color: (f) => {
      const u = a.edgeUtil.get(model.skin.faceEdge[f]);
      if (!u) return [170, 170, 170];
      return utilColor((u[0] + (u[1] - u[0]) * model.skin.faceT[f]) / top);
    },
    stroke: '#20252b',
    strokeWidth: 0.45,
    ambient: 0.75,
  });
  return svgWrap(w, h, s);
}

/**
 * The fabrication dossier: one self-contained HTML file (A3 landscape pages, vector graphics only)
 * holding everything a workshop needs - general arrangement, setting-out and reactions, part map,
 * nested cut sheets, parts and seam schedules, and the step-by-step build sequence.
 */
export function buildDossier(project: Project, model: Model, fab: Fabrication, analysis: Analysis | null, date = new Date()): string {
  const sum = summarise(project, model, fab, analysis);
  const steel = STEEL[project.material.grade];
  const finish = FINISH[project.material.finish]?.color ?? FINISH.corten.color;
  const finishRgb: RGB = project.material.finish === 'painted' ? hexRgb(project.material.color) : finish;
  const t = project.material.thickness;
  const name = escapeXml(project.name);
  const pages: string[] = [];
  let pageNo = 0;
  const page = (title: string, body: string) => {
    pageNo++;
    pages.push(
      `<section class="page"><div class="body">${body}</div><footer><b>${name}</b><span>${escapeXml(title)}</span><span>${t} mm ${steel.label}</span><span>${project.fab.scale === 1 ? 'dimensions in mm' : `maquette 1:${Math.round(1 / project.fab.scale)}`}</span><span>${date.toISOString().slice(0, 10)}</span><span class="pn">${String(pageNo).padStart(2, '0')}</span></footer></section>`,
    );
  };
  const fig = (label: string, value: string, unit = '') => `<div class="fig"><span>${label}</span><b>${value}</b><i>${unit}</i></div>`;

  // --- 1 cover ------------------------------------------------------------------------------------
  {
    const b = model.bounds;
    const grow = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]) * 0.2;
    const bounds = { min: [b.min[0] - grow, b.min[1] - grow, 0] as Vec3, max: [b.max[0] + grow, b.max[1] + grow, b.max[2]] as Vec3 };
    const pr = makeProjector({ dir: viewDir(35, 14), width: 900, height: 940, pad: 30, bounds }, bounds);
    const base: Vec3 = [(b.min[0] + b.max[0]) / 2 - pr.right[0] * ((b.max[0] - b.min[0]) / 2 + grow * 0.6), (b.min[1] + b.max[1]) / 2 - pr.right[1] * ((b.max[1] - b.min[1]) / 2 + grow * 0.6), 0];
    const hero = svgWrap(900, 940, groundShadow(pr, b, 'rgba(0,0,0,0.10)') + humanFigure(pr, base, 1.75, '#b3bac2') + renderMesh(model.skin.mesh, pr, { color: () => finishRgb, stroke: 'rgba(30,22,16,0.85)', strokeWidth: 0.7, ambient: 0.5 }));
    const figs = [
      fig('Height', fmt(sum.height * 1000), 'mm'),
      fig('Footprint', `${fmt(sum.width * 1000)} × ${fmt(sum.depth * 1000)}`, 'mm'),
      fig('Steel', fmt(sum.weight), 'kg'),
      fig('Plate', `${t}`, 'mm'),
      fig('Facets', fmt(sum.plates)),
      fig('Parts', fmt(sum.parts ?? 0)),
      fig('Weld seams', `${fmt(sum.weldM ?? 0, 1)}`, 'm'),
      fig('Bends', fmt(sum.folds ?? 0)),
      fig('Sheets', `${sum.sheets ?? 0}`, `× ${project.fab.sheetW}×${project.fab.sheetH}`),
      analysis?.ok ? fig('Utilisation', `${fmt(analysis.maxUtil * 100)}`, '%') : fig('Utilisation', '–'),
    ].join('');
    page('Cover', `<div class="cover"><div class="hero">${hero}</div><div class="side"><p class="kicker">Fabrication dossier</p><h1>${name}</h1><p class="lede">Welded plate sculpture · ${fmt(sum.plates)} facets folded into ${fmt(sum.parts ?? 0)} parts</p><div class="figs">${figs}</div><p class="note">Generated by Scultore from parametric model “${escapeXml(project.generator.type)} #${project.generator.seed}”. Every drawing in this dossier derives from the same mesh as the model file.</p></div></div>`);
  }

  // --- 2 general arrangement ------------------------------------------------------------------------
  {
    const f = elevation(model, [0, -1, 0], [0, 0, 1], 500, 860, finishRgb, 'FRONT ELEVATION', true);
    const s = elevation(model, [1, 0, 0], [0, 0, 1], 500, 860, finishRgb, 'SIDE ELEVATION', true);
    const p = elevation(model, [0, 0, 1], [0, 1, 0], 500, 860, finishRgb, 'PLAN', false);
    page('General arrangement', `<h2>General arrangement</h2><div class="row3">${f.svg}${s.svg}${p.svg}</div>`);
  }

  // --- 3 setting out + structure ----------------------------------------------------------------------
  {
    const b = model.bounds;
    const pr = makeProjector({ dir: [0, 0, 1], up: [0, 1, 0], width: 600, height: 600, pad: 60 }, { min: [b.min[0], b.min[1], 0], max: [b.max[0], b.max[1], 0] });
    let s = renderMesh(model.skin.mesh, pr, { color: () => [233, 236, 239], stroke: '#c3c9d0', strokeWidth: 0.4, flat: true });
    const feet = project.skeleton.nodes.filter((n) => n.support);
    const o = pr.project([0, 0, 0]);
    s += `<line x1="${o[0] - 14}" y1="${o[1]}" x2="${o[0] + 14}" y2="${o[1]}" stroke="${MUTED}" stroke-width="0.8"/><line x1="${o[0]}" y1="${o[1] - 14}" x2="${o[0]}" y2="${o[1] + 14}" stroke="${MUTED}" stroke-width="0.8"/>`;
    feet.forEach((n, i) => {
      const q = pr.project([n.p[0], n.p[1], 0]);
      s += `<circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="${Math.max(5, n.r * pr.scale).toFixed(1)}" fill="rgba(236,108,44,0.18)" stroke="${rgbHex(ACCENT)}" stroke-width="1.4"/>`;
      s += svgLine(pr, [0, 0, 0], [n.p[0], n.p[1], 0], '#b9c0c8', 0.7, '4 3');
      s += svgText(q[0], q[1], `F${i + 1}`, 11, INK, { weight: 700 });
    });
    const plan = svgWrap(600, 600, s + svgText(16, 18, 'SETTING-OUT PLAN (origin +)', 12, INK, { anchor: 'start', weight: 700 }));
    const rmap = new Map((analysis?.reactions ?? []).map((r) => [r.node, r]));
    const rows = feet
      .map((n, i) => {
        const r = rmap.get(n.id);
        return `<tr><td><b>F${i + 1}</b></td><td>${fmt(n.p[0] * 1000)}</td><td>${fmt(n.p[1] * 1000)}</td><td>${fmt(n.r * 2000)}</td><td>${r ? fmt(r.down / 1000, 1) : '–'}</td><td>${r ? fmt(r.uplift / 1000, 1) : '–'}</td><td>${r ? fmt(r.shear / 1000, 1) : '–'}</td><td>${r ? fmt(r.moment / 1000, 1) : '–'}</td></tr>`;
      })
      .join('');
    let structure = '<p class="note">No analysis available.</p>';
    if (analysis?.ok) {
      const legend = [0, 0.25, 0.5, 0.75, 1].map((v) => `<span style="background:${rgbHex(utilColor(v))}"></span>`).join('');
      const top = analysis.maxUtil;
      structure = `<div class="util">${utilSvg(model, analysis, 560, 640)}<div><div class="figs two">${fig('Max utilisation', fmt(analysis.maxUtil * 100), '%')}${fig('Max drift', fmt(analysis.maxDisp * 1000, 1), 'mm')}${fig('Drift ratio', analysis.maxDisp > 0 ? `H/${fmt(sum.height / analysis.maxDisp)}` : '–')}${fig('Steel', fmt(sum.weight), 'kg')}</div><div class="legend"><div class="bar">${legend}</div><div class="ticks"><span>0</span><span>${fmt(top * 50)}%</span><span>${fmt(top * 100)}% of design strength</span></div></div><p class="note"><b>Governing combination:</b> ${escapeXml(analysis.governing)}.</p><p class="note">Space-frame model on the skeleton: ${project.skeleton.edges.length} beam elements, faceted thin-wall sections (t = ${t} mm), fy = ${fmt(steel.fy / 1e6)} MPa. Actions: self-weight, wind ${project.loads.wind} kN/m² ${project.loads.windEnvelope ? 'from 8 directions' : `at ${project.loads.windDir}°`}${project.loads.tipLoad ? `, ${project.loads.tipLoad} kN on each tip` : ''}. ULS ${project.loads.gammaG} G + ${project.loads.gammaQ} Q. Concept-stage check - to be verified by a structural engineer before fabrication.</p></div></div>`;
    }
    page('Setting-out and structure', `<h2>Setting-out and structure</h2><div class="row2"><div>${plan}<table class="tbl"><thead><tr><th>Foot</th><th>x mm</th><th>y mm</th><th>⌀ mm</th><th>N↓ kN</th><th>N↑ kN</th><th>V kN</th><th>M kNm</th></tr></thead><tbody>${rows}</tbody></table></div><div>${structure}</div></div>`);
  }

  // --- 4 part map ---------------------------------------------------------------------------------------
  page('Part map', `<h2>Part map</h2><div class="row4">${[35, 125, 215, 305].map((az) => partMapSvg(model, fab, az, 380, 860)).join('')}</div>`);

  // --- cut sheets -------------------------------------------------------------------------------------------
  {
    const per = project.fab.sheetW > project.fab.sheetH ? 2 : 3;
    const fill = (p: number) => rgbHex(partColor(p, 0.42, 0.86));
    for (let i = 0; i < fab.sheets.length; i += per) {
      const group = fab.sheets.slice(i, i + per);
      const body = group.map((d) => `<div class="sheet">${sheetSvg(d, { width: per === 2 ? 720 : 470, fill })}</div>`).join('');
      page(`Cut sheets ${i + 1}–${Math.min(i + per, fab.sheets.length)} of ${fab.sheets.length}`, `<h2>Cut sheets <small>— solid: cut · blue dashed: bend towards you · red dash-dot: bend away · green: etch</small></h2><div class="sheets n${per}">${body}</div>`);
    }
  }

  // --- parts schedule --------------------------------------------------------------------------------------------
  {
    const rowsPer = 34;
    const cols = 4;
    const cells = fab.unf.parts.map((p) => {
      const area = p.area / 1e6;
      const grp = fab.plan.groups[fab.plan.steps[fab.plan.partStep[p.id]]?.group ?? 0];
      return `<tr><td><i class="sw" style="background:${rgbHex(partColor(p.id, 0.5, 0.68))}"></i><b>${partLabel(p.id)}</b></td><td>${grp ? grp.label : ''}</td><td>${p.faces.length}</td><td>${p.folds.length}</td><td>${fmt(p.width)}×${fmt(p.height)}</td><td>${fmt(area * (t / 1000) * steel.rho * (1 / (project.fab.scale * project.fab.scale)), 1)}</td></tr>`;
    });
    for (let i = 0; i < cells.length; i += rowsPer * cols) {
      let body = '';
      for (let c = 0; c < cols; c++) {
        const chunk = cells.slice(i + c * rowsPer, i + (c + 1) * rowsPer);
        if (!chunk.length) break;
        body += `<table class="tbl dense"><thead><tr><th>Part</th><th>Limb</th><th>Facets</th><th>Bends</th><th>Blank mm</th><th>kg</th></tr></thead><tbody>${chunk.join('')}</tbody></table>`;
      }
      page('Parts schedule', `<h2>Parts schedule</h2><div class="cols">${body}</div>`);
    }
  }

  // --- assembly ---------------------------------------------------------------------------------------------------
  {
    const per = 15;
    const steps = fab.plan.steps;
    for (let i = 0; i < steps.length; i += per) {
      const body = steps
        .slice(i, i + per)
        .map((st) => {
          const grp = fab.plan.groups[st.group];
          const names = st.parts.length > 4 ? `${st.parts.length} parts` : st.parts.map(partLabel).join(' ');
          const welds = st.welds.length ? `weld ${st.welds.slice(0, 7).map(seamLabel).join(' ')}${st.welds.length > 7 ? ' …' : ''}` : 'set out';
          return `<div class="step">${stepSvg(model, fab, st.index, 280, 250)}<div class="cap"><b>${st.index + 1}</b><span class="pn2">${names}</span><span class="grp">${grp.label}</span></div><div class="sub">${st.folds ? `${st.folds} bend${st.folds > 1 ? 's' : ''} · ` : ''}${welds}${st.weldMM ? ` · ${fmt(st.weldMM / 1000, 2)} m` : ''}</div></div>`;
        })
        .join('');
      page(`Assembly ${i + 1}–${Math.min(i + per, steps.length)} of ${steps.length}`, `<h2>Assembly sequence <small>— orange: fit now · grey: already welded · dot: viewpoint</small></h2><div class="steps">${body}</div>`);
    }
  }

  // --- seam schedule ---------------------------------------------------------------------------------------------------
  {
    const rowsPer = 38;
    const cols = 6;
    const cells = fab.unf.seams.map((s) => `<tr><td><b>${seamLabel(s.id)}</b></td><td>${partLabel(s.parts[0])}${s.parts[1] !== s.parts[0] ? ` – ${partLabel(s.parts[1])}` : ' ↺'}</td><td>${fmt(s.length)}</td><td>${s.angle >= 0 ? '' : '−'}${fmt(Math.abs(s.angle))}°</td></tr>`);
    for (let i = 0; i < cells.length; i += rowsPer * cols) {
      let body = '';
      for (let c = 0; c < cols; c++) {
        const chunk = cells.slice(i + c * rowsPer, i + (c + 1) * rowsPer);
        if (!chunk.length) break;
        body += `<table class="tbl dense"><thead><tr><th>Seam</th><th>Parts</th><th>mm</th><th>Fold</th></tr></thead><tbody>${chunk.join('')}</tbody></table>`;
      }
      page('Seam schedule', `<h2>Seam schedule <small>— the same number is etched on both edges that meet · fold = angle between the plates (− concave)</small></h2><div class="cols six">${body}</div>`);
    }
  }

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${name} — fabrication dossier</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>${DOSSIER_CSS}</style></head><body>${pages.join('')}</body></html>`;
}

function hexRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [200, 80, 50];
}

const DOSSIER_CSS = `
@page { size: A3 landscape; margin: 0; }
* { box-sizing: border-box; }
html { background: #c9ced4; }
body { margin: 0; font-family: Inter, 'Helvetica Neue', Arial, sans-serif; color: ${INK}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 420mm; height: 296.5mm; background: #fff; margin: 8mm auto; padding: 11mm 12mm 0; display: flex; flex-direction: column; box-shadow: 0 2mm 8mm rgba(0,0,0,.18); page-break-after: always; overflow: hidden; }
@media print { html { background: #fff; } .page { margin: 0; box-shadow: none; } }
.body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
footer { display: flex; gap: 8mm; align-items: center; border-top: 0.5mm solid ${INK}; padding: 2.4mm 0 3mm; font-size: 2.9mm; color: ${MUTED}; }
footer b { color: ${INK}; letter-spacing: .04em; text-transform: uppercase; }
footer .pn { margin-left: auto; font-weight: 800; color: ${INK}; font-size: 4mm; }
h1 { font-size: 15mm; line-height: 1.02; margin: 0 0 4mm; letter-spacing: -.02em; }
h2 { font-size: 6.4mm; margin: 0 0 5mm; letter-spacing: -.01em; }
h2 small { font-size: 2.9mm; font-weight: 500; color: ${MUTED}; letter-spacing: 0; }
.kicker { text-transform: uppercase; letter-spacing: .16em; font-size: 3mm; color: ${rgbHex(ACCENT)}; font-weight: 700; margin: 0 0 3mm; }
.lede { font-size: 4.4mm; color: ${MUTED}; margin: 0 0 9mm; }
.note { font-size: 2.9mm; line-height: 1.5; color: ${MUTED}; margin: 5mm 0 0; }
.note b { color: ${INK}; }
svg { max-width: 100%; height: auto; display: block; }
.cover { display: grid; grid-template-columns: 1.25fr 1fr; gap: 10mm; flex: 1; min-height: 0; align-items: center; }
.cover .hero { height: 100%; display: flex; align-items: center; justify-content: center; background: #f3f1ed; border-radius: 2mm; }
.cover .hero svg { max-height: 258mm; width: auto; }
.figs { display: grid; grid-template-columns: 1fr 1fr; gap: 0 8mm; }
.figs.two { margin-bottom: 4mm; }
.fig { border-top: 0.25mm solid #cfd5db; padding: 2.4mm 0 3mm; display: grid; grid-template-columns: 1fr auto auto; align-items: baseline; gap: 1.5mm; }
.fig span { font-size: 2.9mm; color: ${MUTED}; text-transform: uppercase; letter-spacing: .08em; }
.fig b { font-size: 6.2mm; font-weight: 700; letter-spacing: -.01em; }
.fig i { font-style: normal; font-size: 2.9mm; color: ${MUTED}; }
.row3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6mm; flex: 1; align-items: center; }
.row2 { display: grid; grid-template-columns: 1fr 1.45fr; gap: 10mm; flex: 1; min-height: 0; }
.row4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4mm; flex: 1; align-items: center; }
.row3 svg, .row4 svg { width: 100%; }
.util { display: grid; grid-template-columns: 1.3fr 1fr; gap: 6mm; align-items: start; }
.legend .bar { display: flex; height: 3.2mm; border-radius: 1.6mm; overflow: hidden; }
.legend .bar span { flex: 1; }
.legend .ticks { display: flex; justify-content: space-between; font-size: 2.7mm; color: ${MUTED}; margin-top: 1mm; }
.tbl { border-collapse: collapse; width: 100%; font-size: 2.9mm; margin-top: 3mm; }
.tbl th { text-align: left; font-weight: 600; color: ${MUTED}; border-bottom: 0.4mm solid ${INK}; padding: 1.2mm 1.5mm; text-transform: uppercase; letter-spacing: .05em; font-size: 2.4mm; }
.tbl td { padding: 1.1mm 1.5mm; border-bottom: 0.2mm solid #e3e7eb; font-variant-numeric: tabular-nums; }
.tbl.dense { font-size: 2.6mm; margin-top: 0; }
.tbl.dense td { padding: 0.75mm 1.2mm; }
.sw { display: inline-block; width: 2.4mm; height: 2.4mm; border-radius: 0.5mm; margin-right: 1.4mm; vertical-align: -0.3mm; }
.cols { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6mm; align-items: start; }
.cols.six { grid-template-columns: repeat(6, 1fr); gap: 4mm; }
.sheets { display: grid; gap: 6mm; flex: 1; min-height: 0; align-items: start; justify-items: center; }
.sheets.n3 { grid-template-columns: repeat(3, 1fr); }
.sheets.n2 { grid-template-columns: repeat(2, 1fr); }
.sheet { background: #eef0f3; padding: 2mm; border-radius: 1mm; max-height: 250mm; }
.sheet svg { max-height: 246mm; width: auto; }
.steps { display: grid; grid-template-columns: repeat(5, 1fr); grid-template-rows: repeat(3, 1fr); gap: 3mm 4mm; flex: 1; min-height: 0; }
.step { border: 0.25mm solid #dde1e6; border-radius: 1.2mm; padding: 1.2mm 2mm 1.6mm; display: flex; flex-direction: column; min-height: 0; }
.step svg { flex: 1; min-height: 0; width: 100%; height: 56mm; }
.cap { display: flex; align-items: baseline; gap: 2mm; }
.cap b { font-size: 6mm; font-weight: 800; color: ${rgbHex(ACCENT)}; line-height: 1; }
.cap .pn2 { font-size: 3.4mm; font-weight: 700; }
.cap .grp { margin-left: auto; font-size: 2.6mm; color: ${MUTED}; border: 0.2mm solid #cfd5db; border-radius: 1mm; padding: 0.2mm 1.4mm; }
.sub { font-size: 2.5mm; color: ${MUTED}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`;
