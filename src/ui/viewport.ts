import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Project, Vec3 } from '../core/types';
import type { Fabrication, Model } from '../core/pipeline';
import type { Analysis } from '../core/fea/analyse';
import { FINISH, partColor, utilColor } from '../core/colors';
import { indexSkeleton } from '../core/skeleton';
import { segParam } from '../core/vec';

export type ColorMode = 'steel' | 'parts' | 'util' | 'assembly';

export interface ViewState {
  colorMode: ColorMode;
  showEdges: boolean;
  showFigure: boolean;
  showSkeleton: boolean;
  /** Translucent skin so the skeleton can be grabbed. */
  xray: boolean;
  /** Deformation magnification (0 = off). */
  deform: number;
  animate: boolean;
  step: number;
  highlightPart: number;
  selected: number | null;
  /** Wind arrows. */
  showWind: boolean;
  /** Utilisation shown as the top of the colour scale (0 = the governing value). */
  utilTop: number;
}

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

const TAG_COLOR: Record<string, number> = { gen: 0xe6e9ed, user: 0x4fd2e8, fea: 0xff6a2b };

export class Viewport {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private readonly gizmo: TransformControls;
  private readonly handle = new THREE.Object3D();
  private readonly container: HTMLElement;
  private readonly sun: THREE.DirectionalLight;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly ghostMaterial: THREE.MeshBasicMaterial;
  private readonly mesh: THREE.Mesh;
  private readonly ghost: THREE.Mesh;
  private readonly edges: THREE.LineSegments;
  private readonly seams: THREE.LineSegments;
  private readonly skeleton = new THREE.Group();
  private readonly markers = new THREE.Group();
  private readonly figure: THREE.Mesh;
  private readonly ground: THREE.Mesh;
  private readonly grid: THREE.GridHelper;
  private readonly radiusBall: THREE.LineSegments;
  private nodeMeshes = new Map<number, THREE.Mesh>();
  private skelLines: THREE.LineSegments | null = null;

  private model: Model | null = null;
  private project: Project | null = null;
  private fab: Fabrication | null = null;
  private analysis: Analysis | null = null;
  private basePos: Float32Array = new Float32Array(0);
  /** Mesh vertex index for each of the 3 corners of every face. */
  private vertEdgeA: Int32Array = new Int32Array(0);
  private vertEdgeB: Int32Array = new Int32Array(0);
  private vertT: Float32Array = new Float32Array(0);
  private dirty = true;
  private lastSize = 0;
  private dragging = false;
  private clock = performance.now();

  view: ViewState = { colorMode: 'steel', showEdges: true, showFigure: true, showSkeleton: false, xray: false, deform: 0, animate: false, step: 0, highlightPart: -1, selected: null, showWind: false, utilTop: 0 };

  onNodePick: (id: number | null) => void = () => {};
  onNodeMove: (id: number, p: Vec3, done: boolean) => void = () => {};
  onFacePick: (face: number | null) => void = () => {};
  onSkinDoubleClick: (p: Vec3, face: number) => void = () => {};

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(32, 1, 0.05, 400);
    this.camera.position.set(7, -8, 4);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.52;
    this.controls.addEventListener('change', () => (this.dirty = true));

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    this.scene.add(new THREE.HemisphereLight(0xe8eef6, 0x2b2f35, 0.7));
    this.sun = new THREE.DirectionalLight(0xfff3e4, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun, this.sun.target);

    this.ground = new THREE.Mesh(new THREE.CircleGeometry(60, 64), new THREE.ShadowMaterial({ opacity: 0.38 }));
    this.ground.receiveShadow = true;
    this.ground.position.z = -0.001;
    this.scene.add(this.ground);
    this.grid = new THREE.GridHelper(40, 40, 0x6a727d, 0x4a515a);
    this.grid.rotation.x = Math.PI / 2;
    this.grid.position.z = -0.002;
    const gm = this.grid.material as THREE.LineBasicMaterial;
    gm.transparent = true;
    gm.opacity = 0.22;
    gm.depthWrite = false;
    this.scene.add(this.grid);

