# Master Plan — Trains Crashing (`games-trains-crashing`)

Read [`AGENTS.md`](./AGENTS.md), [`HOW_I_WORK.md`](./HOW_I_WORK.md), and [`BUILD_BRIEF.md`](./BUILD_BRIEF.md) first.
Every sprint below contains a paste-ready **Builder Prompt Block**, an independent **Verify Prompt Block**, and a shared **Fix Block** at the bottom.

---

## Sprint Overview

| Sprint | Branch | Focus | Key Deliverables |
|---|---|---|---|
| **Sprint 0** | `sprint-0` | Scaffold, Miniature-City PBR Render Rig & Art Gate Tooling | Exact-pinned Vite/TS/Three/Rapier/Vitest scaffold, GitHub Pages workflow, calibrated daylight + graded `0.50/0.42/0.25` reflection sky + GTAO/Bloom/Tilt-Shift post stack, diorama tabletop plinth, Blender 5.2 kit + `gltf_gates.py` |
| **Sprint 1** | `sprint-1` | Realistic Train Fleet & Structural Assets (Blender 5.2 Pipeline) | Headless Blender 5.2 builders + lossless WebP PBR textures + `catalog.json` for 3 realistic locomotives (Diesel, Bullet, Steam+Tender), 4 freight cars, modular steel/arch bridges, destructible skyscrapers, track/prop kits; all passing `gltf_gates.py` |
| **Sprint 2** | `sprint-2` | 3D Spline Tracks, Articulated Train Physics & Dual Physics Modes | 3D spline track & switch mesh/graph engine, articulated bogie tracking -> 6-DOF Rapier derailment, coupler jackknifing vs slinky slingshot, 4 throttle tiers (incl. Rocket Overdrive), live `Heavy Iron` vs `Cartoon Chaos` physics switch |
| **Sprint 3** | `sprint-3` | Collapsing Bridges, Destructible Buildings & 3 Diorama Stages | Breakable load-bearing bridge piers/spans, modular collapsing skyscrapers, explosive tanker chain reactions, cargo bursts, and all 3 playable miniature-city stages (`canyon_bridge`, `downtown_crossing`, `domino_viaduct`) |
| **Sprint 4** | `sprint-4` | Crash VFX, Dynamic WebAudio Synth & Cinematic Cameras | HDR velocity sparks, volumetric smoke/dust/fireball flipbooks & shockwaves, procedural WebAudio engine (chugs, horn button, crunch, collapse, boings, bowling strike), Orbit/Nose/Action-Cam + Slow-Mo Bullet Time |
| **Sprint 5** | `sprint-5` | Kid-Friendly Zero-Reading UI, Interactive Hotspots & Polish | Tactile icon HUD (`>=56px` buttons), 3D track switch & obstacle hotspot pads, Chaos Star Meter, 25-cycle leak-free Reset stress test, README + final browser E2E verification |

---

## Sprint 0 — Scaffold, Miniature-City PBR Render Rig & Art Gate Tooling

### Builder Block — Sprint 0
```
You are the BUILDER for Sprint 0 of games-trains-crashing.
Read first: AGENTS.md, HOW_I_WORK.md, BUILD_BRIEF.md, docs/research/2026-12-11-web-3d-physics-stack.md, docs/research/2026-12-11-art-pipeline-threejs-adaptation.md, and trains_crashing_master_plan.md (Sprint 0 section).

Goal: Create branch `sprint-0` from `main` and build the exact-pinned Vite + TypeScript + Three.js + Rapier3D + Vitest project scaffold, GitHub Pages CI workflow, calibrated Miniature-City PBR lighting/post-processing render rig, tabletop diorama plinth, and the Python/Blender 5.2 art-pipeline gate & helper scripts.

RECON:
- Inspect `git status`, `git branch`, standing docs, and verify local `node`, `python`, and `E:\Program Files\Blender Foundation\Blender 5.2\blender.exe`.
- Confirm acceptance criteria: exact package versions from BUILD_BRIEF.md, clean `npm test` and `npm run build`, working Rapier3D fixed-step world, calibrated reflection sky + lighting + post stack, and passing `python tools/art/gltf_gates.py --self-test`.

BUILD:
1. Create branch `sprint-0` (`git checkout -b sprint-0`).
2. Author `package.json` (exact versions: `three@0.187.0`, `@types/three@0.187.0`, `@dimforge/rapier3d-compat@0.21.0`, `vite@8.4.2`, `typescript@5.9.3`, `vitest@5.1.2`, `@types/node@22.20.8`), `tsconfig.json` (`strict: true`), `vite.config.ts` (`base: './'`, dev port `5173`, preview port `4173`, `strictPort: true`), `index.html`, and `.github/workflows/deploy.yml` (GitHub Pages build & deploy on push to `main`). Run `npm install`.
3. Build `src/core/` & `src/renderer/`:
   - `RenderRig.ts`: WebGLRenderer (`ACESFilmicToneMapping`, `PCFSoftShadowMap`), procedural graded neutral-grey reflection sky (`0.50` zenith / `0.42` horizon / `0.25` nadir via `PMREMGenerator` assigned to `scene.environment` so `metalness = 1.0` steel gleams), warm directional sun (`45.5°` elevation, `4096` shadow map fitted to diorama), cool sky hemisphere fill (`#4f6995`), and `EffectComposer` with `GTAOPass`, selective HDR `UnrealBloomPass` (`threshold = 1.0`), and custom `DioramaShaderPass` (toggleable tilt-shift near/far miniature lens blur, subtle sharpen, vignette, dither).
   - `DioramaPlinth.ts`: Physical museum-style bevelled dark-walnut/slate tabletop border (`220 m × 160 m`) + earth/bedrock cross-section fascia + temporary calibration test metallic/dielectric spheres & steel rail swatch on the table to verify `metalness = 1.0` luminance and shadows.
   - `DioramaCamera.ts`: Clamped damped orbit camera conforming to Invariant #5 (cannot clip underground or leave diorama bounds).
