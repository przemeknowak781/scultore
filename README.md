# Scultore

A parametric configurator for abstract, branching steel sculptures that are built the way a
papercraft model is: flat plates, cut from sheet, bent on fold lines and welded along numbered seams.

It runs entirely in the browser and takes one sculpture from a handful of sliders to everything a
workshop needs: a live 3D model, a structural check, nested cut files, a build sequence and a
printable fabrication dossier.

![Live configurator](docs/boards/board-01.jpg)

## Quick start

```bash
npm install
npm run dev        # the app, with hot reload, on http://localhost:5173
npm test           # 56 tests: solver validation, geometry and fabrication invariants
npm run build      # static site in dist/ (any static host; relative paths)
```

Without a browser, the whole pipeline is one command:

```bash
npm run generate -- flux 5 out/flux-5
# Flux No. 5: 3.70 m tall, 360 plates, 235 kg
#   50 parts, 53.8 m of weld, 299 bends, 4 sheets (61 % yield)
#   utilisation 6 %, drift 0.4 mm (G + wind 225°)
```

Requires Node 22. Runtime dependencies are `three` and `fflate` (both MIT).

## The six tabs

| Tab | What you do | What you get |
|---|---|---|
| **1 Form** | Pick a generator and a seed, move sliders | A watertight low-poly plate mesh, rebuilt in about a second |
| **2 Edit** | Drag joints, grow branches (`B`), connect loops (`C`), delete, insert joints by double-click | The plate skin re-wraps itself around the edited skeleton |
| **3 Structure** | Set wind, plate thickness, grade | Utilisation, drift, anchor reactions; **Auto-size** and **Add struts** let the analysis change the design |
| **4 Fabricate** | Choose facets per part, sharpest bend, sheet size | Unfolded parts nested on sheets, each with etched part, seam and bend labels |
| **5 Assemble** | Step through or play the build | Limb-by-limb sequence with the flat pattern of the part to fit |
| **6 Export** | Download | OBJ, STL, GLB, 3D DXF, cut-sheet DXF/SVG, parts CSV, A3 dossier, project JSON, or everything as one zip |

Undo/redo covers every step; the project autosaves in the browser and round-trips through its JSON file.

On phones and small windows the layout folds: portrait stacks the model over the controls, landscape
puts them side by side, and the sheets, build steps and dossier take the model's place with a switch
back to 3D. Joints are selected by tap and inserted by double-tap.

## Showcase boards

Five primer boards explain the tool from scratch; fifteen more show one component each. All are made
from real output of the running tool (`scripts/primer.ts` draws the primer graphics from the pipeline). To regenerate them,
build and serve the app (`npm run build && npm run preview`) and run `npm run boards` in a second
terminal (needs Playwright with Chromium).

| | | | | |
|---|---|---|---|---|
| [![A](docs/boards/primer-a.jpg)](docs/boards/primer-a.jpg) Built like a paper model, in steel | [![B](docs/boards/primer-b.jpg)](docs/boards/primer-b.jpg) Six steps, one model | [![C](docs/boards/primer-c.jpg)](docs/boards/primer-c.jpg) Skeleton, skin, plates | [![D](docs/boards/primer-d.jpg)](docs/boards/primer-d.jpg) Every edge is a bend or a weld | [![E](docs/boards/primer-e.jpg)](docs/boards/primer-e.jpg) The skeleton carries the loads |

