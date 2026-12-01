// Layout of the showcase boards (1920 x 1080 each). Pure string templating over the captured data.
const n0 = (v) => Math.round(v).toLocaleString('en-US');
const n1 = (v) => v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const kb = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1000))} kB`);
const img = (f, cls = '') => `<img src="img/${f}" class="${cls}" alt="">`;
const arrow = `<svg class="arrow" viewBox="0 0 48 24"><path d="M2 12h40M32 3l10 9-10 9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const RAMP = '#2c56a8,#26a0be,#4ab868,#eec83c,#de3e2c';

const CSS = `
*{box-sizing:border-box;margin:0}
html{background:#07080a}
body{font-family:Inter,'Helvetica Neue',Arial,sans-serif;color:#eceef1;-webkit-font-smoothing:antialiased}
.board{width:1920px;height:1080px;background:#121418;padding:52px 72px 0;display:flex;flex-direction:column;position:relative;overflow:hidden;margin:0 auto 24px}
.board>header{display:flex;align-items:flex-end;gap:26px;height:104px;flex:none}
.no{font-size:92px;font-weight:800;line-height:.82;color:#ff6a2b;letter-spacing:-.04em;font-variant-numeric:tabular-nums}
.board h2{font-size:50px;font-weight:700;letter-spacing:-.025em;line-height:1}
.board header p{font-size:25px;color:#9aa2ad;margin-top:10px;line-height:1.2}
.board header p b{color:#eceef1;font-weight:600}
.gfx{flex:1;min-height:0;margin-top:30px;height:838px;display:flex;gap:22px;align-items:stretch;background:#121418}
.board>footer{height:56px;flex:none;display:flex;align-items:center;justify-content:space-between;font-size:15px;letter-spacing:.14em;text-transform:uppercase;color:#59616b}
.board>footer b{color:#8b939e;font-weight:600}
img{display:block}
.shot{height:100%;width:auto;border-radius:12px;border:1px solid #2c3138;box-shadow:0 30px 80px rgba(0,0,0,.5)}
.center{justify-content:center}
.tile{position:relative;flex:1;min-width:0;border-radius:12px;overflow:hidden;background:#1b1e23;border:1px solid #262a31;display:flex;flex-direction:column}
.tile>img{width:100%;flex:1;min-height:0;object-fit:cover}
.cap{padding:16px 20px 18px;display:flex;align-items:baseline;gap:14px;border-top:1px solid #262a31;background:#16191d}
.cap .big{font-size:44px;font-weight:800;letter-spacing:-.03em;line-height:1;font-variant-numeric:tabular-nums}
.cap .big small{font-size:19px;font-weight:500;color:#8b939e;margin-left:5px;letter-spacing:0}
.cap .lbl{font-size:19px;color:#9aa2ad;line-height:1.25}
.cap .lbl b{color:#eceef1;font-weight:600}
.cap .sp{flex:1}
.tag{position:absolute;left:16px;top:14px;font-size:17px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#eceef1;background:rgba(18,20,24,.72);border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:6px 11px}
.tag.hot{background:#ff6a2b;color:#16191d;border-color:#ff6a2b}
.arrow{width:48px;height:24px;color:#ff6a2b;flex:none;align-self:center}
.col{display:flex;flex-direction:column;gap:22px;min-width:0}
.row{display:flex;gap:22px;min-height:0}
.stat{font-variant-numeric:tabular-nums}
.stat b{display:block;font-size:66px;font-weight:800;letter-spacing:-.035em;line-height:1}
.stat b small{font-size:26px;font-weight:600;color:#8b939e;margin-left:6px;letter-spacing:0}
.stat span{display:block;font-size:19px;color:#9aa2ad;margin-top:8px;letter-spacing:.02em}
.stat.hot b{color:#ff6a2b}
.chips{display:flex;flex-wrap:wrap;gap:10px}
.chip{font-size:19px;border:1px solid #333a43;border-radius:9px;padding:8px 13px;color:#c9ced5;background:#1b1e23;white-space:nowrap}
.chip b{color:#fff;font-weight:700;margin-right:7px}
.chip i{display:inline-block;width:26px;height:0;border-top:3px solid;vertical-align:middle;margin-right:9px}
.kbd{display:inline-block;font:700 17px 'JetBrains Mono',monospace;border:1.5px solid #59616b;border-radius:6px;padding:2px 9px;color:#eceef1;margin-right:8px}
.bar{height:12px;border-radius:6px;background:linear-gradient(90deg,${RAMP})}
.ticks{display:flex;justify-content:space-between;font-size:17px;color:#8b939e;margin-top:6px}
.sheetbox{background:#d9dde2;border-radius:8px;padding:6px}
.sheetbox svg{display:block;width:100%;height:auto}
.paper{background:#f4f1ea;border-radius:4px;box-shadow:0 18px 50px rgba(0,0,0,.55)}
.paper svg{display:block;width:100%;height:auto}

/* primer */
.pane{flex:1;min-width:0;border-radius:12px;border:1px solid #262a31;background:radial-gradient(120% 90% at 50% 12%,#2b3037 0%,#1b1e23 55%,#15171b 100%);display:flex;flex-direction:column;overflow:hidden;position:relative}
.pane .art{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:18px}
.pane .art>svg{width:100%;height:100%;display:block}
.pane.narrow{flex:.66}
.pane.mid{flex:.8}
.pane.wide{flex:1.25}
.pane.wide2{flex:1.7}
.colcap{display:flex;flex-direction:column;gap:8px;width:100%}
.colcap .lbl{font-size:19px;color:#9aa2ad;line-height:1.25}
.colcap .lbl b{color:#eceef1;font-weight:600}
.verb{flex:none;width:86px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:#ff6a2b;font-size:19px;font-weight:700;letter-spacing:.16em;text-transform:uppercase}
.verb .arrow{align-self:center}
.trio{display:flex;align-items:center;width:100%;height:100%;gap:2px}
.trio svg{flex:1;min-width:0;height:100%;max-height:100%}
.trio .thin{flex:none;color:#59616b;font-size:44px;font-weight:300}
.stack{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center;gap:16px;padding:64px 20px 20px}
.stack img{width:100%;height:auto;border-radius:3px;box-shadow:0 10px 30px rgba(0,0,0,.5)}
/* 02 */
.fam{display:grid;grid-template-columns:150px repeat(5,1fr);gap:12px;width:100%;height:100%;grid-template-rows:repeat(3,1fr)}
.fam .name{display:flex;flex-direction:column;justify-content:center}
.fam .name b{font-size:30px;font-weight:700;letter-spacing:-.01em}
.fam .name span{font-size:17px;color:#8b939e;margin-top:6px;line-height:1.3}
.fam .cell{border-radius:10px;overflow:hidden;border:1px solid #262a31;position:relative;min-height:0}
.fam .cell img{width:100%;height:100%;object-fit:cover}
.fam .cell i{position:absolute;right:10px;bottom:8px;font:600 15px 'JetBrains Mono',monospace;color:#8b939e;font-style:normal}
/* 09 */
.stage{flex:1;min-width:0;border-radius:12px;border:1px solid #262a31;background:radial-gradient(120% 90% at 50% 12%,#2b3037 0%,#1b1e23 55%,#15171b 100%);display:flex;flex-direction:column;position:relative;overflow:hidden}
.stage svg{flex:1;min-height:0;width:100%}
/* 12 */
.zoom{flex:1;min-width:0;border-radius:12px;overflow:hidden;background:#fff;position:relative;border:1px solid #262a31}
.zoom svg{position:absolute;width:auto;height:auto}
.pattern{flex:1;min-height:0;background:#f2f3f5;display:flex;align-items:center;justify-content:center;padding:14px;border-top:1px solid #262a31}
.pattern svg{max-width:100%;max-height:100%;width:auto;height:auto;display:block}
/* 14 */
.pages{display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(2,1fr);gap:20px 22px;width:100%;height:100%}
.pages div{min-height:0;display:flex;justify-content:center}
.pages img{height:100%;width:auto;border-radius:3px;box-shadow:0 14px 40px rgba(0,0,0,.55)}
`;