4. Build `src/physics/PhysicsWorld.ts`: Async `RAPIER.init()` bootstrap, fixed `1/60 s` accumulator loop, `PhysicsModeConfig` presets (`heavy_iron` and `cartoon_chaos`), deterministic `reset()` disposing all bodies/colliders/joints cleanly, and out-of-bounds (`y < -40 m`) deactivation.
5. Build `art/pipeline.json` and `tools/art/`:
   - `tools/art/pbr_textures.py`: Deterministic seamless PBR map generator + normal (`+Y` OpenGL Sobel/DoG) + packed ORM (`R=AO, G=Roughness, B=Metalness`) writer saving verified 8-bit lossless `.webp` (`exact=True`).
   - `tools/art/blender_kit.py`: Headless Blender 5.2 hard-surface helpers (2-segment bevelled boxes/cylinders/extrusions, `WEIGHTED_NORMAL` with `keep_sharp=True`, degenerate dissolve `1e-7`, `Triangulate` with `keep_custom_normals=True`, BVH vertex AO helper, no-inverse part parenting, `socket_*` empties, `GLTF_SEPARATE` exporter, and Workbench 4-view sheet renderer).
   - `tools/art/gltf_gates.py`: Mechanical validator checking `public/assets/catalog.json` and `.gltf`/`.bin`/`.webp` buffers (triangle ceiling, `|min_y| <= 0.03 m` unless `floating`, finite unit `NORMAL` & MikkTSpace `TANGENT` with `|T.w| == 1` and `|N·T| < 1e-3`, non-degenerate UVs, lossless WebP headers, required `parts` & `sockets`, SHA-256 seal), including `--self-test` mode that runs a quick headless Blender 5.2 smoke-export test into a temp folder and validates it!
6. Add Vitest unit tests (`tests/physics-world.test.ts`, `tests/config-invariants.test.ts`) verifying Rapier WASM init, fixed-step determinism, live `heavy_iron` <-> `cartoon_chaos` mode toggle, and 25-cycle `reset()` cleanliness.

VERIFY:
- Run `npm test` (all Vitest suites pass).
- Run `npm run build` (`tsc --noEmit` + `vite build` succeeds cleanly with `dist/` output).
- Run `python tools/art/gltf_gates.py --self-test` (verifies headless Blender 5.2 export + MikkTSpace tangents + lossless WebP + gate checks).

DIVERGENCE:
- Compare everything against `BUILD_BRIEF.md`; list every deviation or write "None".

Follow the autonomy clause in BUILD_BRIEF.md.
Write `docs/reports/sprint-0.md` using the report template in HOW_I_WORK.md.
Commit as `"Sprint 0: scaffold, miniature PBR render rig, Rapier world, and art gates"` and push `origin sprint-0`. Do not merge to `main`.
```

### Verify Block — Sprint 0
```
You are the independent VERIFIER for Sprint 0 of games-trains-crashing. You did not build this.
Read AGENTS.md, BUILD_BRIEF.md, the Sprint 0 block in trains_crashing_master_plan.md, and docs/reports/sprint-0.md. Then inspect `git log main..sprint-0 --stat` and `git diff main..sprint-0`.

1. Check `package.json`: are EVERY dependency and devDependency pinned to the exact versions in `BUILD_BRIEF.md` (zero `^` or `~`)? Are ports `5173` and `4173` configured in `vite.config.ts` with `base: './'`?
2. Run `npm test`, `npm run build`, and `python tools/art/gltf_gates.py --self-test` yourself. Report exact commands and outputs.
3. Inspect `RenderRig.ts`, `DioramaCamera.ts`, `PhysicsWorld.ts`, and `tools/art/*`:
   - Does `RenderRig.ts` construct the graded `0.50 / 0.42 / 0.25` reflection environment via `PMREMGenerator` and wire `GTAOPass`, `UnrealBloomPass` (`threshold = 1.0`), and the tilt-shift diorama shader pass?
   - Does `DioramaCamera.ts` enforce underground/bounds clamping?
   - Does `gltf_gates.py` actually check binary `.bin` `NORMAL` and `TANGENT` orthogonality/unit length, ground tolerance `±0.03 m`, lossless WebP, sockets/parts, and SHA-256 seals?
4. Does `docs/reports/sprint-0.md` match the actual code with zero undisclosed changes or committed junk?

Verdict: `VERDICT: PASS`, or `VERDICT: FAIL` with numbered must-fix items (file + reason each).
Do not fix anything yourself. Do not rewrite the brief to fit the code.
```

---

## Sprint 1 — Realistic Train Fleet & Structural Assets (Blender 5.2 Pipeline)

### Builder Block — Sprint 1
```
You are the BUILDER for Sprint 1 of games-trains-crashing.
Read first: AGENTS.md, HOW_I_WORK.md, BUILD_BRIEF.md, docs/research/2026-12-11-art-pipeline-threejs-adaptation.md, trains_crashing_master_plan.md (Sprint 1 section), and docs/reports/sprint-0.md.

Goal: Create branch `sprint-1` from `main` and generate the complete realistic PBR 3D asset library in headless Blender 5.2 (`public/assets/models/` + `public/assets/textures/` + `public/assets/catalog.json`), passing all mechanical `gltf_gates.py` checks and rendering 4-view Workbench inspection sheets.

RECON:
- Inspect `tools/art/blender_kit.py`, `tools/art/pbr_textures.py`, `tools/art/gltf_gates.py`, and `BUILD_BRIEF.md` Section 7.1 (`AssetCatalogEntry`) & Section 8 (lane triangle budgets).
- Confirm realistic scale anchors (`1.435 m` rail gauge, ~`3.1 m` train width, ~`4.5 m` train height, ~`18–21 m` locomotive length).

