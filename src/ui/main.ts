import './style.css';
import { strToU8, zipSync } from 'fflate';
import type { Project, Vec3 } from '../core/types';
import { STEEL } from '../core/types';
import { type Fabrication, type Model, type Summary, defaultProject, generateSkeleton, summarise } from '../core/pipeline';
import type { Analysis } from '../core/fea/analyse';
import { autoBrace, autoSize } from '../core/fea/optimize';
import { GENERATORS, defaultParams, getGenerator } from '../core/generators/index';
import { addEdge, addNode, cloneSkeleton, indexSkeleton, pruneFloating, removeNode, splitEdge } from '../core/skeleton';
import { segParam } from '../core/vec';
import { buildDossier, stepSvg } from '../core/dossier';
import { exportDxf3d, exportObj, exportPartsCsv, exportStl } from '../core/exporters';
import { partLabel, partSvg, seamLabel, sheetSvg, sheetsDxf } from '../core/sheets';
import { FINISH, partColor, rgbHex, utilColor } from '../core/colors';
import { generateFlux } from '../core/generators/flux';
import { makeProjector, viewDir } from '../core/render-svg';
import { Engine } from './engine';
import type { BuildResult } from './build';
import { Viewport } from './viewport';
import { exportGlb } from './glb';
import { bigstats, button, check, download, el, isHosted, kv, printHtml, segmented, select, slider, title, toast } from './widgets';

type Mode = 'form' | 'edit' | 'structure' | 'fabricate' | 'assemble' | 'export';
const MODES: { id: Mode; label: string }[] = [
  { id: 'form', label: 'Form' },
  { id: 'edit', label: 'Edit' },
  { id: 'structure', label: 'Structure' },
  { id: 'fabricate', label: 'Fabricate' },
  { id: 'assemble', label: 'Assemble' },
  { id: 'export', label: 'Export' },
];

const STOCK: { label: string; w: number; h: number }[] = [
  { label: '1000 × 2000', w: 1000, h: 2000 },
  { label: '1250 × 2500', w: 1250, h: 2500 },
  { label: '1500 × 3000', w: 1500, h: 3000 },
  { label: '2000 × 4000', w: 2000, h: 4000 },
  { label: 'A1 card 594 × 841', w: 594, h: 841 },
  { label: 'A3 card 297 × 420', w: 297, h: 420 },
  { label: 'A4 card 210 × 297', w: 210, h: 297 },
];

const ICONS: Record<string, string> = {
  arbor: '<svg viewBox="0 0 60 46" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 44 22 28M30 44 24 28M44 44 26 27M23 28 20 15 9 8M20 15 30 4M24 27 40 14 52 10M40 14 30 4"/></svg>',
  reticulum: '<svg viewBox="0 0 60 46" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 44 16 30 30 36 44 30 48 44M16 30 10 16 26 20 30 36M26 20 30 6 46 14 44 30 26 20M10 16 30 6"/></svg>',
  flux: '<svg viewBox="0 0 60 46" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M10 44 26 26" stroke-width="5"/><path d="M48 44 30 26" stroke-width="4.2"/><path d="M27 26 22 12" stroke-width="3"/><path d="M29 26 42 10" stroke-width="2.4"/><path d="M22 12 12 5M22 12 31 4M42 10 52 6" stroke-width="1.6"/></svg>',
};

const f0 = (v: number) => Math.round(v).toLocaleString('en-US');
const f1 = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f2 = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

class App {
  project: Project;
  model: Model | null = null;
  analysis: Analysis | null = null;
  fab: Fabrication | null = null;
  mode: Mode = 'form';
  selected: number | null = null;
  connecting = false;
  step = 0;
  deform = 0;
  animate = false;
  highlightPart = -1;
  sheetZoom = -1;
  lastOpt: { kind: string; before: Analysis; after: Analysis; note: string } | null = null;
  readonly vp: Viewport;
  private readonly engine = new Engine();
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private snapshot = '';
  private idleWaiters: (() => void)[] = [];
  private live = false;
  private fullTimer = 0;
  private playTimer = 0;
  private updaters: (() => void)[] = [];
  private dossierHtml = '';
  private dossierKey = '';
  private readonly sidebar = document.getElementById('sidebar')!;
  private readonly dock = document.getElementById('dock')!;
  private readonly hud = document.getElementById('hud')!;
  private readonly legend = document.getElementById('legend')!;
  private readonly hint = document.getElementById('hint')!;

  constructor() {
    this.project = this.load() ?? defaultProject('arbor', 4);
    this.snapshot = JSON.stringify(this.project);
    this.vp = new Viewport(document.getElementById('viewport')!);
    this.vp.onNodePick = (id) => this.pickNode(id);
    this.vp.onNodeMove = (id, p, done) => this.moveNode(id, p, done);
    this.vp.onFacePick = (f) => this.pickFace(f);
    this.vp.onSkinDoubleClick = (p, f) => this.insertJoint(p, f);
    this.engine.onResult = (r) => this.onResult(r);
    this.engine.onBusy = (b) => document.getElementById('busy')!.classList.toggle('on', b);
    this.engine.onError = (m) => {
      console.error(m);
      toast('Build failed: ' + m.split('\n')[0]);
    };
    this.buildChrome();
    this.setMode('form');
    this.rebuild(false);
  }

  // ---- persistence / history ----------------------------------------------------------------------
  private load(): Project | null {
    try {
      if (new URLSearchParams(location.search).has('fresh')) return null;
      const raw = localStorage.getItem('scultore.project');
      if (!raw) return null;
      const p = JSON.parse(raw) as Project;
      return p && p.version === 1 && p.skeleton?.nodes?.length ? p : null;
    } catch {
      return null;
    }
  }

  private commit(): void {
    const now = JSON.stringify(this.project);
    if (now === this.snapshot) return;
    this.undoStack.push(this.snapshot);
    if (this.undoStack.length > 80) this.undoStack.shift();
    this.redoStack = [];
    this.snapshot = now;
    try {
      localStorage.setItem('scultore.project', now);
    } catch {
      /* storage may be unavailable (sandboxed hosts) */
    }
    this.syncHistoryButtons();
  }

