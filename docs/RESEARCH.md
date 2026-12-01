# Prior art and boilerplate survey

Survey of existing GitHub repositories that could serve as boilerplate, a dependency or an algorithm
reference for Scultore. Checked 2026-12-01. Licences were read from each repository's LICENSE file;
stars and last-push year are approximate. **⚠ = copyleft, non-commercial or unlicensed: studied, not copied.**

## What Scultore actually took from it

| Area | Decision | Why |
|---|---|---|
| Rendering, model export | **Depend on `three`** (MIT): renderer, controls, STL/OBJ/GLTF exporters, marching-cubes case tables | Maintained, permissive, already the de-facto standard |
| Skeleton → mesh | **Own code**: round-cone distance field + exponential smooth union + marching cubes | Works for any topology (loops, fusions); `manifold-3d` `levelSet` is the upgrade path if a guaranteed-manifold kernel is ever needed |
| Low-poly plates | **Own quadric-error decimator** (Garland & Heckbert; reference: sp4cerat) | `meshoptimizer` targets render LODs and `Manifold.simplify` is tolerance-driven; fabrication needs a plate *count* plus weld-access, sliver, edge-length and flat-base constraints |
| Unfolding | **Own code**, same family as the verified MIT references (greedy dual-graph spanning forest + overlap rejection, cf. Straub & Prautzsch / `paperfoldmodels`) | GPL tools (Blender Export Paper Model, rodrigorc/papercraft) informed the feature list only: island merging, edge numbering, flaps |
| Nesting | **Own true-shape raster nester** (bottom-left fill that remembers holes, several orientations and part orderings) | SVGnest is unmaintained; `sparrow` (Rust → WASM) is the upgrade path for production nesting |
| DXF | **Own R12 writer** | `dxf-writer` emits an AC1021 header; R12 with POLYLINE/TEXT is what cutting shops ingest most reliably |
| FEA | **Own 12-DOF frame solver** with skyline Cholesky, validated against closed-form beam results | No permissive JS shell element with membrane + bending exists; `awatif` (MIT) and `Pynite` (MIT) are good oracles |
| Structure-derived form | **Own stress-ratio ground-structure optimiser** on the skeleton graph | An LP formulation via `highs` (MIT, WASM) is the upgrade path |
| Growth | **Own generators** (recursive growth with fusion; β-skeleton networks) | The only JS closed-venation implementation is CC BY-NC-SA |

Gaps found in every surveyed tool, and therefore worth owning: plate-thickness awareness (seam setback),
weld length as an optimisation target, bend-angle limits, assembly sequencing, and structural feedback.

## 1. Unfolding / papercraft