BUILD:
1. Create branch `sprint-1` (`git checkout -b sprint-1`).
2. Author `art/build_textures.py`: generate shared content-addressed seamless lossless `.webp` PBR material sets (`albedo`, `normal`, `orm`, plus optional `emissive`) in `public/assets/textures/`:
   - `steel_brushed` (`metalness = 1.0`, bright reflectance `0.66`), `chrome_trim` (`metalness = 1.0`, `0.82`), `iron_cast_dark` (`metalness = 1.0`, `0.42`, bogies/boilers), `brass_polished` (`metalness = 1.0`, `(0.92, 0.80, 0.52)`)
   - Locomotive & car painted liveries with subtle metallic rivet/edge wear in ORM: `livery_freight_amber_red` (classic North American heavy diesel freight bold stripes & hazard chevrons), `livery_bullet_white_cobalt` (sleek high-speed rail aero pearl white + cobalt stripe), `livery_tanker_hazard` (black/silver pressurized tank + red/yellow hazmat band), `livery_boxcar_oxide`, `container_teal` & `container_orange`
   - Structural & city materials: `bridge_steel_weathering`, `concrete_pier`, `concrete_fracture_core` (exposed aggregate/rebar interior cap!), `skyscraper_curtain_glass`, `brick_commercial`, `timber_sleeper`, `gravel_ballast`, `rock_canyon`, `funny_pin_enamel`, `funny_watermelon`.
3. Author `art/build_trains.py` (headless Blender 5.2) using `blender_kit.py` (2-segment bevels, `WEIGHTED_NORMAL`, recessed cab glass, articulated child parts `bogie_front`, `bogie_rear`, `wheelset_0..N`, and sockets `socket_coupler_front`, `socket_coupler_rear`, `socket_headlight`, `socket_exhaust`):
   - `locomotives` (`<= 16,000` tris each):
     - `loco_diesel_heavy`: GE Evolution / EMD SD70 wide-nose safety cab, angled windshield, ditch lights + upper headlight (`emissive`), stepped long hood, flared dynamic-brake radiator grilles, side walkways with handrails, fuel tank belly, twin 3-axle bogies with flanged steel wheels.
     - `loco_bullet_hsr`: Swept aerodynamic duckbill/streamlined high-speed nose cone, flush dark-tinted passenger window ribbon, roof high-voltage pantograph & insulator shroud, twin high-speed skirted bogies.
     - `loco_steam_express`: Classic 4-8-4 Northern steam locomotive with cylindrical riveted boiler, smokebox door + central brass headlamp, smokestack, steam/sand domes, brass bell, cowcatcher pilot, side drive cylinders/rods, cab with glowing firebox recess, 4 large coupled driver wheelsets + pilot/trailing trucks.
   - `rolling_stock` (`<= 9,000` tris each):
     - `car_steam_tender`: Matching riveted coal & water tender for `loco_steam_express`.
     - `car_bullet_coach`: Matching high-speed passenger coach for `loco_bullet_hsr`.
     - `car_boxcar_freight`: Ribbed steel freight boxcar with sliding side door tracks and roof walk.
     - `car_tanker_fuel`: Cylindrical pressurized chemical/fuel tanker with top valve dome, ladder, cradle frame, and `explosive` metadata in catalog!
     - `car_flatbed_containers`: Intermodal spine flatcar + detachable `prop_shipping_container` cargo sockets.
     - `car_hopper_coal`: Sloped-ribbed open coal/ore hopper car.
4. Author `art/build_structures.py` (headless Blender 5.2):
   - `bridges` (`<= 8,000` tris each):
     - `bridge_truss_span`: Realistic Warren/Pratt steel through-truss bridge span (I-beam chords, diagonal gusseted web members, crossfloor girders).
     - `bridge_girder_deck`: Plate-girder deck viaduct span.
     - `bridge_arch_segment`: Reinforced concrete/stone viaduct arch span for Domino Viaduct Valley.
     - `bridge_pier_tall` + pre-sliced fracture chunks (`bridge_pier_chunk_base`, `bridge_pier_chunk_mid`, `bridge_pier_chunk_cap` with `concrete_fracture_core` interior cross-sections!).
   - `buildings` (`<= 6,000` tris each):
     - Modular destructible skyscraper & downtown building pieces: `bldg_glass_column`, `bldg_glass_floor_slab`, `bldg_curtain_panel`, `bldg_brick_tier`, `bldg_roof_mechanical` (so multi-story buildings assemble cleanly and fracture into realistic floors, columns, and glass panels!).
   - `props` (`<= 3,000` tris each):
     - `prop_shipping_container`, `prop_launch_ramp` (heavy steel/hazard-striped track derailment jump ramp), `prop_fuel_barrel_cluster` (`explosive`), `prop_concrete_barrier`, `prop_pine_tree`, `prop_signal_gantry`, `prop_bowling_pin_giant`, `prop_watermelon_giant`.
5. Author `tools/art/build_all_assets.py` orchestrating `build_textures.py` -> `build_trains.py` -> `build_structures.py`, rendering Workbench 4-view sheets into `art/renders/` (gitignored), writing `public/assets/catalog.json` with SHA-256 seals and exact `CollisionHullSpec` metadata, and running `gltf_gates.py`.
6. Build `src/assets/AssetLoader.ts` in TypeScript: loads `catalog.json` and caches parsed Three.js `GLTF` prototypes (wiring `_orm.webp` properly across `aoMap`/`roughnessMap`/`metalnessMap`, enabling `castShadow`/`receiveShadow`, and providing fast `instantiateAsset(id)` cloning that preserves named `parts` and `sockets`) + display a miniature showcase lineup on the tabletop plinth in Sprint 1 so all 3 locomotives + bridge + building render live in Three.js!
7. Add Vitest asset catalog tests (`tests/asset-catalog.test.ts`) asserting every required V1 asset ID exists in `public/assets/catalog.json`, every referenced `.gltf`/`.bin`/`.webp` exists on disk, collision hulls have positive dimensions, and all triangle counts are within `BUILD_BRIEF.md` ceilings.