function board(no, title, line, gfx, cls = '') {
  const nn = String(no).padStart(2, '0');
  return `<section class="board" id="b${nn}" data-file="board-${nn}"><header><div class="no">${nn}</div><div><h2>${title}</h2><p>${line}</p></div></header><div class="gfx ${cls}">${gfx}</div><footer><b>Scultore</b><span>parametric welded-plate sculpture</span><span>${nn} / 15</span></footer></section>`;
}

/** Primer boards carry letters and come before the numbered feature boards. */
function primerBoard(letter, title, line, gfx, cls = '') {
  return `<section class="board primer" id="p${letter}" data-file="primer-${letter.toLowerCase()}"><header><div class="no">${letter}</div><div><h2>${title}</h2><p>${line}</p></div></header><div class="gfx ${cls}">${gfx}</div><footer><b>Scultore</b><span>how it works</span><span>${letter} / E</span></footer></section>`;
}

const verb = (word) => `<div class="verb"><span>${word}</span>${arrow}</div>`;
const pane = (inner, cap, extra = '') => `<div class="pane ${extra}"><div class="art">${inner}</div><div class="cap">${cap}</div></div>`;
const capOf = (big, small, lbl) => `<span class="big">${big}${small ? `<small>${small}</small>` : ''}</span><span class="sp"></span><span class="lbl" style="text-align:right">${lbl}</span>`;
/** Caption for narrow panes: the number above its label. */
const capCol = (big, small, lbl) => `<div class="colcap"><span class="big">${big}${small ? `<small>${small}</small>` : ''}</span><span class="lbl">${lbl}</span></div>`;