  undo(): void {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push(this.snapshot);
    this.restore(prev);
  }
  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(this.snapshot);
    this.restore(next);
  }
  private restore(json: string): void {
    this.snapshot = json;
    this.project = JSON.parse(json);
    this.selected = null;
    this.lastOpt = null;
    this.syncHistoryButtons();
    this.renderSidebar();
    this.rebuild(false);
  }
  private syncHistoryButtons(): void {
    (document.getElementById('btn-undo') as HTMLButtonElement).disabled = !this.undoStack.length;
    (document.getElementById('btn-redo') as HTMLButtonElement).disabled = !this.redoStack.length;
  }

  setProject(p: Project): void {
    this.project = p;
    this.selected = null;
    this.lastOpt = null;
    (document.getElementById('project-name') as HTMLInputElement).value = p.name;
    this.commit();
    this.renderSidebar();
    this.rebuild(false);
  }

  // ---- pipeline ---------------------------------------------------------------------------------------
  /** Rebuild after a change. `live` = still dragging: fast draft now, full build when the drag ends. */
  rebuild(live: boolean): void {
    this.live = live;
    clearTimeout(this.fullTimer);
    this.engine.request({ project: JSON.parse(JSON.stringify(this.project)), draft: live, wantFab: !live });
    if (!live) this.commit();
  }

  private regenerate(): void {
    this.project.skeleton = generateSkeleton(this.project);
    this.project.generator.params = { ...this.project.generator.params };
    this.edited = false;
    this.selected = null;
    this.lastOpt = null;
  }

  get edited(): boolean {
    return this.project.skeleton.nodes.some((n) => n.tag && n.tag !== 'gen') || !!(this.project as Project & { edited?: boolean }).edited;
  }
  set edited(v: boolean) {
    (this.project as Project & { edited?: boolean }).edited = v;
  }

  private onResult(r: BuildResult): void {
    this.model = r.model;
    this.analysis = r.analysis;
    this.fab = r.fab;
    if (this.fab) this.step = Math.min(this.step, Math.max(0, this.fab.plan.steps.length - 1));
    this.vp.setData(r.model, this.project, r.fab, r.analysis);
    this.applyView();
    this.updateHud();
    this.updateLegend();
    for (const u of this.updaters) u();
    this.renderDock();
    if (this.engine.idle && !this.live) {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const w = this.idleWaiters;
          this.idleWaiters = [];
          w.forEach((f) => f());
        }),
      );
    }
  }

  /** Replace the project with defaults plus overrides (used by presets, tests and captures). */
  preset(o: { type?: string; seed?: number; params?: Record<string, number>; skin?: Partial<Project['skin']>; fab?: Partial<Project['fab']>; material?: Partial<Project['material']>; loads?: Partial<Project['loads']>; name?: string }): void {
    const p = defaultProject(o.type ?? this.project.generator.type, o.seed ?? this.project.generator.seed);
    Object.assign(p.generator.params, o.params ?? {});
    Object.assign(p.skin, o.skin ?? {});
    Object.assign(p.fab, o.fab ?? {});
    Object.assign(p.material, o.material ?? {});
    Object.assign(p.loads, o.loads ?? {});
    if (o.name) p.name = o.name;
    p.skeleton = generateSkeleton(p);
    this.setProject(p);
  }

  /** Show the stage alone (documentation screenshots). */
  capture(on: boolean, extra = ''): void {
    document.body.className = on ? `capture ${extra}`.trim() : '';
  }

  /** Resolves when the pipeline has caught up and the frame is painted (used by tests and captures). */
  whenIdle(): Promise<void> {
    return new Promise((res) => {
      if (this.engine.idle && this.model && !this.live) requestAnimationFrame(() => requestAnimationFrame(() => res()));
      else this.idleWaiters.push(res);
    });
  }

  // ---- chrome -----------------------------------------------------------------------------------------
  private buildChrome(): void {
    const nav = document.getElementById('modes')!;
    MODES.forEach((m, i) => {
      const b = el('button', { type: 'button', role: 'tab', 'data-mode': m.id });
      b.innerHTML = `<b>${i + 1}</b>${m.label}`;
      b.addEventListener('click', () => this.setMode(m.id));
      nav.append(b);
    });
    const name = document.getElementById('project-name') as HTMLInputElement;
    name.value = this.project.name;
    name.addEventListener('change', () => {
      this.project.name = name.value.trim() || 'Untitled sculpture';
      this.rebuild(false);
    });
    document.getElementById('btn-undo')!.addEventListener('click', () => this.undo());
    document.getElementById('btn-redo')!.addEventListener('click', () => this.redo());
    document.getElementById('btn-fit')!.addEventListener('click', () => this.vp.fit());
    const toggle = (id: string, key: 'showFigure' | 'showEdges') => {
      const b = document.getElementById(id)!;
      b.addEventListener('click', () => {
        const on = !this.vp.view[key];
        b.classList.toggle('on', on);
        this.vp.setView({ [key]: on });
      });
    };
    toggle('btn-figure', 'showFigure');
    toggle('btn-edges', 'showEdges');
    this.syncHistoryButtons();
    window.addEventListener('keydown', (ev) => this.onKey(ev));

    // compact layouts (phones): the dock shares the model's place, and the controls can be folded away
    document.getElementById('btn-dock')!.addEventListener('click', () => {
      this.dockFront = !this.dockFront;
      this.syncCompact();
    });
    document.getElementById('btn-panel')!.addEventListener('click', () => {
      document.body.classList.toggle('panel-off');
      this.syncCompact();
    });
    let resizeTimer = 0;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        if (this.mode === 'export') this.renderDock();
      }, 200);
    });
  }

  /** On small screens the sheets, the build steps and the dossier are shown in place of the model. */
  private dockFront = false;

  private syncCompact(): void {
    const open = this.dock.classList.contains('open');
    document.body.classList.toggle('has-dock', open);
    document.body.classList.toggle('dock-front', open && this.dockFront);
    const what = this.mode === 'fabricate' ? 'Sheets' : this.mode === 'assemble' ? 'Part' : 'Dossier';
    document.getElementById('btn-dock')!.textContent = this.dockFront ? '3D model' : what;
    document.getElementById('btn-panel')!.textContent = document.body.classList.contains('panel-off') ? 'Controls' : 'Full view';
  }

  private onKey(ev: KeyboardEvent): void {
    const tag = (ev.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
      if ((ev.target as HTMLInputElement).type !== 'range') return;
    }
    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.key.toLowerCase() === 'z') {
      ev.preventDefault();
      if (ev.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (mod && ev.key.toLowerCase() === 'y') {
      ev.preventDefault();
      this.redo();
      return;
    }
    if (mod) return;
    const k = ev.key.toLowerCase();
    if (k === 'f') this.vp.fit();
    else if (/^[1-6]$/.test(k)) this.setMode(MODES[+k - 1].id);
    else if (this.mode === 'edit') {
      if (k === 'b') this.growBranch();
      else if (k === 'c') this.startConnect();
      else if (k === 'delete' || k === 'backspace') this.deleteSelected();
      else if (k === 'escape') this.pickNode(null);
    } else if (this.mode === 'assemble') {
      if (k === 'arrowright') this.setStep(this.step + 1);
      else if (k === 'arrowleft') this.setStep(this.step - 1);
    }
  }

  setMode(mode: Mode): void {
    this.mode = mode;
    this.connecting = false;
    clearInterval(this.playTimer);
    this.playTimer = 0;
    document.querySelectorAll<HTMLButtonElement>('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    if (mode !== 'edit') this.selected = null;
    this.dockFront = mode === 'fabricate' || mode === 'export';
    document.body.dataset.mode = mode;
    document.querySelector<HTMLElement>('#modes button.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.renderSidebar();
    this.applyView();
    this.updateLegend();
    this.renderDock();
    const touch = window.matchMedia('(pointer: coarse)').matches;
    const hints: Record<Mode, string> = touch
      ? {
          form: '',
          edit: 'Tap a joint, drag the arrows to move it · double-tap the surface to insert a joint',
          structure: '',
          fabricate: 'Tap a part in the model or on a sheet to find its twin',
          assemble: '',
          export: '',
        }
      : {
          form: '',
          edit: 'Click a joint, drag the arrows to move it · <kbd>B</kbd> grow a branch · <kbd>C</kbd> connect to another joint · <kbd>Del</kbd> remove · double-click the surface to insert a joint',
          structure: '',
          fabricate: 'Click a part in the model or on a sheet to find its twin',
          assemble: '<kbd>←</kbd> <kbd>→</kbd> step through the build',
          export: '',
        };
    this.hint.innerHTML = hints[mode];
  }

  private applyView(): void {
    const m = this.mode;
    this.vp.setView({
      colorMode: m === 'structure' ? 'util' : m === 'fabricate' ? 'parts' : m === 'assemble' ? 'assembly' : 'steel',
      showSkeleton: m === 'edit',
      xray: m === 'edit',
      deform: m === 'structure' ? this.deform : 0,
      animate: m === 'structure' && this.animate,
      step: this.step,
      highlightPart: m === 'fabricate' ? this.highlightPart : -1,
      selected: m === 'edit' ? this.selected : null,
    });
  }

  private summary(): Summary | null {
    return this.model ? summarise(this.project, this.model, this.fab, this.analysis) : null;
  }

  private updateHud(): void {
    const s = this.summary();
    if (!s) return;
    const cell = (label: string, value: string, unit = '', hot = false) => `<div class="${hot ? 'hot' : ''}"><span>${label}</span><b>${value}${unit ? `<small>${unit}</small>` : ''}</b></div>`;
    let h = cell('H × W × D', `${f2(s.height)} × ${f2(s.width)} × ${f2(s.depth)}`, 'm') + cell('Facets', f0(s.plates)) + cell('Steel', f0(s.weight), 'kg');
    if (s.util !== undefined) h += cell('Utilisation', f0(s.util * 100), '%', s.util > 1) + cell('Drift', f1((s.drift ?? 0) * 1000), 'mm');
    if (s.parts !== undefined) h += cell('Parts', f0(s.parts)) + cell('Weld', f1(s.weldM ?? 0), 'm') + cell('Sheets', f0(s.sheets ?? 0));
    this.hud.innerHTML = h;
  }

  private updateLegend(): void {
    let h = '';
    if (this.mode === 'structure' && this.analysis?.ok) {
      const stops = [0, 0.25, 0.5, 0.75, 1].map((v) => rgbHex(utilColor(v))).join(',');
      const top = (this.vp.view.utilTop > 0 ? this.vp.view.utilTop : this.analysis.maxUtil) * 100;
      h = `<div class="box"><h4>Utilisation of the steel</h4><div class="bar" style="background:linear-gradient(90deg,${stops})"></div><div class="ticks"><span>0</span><span>${f0(top / 2)}%</span><span>${f0(top)}%</span></div>${this.deform > 0 ? `<div class="item">deformation shown ×${f0(this.deform)}</div>` : ''}</div>`;
    } else if (this.mode === 'fabricate' && this.fab) {
      h = `<div class="box"><h4>One colour = one part</h4><div class="item"><i style="background:#0c0d0f;height:3px"></i>weld seam</div><div class="item"><i style="background:#6b7480;height:1px"></i>bend line</div></div>`;
    } else if (this.mode === 'assemble' && this.fab) {
      h = `<div class="box"><h4>Build sequence</h4><div class="item"><i style="background:#ff6a2b;height:8px"></i>fit now</div><div class="item"><i style="background:#9ea6b0;height:8px"></i>welded</div><div class="item"><i style="background:rgba(184,192,202,.25);height:8px"></i>to come</div></div>`;
    } else if (this.mode === 'edit') {
      h = `<div class="box"><h4>Skeleton</h4><div class="item"><i style="background:#e6e9ed"></i>generated</div><div class="item"><i style="background:#4fd2e8"></i>added by you</div><div class="item"><i style="background:#ff6a2b"></i>added by analysis · anchors</div></div>`;
    }
    this.legend.innerHTML = h;
  }

  // ---- sidebar ---------------------------------------------------------------------------------------
  renderSidebar(): void {
    this.updaters = [];
    const s = this.sidebar;
    const scroll = s.scrollTop;
    s.replaceChildren();
    if (this.mode === 'form') this.panelForm(s);
    else if (this.mode === 'edit') this.panelEdit(s);
    else if (this.mode === 'structure') this.panelStructure(s);
    else if (this.mode === 'fabricate') this.panelFabricate(s);
    else if (this.mode === 'assemble') this.panelAssemble(s);
    else this.panelExport(s);
    for (const u of this.updaters) u();
    s.scrollTop = scroll;
  }

  private panelForm(s: HTMLElement): void {
    const g = getGenerator(this.project.generator.type);
    s.append(title('Generator'));
    const cards = el('div', { class: 'cards' });
    for (const gen of GENERATORS) {
      const c = el('div', { class: 'card' + (gen.type === g.type ? ' on' : ''), html: `${ICONS[gen.type] ?? ''}<b>${gen.label}</b>`, 'data-gen': gen.type });
      c.addEventListener('click', () => {
        if (gen.type === this.project.generator.type) return;
        this.project.generator = { type: gen.type, seed: this.project.generator.seed, params: defaultParams(gen.type) };
        this.regenerate();
        this.renderSidebar();
        this.rebuild(false);
      });
      cards.append(c);
    }
    s.append(cards, el('p', { class: 'blurb' }, g.blurb));
    const seed = el('input', { type: 'number', min: '1', max: '99999', value: String(this.project.generator.seed), 'aria-label': 'Seed' });
    seed.addEventListener('change', () => {
      this.project.generator.seed = Math.max(1, Math.round(+seed.value) || 1);
      this.regenerate();
      this.rebuild(false);
    });
    const dice = button('Shuffle', () => {
      this.project.generator.seed = 1 + Math.floor(Math.random() * 9999);
      seed.value = String(this.project.generator.seed);
      this.regenerate();
      this.rebuild(false);
    });
    dice.style.width = 'auto';
    s.append(el('div', { class: 'seedrow' }, el('label', {}, 'Seed'), seed, dice));
    if (this.edited) s.append(el('p', { class: 'note warn' }, 'The skeleton has manual or analysis edits. Changing a generator value regenerates it (Ctrl+Z brings it back).'));
    let group = '';
    for (const p of g.params) {
      if (p.group && p.group !== group) {
        group = p.group;
        s.append(title(group));
      }
      const value = Number(this.project.generator.params[p.key] ?? p.def);
      if (p.options) {
        s.append(
          select(p.label, p.options.map((o, i) => ({ value: String(i), label: o })), String(Math.round(value)), (v) => {
            this.project.generator.params[p.key] = +v;
            this.regenerate();
            this.rebuild(false);
          }),
        );
        continue;
      }
      s.append(
        slider({
          label: p.label,
          min: p.min,
          max: p.max,
          step: p.step,
          value,
          unit: p.unit,
          key: p.key,
          onInput: (v, live) => {
            this.project.generator.params[p.key] = v;
            this.regenerate();
            this.rebuild(live);
          },
        }),
      );
    }
    s.append(title('Skin'));
    const sk = this.project.skin;
    const skinSlider = (label: string, key: keyof typeof sk, min: number, max: number, step: number, unit = '') =>
      slider({ label, min, max, step, value: sk[key], unit, key: `skin.${key}`, onInput: (v, live) => ((sk[key] = v), this.rebuild(live)) });
    s.append(
      skinSlider('Facets', 'plates', 60, 1200, 10),
      skinSlider('Junction blend', 'blend', 0, 1.5, 0.01),
      skinSlider('Facet regularity', 'regularity', 0, 1, 0.01),
      skinSlider('Irregularity', 'noise', 0, 0.5, 0.01),
      skinSlider('Grain', 'noiseScale', 0.15, 2, 0.01, 'm'),
    );
    this.materialControls(s);
  }

  private materialControls(s: HTMLElement): void {
    const m = this.project.material;
    s.append(title('Material'));
    s.append(slider({ label: 'Plate', min: 1, max: 12, step: 0.5, value: m.thickness, unit: 'mm', key: 'thickness', onInput: (v, live) => ((m.thickness = v), this.rebuild(live)) }));
    s.append(select('Grade', Object.keys(STEEL).map((k) => ({ value: k, label: STEEL[k as keyof typeof STEEL].label })), m.grade, (v) => ((m.grade = v as typeof m.grade), this.rebuild(false))));
    s.append(
      segmented('Finish', Object.keys(FINISH).map((k) => ({ value: k, label: k[0].toUpperCase() + k.slice(1) })), m.finish, (v) => {
        m.finish = v as typeof m.finish;
        this.rebuild(false);
      }),
    );
  }

  private panelEdit(s: HTMLElement): void {
    s.append(title('Skeleton'));
    const sk = this.project.skeleton;
    s.append(kv([['Joints', String(sk.nodes.length)], ['Members', String(sk.edges.length)], ['Anchors', String(sk.nodes.filter((n) => n.support).length)]]));
    const n = this.selected !== null ? sk.nodes.find((x) => x.id === this.selected) : undefined;
    const row = el('div', { class: 'btns' });
    const bGrow = button('Grow branch', () => this.growBranch(), 'primary', 'B');
    const bConn = button(this.connecting ? 'Pick target…' : 'Connect', () => this.startConnect(), '', 'C');
    const bDel = button('Delete', () => this.deleteSelected(), '', 'Del');
    const bFoot = button('Leg to ground', () => this.legToGround());
    for (const b of [bGrow, bConn, bDel, bFoot]) b.disabled = !n;
    row.append(bGrow, bConn, bFoot, bDel);
    s.append(row);
    if (!n) {
      s.append(el('p', { class: 'note' }, 'Select a joint in the view. Every joint carries a radius; the plate skin is wrapped around the skeleton and re-meshed on every change.'));
    } else {
      s.append(title(`Joint ${n.id}`));
      s.append(kv([['Position', `${f2(n.p[0])}, ${f2(n.p[1])}, ${f2(n.p[2])} m`], ['Origin', n.tag === 'fea' ? 'analysis' : n.tag === 'user' ? 'manual' : 'generator']]));
      s.append(slider({ label: 'Radius', min: 0.02, max: 0.5, step: 0.005, value: n.r, unit: 'm', key: 'node.r', onInput: (v, live) => ((n.r = v), (this.edited = true), this.rebuild(live)) }));
      s.append(slider({ label: 'Height', min: 0, max: 8, step: 0.01, value: n.p[2], unit: 'm', key: 'node.z', onInput: (v, live) => ((n.p[2] = v), (this.edited = true), this.rebuild(live)) }));
      s.append(
        check('Anchored to the foundation', !!n.support, (v) => {
          n.support = v || undefined;
          if (v) n.p[2] = 0;
          this.edited = true;
          this.rebuild(false);
          this.renderSidebar();
        }),
      );
      s.append(slider({ label: 'Point load ↓', min: 0, max: 5, step: 0.1, value: n.load ? -n.load[2] / 1000 : 0, unit: 'kN', key: 'node.load', onInput: (v, live) => ((n.load = v > 0 ? [0, 0, -v * 1000] : undefined), this.rebuild(live)) }));
    }
    s.append(title('Whole skeleton'));
    const all = el('div', { class: 'btns' });
    all.append(
      button('Thicker', () => this.scaleRadii(1.1)),
      button('Thinner', () => this.scaleRadii(1 / 1.1)),
      button('Relax', () => this.relax()),
      button('Regenerate', () => {
        this.regenerate();
        this.renderSidebar();
        this.rebuild(false);
      }, 'ghost'),
    );
    s.append(all);
  }

  private panelStructure(s: HTMLElement): void {
    s.append(title('Check'));
    const stats = el('div');
    s.append(stats);
    this.updaters.push(() => {
      const a = this.analysis;
      if (!a) return;
      if (!a.ok) {
        stats.replaceChildren(el('p', { class: 'note warn' }, a.message ?? 'Analysis failed.'));
        return;
      }
      const sum = this.summary()!;
      const pct = a.maxUtil * 100;
      const col = a.maxUtil > 1 ? 'var(--bad)' : a.maxUtil > 0.8 ? 'var(--warn)' : 'var(--ok)';
      const gauge = el('div', { class: 'gauge', html: `<i style="width:${Math.min(100, pct)}%;background:${col}"></i>` });
      stats.replaceChildren(
        bigstats([
          { label: 'Utilisation', value: f0(pct), unit: '%' },
          { label: 'Drift', value: f1(a.maxDisp * 1000), unit: `mm · H/${a.maxDisp > 0 ? f0(sum.height / a.maxDisp) : '∞'}` },
          { label: 'Steel', value: f0(sum.weight), unit: 'kg' },
          { label: 'Governing', value: `<span style="font-size:13px">${a.governing}</span>` },
        ]),
        gauge,
      );
      if (a.floating.length) stats.append(el('p', { class: 'note warn' }, `${a.floating.length} joints are not connected to an anchor and are ignored.`));
    });
    const L = this.project.loads;
    s.append(title('Actions'));
    s.append(slider({ label: 'Wind', min: 0, max: 2.5, step: 0.05, value: L.wind, unit: 'kN/m²', key: 'wind', onInput: (v, live) => ((L.wind = v), this.rebuild(live)) }));
    s.append(
      check('Check all 8 wind directions', L.windEnvelope, (v) => {
        L.windEnvelope = v;
        this.rebuild(false);
        this.renderSidebar();
      }),
    );
    if (!L.windEnvelope) s.append(slider({ label: 'Wind from', min: 0, max: 345, step: 15, value: L.windDir, unit: '°', key: 'windDir', onInput: (v, live) => ((L.windDir = v), this.rebuild(live)) }));
    s.append(slider({ label: 'Load per tip', min: 0, max: 5, step: 0.1, value: L.tipLoad, unit: 'kN', key: 'tipLoad', onInput: (v, live) => ((L.tipLoad = v), this.rebuild(live)) }));
    const m = this.project.material;
    s.append(slider({ label: 'Plate', min: 1, max: 12, step: 0.5, value: m.thickness, unit: 'mm', key: 'thickness', onInput: (v, live) => ((m.thickness = v), this.rebuild(live)) }));
    s.append(select('Grade', Object.keys(STEEL).map((k) => ({ value: k, label: STEEL[k as keyof typeof STEEL].label })), m.grade, (v) => ((m.grade = v as typeof m.grade), this.rebuild(false))));

    s.append(title('Let the analysis shape it'));
    s.append(slider({ label: 'Target', min: 0.2, max: 0.95, step: 0.05, value: L.target, format: (v) => f0(v * 100), unit: '%', key: 'target', onInput: (v) => (L.target = v) }));
    const row = el('div', { class: 'btns' });
    row.append(button('Auto-size', () => this.runAutoSize(), 'primary'), button('Add struts', () => this.runAutoBrace(false), 'primary'));
    s.append(row);
    const row2 = el('div', { class: 'btns' });
    row2.append(button('Add ground props', () => this.runAutoBrace(true)), button('Remove struts', () => this.removeFea(), 'ghost'));
    s.append(row2);
    const res = el('div');
    s.append(res);
    this.updaters.push(() => {
      const o = this.lastOpt;
      if (!o) {
        res.replaceChildren(el('p', { class: 'note' }, 'Auto-size resizes every joint towards the target utilisation, like a tree thickening where it is stressed. Add struts places new members where the deformed shape strains them most.'));
        return;
      }
      const d = (a: number, b: number, digits = 0, k = 1) => `${(a * k).toFixed(digits)} → <b>${(b * k).toFixed(digits)}</b>`;
      res.replaceChildren(
        el('p', { class: 'note', html: `<b>${o.kind}</b> — ${o.note}` }),
        kv([
          ['Utilisation %', d(o.before.maxUtil, o.after.maxUtil, 0, 100)],
          ['Drift mm', d(o.before.maxDisp, o.after.maxDisp, 1, 1000)],
          ['Steel kg', d(o.before.weight, o.after.weight, 0)],
        ]),
      );
    });

    s.append(title('Display'));
    s.append(
      slider({ label: 'Deformation', min: 0, max: 400, step: 5, value: this.deform, format: (v) => `×${f0(v)}`, key: 'deform', onInput: (v) => {
        this.deform = v;
        this.applyView();
        this.updateLegend();
      } }),
    );
    s.append(
      check('Animate', this.animate, (v) => {
        this.animate = v;
        this.applyView();
      }),
    );

    s.append(title('Anchor reactions (design values)'));
    const tbl = el('div');
    s.append(tbl);
    this.updaters.push(() => {
      const a = this.analysis;
      if (!a?.ok) return tbl.replaceChildren();
      const rows = a.reactions.map((r, i) => `<tr><td>F${i + 1}</td><td>${f1(r.down / 1000)}</td><td>${f1(r.uplift / 1000)}</td><td>${f1(r.shear / 1000)}</td><td>${f1(r.moment / 1000)}</td></tr>`).join('');
      tbl.innerHTML = `<table class="mini"><thead><tr><th>Foot</th><th>N↓ kN</th><th>N↑ kN</th><th>V kN</th><th>M kNm</th></tr></thead><tbody>${rows}</tbody></table><p class="note">Space-frame model of the skeleton with faceted thin-wall sections. A concept-stage check: have an engineer verify before fabrication.</p>`;
    });
  }

  private panelFabricate(s: HTMLElement): void {
    const F = this.project.fab;
    s.append(title('Kit of parts'));
    const stats = el('div');
    s.append(stats);
    this.updaters.push(() => {
      const f = this.fab;
      if (!f) return stats.replaceChildren(el('p', { class: 'note' }, 'Unfolding…'));
      const cut = f.unf.parts.reduce((a, p) => a + p.outline.reduce((b, q, i) => b + Math.hypot(q[0] - p.outline[(i + 1) % p.outline.length][0], q[1] - p.outline[(i + 1) % p.outline.length][1]), 0), 0);
      stats.replaceChildren(
        bigstats([
          { label: 'Parts', value: f0(f.unf.stats.parts) },
          { label: 'Sheets', value: f0(f.nesting.sheets.length) },
          { label: 'Weld seams', value: f1(f.unf.stats.weldMM / 1000), unit: 'm' },
          { label: 'Bends', value: f0(f.unf.stats.folds) },
        ]),
        kv([
          ['Seams to weld', f0(f.unf.stats.seams)],
          ['Bend length', `${f1(f.unf.stats.foldMM / 1000)} m`],
          ['Cut length', `${f1(cut / 1000)} m`],
          ['Sheet yield', `${f0(f.nesting.efficiency * 100)} %`],
        ]),
      );
      if (f.nesting.sheets.some((x) => x.oversize)) stats.append(el('p', { class: 'note warn' }, 'Some parts are larger than the sheet. Reduce the part size or pick a bigger stock sheet.'));
    });
    s.append(title('Fold or weld'));
    s.append(slider({ label: 'Facets / part', min: 1, max: 40, step: 1, value: F.maxFaces, key: 'maxFaces', onInput: (v, live) => ((F.maxFaces = v), live || this.rebuild(false)) }));
    s.append(slider({ label: 'Sharpest bend', min: 0, max: 150, step: 5, value: F.maxFold, unit: '°', key: 'maxFold', onInput: (v, live) => ((F.maxFold = v), live || this.rebuild(false)) }));
    s.append(slider({ label: 'Largest part', min: 300, max: 3000, step: 50, value: F.maxPart, unit: 'mm', key: 'maxPart', onInput: (v, live) => ((F.maxPart = v), live || this.rebuild(false)) }));
    s.append(el('p', { class: 'note' }, '1 facet per part = every plate cut separately and fully welded. More facets per part = fewer seams, more bending.'));
    s.append(title('Stock'));
    const cur = STOCK.findIndex((x) => x.w === F.sheetW && x.h === F.sheetH);
    s.append(
      select('Sheet', STOCK.map((x, i) => ({ value: String(i), label: x.label })), String(Math.max(0, cur)), (v) => {
        F.sheetW = STOCK[+v].w;
        F.sheetH = STOCK[+v].h;
        this.rebuild(false);
      }),
    );
    s.append(slider({ label: 'Spacing', min: 2, max: 30, step: 1, value: F.gap, unit: 'mm', key: 'gap', onInput: (v, live) => ((F.gap = v), live || this.rebuild(false)) }));
    s.append(slider({ label: 'Etch height', min: 2, max: 30, step: 0.5, value: F.labelSize, unit: 'mm', key: 'labelSize', onInput: (v, live) => ((F.labelSize = v), live || this.rebuild(false)) }));
    s.append(
      segmented('Etch side', [{ value: 'inside', label: 'Inside' }, { value: 'outside', label: 'Outside' }], F.markSide, (v) => {
        F.markSide = v as typeof F.markSide;
        this.rebuild(false);
      }),
    );
    s.append(
      check(`Weld-prep setback for ${this.project.material.thickness} mm plate`, !!F.setback, (v) => {
        F.setback = v;
        this.rebuild(false);
      }),
    );
    s.append(title('Maquette'));
    const scales = [1, 0.2, 0.1, 0.05, 0.04, 0.02];
    s.append(
      select('Scale', scales.map((x) => ({ value: String(x), label: x === 1 ? '1:1 steel' : `1:${Math.round(1 / x)} card model` })), String(F.scale), (v) => {
        const sc = +v;
        const was = F.scale;
        F.scale = sc;
        if (sc < 1 && was === 1) {
          Object.assign(F, { sheetW: 297, sheetH: 420, margin: 6, gap: 3, labelSize: 2.6, tabs: true, markSide: 'inside', maxPart: 400 });
        } else if (sc === 1 && was < 1) {
          Object.assign(F, { sheetW: 1500, sheetH: 3000, margin: 10, gap: 8, labelSize: 14, tabs: false, maxPart: 1500 });
        }
        this.rebuild(false);
        this.renderSidebar();
      }),
    );
    s.append(
      check('Glue tabs', F.tabs, (v) => {
        F.tabs = v;
        this.rebuild(false);
      }),
    );
  }

  private panelAssemble(s: HTMLElement): void {
    s.append(title('Build sequence'));
    const box = el('div');
    s.append(box);
    this.updaters.push(() => {
      const f = this.fab;
      if (!f) return box.replaceChildren(el('p', { class: 'note' }, 'Planning…'));
      const st = f.plan.steps[this.step];
      if (!st) return;
      const grp = f.plan.groups[st.group];
      const range = el('input', { type: 'range', min: '0', max: String(f.plan.steps.length - 1), step: '1', value: String(this.step), 'aria-label': 'Step', 'data-key': 'step' });
      range.addEventListener('input', () => this.setStep(+range.value, false));
      const prev = el('button', { type: 'button', title: 'Previous step' }, '‹');
      const next = el('button', { type: 'button', title: 'Next step' }, '›');
      prev.addEventListener('click', () => this.setStep(this.step - 1));
      next.addEventListener('click', () => this.setStep(this.step + 1));
      const info = el('div', { 'data-role': 'stepinfo' });
      box.replaceChildren(el('div', { class: 'player' }, prev, range, next), button(this.playTimer ? 'Pause' : 'Play the build', () => this.togglePlay(), 'primary'), info);
      this.fillStepInfo(info);
      void grp;
    });
    s.append(title('Sub-assemblies'));
    const list = el('div');
    s.append(list);
    this.updaters.push(() => {
      const f = this.fab;
      if (!f) return;
      const rows = f.plan.groups.map((g) => `<tr data-step="${g.firstStep}" style="cursor:pointer"><td><b>${g.label}</b></td><td>${g.parts.length} parts</td><td>steps ${g.firstStep + 1}–${g.lastStep + 1}</td></tr>`).join('');
      list.innerHTML = `<table class="mini"><tbody>${rows}</tbody></table><p class="note">Each limb is a sub-assembly: tack it on the bench, then weld it to what already stands.</p>`;
      list.querySelectorAll<HTMLElement>('tr[data-step]').forEach((tr) => tr.addEventListener('click', () => this.setStep(+tr.dataset.step!)));
    });
  }

  private fillStepInfo(info: HTMLElement): void {
    const f = this.fab;
    if (!f) return;
    const st = f.plan.steps[this.step];
    const grp = f.plan.groups[st.group];
    info.replaceChildren(
      bigstats([
        { label: 'Step', value: `${this.step + 1}`, unit: `/ ${f.plan.steps.length}` },
        { label: 'Sub-assembly', value: grp.label },
      ]),
      kv([
        ['Fit', st.parts.map(partLabel).join(', ')],
        ['Bend first', st.folds ? `${st.folds} line${st.folds > 1 ? 's' : ''}` : '—'],
        ['Then weld seams', st.welds.length ? st.welds.slice(0, 14).map(seamLabel).join(', ') + (st.welds.length > 14 ? ' …' : '') : '—'],
        ['Weld length', `${f2(st.weldMM / 1000)} m`],
      ]),
    );
  }

  private panelExport(s: HTMLElement): void {
    const base = () => (this.project.name || 'sculpture').replace(/[^\w-]+/g, '-').toLowerCase();
    const need = (): { model: Model; fab: Fabrication } | null => {
      if (!this.model || !this.fab) {
        toast('Still building — try again in a moment.');
        return null;
      }
      return { model: this.model, fab: this.fab };
    };
    s.append(title('3D model'));
    const m = el('div', { class: 'btns' });
    m.append(
      button('OBJ', () => {
        const d = need();
        if (d) download(`${base()}.obj`, exportObj(d.model.skin.mesh, d.fab.unf, this.project.name), 'text/plain');
      }),
      button('STL', () => {
        const d = need();
        if (d) download(`${base()}.stl`, exportStl(d.model.skin.mesh));
      }),
      button('GLB', async () => {
        const d = need();
        if (d) download(`${base()}.glb`, await exportGlb(d.model, d.fab, this.project), 'model/gltf-binary');
      }),
      button('DXF 3D', () => {
        const d = need();
        if (d) download(`${base()}-3d.dxf`, exportDxf3d(d.model.skin.mesh, d.fab.unf), 'application/dxf');
      }),
    );
    s.append(m, el('p', { class: 'note' }, 'Millimetres, Z up, one group / layer per part. GLB is in metres, Y up.'));
    s.append(title('Cutting files'));
    const c = el('div', { class: 'btns' });
    c.append(
      button('DXF sheets', () => {
        const d = need();
        if (d) download(`${base()}-sheets.dxf`, sheetsDxf(d.fab.sheets), 'application/dxf');
      }, 'primary'),
      button('SVG sheets', () => {
        const d = need();
        if (!d) return;
        const files: Record<string, Uint8Array> = {};
        d.fab.sheets.forEach((sh, i) => (files[`sheet-${String(i + 1).padStart(2, '0')}.svg`] = strToU8(sheetSvg(sh, { width: 1500 }))));
        download(`${base()}-sheets-svg.zip`, zipSync(files), 'application/zip');
      }),
      button('Parts CSV', () => {
        const d = need();
        if (d) download(`${base()}-parts.csv`, exportPartsCsv(d.fab.unf, this.project.material.thickness, STEEL[this.project.material.grade].rho), 'text/csv');
      }),
    );
    s.append(c, el('p', { class: 'note' }, 'Layers: CUT · FOLD_UP · FOLD_DOWN · ETCH (part and seam numbers) · TAB · SHEET.'));
    s.append(title('Documentation'));
    const d = el('div', { class: 'btns' });
    d.append(
      button(isHosted() ? 'Save dossier' : 'Print / PDF', () => {
        if (!need()) return;
        // a sandboxed viewer cannot open the print dialog: hand over the file instead
        if (!printHtml(this.dossier())) {
          download(`${base()}-dossier.html`, this.dossier(), 'text/html');
          toast('Open the saved dossier and print it to PDF (A3 landscape).');
        }
      }, 'primary'),
      button('Dossier HTML', () => {
        if (need()) download(`${base()}-dossier.html`, this.dossier(), 'text/html');
      }),
    );
    s.append(d, el('p', { class: 'note' }, 'A3 landscape: general arrangement, setting-out and reactions, part map, cut sheets, schedules and the step-by-step build.'));
    s.append(title('Project'));
    const p = el('div', { class: 'btns' });
    const file = el('input', { type: 'file', accept: '.json,application/json', style: 'display:none' });
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      if (!f) return;
      try {
        const proj = JSON.parse(await f.text()) as Project;
        if (proj.version !== 1 || !proj.skeleton) throw new Error('not a Scultore project');
        this.setProject(proj);
        toast('Project loaded');
      } catch (err) {
        toast('Could not read that file: ' + (err as Error).message);
      }
    });
    p.append(
      button('Save .json', () => download(`${base()}.scultore.json`, JSON.stringify(this.project, null, 1), 'application/json')),
      button('Open…', () => file.click()),
      button('New', () => this.setProject(defaultProject('arbor', 1 + Math.floor(Math.random() * 999))), 'ghost'),
    );
    s.append(p, file);
    s.append(title('Everything'));
    s.append(
      button('Download package (.zip)', async () => {
        const x = need();
        if (!x) return;
        const files: Record<string, Uint8Array> = {};
        files[`${base()}.obj`] = strToU8(exportObj(x.model.skin.mesh, x.fab.unf, this.project.name));
        files[`${base()}.stl`] = exportStl(x.model.skin.mesh);
        files[`${base()}.glb`] = new Uint8Array(await exportGlb(x.model, x.fab, this.project));
        files[`${base()}-3d.dxf`] = strToU8(exportDxf3d(x.model.skin.mesh, x.fab.unf));
        files[`cut/${base()}-sheets.dxf`] = strToU8(sheetsDxf(x.fab.sheets));
        x.fab.sheets.forEach((sh, i) => {
          files[`cut/sheet-${String(i + 1).padStart(2, '0')}.dxf`] = strToU8(sheetsDxf([sh]));
          files[`cut/sheet-${String(i + 1).padStart(2, '0')}.svg`] = strToU8(sheetSvg(sh, { width: 1500 }));
        });
        files[`${base()}-parts.csv`] = strToU8(exportPartsCsv(x.fab.unf, this.project.material.thickness, STEEL[this.project.material.grade].rho));
        files[`${base()}-dossier.html`] = strToU8(this.dossier());
        files[`${base()}.scultore.json`] = strToU8(JSON.stringify(this.project, null, 1));
        download(`${base()}.zip`, zipSync(files), 'application/zip');
      }, 'primary'),
    );
  }

  dossier(): string {
    if (!this.model || !this.fab) return '';
    const key = this.snapshot + this.fab.unf.stats.parts;
    if (key !== this.dossierKey) {
      this.dossierHtml = buildDossier(this.project, this.model, this.fab, this.analysis);
      this.dossierKey = key;
    }
    return this.dossierHtml;
  }

  // ---- dock ---------------------------------------------------------------------------------------------
  private renderDock(): void {
    const d = this.dock;
    const m = this.mode;
    const open = (m === 'fabricate' || m === 'assemble' || m === 'export') && !!this.fab;
    d.classList.toggle('open', open);
    d.classList.toggle('wide', open && m === 'export');
    this.syncCompact();
    if (!open || !this.fab || !this.model) {
      d.replaceChildren();
      return;
    }
    const head = el('div', { class: 'dock-head' });
    const body = el('div', { class: 'dock-body' });
    if (m === 'fabricate') {
      const f = this.fab;
      head.append(el('h3', {}, `Cut sheets · ${f.nesting.sheets.length} × ${this.project.fab.sheetW} × ${this.project.fab.sheetH} mm`));
      const grid = el('div', { class: 'sheet-grid' + (this.sheetZoom >= 0 ? ' big' : '') });
      f.sheets.forEach((sh, i) => {
        if (this.sheetZoom >= 0 && this.sheetZoom !== i) return;
        const card = el('div', { class: 'sheet-card', html: sheetSvg(sh, { width: this.sheetZoom >= 0 ? 1100 : 420, fill: (p) => (p === this.highlightPart ? '#ff9a66' : rgbHex(partColor(p, 0.5, 0.84))), highlight: this.highlightPart }) });
        card.addEventListener('click', (ev) => {
          const part = (ev.target as Element).getAttribute?.('data-part');
          if (part) {
            this.highlightPart = this.highlightPart === +part ? -1 : +part;
            this.applyView();
            this.renderDock();
            return;
          }
          this.sheetZoom = this.sheetZoom === i ? -1 : i;
          this.renderDock();
        });
        grid.append(card);
      });
      body.append(grid);
    } else if (m === 'assemble') {
      const f = this.fab;
      const st = f.plan.steps[this.step];
      head.append(el('h3', {}, `Step ${this.step + 1} of ${f.plan.steps.length} — ${st.parts.map(partLabel).join(', ')}`));
      const view = el('div', { class: 'step-view' });
      view.innerHTML = st.parts
        .slice(0, 3)
        .map((p) => partSvg(f.unf, p, { labelSize: Math.max(this.project.fab.labelSize, Math.max(f.unf.parts[p].width, f.unf.parts[p].height) / 45), width: 640, fill: '#ffe2d1' }))
        .join('');
      body.append(view, el('p', { class: 'note' }, 'Flat pattern of the part to fit now. Numbers along the outline are the seams it shares with its neighbours; dashed lines are bends.'));
      const list = el('div', { class: 'step-list' });
      const from = Math.max(0, Math.min(this.step - 3, f.plan.steps.length - 12));
      for (let i = from; i < Math.min(f.plan.steps.length, from + 12); i++) {
        const t = el('div', { class: 'step-thumb' + (i === this.step ? ' on' : ''), html: stepSvg(this.model, f, i, 150, 150) + `<b>${i + 1}</b>` });
        t.addEventListener('click', () => this.setStep(i));
        list.append(t);
      }
      body.append(list);
    } else {
      head.append(el('h3', {}, 'Fabrication dossier — A3 landscape'));
      // The dossier is a complete HTML document; show it inside a shadow root (no frame needed, so
      // it also works in sandboxed viewers), scaled to the width of the dock.
      const room = d.clientWidth || document.getElementById('stage')!.clientWidth || Math.min(window.innerWidth * 0.56, 980);
      const zoom = Math.max(0.16, Math.min(1, (room - 30) / 1650));
      const doc = this.dossier();
      const css = (/<style>([\s\S]*?)<\/style>/.exec(doc)?.[1] ?? '').replace(/(^|\})\s*html\s*\{/g, '$1:host{').replace(/(^|\})\s*body\s*\{/g, '$1.dossier-body{');
      const pages = /<body>([\s\S]*)<\/body>/.exec(doc)?.[1] ?? '';
      const holder = el('div', { class: 'dossier' });
      holder.attachShadow({ mode: 'open' }).innerHTML = `<style>${css}:host{display:block;zoom:${zoom.toFixed(3)}}</style><div class="dossier-body">${pages}</div>`;
      body.style.padding = '0';
      body.style.background = '#c9ced4';
      body.append(holder);
    }
    d.replaceChildren(head, body);
  }

  setStep(i: number, rerender = true): void {
    if (!this.fab) return;
    this.step = Math.max(0, Math.min(this.fab.plan.steps.length - 1, i));
    this.applyView();
    if (rerender) for (const u of this.updaters) u();
    else {
      const info = this.sidebar.querySelector<HTMLElement>('[data-role="stepinfo"]');
      if (info) this.fillStepInfo(info);
    }
    this.renderDock();
  }

  togglePlay(): void {
    if (this.playTimer) {
      clearInterval(this.playTimer);
      this.playTimer = 0;
    } else {
      if (this.fab && this.step >= this.fab.plan.steps.length - 1) this.step = 0;
      this.playTimer = window.setInterval(() => {
        if (!this.fab || this.step >= this.fab.plan.steps.length - 1) return this.togglePlay();
        this.setStep(this.step + 1);
      }, 450);
    }
    for (const u of this.updaters) u();
  }

  // ---- editing ----------------------------------------------------------------------------------------------
  pickNode(id: number | null): void {
    if (this.mode !== 'edit') return;
    if (this.connecting && id !== null && this.selected !== null && id !== this.selected) {
      if (addEdge(this.project.skeleton, this.selected, id, 'user')) {
        this.edited = true;
        toast('Connected — a new loop');
      }
      this.connecting = false;
      this.rebuild(false);
    }
    this.selected = id;
    this.applyView();
    this.renderSidebar();
  }

  private moveNode(id: number, p: Vec3, done: boolean): void {
    const n = this.project.skeleton.nodes.find((x) => x.id === id);
    if (!n) return;
    n.p = [p[0], p[1], n.support ? 0 : Math.max(0, p[2])];
    this.edited = true;
    this.vp.previewNode(id, n.p);
    if (done) {
      this.rebuild(false);
      this.renderSidebar();
    } else {
      clearTimeout(this.fullTimer);
      this.fullTimer = window.setTimeout(() => this.rebuild(true), 60);
    }
  }

  private pickFace(face: number | null): void {
    if (this.mode === 'fabricate' && this.fab) {
      const p = face === null ? -1 : this.fab.unf.facePart[face];
      this.highlightPart = p === this.highlightPart ? -1 : p;
      if (this.highlightPart >= 0) {
        const pl = this.fab.nesting.placed[this.highlightPart];
        if (pl && this.sheetZoom >= 0) this.sheetZoom = pl.sheet;
      }
      this.applyView();
      this.renderDock();
    } else if (this.mode === 'assemble' && this.fab && face !== null) {
      this.setStep(this.fab.plan.partStep[this.fab.unf.facePart[face]]);
    }
  }

  growBranch(from: number | null = this.selected): number | null {
    const sk = this.project.skeleton;
    const n = from !== null ? sk.nodes.find((x) => x.id === from) : undefined;
    if (!n) return null;
    const ix = indexSkeleton(sk);
    let cx = 0, cy = 0, top = 0;
    for (const o of sk.nodes) {
      cx += o.p[0];
      cy += o.p[1];
      top = Math.max(top, o.p[2]);
    }
    cx /= sk.nodes.length;
    cy /= sk.nodes.length;
    // head away from the existing members, outwards and slightly up
    const d: Vec3 = [(n.p[0] - cx) * 0.6, (n.p[1] - cy) * 0.6, 0.45];
    for (const nb of ix.adj.get(n.id)!) {
      const o = ix.node.get(nb.other)!;
      const l = Math.hypot(o.p[0] - n.p[0], o.p[1] - n.p[1], o.p[2] - n.p[2]) || 1;
      d[0] -= (o.p[0] - n.p[0]) / l;
      d[1] -= (o.p[1] - n.p[1]) / l;
      d[2] -= ((o.p[2] - n.p[2]) / l) * 0.6;
    }
    const dl = Math.hypot(d[0], d[1], d[2]) || 1;
    const len = Math.max(0.35, 0.16 * top);
    const p: Vec3 = [n.p[0] + (d[0] / dl) * len, n.p[1] + (d[1] / dl) * len, Math.max(0.05, n.p[2] + (d[2] / dl) * len)];
    const nn = addNode(sk, p, Math.max(0.03, n.r * 0.78), 'user');
    addEdge(sk, n.id, nn.id, 'user');
    this.edited = true;
    this.selected = nn.id;
    this.rebuild(false);
    this.applyView();
    this.renderSidebar();
    return nn.id;
  }

  startConnect(): void {
    if (this.selected === null) return;
    this.connecting = !this.connecting;
    this.renderSidebar();
    if (this.connecting) toast('Click the joint to connect to');
  }

  connect(a: number, b: number): void {
    if (addEdge(this.project.skeleton, a, b, 'user')) {
      this.edited = true;
      this.rebuild(false);
      this.renderSidebar();
    }
  }

  deleteSelected(): void {
    if (this.selected === null) return;
    const sk = this.project.skeleton;
    removeNode(sk, this.selected);
    this.project.skeleton = pruneFloating(sk);
    this.edited = true;
    this.selected = null;
    this.rebuild(false);
    this.applyView();
    this.renderSidebar();
  }

  legToGround(): void {
    const sk = this.project.skeleton;
    const n = this.selected !== null ? sk.nodes.find((x) => x.id === this.selected) : undefined;
    if (!n || n.support || n.p[2] < 0.05) return;
    const rad = Math.hypot(n.p[0], n.p[1]) || 1;
    const reach = n.p[2] * 0.35;
    const mid = addNode(sk, [n.p[0] + (n.p[0] / rad) * reach * 0.7, n.p[1] + (n.p[1] / rad) * reach * 0.7, n.p[2] * 0.5], n.r, 'user');
    const foot = addNode(sk, [n.p[0] + (n.p[0] / rad) * reach, n.p[1] + (n.p[1] / rad) * reach, 0], n.r * 1.15, 'user');
    foot.support = true;
    addEdge(sk, n.id, mid.id, 'user');
    addEdge(sk, mid.id, foot.id, 'user');
    this.edited = true;
    this.selected = foot.id;
    this.rebuild(false);
    this.applyView();
    this.renderSidebar();
  }

  private insertJoint(p: Vec3, face: number): void {
    if (this.mode !== 'edit' || !this.model) return;
    const sk = this.project.skeleton;
    const eid = this.model.skin.faceEdge[face];
    const e = sk.edges.find((x) => x.id === eid);
    if (!e) return;
    const ix = indexSkeleton(sk);
    const a = ix.node.get(e.a)!;
    const b = ix.node.get(e.b)!;
    const t = Math.min(0.85, Math.max(0.15, segParam(p, a.p, b.p).t));
    const nn = splitEdge(sk, eid, t);
    if (!nn) return;
    nn.tag = 'user';
    this.edited = true;
    this.selected = nn.id;
    this.rebuild(false);
    this.applyView();
    this.renderSidebar();
  }

  private scaleRadii(f: number): void {
    for (const n of this.project.skeleton.nodes) n.r = Math.min(0.6, Math.max(0.02, n.r * f));
    this.edited = true;
    this.rebuild(false);
  }

  /** Laplacian smoothing of joint positions along the limbs (anchors and tips stay put). */
  private relax(): void {
    const sk = this.project.skeleton;
    const ix = indexSkeleton(sk);
    const next = new Map<number, Vec3>();
    for (const n of sk.nodes) {
      const nb = ix.adj.get(n.id)!;
      if (n.support || nb.length !== 2) continue;
      const a = ix.node.get(nb[0].other)!.p;
      const b = ix.node.get(nb[1].other)!.p;
      next.set(n.id, [n.p[0] * 0.5 + (a[0] + b[0]) * 0.25, n.p[1] * 0.5 + (a[1] + b[1]) * 0.25, n.p[2] * 0.5 + (a[2] + b[2]) * 0.25]);
    }
    for (const n of sk.nodes) {
      const p = next.get(n.id);
      if (p) n.p = p;
    }
    this.edited = true;
    this.rebuild(false);
  }

  // ---- analysis-driven design ---------------------------------------------------------------------------------
  runAutoSize(): void {
    const L = this.project.loads;
    const r = autoSize(this.project.skeleton, this.project.material, L, { target: L.target, rMin: 0.035, rMax: 0.45 });
    if (!r.before.ok) return toast(r.before.message ?? 'Analysis failed');
    this.project.skeleton = r.skeleton;
    this.edited = true;
    this.lastOpt = { kind: 'Auto-size', before: r.before, after: r.after, note: `every joint resized in ${r.history.length - 1} passes` };
    this.rebuild(false);
    for (const u of this.updaters) u();
  }

  runAutoBrace(ground: boolean, count = 2): void {
    const sk = this.project.skeleton;
    const rMean = sk.nodes.reduce((s, n) => s + n.r, 0) / Math.max(1, sk.nodes.length);
    const r = autoBrace(sk, this.project.material, this.project.loads, { count, radius: Math.max(0.035, rMean * 0.55), ground });
    if (!r.before.ok) return toast(r.before.message ?? 'Analysis failed');
    if (!r.added.length) return toast('No strut would help noticeably');
    this.project.skeleton = r.skeleton;
    this.edited = true;
    this.lastOpt = { kind: ground ? 'Ground props' : 'Struts', before: r.before, after: r.after, note: `${r.added.length} member${r.added.length > 1 ? 's' : ''} added where the deformed shape strained them most` };
    this.rebuild(false);
    for (const u of this.updaters) u();
  }

  removeFea(): void {
    const sk = cloneSkeleton(this.project.skeleton);
    const drop = new Set(sk.nodes.filter((n) => n.tag === 'fea').map((n) => n.id));
    sk.nodes = sk.nodes.filter((n) => !drop.has(n.id));
    sk.edges = sk.edges.filter((e) => e.tag !== 'fea' && !drop.has(e.a) && !drop.has(e.b));
    this.project.skeleton = sk;
    this.lastOpt = null;
    this.rebuild(false);
    for (const u of this.updaters) u();
  }
}

const app = new App();
(window as unknown as { scultore: App }).scultore = app;
// handles for scripted captures and tests
(window as unknown as { scultoreApi: unknown }).scultoreApi = { sheetSvg, partSvg, stepSvg, partColor, rgbHex, partLabel, summarise, exportObj, exportStl, exportDxf3d, sheetsDxf, exportGlb, generateFlux, makeProjector, viewDir };