VERIFY:
- Run `python tools/art/build_all_assets.py` and `python tools/art/gltf_gates.py` (must report 0 failures across all generated models).
- Inspect at least 4 generated Workbench sheets in `art/renders/` via `read_file` to visually confirm locomotive proportions, bevel crispness, wheels, and bridge trusses.
- Run `npm test` and `npm run build` (both pass cleanly).

DIVERGENCE:
- Compare against `BUILD_BRIEF.md`; list every deviation or write "None".

Follow the autonomy clause in BUILD_BRIEF.md.
Write `docs/reports/sprint-1.md` using the report template.
Commit as `"Sprint 1: procedural Blender 5.2 realistic train fleet, destructible structures, and PBR catalog"` and push `origin sprint-1`. Do not merge to `main`.
```

### Verify Block — Sprint 1
```
You are the independent VERIFIER for Sprint 1 of games-trains-crashing. You did not build this.
Read AGENTS.md, BUILD_BRIEF.md, the Sprint 1 block in trains_crashing_master_plan.md, and docs/reports/sprint-1.md. Inspect `git log main..sprint-1 --stat` and actual files.

1. Run `python tools/art/gltf_gates.py`, `npm test`, and `npm run build` yourself. Report exact outputs.
2. Check `public/assets/catalog.json`:
   - Are all 3 locomotives (`loco_diesel_heavy`, `loco_bullet_hsr`, `loco_steam_express`), all 6 rolling stock cars, bridge spans/piers + fracture chunks, modular building pieces, and setup props present and within lane triangle ceilings?
   - Do all locomotives and cars declare `bogie_*` / `wheelset_*` parts and `socket_coupler_front` / `socket_coupler_rear` sockets?
   - Are all runtime textures 8-bit lossless `.webp`?
3. Inspect the Blender build scripts (`art/build_trains.py`, `art/build_structures.py`) and `AssetLoader.ts`: are trains authored with realistic hard-surface geometry (bevels + WeightedNormals, real locomotive details) rather than plain boxes, and are ORM maps wired cleanly in Three.js?
4. Check `git status` to ensure raw `art/renders/` or `.blend1` files were NOT committed. Does `docs/reports/sprint-1.md` truthfully match the code?

Verdict: `VERDICT: PASS`, or `VERDICT: FAIL` with numbered must-fix items.
Do not fix anything yourself.
```

---

## Sprint 2 — 3D Spline Tracks, Articulated Train Physics & Dual Physics Modes

### Builder Block — Sprint 2
```
You are the BUILDER for Sprint 2 of games-trains-crashing.
Read first: AGENTS.md, HOW_I_WORK.md, BUILD_BRIEF.md, docs/research/2026-12-11-train-articulation-and-destruction-physics.md, trains_crashing_master_plan.md (Sprint 2 section), and docs/reports/sprint-1.md.

Goal: Create branch `sprint-2` from `main` and implement the 3D spline track & switch system (geometry + routing graph), articulated multi-car train simulation with physical bogie/wheel animation, automatic 6-DOF Rapier derailment, coupler jackknifing vs slinky slingshot physics, 4 throttle tiers (up to Rocket Overdrive), and live switching between `Heavy Iron` and `Cartoon Chaos`.

RECON:
- Review `PhysicsWorld.ts`, `AssetLoader.ts`, `public/assets/catalog.json`, and `docs/research/2026-12-11-train-articulation-and-destruction-physics.md`.
- Confirm all 4 consist definitions (`heavy_freight`, `bullet_express`, `tanker_boom`, `steam_northern`) and all 4 derailment triggers (collision impulse, curve overspeed, collapsed support segment, ramp/dead-end launch).

BUILD:
1. Create branch `sprint-2` (`git checkout -b sprint-2`).
2. Build `src/tracks/`:
   - `TrackSplineGraph.ts`: Arc-length parameterized 3D cubic/Catmull-Rom track network supporting elevation grades, banking (`bankAngleRad`), diverging `TrackSwitch` nodes (`activeBranchIndex: 0 | 1`), broken-support invalidation (`markStructureCollapsed(structureId)`), and ramp/dead-end exits.
   - `TrackMeshBuilder.ts`: Generates crisp realistic dual steel I-rails (`1.435 m` gauge, `metalness = 1.0` gleaming railheads), instanced timber/concrete sleepers (`InstancedMesh`), extruded gravel ballast roadbed, animated diverging switch blades + red/green switch lantern indicators, and buffer stops.
3. Build `src/trains/`:
   - `TrainConsists.ts`: Locked specs for `heavy_freight`, `bullet_express`, `tanker_boom`, and `steam_northern` (ordered car asset IDs, mass tuning, max tractive effort, Rocket Overdrive thrust).
   - `ArticulatedTrain.ts`:
     - Spawns any `TrainConsistId` onto a starting track segment with exact coupler spacing derived from `socket_coupler_front` / `socket_coupler_rear`.
     - Animates `bogie_front` / `bogie_rear` yaw alignment to track tangent and `wheelset_*` angular rotation proportional to linear velocity `v / wheelRadius`.
     - Runs the hybrid solver each fixed step: smooth spline bogie guidance while `on_rail` (with grade gravity + throttle traction + Rocket Overdrive thrust at throttle `4`), checking all 4 derailment triggers and seamlessly transitioning individual cars to unconstrained 6-DOF Rapier dynamic bodies (`derailed`) preserving exact linear & angular velocity!
     - Links adjacent cars with Rapier impulse joints at coupler sockets:
       - `heavy_iron`: stiff spherical joint with swing cone check that snaps (`couplerBroken = true`) under extreme jackknife angle/force, causing realistic multi-car accordion pileups!
       - `cartoon_chaos`: hyper-elastic spring coupler that stretches up to `4×` rest length and slingshots trailing cars into the crash, plus amplified upward pop & spin impulses on car-to-car / car-to-obstacle impacts!