function buildPrimer(p, d) {
  const P = [];
  const { A, C, D, E, hero } = p;

  // A ---- the idea: sheet -> cut -> bend -> weld ----------------------------------------------------------
  P.push(
    primerBoard(
      'A',
      'Built like a paper model, in steel',
      'Flat sheet in, sculpture out. Every part is cut, bent on its fold lines and welded along numbered seams.',
      pane(A.sheet, capCol('1', 'sheet', `<b>1500 × 3000 mm</b>, one of ${hero.sheets}`), 'narrow') +
        verb('cut') +
        pane(A.flat, capCol(p.part, '', `<b>one flat part</b>: ${D.facets} plates in a strip`), 'wide') +
        verb('bend') +
        pane(A.folded, capCol(D.bends, 'bends', '<b>folded</b> on its lines'), 'mid') +
        verb('weld') +
        pane(A.sculpture, capCol(hero.parts, 'parts', `<b>welded together</b> · ${n1(hero.height)} m tall, from ${hero.sheets} sheets`), 'wide'),
    ),
  );

  // B ---- operation: six tabs, one model ----------------------------------------------------------------------
  {
    const tabs = [
      ['Form', 'generate a form', 'p-form.jpg'],
      ['Edit', 'reshape its skeleton', 'p-edit.jpg'],
      ['Structure', 'check, size, brace', 'p-structure.jpg'],
      ['Fabricate', 'unfold and nest', 'p-fabricate.jpg'],
      ['Assemble', 'sequence the build', 'p-assemble.jpg'],
    ];
    let g = '';
    tabs.forEach((t, i) => {
      g += `<div class="tile">${img(t[2])}<span class="tag">${i + 1} ${t[0]}</span><div class="cap"><span class="lbl" style="font-size:22px"><b>${t[1]}</b></span></div></div>`;
    });
    const pages = (d.b14 ? d.b14.shown : []).filter((x) => /Cover|Cut sheets|Assembly/.test(x.title)).slice(0, 3);
    g += `<div class="tile" style="background:#23272d"><div class="stack">${pages.map((x) => img(x.file)).join('')}</div><span class="tag hot">6 Export</span><div class="cap"><span class="lbl" style="font-size:22px"><b>files and dossier</b></span></div></div>`;
    P.push(primerBoard('B', 'Six steps, one model', 'Each tab is another view of the same sculpture. Change it anywhere and everything downstream follows.', g));
  }

  // C ---- principle 1: skeleton -> skin -> plates ----------------------------------------------------------------
  P.push(
    primerBoard(
      'C',
      'You design a skeleton, not a mesh',
      'A few dozen joints with radii define the form. The tool wraps them in a skin and reduces it to flat plates.',
      pane(C.skeleton, capOf(C.joints, 'joints', '<b>the design</b><br>position + radius each')) +
        verb('wrap') +
        pane(C.skin, capOf(n0(C.rawFaces), 'triangles', '<b>a smooth skin</b><br>limbs blended')) +
        verb('reduce') +
        pane(C.plates, capOf(C.plateCount, 'plates', '<b>the sculpture</b><br>flat, cuttable, weldable')),
    ),
  );

  // D ---- principle 2: every edge is a bend or a weld ---------------------------------------------------------------
  {
    const strip3 = `<div class="trio">${D.states.map((v, i) => v + (i < 2 ? '<span class="thin">›</span>' : '')).join('')}</div>`;
    const legend = `<div class="chips" style="justify-content:flex-end"><span class="chip"><i style="border-color:#1f6fd6;border-top-style:dashed"></i>bend one way</span><span class="chip"><i style="border-color:#d6402b;border-top-style:dashed"></i>bend the other</span><span class="chip"><b style="color:#39c48d">39</b>seam number</span></div>`;
    P.push(
      primerBoard(
        'D',
        'Every edge is a bend or a weld',
        'A part is a strip of plates that opens flat. Inner edges are bends; its outline is weld seams, numbered to match the neighbours.',
        pane(D.inplace, capCol(p.part, '', `<b>one part</b> of ${hero.parts}`), 'narrow') +
          verb('open') +
          pane(strip3, capOf(D.bends, 'bends', '<b>it unrolls</b> along its fold lines'), 'wide2') +
          verb('flat') +
          `<div class="pane wide2"><div class="art" style="padding:26px 30px">${D.pattern}</div><div class="cap" style="flex-direction:column;align-items:stretch;gap:12px"><div style="display:flex;align-items:baseline;gap:14px">${capOf(D.seams, 'seams', '<b>the outline is welded</b>')}</div>${legend}</div></div>`,
      ),
    );
  }

  // E ---- principle 3: the skeleton is also the structural model -------------------------------------------------------
  {
    const cut = Math.round((1 - E.after / E.before) * 100);
    const bar = `<div style="width:100%"><div class="bar"></div><div class="ticks"><span>0</span><span>${n0(E.peak)} % of capacity</span></div></div>`;
    P.push(
      primerBoard(
        'E',
        'The same skeleton carries the loads',
        'On every edit it is analysed as a frame under its weight and the wind — and the result can resize or brace the form.',
        pane(E.loads, capCol(E.members, 'members', '<b>weight</b> and <b>wind</b> act on the frame')) +
          verb('moves') +
          pane(E.deflection, capCol(n1(E.drift), 'mm', `<b>deflection</b>, shown ×${E.mag}`)) +
          verb('strains') +
          pane(E.util, `<div class="colcap"><span class="lbl" style="font-size:22px"><b>how hard the steel works</b></span>${bar}</div>`) +
          verb('adapts') +
          pane(E.adapted, `<div class="colcap"><span class="big" style="color:#ff6a2b">−${cut}<small>% steel</small></span><span class="lbl"><b>resized where idle</b>: ${n0(E.before)} → ${n0(E.after)} kg</span></div>`),
      ),
    );
  }
  return P;
}