    this.material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, flatShading: true, metalness: 0.4, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    this.ghostMaterial = new THREE.MeshBasicMaterial({ color: 0xb8c0ca, transparent: true, opacity: 0.07, depthWrite: false });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.ghost = new THREE.Mesh(new THREE.BufferGeometry(), this.ghostMaterial);
    this.edges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x0c0d0f, transparent: true, opacity: 0.38 }));
    this.seams = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x0c0d0f, transparent: true, opacity: 0.95 }));
    this.scene.add(this.mesh, this.ghost, this.edges, this.seams, this.skeleton, this.markers);

    this.radiusBall = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.SphereGeometry(1, 16, 10)), new THREE.LineBasicMaterial({ color: 0xff6a2b, transparent: true, opacity: 0.35, depthTest: false }));
    this.radiusBall.renderOrder = 9;
    this.radiusBall.visible = false;
    this.scene.add(this.radiusBall);

    // 1.75 m figure
    const sh = new THREE.Shape();
    const pts: [number, number][] = [[-0.035, 0], [-0.105, 0], [-0.09, 0.47], [-0.125, 0.5], [-0.15, 0.8], [-0.085, 0.86], [0.085, 0.86], [0.15, 0.8], [0.125, 0.5], [0.09, 0.47], [0.105, 0], [0.035, 0], [0.015, 0.44], [-0.015, 0.44]];
    pts.forEach((p, i) => (i ? sh.lineTo(p[0] * 1.75, p[1] * 1.75) : sh.moveTo(p[0] * 1.75, p[1] * 1.75)));
    const head = new THREE.Shape();
    head.absarc(0, 0.935 * 1.75, 0.062 * 1.75, 0, Math.PI * 2);
    const fg = new THREE.ShapeGeometry([sh, head]);
    fg.rotateX(Math.PI / 2);
    this.figure = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ color: 0x9aa3ad, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
    this.scene.add(this.figure);

    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.setSize(window.matchMedia?.('(pointer: coarse)').matches ? 1.15 : 0.75);
    this.gizmo.addEventListener('dragging-changed', (ev) => {
      const on = (ev as unknown as { value: boolean }).value;
      this.controls.enabled = !on;
      this.dragging = on;
      if (!on && this.view.selected !== null) this.onNodeMove(this.view.selected, this.handlePos(), true);
    });
    this.gizmo.addEventListener('objectChange', () => {
      if (this.handle.position.z < 0) this.handle.position.z = 0;
      if (this.view.selected !== null) this.onNodeMove(this.view.selected, this.handlePos(), false);
      this.dirty = true;
    });
    this.gizmo.addEventListener('change', () => (this.dirty = true));
    this.scene.add(this.handle, this.gizmo.getHelper());
    this.gizmo.getHelper().visible = false;

    this.bindPointer();
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      this.frame();
    };
    loop();
  }

  private handlePos(): Vec3 {
    return [this.handle.position.x, this.handle.position.y, this.handle.position.z];
  }

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    const changed = Math.abs(aspect / this.camera.aspect - 1) > 0.12;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    // the dock opening or closing reshapes the stage: frame the sculpture again
    if (changed && this.model && this.autoFit) this.fit(this.fitAz, this.fitEl, this.fitZoom);
    this.dirty = true;
  }

  private frame(): void {
    const moved = this.controls.update();
    const anim = this.view.animate && this.view.deform > 0 && this.view.colorMode === 'util';
    if (anim) this.applyDeformation(Math.sin((performance.now() - this.clock) / 420));
    if (!this.dirty && !moved && !anim) return;
    this.dirty = false;
    // constant on-screen size for the joints, figure faces the camera
    const h = this.container.clientHeight || 1;
    const k = (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / h;
    for (const [id, m] of this.nodeMeshes) {
      const d = this.camera.position.distanceTo(m.position);
      m.scale.setScalar(d * k * (id === this.view.selected ? 8 : 5));
    }
    this.figure.rotation.z = Math.atan2(this.camera.position.y - this.figure.position.y, this.camera.position.x - this.figure.position.x) + Math.PI / 2;
    this.renderer.render(this.scene, this.camera);
  }

  requestRender(): void {
    this.dirty = true;
  }

  // ---- data ---------------------------------------------------------------------------------------
  setData(model: Model, project: Project, fab: Fabrication | null, analysis: Analysis | null): void {
    const first = !this.model;
    this.model = model;
    this.project = project;
    this.fab = fab;
    this.analysis = analysis;
    this.buildMesh();
    this.buildSkeleton();
    this.refresh();
    const b = model.bounds;
    const size = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
    if (first || Math.abs(size - this.lastSize) > 0.3 * this.lastSize) this.fit();
    this.lastSize = size;
    this.placeProps();
  }

  setView(patch: Partial<ViewState>): void {
    const skel = patch.showSkeleton !== undefined && patch.showSkeleton !== this.view.showSkeleton;
    const sel = patch.selected !== undefined && patch.selected !== this.view.selected;
    Object.assign(this.view, patch);
    if (skel || sel) this.buildSkeleton();
    this.refresh();
  }

  private buildMesh(): void {
    const model = this.model!;
    const m = model.skin.mesh;
    const nF = m.tri.length / 3;
    const pos = new Float32Array(nF * 9);
    for (let f = 0; f < nF; f++)
      for (let k = 0; k < 3; k++) {
        const v = m.tri[f * 3 + k] * 3;
        pos[f * 9 + k * 3] = m.pos[v];
        pos[f * 9 + k * 3 + 1] = m.pos[v + 1];
        pos[f * 9 + k * 3 + 2] = m.pos[v + 2];
      }
    this.basePos = pos.slice();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(nF * 9).fill(1), 3));
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', g.getAttribute('position'));
    this.ghost.geometry.dispose();
    this.ghost.geometry = gg;

    // every corner follows its nearest skeleton member when the deformed shape is shown
    const sk = this.project!.skeleton;
    const ix = indexSkeleton(sk);
    const segs = sk.edges.map((e) => ({ a: ix.node.get(e.a), b: ix.node.get(e.b), e })).filter((s) => s.a && s.b);
    const nV = m.pos.length / 3;
    const vA = new Int32Array(nV).fill(-1);
    const vB = new Int32Array(nV).fill(-1);
    const vT = new Float32Array(nV);
    for (let v = 0; v < nV; v++) {
      const p: Vec3 = [m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]];
      let best = Infinity;
      for (const s of segs) {
        const q = segParam(p, s.a!.p, s.b!.p);
        const d = Math.sqrt(q.d2) - (s.a!.r + (s.b!.r - s.a!.r) * q.t);
        if (d < best) {
          best = d;
          vA[v] = s.e.a;
          vB[v] = s.e.b;
          vT[v] = q.t;
        }
      }
    }
    this.vertEdgeA = vA;
    this.vertEdgeB = vB;
    this.vertT = vT;

    // facet edges
    const t = model.topo;
    const ep = new Float32Array(t.nE * 6);
    for (let e = 0; e < t.nE; e++)
      for (let k = 0; k < 2; k++) {
        const v = t.edgeV[e * 2 + k] * 3;
        ep[e * 6 + k * 3] = m.pos[v];
        ep[e * 6 + k * 3 + 1] = m.pos[v + 1];
        ep[e * 6 + k * 3 + 2] = m.pos[v + 2];
      }
    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.BufferAttribute(ep, 3));
    this.edges.geometry.dispose();
    this.edges.geometry = eg;
  }

  private buildSeams(): void {
    const model = this.model;
    const fab = this.fab;
    const g = new THREE.BufferGeometry();
    if (model && fab && fab.unf.edgeSeam.length === model.topo.nE) {
      const m = model.skin.mesh;
      const t = model.topo;
      const out: number[] = [];
      const step = this.view.colorMode === 'assembly' ? this.view.step : Infinity;
      for (let e = 0; e < t.nE; e++) {
        const s = fab.unf.edgeSeam[e];
        if (s < 0) continue;
        const sm = fab.unf.seams[s];
        if (Math.max(fab.plan.partStep[sm.parts[0]], fab.plan.partStep[sm.parts[1]]) > step) continue;
        for (let k = 0; k < 2; k++) {
          const v = t.edgeV[e * 2 + k] * 3;
          out.push(m.pos[v], m.pos[v + 1], m.pos[v + 2]);
        }
      }
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(out), 3));
    }
    this.seams.geometry.dispose();
    this.seams.geometry = g;
  }

  private buildSkeleton(): void {
    for (const c of [...this.skeleton.children]) {
      this.skeleton.remove(c);
      const o = c as THREE.Mesh;
      o.geometry?.dispose();
    }
    for (const c of [...this.markers.children]) {
      this.markers.remove(c);
      (c as THREE.Mesh).geometry?.dispose();
    }
    this.nodeMeshes.clear();
    this.skelLines = null;
    const sk = this.project?.skeleton;
    if (!sk) return;
    // anchors are always shown as rings on the ground
    for (const n of sk.nodes) {
      if (!n.support) continue;
      const ring = new THREE.Mesh(new THREE.RingGeometry(n.r * 1.35, n.r * 1.35 + 0.035, 40), new THREE.MeshBasicMaterial({ color: 0xff6a2b, transparent: true, opacity: this.view.showSkeleton ? 0.95 : 0.0, side: THREE.DoubleSide, depthWrite: false }));
      ring.position.set(n.p[0], n.p[1], 0.004);
      this.markers.add(ring);
    }
    if (!this.view.showSkeleton) {
      this.gizmo.detach();
      this.gizmo.getHelper().visible = false;
      this.radiusBall.visible = false;
      return;
    }
    const ix = indexSkeleton(sk);
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    for (const e of sk.edges) {
      const a = ix.node.get(e.a);
      const b = ix.node.get(e.b);
      if (!a || !b) continue;
      pos.push(a.p[0], a.p[1], a.p[2], b.p[0], b.p[1], b.p[2]);
      c.setHex(TAG_COLOR[e.tag ?? 'gen']);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    lg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.95 }));
    lines.renderOrder = 10;
    this.skeleton.add(lines);
    this.skelLines = lines;
    const sphere = new THREE.SphereGeometry(1, 14, 10);
    for (const n of sk.nodes) {
      const sel = n.id === this.view.selected;
      const color = sel ? 0xffd23f : n.support ? 0xff6a2b : TAG_COLOR[n.tag ?? 'gen'];
      const m = new THREE.Mesh(sphere, new THREE.MeshBasicMaterial({ color, depthTest: false }));
      m.position.set(n.p[0], n.p[1], n.p[2]);
      m.renderOrder = sel ? 12 : 11;
      m.userData.id = n.id;
      this.skeleton.add(m);
      this.nodeMeshes.set(n.id, m);
    }
    const s = this.view.selected !== null ? ix.node.get(this.view.selected) : undefined;
    if (s) {
      if (!this.dragging) this.handle.position.set(s.p[0], s.p[1], s.p[2]);
      this.gizmo.attach(this.handle);
      this.gizmo.getHelper().visible = true;
      this.radiusBall.visible = true;
      this.radiusBall.position.set(s.p[0], s.p[1], s.p[2]);
      this.radiusBall.scale.setScalar(s.r);
    } else {
      this.gizmo.detach();
      this.gizmo.getHelper().visible = false;
      this.radiusBall.visible = false;
    }
  }

  /** Live feedback while a joint is dragged (before the skin has been rebuilt). */
  previewNode(id: number, p: Vec3): void {
    const m = this.nodeMeshes.get(id);
    if (m) m.position.set(p[0], p[1], p[2]);
    this.radiusBall.position.set(p[0], p[1], p[2]);
    const sk = this.project?.skeleton;
    if (sk && this.skelLines) {
      const attr = this.skelLines.geometry.getAttribute('position') as THREE.BufferAttribute;
      const ix = indexSkeleton(sk);
      let i = 0;
      for (const e of sk.edges) {
        const a = ix.node.get(e.a);
        const b = ix.node.get(e.b);
        if (!a || !b) continue;
        const pa = e.a === id ? p : a.p;
        const pb = e.b === id ? p : b.p;
        attr.setXYZ(i++, pa[0], pa[1], pa[2]);
        attr.setXYZ(i++, pb[0], pb[1], pb[2]);
      }
      attr.needsUpdate = true;
    }
    this.dirty = true;
  }

  private placeProps(): void {
    const b = this.model!.bounds;
    const r = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
    this.figure.position.set(b.min[0] - 0.75, b.min[1] - 0.2, 0);
    const c = new THREE.Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, 0);
    this.sun.position.set(c.x - r * 0.9, c.y - r * 1.2, r * 2.2);
    this.sun.target.position.copy(c);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -r * 1.5;
    cam.right = cam.top = r * 1.5;
    cam.near = 0.1;
    cam.far = r * 6;
    cam.updateProjectionMatrix();
  }

  /** Re-frame automatically when the stage is resized. */
  autoFit = true;
  private fitAz = 32;
  private fitEl = 12;
  private fitZoom = 1;

  fit(azimuth = this.fitAz, elevation = this.fitEl, zoom = 1): void {
    if (!this.model) return;
    this.fitAz = azimuth;
    this.fitEl = elevation;
    this.fitZoom = zoom;
    const b = this.model.bounds;
    const min = new THREE.Vector3(b.min[0], b.min[1], 0);
    const max = new THREE.Vector3(b.max[0], b.max[1], b.max[2]);
    if (this.view.showFigure) {
      // keep the scale figure in the picture
      min.x = Math.min(min.x, this.figure.position.x - 0.3);
      min.y = Math.min(min.y, this.figure.position.y - 0.3);
      max.z = Math.max(max.z, 1.8);
    }
    const c = min.clone().add(max).multiplyScalar(0.5);
    const a = (azimuth * Math.PI) / 180 - Math.PI / 2;
    const e = (elevation * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)); // towards the camera
    const right = new THREE.Vector3(0, 0, 1).cross(dir).normalize();
    const up = dir.clone().cross(right);
    const tv = Math.tan((this.camera.fov * Math.PI) / 360);
    const th = tv * this.camera.aspect;
    // smallest distance at which all eight corners of the box are inside the frustum
    let d = 0.5;
    const p = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).sub(c);
      const z = p.dot(dir);
      d = Math.max(d, z + Math.abs(p.dot(right)) / th, z + Math.abs(p.dot(up)) / tv);
    }
    d = (d * 1.1) / zoom;
    this.camera.position.copy(c).addScaledVector(dir, d);
    this.controls.target.copy(c);
    this.controls.update();
    this.dirty = true;
  }

  setGrid(on: boolean): void {
    this.grid.visible = on;
    this.dirty = true;
  }

  /** Orbit the camera to an absolute azimuth / elevation (degrees) keeping the distance. */
  orbitTo(azimuth: number, elevation: number, zoom = 1): void {
    this.fit(azimuth, elevation, zoom);
  }

  // ---- appearance ---------------------------------------------------------------------------------
  refresh(): void {
    const model = this.model;
    const project = this.project;
    if (!model || !project) return;
    const v = this.view;
    const nF = model.topo.nF;
    const col = this.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    const fab = this.fab && this.fab.unf.facePart.length === nF ? this.fab : null;
    const a = this.analysis?.ok ? this.analysis : null;
    let mode = v.colorMode;
    if ((mode === 'parts' || mode === 'assembly') && !fab) mode = 'steel';
    if (mode === 'util' && !a) mode = 'steel';
    const fin = FINISH[project.material.finish] ?? FINISH.corten;
    const tint = new THREE.Color();
    if (mode === 'steel') {
      if (project.material.finish === 'painted') tint.set(project.material.color);
      else tint.setRGB(fin.color[0] / 255, fin.color[1] / 255, fin.color[2] / 255, THREE.SRGBColorSpace);
      this.material.metalness = fin.metalness;
      this.material.roughness = fin.roughness;
    } else {
      this.material.metalness = 0.05;
      this.material.roughness = 0.78;
    }
    const built: number[] = [];
    const ghost: number[] = [];
    const top = v.utilTop > 0 ? v.utilTop : a ? Math.max(a.maxUtil, 1e-6) : 1;
    const c = new THREE.Color();
    for (let f = 0; f < nF; f++) {
      let show = true;
      if (mode === 'steel') c.copy(tint);
      else if (mode === 'parts') {
        const p = fab!.unf.facePart[f];
        const rgb = partColor(p, 0.6, v.highlightPart >= 0 && p !== v.highlightPart ? 0.42 : 0.6);
        c.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
        if (p === v.highlightPart) c.setRGB(1, 0.42, 0.12, THREE.SRGBColorSpace);
      } else if (mode === 'util') {
        const u = a!.edgeUtil.get(model.skin.faceEdge[f]);
        const rgb = u ? utilColor((u[0] + (u[1] - u[0]) * model.skin.faceT[f]) / top) : ([120, 124, 130] as [number, number, number]);
        c.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
      } else {
        const st = fab!.plan.partStep[fab!.unf.facePart[f]];
        if (st > v.step) show = false;
        else if (st === v.step) c.setRGB(1, 0.42, 0.12, THREE.SRGBColorSpace);
        else c.setRGB(0.62, 0.65, 0.69, THREE.SRGBColorSpace);
      }
      for (let k = 0; k < 3; k++) col.setXYZ(f * 3 + k, c.r, c.g, c.b);
      (show ? built : ghost).push(f * 3, f * 3 + 1, f * 3 + 2);
    }
    col.needsUpdate = true;
    this.builtFaces = built;
    this.mesh.geometry.setIndex(built);
    this.ghost.geometry.setIndex(ghost);
    this.ghost.visible = ghost.length > 0;
    this.material.transparent = v.xray;
    this.material.opacity = v.xray ? 0.34 : 1;
    this.material.depthWrite = !v.xray;
    this.material.needsUpdate = true;
    this.mesh.castShadow = !v.xray;

    const partsLike = (mode === 'parts' || mode === 'assembly') && !!fab;
    this.edges.visible = v.showEdges && mode !== 'assembly';
    (this.edges.material as THREE.LineBasicMaterial).opacity = partsLike ? 0.16 : v.xray ? 0.12 : mode === 'steel' ? 0.42 : 0.3;
    this.seams.visible = partsLike && v.showEdges;
    if (partsLike) this.buildSeams();
    this.figure.visible = v.showFigure;
    this.applyDeformation(mode === 'util' && v.deform > 0 && !v.animate ? 1 : 0);
    for (const m of this.markers.children) ((m as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = v.showSkeleton || mode === 'util' ? 0.95 : 0;
    this.dirty = true;
  }

  private applyDeformation(phase: number): void {
    const model = this.model;
    if (!model) return;
    const attr = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const a = this.analysis?.ok ? this.analysis : null;
    const scale = this.view.colorMode === 'util' && a ? this.view.deform * phase : 0;
    if (scale === 0) {
      if (this.deformed) {
        arr.set(this.basePos);
        attr.needsUpdate = true;
        this.updateEdgePositions(null);
        this.deformed = false;
      }
      return;
    }
    const m = model.skin.mesh;
    const nV = m.pos.length / 3;
    const moved = new Float32Array(nV * 3);
    for (let v = 0; v < nV; v++) {
      const da = a!.disp.get(this.vertEdgeA[v]);
      const db = a!.disp.get(this.vertEdgeB[v]);
      const t = this.vertT[v];
      for (let k = 0; k < 3; k++) {
        const d = da && db ? da[k] + (db[k] - da[k]) * t : 0;
        moved[v * 3 + k] = m.pos[v * 3 + k] + d * scale;
      }
    }
    const nF = m.tri.length / 3;
    for (let f = 0; f < nF; f++)
      for (let k = 0; k < 3; k++) {
        const v = m.tri[f * 3 + k] * 3;
        arr[f * 9 + k * 3] = moved[v];
        arr[f * 9 + k * 3 + 1] = moved[v + 1];
        arr[f * 9 + k * 3 + 2] = moved[v + 2];
      }
    attr.needsUpdate = true;
    this.updateEdgePositions(moved);
    this.deformed = true;
    this.dirty = true;
  }
  private deformed = false;
  private builtFaces: number[] = [];

  private updateEdgePositions(moved: Float32Array | null): void {
    const model = this.model!;
    const t = model.topo;
    const src = moved ?? model.skin.mesh.pos;
    const attr = this.edges.geometry.getAttribute('position') as THREE.BufferAttribute;
    if (!attr || attr.count !== t.nE * 2) return;
    for (let e = 0; e < t.nE; e++)
      for (let k = 0; k < 2; k++) {
        const v = t.edgeV[e * 2 + k] * 3;
        attr.setXYZ(e * 2 + k, src[v], src[v + 1], src[v + 2]);
      }
    attr.needsUpdate = true;
  }

  // ---- interaction --------------------------------------------------------------------------------
  private bindPointer(): void {
    const dom = this.renderer.domElement;
    let down: { x: number; y: number; t: number } | null = null;
    dom.addEventListener('pointerdown', (ev) => {
      down = { x: ev.clientX, y: ev.clientY, t: performance.now() };
    });
    // fingers are less precise than a mouse and get their own double-tap (not every browser sends dblclick)
    let lastTap: { x: number; y: number; t: number } | null = null;
    let doubleTapAt = -1e9;
    dom.addEventListener('pointerup', (ev) => {
      if (!down) return;
      const touch = ev.pointerType === 'touch' || ev.pointerType === 'pen';
      const still = Math.hypot(ev.clientX - down.x, ev.clientY - down.y) < (touch ? 12 : 5);
      down = null;
      if (!still || this.dragging) return;
      const now = performance.now();
      if (touch && lastTap && now - lastTap.t < 380 && Math.hypot(ev.clientX - lastTap.x, ev.clientY - lastTap.y) < 32) {
        lastTap = null;
        doubleTapAt = now;
        this.pick(ev.clientX, ev.clientY, true);
        return;
      }
      lastTap = touch ? { x: ev.clientX, y: ev.clientY, t: now } : null;
      this.pick(ev.clientX, ev.clientY, false, touch ? 30 : 16);
    });
    dom.addEventListener('dblclick', (ev) => {
      if (performance.now() - doubleTapAt > 700) this.pick(ev.clientX, ev.clientY, true);
    });
  }

  /** Screen position (CSS pixels, relative to the viewport) of a world point. */
  project2d(p: Vec3): [number, number] {
    const v = new THREE.Vector3(p[0], p[1], p[2]).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return [(v.x * 0.5 + 0.5) * r.width, (-v.y * 0.5 + 0.5) * r.height];
  }

  private pick(cx: number, cy: number, double: boolean, reach = 16): void {
    const r = this.renderer.domElement.getBoundingClientRect();
    const x = cx - r.left;
    const y = cy - r.top;
    if (this.view.showSkeleton && !double) {
      let best: number | null = null;
      let bd = reach;
      for (const [id, m] of this.nodeMeshes) {
        const s = this.project2d([m.position.x, m.position.y, m.position.z]);
        const d = Math.hypot(s[0] - x, s[1] - y);
        if (d < bd) {
          bd = d;
          best = id;
        }
      }
      this.onNodePick(best);
      return;
    }
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / r.width) * 2 - 1, -(y / r.height) * 2 + 1), this.camera);
    const hit = ray.intersectObject(this.mesh, false)[0];
    // the index buffer only lists visible faces: map the hit back to the mesh face
    const face = hit && hit.faceIndex !== undefined && hit.faceIndex !== null ? Math.floor((this.builtFaces[hit.faceIndex * 3] ?? -3) / 3) : -1;
    if (double) {
      if (hit && face >= 0) this.onSkinDoubleClick([hit.point.x, hit.point.y, hit.point.z], face);
      return;
    }
    this.onFacePick(face >= 0 ? face : null);
  }
}