4. Wire a playable test oval + switch + jump-ramp crossover scene into `main.ts` (with keyboard/temporary dev hooks + `window.__GAME_DEBUG__` inspection state) so trains can launch, switch tracks, jump ramps, collide head-on, jackknife in Heavy Iron, and slinky-bounce in Cartoon Chaos.
5. Add comprehensive Vitest physics tests (`tests/track-graph.test.ts`, `tests/train-derailment.test.ts`) verifying:
   - Arc-length continuity and switch branch routing (`0` vs `1`).
   - High-speed sharp-curve centrifugal derailment (`on_rail -> derailed`).
   - Ramp exit airborne launch and missing-bridge-support derailment.
   - Heavy Iron coupler snapping under jackknife vs Cartoon Chaos elastic spring retention & live mid-crash mode switching without NaNs.

VERIFY:
- Run `npm test` (all track & Rapier derailment tests pass).
- Run `npm run build` (clean TypeScript + Vite bundle).

DIVERGENCE:
- Compare against `BUILD_BRIEF.md`; list every deviation or write "None".

Follow the autonomy clause in BUILD_BRIEF.md.
Write `docs/reports/sprint-2.md` using the report template.
Commit as `"Sprint 2: 3D spline tracks, switches, articulated train derailment, and dual physics modes"` and push `origin sprint-2`. Do not merge to `main`.
```

### Verify Block — Sprint 2
```
You are the independent VERIFIER for Sprint 2 of games-trains-crashing. You did not build this.
Read AGENTS.md, BUILD_BRIEF.md, the Sprint 2 block in trains_crashing_master_plan.md, and docs/reports/sprint-2.md. Inspect `git log main..sprint-2 --stat` and `git diff main..sprint-2`.

1. Run `npm test`, `npm run build`, and `python tools/art/gltf_gates.py` yourself. Report exact results.
2. Audit `TrackSplineGraph.ts`, `TrackMeshBuilder.ts`, `TrainConsists.ts`, and `ArticulatedTrain.ts`:
   - Are all 4 consists (`heavy_freight`, `bullet_express`, `tanker_boom`, `steam_northern`) implemented using the real Sprint 1 glTF assets?
   - Are bogies pivoting and wheels rotating from actual velocity?
   - Are all 4 derailment triggers (collision impulse, curve overspeed, collapsed support structure, ramp/dead-end exit) genuinely implemented and unit-tested?
   - Does toggling `heavy_iron` <-> `cartoon_chaos` update gravity, restitution, friction, and coupler behavior live without NaNs or crashes?
3. Does `docs/reports/sprint-2.md` truthfully match the actual code?

Verdict: `VERDICT: PASS`, or `VERDICT: FAIL` with numbered must-fix items.
Do not fix anything yourself.
```

---

## Sprint 3 — Collapsing Bridges, Destructible Buildings & 3 Diorama Stages

### Builder Block — Sprint 3
```
You are the BUILDER for Sprint 3 of games-trains-crashing.
Read first: AGENTS.md, HOW_I_WORK.md, BUILD_BRIEF.md, docs/research/2026-12-11-train-articulation-and-destruction-physics.md, trains_crashing_master_plan.md (Sprint 3 section), and docs/reports/sprint-2.md.

Goal: Create branch `sprint-3` from `main` and build the structural destruction systems (load-bearing collapsing bridges, domino viaducts, modular collapsing skyscrapers, explosive tanker chain reactions, and cargo bursts) plus all 3 complete Miniature City Diorama Stages (`canyon_bridge`, `downtown_crossing`, `domino_viaduct`).