| | | |
|---|---|---|
| [![01](docs/boards/board-01.jpg)](docs/boards/board-01.jpg) Live configurator | [![02](docs/boards/board-02.jpg)](docs/boards/board-02.jpg) Three generators | [![03](docs/boards/board-03.jpg)](docs/boards/board-03.jpg) Branches that close into loops |
| [![04](docs/boards/board-04.jpg)](docs/boards/board-04.jpg) Plate budget | [![05](docs/boards/board-05.jpg)](docs/boards/board-05.jpg) Skeleton editing | [![06](docs/boards/board-06.jpg)](docs/boards/board-06.jpg) Structural check |
| [![07](docs/boards/board-07.jpg)](docs/boards/board-07.jpg) Auto-size | [![08](docs/boards/board-08.jpg)](docs/boards/board-08.jpg) Analysis-placed struts | [![09](docs/boards/board-09.jpg)](docs/boards/board-09.jpg) Flux: form from analysis |
| [![10](docs/boards/board-10.jpg)](docs/boards/board-10.jpg) Unfolding | [![11](docs/boards/board-11.jpg)](docs/boards/board-11.jpg) Fold or weld | [![12](docs/boards/board-12.jpg)](docs/boards/board-12.jpg) Cut files |
| [![13](docs/boards/board-13.jpg)](docs/boards/board-13.jpg) Build sequence | [![14](docs/boards/board-14.jpg)](docs/boards/board-14.jpg) Dossier | [![15](docs/boards/board-15.jpg)](docs/boards/board-15.jpg) Model files and card maquette |

## Photoreal render

| | |
|---|---|
| ![Arbor No. 4 in weathered steel](docs/render/arbor-no-4.jpg) | ![Weld beads along the seams](docs/render/arbor-no-4-detail.jpg) |

`scripts/render.py` renders any sculpture in weathered, grungy steel with Blender Cycles (4.x). It is
fully procedural, with no texture files or HDRI: mill scale and bare metal per plate, temper colours
along the welds, rust blooming from crevices and running down the plates, bright wear on the edges,
and a real weld bead along every seam the unfolding produced.

```bash
npm run render:scene -- arbor 4          # or a saved project: npm run render:scene -- my.scultore.json
blender -b --python scripts/render.py -- out/render/arbor-no-4.scene.json out/render/arbor-no-4.png
# options: shot=hero|detail  res=1920x1080  samples=256  view=32  sun=-55  sun_el=24  grunge=0..1
```

## How it works

```
generator ─► skeleton ─► implicit skin ─► marching cubes ─► plate decimation ─► plate mesh
 (seeded)    (editable)                                                            │
                 │                                             ┌───────────────────┼──────────────┐
                 ▼                                             ▼                   ▼              ▼
            frame FEA ──► auto-size / struts / Flux        unfolding ─► nesting   build         model
                                                               │           │      sequence      export
                                                               └───────────┴────────┴─► dossier
```

**Skeleton.** A sculpture is a graph of joints (position + radius) and members. Three generators
write it, and it stays editable afterwards:

- **Arbor** — legs rise into a knot, limbs split and wander, then tips *fuse* into neighbouring
  limbs or dive to the ground as extra legs. The closed loops are what stops it reading as a tree.
- **Reticulum** — joints scattered through an envelope (ovoid, column, arch, ring, wave, cloud) and
  wired with a β-skeleton: a porous, bone-like network.
- **Flux** — a ground-structure optimisation: a dense web of candidate members between feet and
  loaded "crown" points is analysed, resized towards uniform stress and thinned until only the
  load paths remain.

**Skin** (`src/core/field.ts`, `decimate.ts`). Each limb is a sweep of round cones; limbs are joined
with a smooth union, sampled on a grid only near the steel, and meshed with marching cubes. A
quadric-error decimator then reduces tens of thousands of triangles to the plate budget, with guards
a renderer does not need but a welder does: the mesh stays a watertight manifold of any genus, no
interior angle becomes too sharp to reach with a torch, slivers and over-long plates are penalised,
and the feet stay flat on the ground plane.

**Structure** (`src/core/fea/`). The skeleton is analysed as a 3D frame: 12-DOF beam elements with
faceted thin-wall sections, direct stiffness, skyline Cholesky with reverse Cuthill–McKee ordering.
Actions are self-weight, wind on the projected limb area (one direction or the worst of eight),
optional tip and point loads, combined to EN 1990 (1.35 G + 1.5 Q). Capacity is reduced for local
buckling of the flat facets (EN 1993-1-5 effective width). A few hundred joints solve in
milliseconds, so the check re-runs on every edit.