| Repo | License | Lang | Activity | What is reusable |
|---|---|---|---|---|
| [hermes98761234/papercraft-unfolder](https://github.com/hermes98761234/papercraft-unfolder) | MIT | TS (React, three, Vite, Worker) | new, 2026 | Closest stack match: QEM decimation, dihedral-weighted MST unfolding, SAT overlap splitting, numbered edges + tabs, shelf packing, SVG |
| [felixfeliz/paperfoldmodels](https://github.com/felixfeliz/paperfoldmodels) | MIT | Python | 40★, 2022 | Readable Straub–Prautzsch reference: MST, unfold, cut to remove overlaps |
| [jmlien/mesh_unfolder](https://github.com/jmlien/mesh_unfolder) | MIT | C++ | 2020 | Spanning-tree heuristics (steepest edge, flat tree, GA, clustering), net objectives |
| [andymai/brepjs](https://github.com/andymai/brepjs) | Apache-2.0 | TS | 151★, 2026 | Sheet-metal rules papercraft tools lack: K-factor bend allowance, reliefs, tab-and-slot, layered DXF |
| [addam/Export-Paper-Model-from-Blender](https://github.com/addam/Export-Paper-Model-from-Blender) | ⚠ GPL-3.0-or-later | Python | 447★, 2026 | Ideas only: edge-priority weights, island merging, `island:edge` labels |
| [rodrigorc/papercraft](https://github.com/rodrigorc/papercraft) | ⚠ GPL-3.0-or-later | Rust | 306★, 2026 | UX only: click-edge join/cut, flap mode, edge ids |
| [osresearch/papercraft](https://github.com/osresearch/papercraft) | ⚠ GPL-2.0 | C | 310★, 2018 | STL to laser-cut SVG |

## 2. Nesting, DXF/SVG

| Repo | License | Lang | Activity | What is reusable |
|---|---|---|---|---|
| [JeroenGar/sparrow](https://github.com/JeroenGar/sparrow) | MIT (needs jagua-rs, MPL-2.0) | Rust → WASM | 458★, 2026 | State-of-the-art irregular strip packing; browser build shown by sparrow-studio |
| [dxfjs/writer](https://github.com/dxfjs/writer) (`@tarikjabiri/dxf`) | MIT | TS | 126★, 2026 | Maintained typed DXF writer |
| [countertype/clipper2-ts](https://github.com/countertype/clipper2-ts) | BSL-1.0 | TS | 2026 | Offsetting (kerf, spacing), booleans, Minkowski sums |
| [microsoft/maker.js](https://github.com/microsoft/maker.js) | Apache-2.0 | TS | 2050★, 2026 | Laser/CNC 2D modelling; DXF and SVG exporters |
| [Jack000/SVGnest](https://github.com/Jack000/SVGnest) | MIT | JS | 2622★, 2019 | NFP + genetic algorithm reference; unmaintained |
| [deepnest-next/deepnest](https://github.com/deepnest-next/deepnest) | MIT | Electron + C++ | 220★, 2026 | Maintained Deepnest successor; not browser-ready |
| [ognjen-petrovic/js-dxf](https://github.com/ognjen-petrovic/js-dxf) (`dxf-writer`) | MIT | JS | 202★, 2022 | Tiny, stale |

## 3. Branching / growth

| Repo | License | Lang | Activity | What is reusable |
|---|---|---|---|---|
| [zalo/StochasticLatticeGen](https://github.com/zalo/StochasticLatticeGen) | MIT | JS | 2026 | Voronoi lattice as a welded strut graph inside a mesh |
| [nicknikolov/space-colonization](https://github.com/nicknikolov/space-colonization) | MIT | JS | 2016 | Tiny 3D space-colonisation iterator |
| [jasonwebb/2d-space-colonization-experiments](https://github.com/jasonwebb/2d-space-colonization-experiments) | ⚠ CC BY-NC-SA 4.0 | JS | 229★, 2025 | Open/closed venation (anastomosis) reference |
| [dgreenheck/ez-tree](https://github.com/dgreenheck/ez-tree) | MIT | JS | 1797★, 2026 | Parameter schema, presets, app UX (outputs meshes, not skeleton graphs) |
| [nylki/lindenmayer](https://github.com/nylki/lindenmayer) | MIT | JS | 207★, 2024 | Parametric, context-sensitive L-systems |

## 4. Skeleton → mesh, low-poly meshing

| Repo | License | Lang | Activity | What is reusable |
|---|---|---|---|---|
| [elalish/manifold](https://github.com/elalish/manifold) (`manifold-3d`) | Apache-2.0 | C++/WASM | 2457★, 2026 | `levelSet(sdf, bounds, edgeLength)`, `simplify(tolerance)`, `hull`, `genus` |
| [janba/GEL](https://github.com/janba/GEL) | MIT | C++ | 122★, 2026 | `graph_to_feq`: skeleton graph + radii directly to a quad mesh |
| [zeux/meshoptimizer](https://github.com/zeux/meshoptimizer) | MIT | C++/WASM | 8996★, 2026 | `MeshoptSimplifier.simplify` to a target index count |
| [sp4cerat/Fast-Quadric-Mesh-Simplification](https://github.com/sp4cerat/Fast-Quadric-Mesh-Simplification) | MIT | C++ | 1775★, 2024 | QEM reference |
| [mikolalysenko/isosurface](https://github.com/mikolalysenko/isosurface) | MIT | JS | 195★, 2014 | Marching cubes / tetrahedra / surface nets in small readable files |
| [huxingyi/dust3d](https://github.com/huxingyi/dust3d) | MIT | C++ | 3647★, 2026 | Node+radius skeleton to low-poly mesh; skeleton-editing UX |
| [maximeq/three-js-blobtree](https://github.com/maximeq/three-js-blobtree) | MIT | TS | 2025 | Skeleton-based implicit surfaces for three.js |

## 5. FEA, solvers, topology optimisation

| Repo | License | Lang | Activity | What is reusable |
|---|---|---|---|---|
| [madil4/awatif](https://github.com/madil4/awatif) | MIT | TS + C++/WASM | 194★, 2026 | Linear 3D frames with a readable TS reference solver (plates: DKT bending only, no membrane) |
| [JWock82/Pynite](https://github.com/JWock82/Pynite) | MIT | Python | 775★, 2026 | 3D frame formulas, P-Δ, plate elements, test cases to port |
| [lambdaclass/stabileo](https://github.com/lambdaclass/stabileo) | ⚠ AGPL-3.0 | Rust/WASM | 125★, 2026 | Frames + shells in the browser; UX reference only |
| [lovasoa/highs-js](https://github.com/lovasoa/highs-js) (`highs`) | MIT | WASM | 93★, 2026 | LP solver for ground-structure layout optimisation |
| [scijs/cholesky-solve](https://github.com/scijs/cholesky-solve) | MIT | JS | 2017 | Sparse LDLᵀ |

## 6. Comparable complete tools (UX reference)

| Repo | License | Lang | Activity | Note |
|---|---|---|---|---|
| [marcelfarres/lamina](https://github.com/marcelfarres/lamina) | ⚠ AGPL-3.0 | Python (in browser) | 2026 | Closest complete tool: model → flat parts, nested labelled sheets, SVG/DXF layers |
| [amandaghassaei/OrigamiSimulator](https://github.com/amandaghassaei/OrigamiSimulator) | MIT | JS, three.js | 1417★, 2026 | Animated flat-to-folded preview |
| [florianfesti/boxes](https://github.com/florianfesti/boxes) | ⚠ GPL-3.0 | Python | 1296★, 2026 | Generator gallery, parameter forms, kerf handling |
| [sgenoud/replicad](https://github.com/sgenoud/replicad) | MIT | TS | 727★, 2026 | Parametric CAD in the browser: worker pipeline, parameter panel |
| [Nodi3d/nodi](https://github.com/Nodi3d/nodi) | Apache-2.0 | TS | 242★, 2024 | Grasshopper-like node editor with a 3D viewport |

## Not verified

- Code quality of the very new, low-star repositories (only README and file tree were read).
- Not found anywhere: a JS/WASM port of Frame3DD, a JS B-Mesh/skin-modifier implementation, a JS
  ground-structure optimiser, or any tool combining generation, FEA, unfolding and assembly documentation.