RECON:
- Review `PhysicsWorld.ts`, `TrackSplineGraph.ts`, `ArticulatedTrain.ts`, and `public/assets/catalog.json` bridge/building/prop entries.
- Confirm budget guardrail (`<= 600` active dynamic rigid bodies) and deterministic 1-click stage reset (Invariant #3).

BUILD:
1. Create branch `sprint-3` (`git checkout -b sprint-3`).
2. Build `src/destruction/`:
   - `CollapsibleBridge.ts`: Multi-chunk concrete piers + steel truss / plate girder / concrete arch spans joined by breakable Rapier structural joints. When pier chunks are struck or blasted beyond threshold (or undermined from below), joints sever, spans turn fully dynamic, twist and fall under gravity, and call `trackGraph.markStructureCollapsed(spanId)` so any train crossing above immediately derails into the abyss!
   - `DestructibleBuilding.ts`: Multi-story skyscrapers & brick towers assembled from catalog columns, floor slabs, curtain-wall panels, and roof units. Starts asleep/locked in structural groups for locked 60 FPS idle; upon impact (`> fractureImpulse`) or loss of lower support columns, wakes and severs structural joints so towers pancake, shear sideways, or topple into neighboring towers like dominoes! In `Cartoon Chaos`, tower chunks bounce and wobble with rubbery restitution (`0.88`).
   - `ExplosionAndCargoSystem.ts`:
     - High-impulse hits on `car_tanker_fuel` or `prop_fuel_barrel_cluster` trigger a radial blast impulse (`blastRadiusM`, `peakImpulse`), severing nearby bridge/building joints and chain-detonating adjacent fuel tankers/barrels with staggered `80–150 ms` delay!
     - Heavy impacts on freight cars detach shipping containers or burst pooled cargo props (`realistic_freight` -> containers/coal chunks; `funny_props` -> giant bouncing bowling pins & giant watermelons!).
3. Build `src/stages/` implementing all 3 complete miniature-city dioramas on the `220 m × 160 m` tabletop plinth (including carved terrain/canyon meshes, water/plaza surfaces, decorative trees/signals, track switches, and `HotspotSlot` definitions):
   - `CanyonBridgeStage.ts` (`canyon_bridge`): Deep rocky river gorge with reflective canyon river water, high upper railway crossing a 3-span steel through-truss & tall concrete pier bridge, lower riverside secondary freight track passing directly between the tall bridge piers (so an upper bridge collapse rains bridge trusses and locomotives onto a lower train—or a lower train can smash a tall pier to collapse the upper bridge!), cliff tunnel portals, and pine clusters.
   - `DowntownCrossingStage.ts` (`downtown_crossing`): Elevated expressway approach curving into a dense miniature downtown block of 5 destructible glass & brick skyscrapers, central diamond rail intersection (perfect for T-bone two-train collisions!), container yard stack, and plaza obstacle hotspots.
   - `DominoViaductStage.ts` (`domino_viaduct`): Sweeping multi-arch concrete viaduct with piers tuned at `0.62 × height` domino spacing curving directly into an industrial fuel-depot & twin-tower terminal—hitting the lead pier or derailing off the viaduct triggers a massive 10+ second domino cascade into an explosive finale!
4. Build `StageManager.ts`: Loads any `StageId`, applies chosen `TrainConsistId`, `ThrottleLevel`, `PhysicsModeId`, switch states, and `HotspotSlot` obstacles (`launch_ramp`, `domino_tower`, `fuel_barrels`, `bowling_pins`, `oncoming_train`), and performs 100% leak-free `resetStage()`.
5. Add Vitest tests (`tests/destruction-and-stages.test.ts`) verifying:
   - Pier impact collapses bridge span and marks supported track segments broken.
   - Domino pier spacing topples at least 4 sequential piers in headless Rapier simulation.
   - Explosive tanker impact triggers chain detonation of adjacent fuel barrels and fractures an adjacent building.
   - All 3 stages load, step 180 physics frames cleanly, and reset 25 times in a row with constant rigid-body/collider counts (zero leaks).

VERIFY:
- Run `npm test` (all stage, bridge collapse, domino chain, explosion, and 25-reset leak tests pass).
- Run `npm run build` (clean production build).

DIVERGENCE:
- Compare against `BUILD_BRIEF.md`; list every deviation or write "None".

Follow the autonomy clause in BUILD_BRIEF.md.
Write `docs/reports/sprint-3.md` using the report template.
Commit as `"Sprint 3: collapsing bridges, destructible skyscrapers, chain explosions, and 3 miniature city stages"` and push `origin sprint-3`. Do not merge to `main`.
```

### Verify Block — Sprint 3
```
You are the independent VERIFIER for Sprint 3 of games-trains-crashing. You did not build this.
Read AGENTS.md, BUILD_BRIEF.md, the Sprint 3 block in trains_crashing_master_plan.md, and docs/reports/sprint-3.md. Inspect `git log main..sprint-3 --stat` and `git diff main..sprint-3`.

1. Run `npm test`, `npm run build`, and `python tools/art/gltf_gates.py` yourself. Report exact outputs.
2. Audit `CollapsibleBridge.ts`, `DestructibleBuilding.ts`, `ExplosionAndCargoSystem.ts`, and all 3 stage files (`CanyonBridgeStage.ts`, `DowntownCrossingStage.ts`, `DominoViaductStage.ts`):
   - Do collapsed bridge spans actually invalidate supported track segments so trains derail off broken bridges?
   - Do intact skyscrapers stay stable at `t = 0` before impact (no premature self-collapse) and fracture cleanly on impact?
   - Does `ExplosionAndCargoSystem.ts` respect the rigid-body pooling ceiling (`<= 600` active dynamic bodies) and switch cargo bursts between realistic freight and Cartoon Chaos bowling pins/watermelons?
   - Are all 3 stages distinct, rich miniature-city layouts with working hotspots and switches?
3. Verify `StageManager.ts` 25-cycle reset test genuinely checks Three.js + Rapier body/joint/mesh disposal. Does `docs/reports/sprint-3.md` match the code?

Verdict: `VERDICT: PASS`, or `VERDICT: FAIL` with numbered must-fix items.
Do not fix anything yourself.
```

---

## Sprint 4 — Crash VFX, Dynamic WebAudio Synth & Cinematic Cameras

### Builder Block — Sprint 4
```
You are the BUILDER for Sprint 4 of games-trains-crashing.
Read first: AGENTS.md, HOW_I_WORK.md, BUILD_BRIEF.md, docs/research/2026-12-11-art-pipeline-threejs-adaptation.md, trains_crashing_master_plan.md (Sprint 4 section), and docs/reports/sprint-3.md.

Goal: Create branch `sprint-4` from `main` and implement the pooled GPU/instanced Crash VFX system (HDR sparks, locomotive exhaust, collapse dust plumes, Rocket Overdrive flame jets, tank-car fireballs + shockwaves, glass shards, river splashes), the procedural WebAudio sound engine (Heavy Iron vs Cartoon Chaos + interactive Train Horn!), and cinematic camera & Slow-Mo Bullet Time systems.

RECON:
- Review `RenderRig.ts` (HDR bloom threshold `1.0`), `ArticulatedTrain.ts`, `DestructibleBuilding.ts`, `ExplosionAndCargoSystem.ts`, and `DioramaCamera.ts`.
- Confirm particle ring-buffer ceiling (`<= 2,000` instanced particles, zero per-frame allocations) and WebAudio user-gesture unlock safety.

BUILD:
1. Create branch `sprint-4` (`git checkout -b sprint-4`).
2. Build `src/vfx/CrashVfxManager.ts` (fixed ring-buffer `InstancedMesh` / billboard shaders, zero GC churn):
   - **Velocity-Stretched HDR Metallic Sparks:** Triggered on derailment rail-grinding, coupler snaps, and steel-on-steel collisions (`emissiveIntensity > 2.5` so `UnrealBloomPass` makes sparks glow crisp orange-white!).
   - **Locomotive Exhaust & Rocket Overdrive Plumes:** Diesel heat/soot wisps or white steam puffs emitted from `socket_exhaust` scaled to speed/chuff, plus roaring blue-orange HDR rocket thruster cones at Throttle 4!
   - **Fireball, Shockwave Ring & Scorch Marks:** Expanding volumetric-shaded fireball puffs (warm HDR core + dark smoke rim so bloom never whites out, per `art-pipeline` glow rules) + expanding refractive/additive shockwave ring on tanker/barrel explosions.
   - **Building Collapse Dust, Glass Shards & Canyon Water Splashes:** Billowing concrete dust clouds when buildings/piers fracture, glittering tumbling glass-shard billboards on skyscraper hits, and white water-spray plumes when trains/bridge trusses hit the canyon river!
   - **Cartoon Chaos Pop Stars:** Bright comic impact rings / confetti-star bursts layered onto big bounces when `physicsMode === 'cartoon_chaos'`.
3. Build `src/audio/SoundEngine.ts` (pure WebAudio API procedural synthesizer—zero external audio files, clean mute toggle, automatic `AudioContext.resume()` on first pointer/key interaction, rate-limited voice polyphony so massive chain reactions sound thunderous without clipping):
   - **Train Horn (`triggerHorn()`):** Deep, resonant multi-oscillator North American chorded air horn (or classic steam whistle for `steam_northern`) in `heavy_iron`, switching to a hilarious pitch-wobbling squeeze/slide-honk in `cartoon_chaos`!
   - **Rolling & Propulsion Loop:** Speed-synced rail joint *clack-clack*, diesel rumble / steam chuff, and rocket roar.
   - **Impact & Destruction Voices:**
     - `heavy_iron`: Heavy metallic crunch, high-pitched flange derailment screech, low-frequency concrete bridge/building collapse rumble, crisp glass shatter, sub-bass explosion boom.
     - `cartoon_chaos`: Pitch-bent rubber *boing* bounces, bowling-pin strike clatter, spring slinky *twang*, slide-whistle airborne launch, exaggerated comic boom.
4. Upgrade `src/renderer/CameraDirector.ts` & Time Control:
   - **3 Camera Modes:**
     1. `helicopter_orbit`: Clamped tabletop diorama orbit camera with smooth preset framing per stage.
     2. `nose_cam`: First-person cab/cowcatcher camera mounted forward of the lead locomotive's `socket_headlight` (survives derailments with stabilised horizon roll clamping so it's thrilling, not nauseating!).
     3. `action_cam`: Dynamic crash-follow camera that smoothly tracks the lead train and automatically swings/zooms toward high-energy bridge collapses, explosions, and multi-train pileups, with decaying trauma screen-shake on big impacts.
   - **Slow-Mo Bullet Time (`timeScale`):** Manual `0.25x` Bullet-Time toggle + brief optional impact slow-mo pulse on catastrophic tanker explosions, scaling physics step pacing, VFX playback, and audio pitch smoothly!