- **Auto-size** resizes every joint towards a target utilisation and then to a drift limit
  (height / 150) — steel where it works.
- **Add struts / ground props** scans the governing displacement field for joint pairs that strain
  a new member most, re-analyses the best candidates and keeps the most effective one.

**Fabrication** (`unfold.ts`, `nest.ts`, `sheets.ts`). The mesh is unfolded by greedy growth over its
dual graph: facets are folded out across their longest edges while the bend is within the workshop's
limit, the pattern does not overlap itself, the part stays inside one limb and still fits the sheet.
Every remaining edge becomes a numbered weld seam, printed on both edges that meet. Parts are nested
true-shape on a raster that remembers the holes between them. The mesh is the *outer* face of the
steel, so convex seam edges are trimmed by `t · tan(fold / 2)`: the plates meet at their inner
corners and leave an open groove for the weld.

**Documentation** (`render-svg.ts`, `dossier.ts`, `assembly.ts`). A small vector renderer draws
elevations, part maps and build steps without WebGL, so the dossier is resolution-independent and
can be generated headless. The build sequence goes limb by limb from the base plates up; every part
is fitted onto steel that is already in place.

## What is verified, and what is not

`npm test` checks, for every generator:

- the frame solver against closed-form beam theory (cantilever, fixed-fixed beam, axial, torsion,
  arbitrary orientation) and reactions against applied load;
- the plate mesh: watertight, outward, no knife edges, no degenerate facets, flat feet;
- the unfolding: an exact isometry covering every facet once, no self-overlap, bends within the limit,
  every seam on exactly two edges;
- the nesting: every part inside its sheet, no two parts overlapping;
- the build sequence: every part once, each onto something already placed;
- reproducibility: the same seed always gives the same skeleton;
- export formats (OBJ, STL, DXF, dossier). `npm run check:exports` additionally clicks every export
  button in the built app and validates the downloaded files.

Known limits — read these before cutting steel:

- **The structural check is a concept-stage tool.** It is a beam model of the skeleton, not a shell
  model of the plates: junction stresses, weld design, fatigue, buckling of slender limbs as members
  and foundation design are outside it. Have a structural engineer verify the design.
- **No bend allowance.** Patterns are exact for the mesh surface; material thickness in the bends is
  not compensated (fine for thin sheet scored and folded by hand, not for press-brake precision).
- **Nesting is a heuristic** (50–65 % yield on large folded parts). For production, re-nest the
  DXF parts in your CAM software.
- Wind is a uniform pressure with a single force coefficient; no gust dynamics, no shielding.
- Not tested on physical fabrication yet.

## Project layout

```
src/core/            pure TypeScript, no DOM: runs in the browser, a worker or Node
  generators/        arbor, reticulum, flux
  field.ts           implicit skin + marching cubes
  decimate.ts        fabrication-aware quadric decimation
  fea/               frame solver, load cases and checks, auto-size and bracing
  unfold.ts          parts, folds, seams
  nest.ts            true-shape raster nesting
  sheets.ts          sheet drawings, SVG and DXF writers, weld-prep setback
  assembly.ts        build sequence
  render-svg.ts      vector renderer for documentation
  dossier.ts         A3 fabrication dossier
  exporters.ts       OBJ, STL, 3D DXF, CSV
  pipeline.ts        project defaults and the stages wired together
src/ui/              three.js viewport, panels, worker
scripts/             headless generation, export check, showcase boards, photoreal render
tests/               vitest
docs/RESEARCH.md     survey of existing GitHub projects and what was taken from them
docs/boards/         the showcase boards
```

## Deploying

`npm run build` produces a static site with relative paths. For GitHub Pages: set
Settings → Pages → Source to "GitHub Actions" and run the *Deploy to GitHub Pages* workflow.

## Prior art

[docs/RESEARCH.md](docs/RESEARCH.md) surveys about forty existing repositories (papercraft
unfolders, nesters, DXF writers, growth generators, meshing and FEA libraries), with licences, and
records what Scultore depends on, what it re-implemented and why.