function buildBoards(d, primer) {
  const B = primer ? buildPrimer(primer, d) : [];

  // 01 ------------------------------------------------------------------------------------------------
  B.push(board(1, 'Live configurator', 'Move a slider: the plates, the steel weight and the structural check follow in <b>about a second</b>.', img('b01-ui.jpg', 'shot'), 'center'));

  // 02 ------------------------------------------------------------------------------------------------
  {
    const names = { arbor: ['Arbor', 'limbs split, wander and fuse'], reticulum: ['Reticulum', 'porous network in an envelope'], flux: ['Flux', 'drawn by the load paths'] };
    let g = '<div class="fam">';
    for (const type of ['arbor', 'reticulum', 'flux']) {
      g += `<div class="name"><b>${names[type][0]}</b><span>${names[type][1]}</span></div>`;
      for (const c of d.b02.filter((x) => x.type === type)) g += `<div class="cell">${img(`b02-${type}-${c.seed}.jpg`)}<i>#${c.seed}</i></div>`;
    }
    B.push(board(2, 'Three generators', 'One seed = one sculpture, reproducible to the millimetre. <b>Every one of these unfolds into numbered flat parts.</b>', g + '</div>'));
  }

  // 03 ------------------------------------------------------------------------------------------------
  {
    const caps = ['a tree', 'limbs fuse', 'every tip fused', 'tips dive to the ground'];
    let g = '';
    d.b03.forEach((s, i) => {
      g += `<div class="tile">${img(`b03-${i}.jpg`)}<div class="cap"><span class="big">${s.loops}<small>loops</small></span><span class="sp"></span><span class="lbl"><b>${caps[i]}</b><br>fusion ${Math.round(s.fusion * 100)} % · roots ${Math.round(s.roots * 100)} %</span></div></div>`;
      if (i < d.b03.length - 1) g += i === 2 ? '<span style="width:6px"></span>' : arrow;
    });
    B.push(board(3, 'Branches that close into loops', 'Two sliders take the same seed from a plain tree to a knot of fused limbs and extra legs.', g));
  }

  // 04 ------------------------------------------------------------------------------------------------
  {
    let g = '';
    d.b04.forEach((s, i) => {
      g += `<div class="tile">${img(`b04-${s.plates}.jpg`)}<div class="cap"><span class="big">${n0(s.facets)}<small>plates</small></span><span class="sp"></span><span class="lbl"><b>${s.parts} parts</b> · ${n0(s.weld)} m of weld<br>${n0(s.weight)} kg of steel</span></div></div>`;
      if (i < d.b04.length - 1) g += arrow;
    });
    B.push(board(4, 'You set the plate budget', 'Same form, coarse to fine. The mesher keeps every plate flat, cuttable and reachable with a torch.', g));
  }

  // 05 ------------------------------------------------------------------------------------------------
  {
    const caps = [
      ['Pick a joint', 'drag the arrows to move it'],
      ['<span class="kbd">B</span>Grow a branch', 'new limb, shown in cyan'],
      ['<span class="kbd">C</span>Connect', 'closes a new loop'],
      ['Done', 'the plate skin re-wraps itself'],
    ];
    let g = '';
    caps.forEach((c, i) => {
      g += `<div class="tile">${img(`b05-${i}.jpg`)}<span class="tag${i === 3 ? ' hot' : ''}">${i + 1}</span><div class="cap"><span class="lbl" style="font-size:22px"><b>${c[0]}</b><br>${c[1]}</span></div></div>`;
      if (i < 3) g += arrow;
    });
    B.push(board(5, 'Edit the skeleton, not the mesh', 'Add, move or delete limbs on a handful of joints; hundreds of plates follow.', g));
  }

  // 06 ------------------------------------------------------------------------------------------------
  B.push(board(6, 'Structural check on every edit', `Space-frame FEA: self-weight and wind from 8 directions. Stress, drift (shown ×${d.b06.deform}) and anchor forces, live.`, img('b06-ui.jpg', 'shot'), 'center'));

  // 07 ------------------------------------------------------------------------------------------------
  {
    const a = d.b07.before;
    const b = d.b07.after;
    const cut = Math.round((1 - b.weight / a.weight) * 100);
    const tile = (f, s, tag, hot) => `<div class="tile" style="flex:1.25">${img(f)}<span class="tag${hot ? ' hot' : ''}">${tag}</span><div class="cap"><span class="big">${n0(s.weight)}<small>kg</small></span><span class="sp"></span><span class="lbl">peak utilisation <b>${n0(s.util * 100)} %</b><br>drift ${n1(s.drift * 1000)} mm</span></div></div>`;
    const mid = `<div class="col" style="width:330px;justify-content:center;flex:none"><div class="stat hot"><b>−${cut}<small>%</small></b><span>steel for the same loads, still inside the stress and drift limits</span></div><div style="margin-top:18px"><div class="bar"></div><div class="ticks"><span>0</span><span>utilisation</span><span>${Math.round(d.b07.target * 100)} %</span></div></div><div class="stat" style="margin-top:26px"><b style="font-size:40px">blue = idle steel</b><span>every joint is resized until the steel around it works at the target — the way a tree lays down wood</span></div></div>`;
    B.push(board(7, 'Auto-size: steel only where it works', 'The analysis writes the thicknesses. Radii follow the stress, limb by limb.', tile('b07-before.jpg', a, 'as drawn') + mid + tile('b07-after.jpg', b, 'auto-sized', true)));
  }

  // 08 ------------------------------------------------------------------------------------------------
  {
    const a = d.b08.before;
    const b = d.b08.after;
    const t = (f, tag, hot, cap) => `<div class="tile">${img(f)}<span class="tag${hot ? ' hot' : ''}">${tag}</span><div class="cap">${cap}</div></div>`;
    const g =
      t('b08-before.jpg', 'too lively', false, `<span class="big">${n1(a.drift * 1000)}<small>mm drift</small></span><span class="sp"></span><span class="lbl">utilisation <b>${n0(a.util * 100)} %</b></span>`) +
      arrow +
      t('b08-struts.jpg', `+${d.b08.added} struts`, true, `<span class="lbl" style="font-size:22px"><b>placed by the analysis</b><br>where the deformed shape strains a new member most</span>`) +
      arrow +
      t('b08-after.jpg', 'braced', false, `<span class="big">${n1(b.drift * 1000)}<small>mm drift</small></span><span class="sp"></span><span class="lbl">utilisation <b>${n0(b.util * 100)} %</b></span>`);
    B.push(board(8, 'Struts where the analysis wants them', `Drift ÷ ${n1(a.drift / b.drift)}, peak stress halved — with ${d.b08.added} members the designer did not have to guess.`, g));
  }

  // 09 ------------------------------------------------------------------------------------------------
  {
    const st = d.b09;
    const pick = [st[0], st[2], st[3]];
    const caps = ['every possible member', 'idle members wither', 'what the forces keep'];
    let g = '';
    pick.forEach((s, i) => {
      g += `<div class="stage">${s.svg}<div class="cap" style="background:rgba(18,20,24,.45)"><span class="big">${s.members}<small>members</small></span><span class="sp"></span><span class="lbl" style="text-align:right"><b>${caps[i]}</b></span></div></div>` + arrow;
    });
    g += `<div class="tile">${img('b09-final.jpg')}<span class="tag hot">sculpture</span><div class="cap"><span class="lbl" style="font-size:22px"><b>Skinned in plate</b><br>thick where it carries</span></div></div>`;
    B.push(board(9, 'Flux: the form is the analysis result', 'Feet on the ground, loads in the air. An optimiser thins a web of candidates down to the load paths.', g));
  }

  // 10 ------------------------------------------------------------------------------------------------
  B.push(board(10, 'Every part has a flat twin', `${d.b10.parts} parts unfolded without overlap. Click one in 3D and it lights up on its sheet — and back.`, img('b10-ui.jpg', 'shot'), 'center'));

  // 11 ------------------------------------------------------------------------------------------------
  {
    const names = ['weld everything', 'balanced', 'bend everything'];
    let g = '';
    d.b11.forEach((s, i) => {
      const thumbs = s.sheetSvgs.slice(0, 5).map((v) => `<div class="sheetbox" style="width:78px;padding:3px">${v}</div>`).join('');
      g += `<div class="tile">${img(`b11-${s.maxFaces}.jpg`)}<span class="tag${i === 1 ? ' hot' : ''}">${names[i]}</span><div style="display:flex;gap:8px;padding:12px 18px 0;background:#16191d;border-top:1px solid #262a31">${thumbs}</div><div class="cap" style="border-top:0"><span class="big">${n0(s.weld)}<small>m weld</small></span><span class="sp"></span><span class="lbl"><b>${s.parts} parts</b> · ${s.bends} bends<br>≤ ${s.maxFaces} facet${s.maxFaces > 1 ? 's' : ''} per part</span></div></div>`;
    });
    const saved = Math.round((1 - d.b11[2].weld / d.b11[0].weld) * 100);
    B.push(board(11, 'Fold or weld: one slider', `From ${d.b11[0].parts} loose plates to ${d.b11[2].parts} folded parts — up to <b>${saved} % less welding</b>, traded for bends your workshop can make.`, g));
  }

  // 12 ------------------------------------------------------------------------------------------------
  {
    const sheet = d.b12.sheets[0];
    const zoomSvg = sheet.replace('<svg ', '<svg style="width:1650px;left:-330px;top:-1050px" ');
    const g =
      `<div class="col" style="width:400px;flex:none"><div class="sheetbox" style="flex:none">${sheet}</div></div>` +
      `<div class="zoom">${zoomSvg}</div>` +
      `<div class="col" style="width:330px;flex:none;justify-content:center;gap:16px"><div class="stat"><b>${d.b12.sheets.length}<small>sheets</small></b><span>1500 × 3000 mm, true-shape nested</span></div><div class="stat"><b>${n0(d.b12.texts)}</b><span>etched labels: part number, seam number, bend angle</span></div><div class="chips" style="margin-top:8px"><span class="chip"><i style="border-color:#eceef1"></i>CUT</span><span class="chip"><i style="border-color:#1f6fd6;border-top-style:dashed"></i>FOLD_UP</span><span class="chip"><i style="border-color:#d6402b;border-top-style:dashed"></i>FOLD_DOWN</span><span class="chip"><i style="border-color:#11845b"></i>ETCH</span></div><div class="stat" style="margin-top:10px"><span><b style="display:inline;font-size:19px;color:#eceef1">The same seam number sits on both edges that meet.</b> Convex seams are trimmed by t·tan(fold/2) for a ${d.b12.thickness} mm weld groove.</span></div></div>`;
    B.push(board(12, 'Cut files a laser shop can run', `Layered DXF (${kb(d.b12.dxfBytes)}) and SVG: nested sheets with the assembly information etched into the steel.`, g));
  }

  // 13 ------------------------------------------------------------------------------------------------
  {
    let g = '';
    d.b13.steps.forEach((s, i) => {
      g += `<div class="tile"><img src="img/${s.file}" alt="" style="flex:none;height:400px;object-fit:cover"><span class="tag${i === d.b13.steps.length - 1 ? ' hot' : ''}">step ${s.step}</span><div class="pattern">${s.pattern}</div><div class="cap" style="padding:12px 16px 14px"><span class="lbl"><b>${s.parts.join(' ')}</b> · limb ${s.group}<br>${s.bends ? `${s.bends} bend${s.bends > 1 ? 's' : ''}, ` : ''}${s.welds} seam${s.welds === 1 ? '' : 's'} to weld</span></div></div>`;
    });
    B.push(board(13, 'A build sequence, not just parts', `${d.b13.total} steps, limb by limb from the base plates up. Every part (orange) lands on steel already welded, flat pattern beside it.`, g));
  }

  // 14 ------------------------------------------------------------------------------------------------
  {
    const g = `<div class="pages">${d.b14.shown.map((p) => `<div>${img(p.file)}</div>`).join('')}</div>`;
    B.push(board(14, 'The dossier writes itself', `${d.b14.pages} A3 pages in one click: elevations, setting-out with anchor forces, part map, cut sheets, schedules, build steps.`, g));
  }

  // 15 ------------------------------------------------------------------------------------------------
  {
    const f = d.b15.files;
    const chips = [
      ['OBJ', f.obj, 'one group per part'],
      ['STL', f.stl, ''],
      ['GLB', f.glb, 'with material'],
      ['DXF 3D', f.dxf3d, 'layer per part'],
      ['DXF sheets', f.sheetsDxf, ''],
      ['Dossier', f.dossier, 'HTML / PDF'],
      ['Project', f.json, 'reopen and edit'],
    ]
      .map((c) => `<span class="chip"><b>${c[0]}</b>${kb(c[1])}${c[2] ? ` · ${c[2]}` : ''}</span>`)
      .join('');
    const m = d.b15.maquette;
    const g =
      `<div class="tile" style="flex:1.05">${img('b15-model.jpg')}<span class="tag">model files</span><div class="cap" style="flex-direction:column;align-items:stretch;gap:12px"><div class="chips">${chips}</div></div></div>` +
      `<div class="tile" style="flex:1;background:#23272d"><div style="flex:1;min-height:0;display:flex;gap:26px;align-items:center;justify-content:center;padding:26px 30px"><div class="paper" style="width:300px;transform:rotate(-3deg)">${m.svgs[0]}</div><div class="paper" style="width:300px;transform:rotate(2deg) translateY(14px)">${m.svgs[1] || m.svgs[0]}</div></div><span class="tag hot">1:10 card maquette</span><div class="cap"><span class="big">${m.sheets}<small>× A3</small></span><span class="sp"></span><span class="lbl"><b>${m.parts} parts with glue tabs</b><br>same numbering as the steel</span></div></div>`;
    B.push(board(15, 'Take it anywhere — or build it in card first', 'Model, cut files, dossier and project in one zip. Switch the scale and print a paper maquette from the same data.', g));
  }

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Scultore — showcase boards</title><style>${CSS}</style></head><body>${B.join('')}</body></html>`;
}

module.exports = { buildBoards };