5. Add Vitest tests (`tests/vfx-audio-camera.test.ts`) verifying ring-buffer bounds under 5,000 simulated emission calls, camera mode switching & diorama clamp invariants across all 3 modes, Bullet-Time `timeScale` stepping, and headless-safe `SoundEngine` fallback when `AudioContext` is unavailable.

VERIFY:
- Run `npm test` and `npm run build` (both pass cleanly).

DIVERGENCE:
- Compare against `BUILD_BRIEF.md`; list every deviation or write "None".

Follow the autonomy clause in BUILD_BRIEF.md.
Write `docs/reports/sprint-4.md` using the report template.
Commit as `"Sprint 4: HDR crash VFX, procedural WebAudio synth with train horn, cameras, and bullet-time"` and push `origin sprint-4`. Do not merge to `main`.
```

### Verify Block — Sprint 4
```
You are the independent VERIFIER for Sprint 4 of games-trains-crashing. You did not build this.
Read AGENTS.md, BUILD_BRIEF.md, the Sprint 4 block in trains_crashing_master_plan.md, and docs/reports/sprint-4.md. Inspect `git log main..sprint-4 --stat` and `git diff main..sprint-4`.

1. Run `npm test` and `npm run build` yourself. Report exact results.
2. Audit `CrashVfxManager.ts`, `SoundEngine.ts`, and `CameraDirector.ts`:
   - Are particle buffers strictly bounded (`<= 2,000` instances) and properly cleared on `resetStage()`?
   - Does `SoundEngine.ts` implement distinct `heavy_iron` vs `cartoon_chaos` sound banks, speed-synced train chug/rail clack, `triggerHorn()`, mute safety, and polyphony limiting / master compressor to prevent audio clipping?
   - Do all 3 camera modes (`helicopter_orbit`, `nose_cam`, `action_cam`) obey Invariant #5 (never clip below ground or outside bounds) and survive train resets cleanly?
3. Does `docs/reports/sprint-4.md` truthfully match the actual code?

Verdict: `VERDICT: PASS`, or `VERDICT: FAIL` with numbered must-fix items.
Do not fix anything yourself.
```

---

## Sprint 5 — Kid-Friendly Zero-Reading UI, Interactive Hotspots & Final Ship Polish

### Builder Block — Sprint 5
```
You are the BUILDER for Sprint 5 of games-trains-crashing.
Read first: AGENTS.md, HOW_I_WORK.md, BUILD_BRIEF.md, trains_crashing_master_plan.md (Sprint 5 section), and docs/reports/sprint-4.md.

Goal: Create branch `sprint-5` from `main` and build the complete kid-friendly zero-reading tactile HUD (`>= 56 px` illustrated buttons), in-world clickable 3D track switches & obstacle hotspot pads, Chaos Destruction Star Meter, keyboard shortcuts, README documentation, and end-to-end polish across all 3 stages and both physics modes.

RECON:
- Review `StageManager.ts`, `CameraDirector.ts`, `SoundEngine.ts`, `CrashVfxManager.ts`, and `BUILD_BRIEF.md` Invariant #3 (Reset), Invariant #4 (Live Physics Switch), and Invariant #6 (Zero-Reading Usability).

BUILD:
1. Create branch `sprint-5` (`git checkout -b sprint-5`).
2. Build `src/ui/KidHud.ts` + crisp custom inline SVG illustrations (`src/ui/icons.ts`) + tactile CSS styling (`src/ui/hud.css` — chunky toy-cockpit bevelled cards, `>= 56 px` hit targets, playful press bounce animations, zero tiny text walls, clean responsive layout that leaves 80%+ of the viewport open for the 3D miniature city):
   - **Top Bar:**
     - **3 Stage Picture Cards:** Canyon Steel Bridge, Downtown Skyscrapers, Domino Viaduct Valley (active glow + instant switch).
     - **Crash Chaos Meter:** Animated destruction score + **1 to 5 Golden Crash Stars** that pop & chime as bridges collapse, buildings topple, and cars derail!
     - **Utility Toggles:** Tilt-Shift Miniature Lens toggle, Audio Mute toggle.
   - **Left / Bottom Tactile Control Deck:**
     - **4 Train Consist Picture Buttons:** Heavy Diesel Freight, High-Speed Bullet Train, Explosive Tanker Train, Steam Express.
     - **Notched 4-Step Throttle Lever:** `1` Cruise -> `2` Fast -> `3` Full Speed -> `4` **Rocket Overdrive** (flame icon!).
     - **Big Tactile HORN Button:** Press/hold anytime to blast the air horn / steam whistle / cartoon honk (with puff animation!).
     - **Big Physics Mode Switch:** **Heavy Iron** (steel anvil icon) vs **Cartoon Chaos** (bouncy spring/boing icon)—flippable pre-launch or mid-crash!
     - **Primary Action Cluster:** Oversized **LAUNCH / GO!** button (green/red illuminated railway plunger), **Slow-Mo Bullet Time** (turtle/lightning clock icon), **Camera Mode Switcher** (Helicopter / Nose Cam / Action Cam icons), and **1-Click INSTANT RESET** (restores exact stage + player obstacle setup!).
3. Build `src/ui/WorldHotspots.ts`:
   - Renders pulsing, kid-friendly 3D floating badge pins / glowing track pads over every `TrackSwitch` and `HotspotSlot` in the active stage.
   - Raycasts pointer clicks/taps in the 3D canvas (distinguishing short tap from camera orbit drag!):
     - Tapping a **Track Switch** flips the switch rails (`0 <-> 1`) with a satisfying clank SFX and green/amber arrow indicator!
     - Tapping an **Obstacle Hotspot Pad** cycles or opens a radial 1-click icon bubble (`Launch Ramp`, `Domino Tower`, `Explosive Barrels`, `Giant Bowling Pins`, `Oncoming Train`, `Clear`) and spawns the 3D prop onto the pad immediately with a pop animation!
4. Add intuitive keyboard shortcuts (`Space` = Launch / Pause-SlowMo, `H` = Horn, `R` = Instant Reset, `P` = Toggle Heavy Iron / Cartoon Chaos, `C` = Cycle Camera, `1-4` = Throttle) alongside full touch/mouse support.
5. Expose clean read-only `window.__TRAIN_GAME__` diagnostic API (`getState()`, `launch()`, `reset()`, `setStage()`, `setConsist()`, `setPhysicsMode()`, `setThrottle()`, `cycleHotspot()`, `toggleSwitch()`, `triggerHorn()`) for deterministic automated browser verification.
6. Write a polished root `README.md` (overview, Heavy Iron vs Cartoon Chaos features, controls for kids & parents, local dev commands, Blender 5.2 asset build commands, GitHub Pages deployment).
7. Add Vitest UI & full-loop integration tests (`tests/game-controller.test.ts`) exercising stage switching, consist switching, hotspot obstacle cycling, switch toggling, launch -> crash chaos scoring -> star awards -> 25x reset stability.

VERIFY:
- Run `npm test` (all unit + physics + stage + UI integration tests pass).
- Run `npm run build` (zero TypeScript errors, clean production `dist/`).
- Run `python tools/art/gltf_gates.py` (all shipped 3D assets pass).

DIVERGENCE:
- Compare against `BUILD_BRIEF.md`; list every deviation or write "None".

Follow the autonomy clause in BUILD_BRIEF.md.
Write `docs/reports/sprint-5.md` using the report template.
Commit as `"Sprint 5: kid-friendly zero-reading HUD, interactive 3D hotspots, chaos stars, and ship polish"` and push `origin sprint-5`. Do not merge to `main`.
```

### Verify Block — Sprint 5
```
You are the independent VERIFIER for Sprint 5 of games-trains-crashing. You did not build this.
Read AGENTS.md, BUILD_BRIEF.md, the Sprint 5 block in trains_crashing_master_plan.md, and docs/reports/sprint-5.md. Inspect `git log main..sprint-5 --stat` and `git diff main..sprint-5`.

1. Run `npm test`, `npm run build`, and `python tools/art/gltf_gates.py` yourself. Report exact outputs.
2. Audit `KidHud.ts`, `WorldHotspots.ts`, `README.md`, and every invariant in `BUILD_BRIEF.md` Section 4:
   - Are all primary controls operable via `>= 56 px` illustrated icon buttons without requiring reading?
   - Does Instant Reset preserve the player's chosen stage, train consist, throttle, physics mode, switch states, and placed hotspot obstacles while cleanly resetting all broken bridges, buildings, and trains?
   - Can `heavy_iron` <-> `cartoon_chaos` be toggled both before launch and mid-crash?
   - Are zero external CDN/font/network calls present in `index.html`, `src/`, or `dist/`?
3. Scan git history / working tree to confirm zero secrets, `.blend1` files, or raw render dumps are tracked. Does `docs/reports/sprint-5.md` match the actual code?

Verdict: `VERDICT: PASS`, or `VERDICT: FAIL` with numbered must-fix items.
Do not fix anything yourself.
```

---

## Shared Fix Block (Paste Back to Builder if Verification Fails)

```
Sprint N failed verification. Must-fix items:
<paste the verifier's numbered list>

Checkout branch `sprint-N`. Fix ONLY these items. Re-run all Sprint N verification checks (`npm test`, `npm run build`, `python tools/art/gltf_gates.py`), append a dated `## Fix round` section to `docs/reports/sprint-N.md`, commit as `"Sprint N fix: <summary>"`, and push `origin sprint-N`. Do not merge to `main`.
```
