# Sprint 2 — 3D Spline Tracks, Articulated Train Physics & Dual Physics Modes

## What shipped
- **3D Spline Track Network & Switch Routing (`src/tracks/TrackSplineGraph.ts`, `src/tracks/Sprint2TestTrack.ts`):**
  - Implemented `TrackSplineGraph` with arc-length parameterized `CatmullRomCurve3` segments, adaptive dense arc-length lookup tables, orthonormal track frames (`local +Z = tangent`, `+Y = up`, `+X = left`), elevation slope (`slopeAngleRad`), smoothly tapered superelevation banking (`bankAngleRad`), pure lateral bogie-scale curvature sampling, facing-point `TrackSwitch` routing (`activeBranchIndex: 0 | 1`), structural collapse invalidation (`markStructureCollapsed`, `restoreStructure`, `isSegmentCollapsed`), and `ramp_exit` / `dead_end` termination detection.
  - Added `createSprint2TestTrackDefinition()` defining the playable test oval (`42 m` banked curves at `y = 0.76 m`), facing-point jump-ramp crossover (`sw_crossover` -> `seg_crossover_ramp` climbing to `y = 6.8 m` with `isRampExit: true`), dead-end buffer-stop siding (`sw_siding`), and collapsible bridge curve (`supportingStructureId: 'test_bridge_span'`).
- **3D Track Mesh Builder (`src/tracks/TrackMeshBuilder.ts`):**
  - Implemented `buildTrackMeshes(graph, options)` generating swept `metalness = 1.0` gleaming dual steel Vignoles I-rails at `1.435 m` standard gauge (`DIORAMA_BOUNDS.standardTrackGaugeM`), `InstancedMesh` timber sleepers (`0.60 m` spacing) and steel tie plates, swept trapezoidal gravel ballast roadbed on ground segments, animated diverging switch blades + green/red HDR switch lanterns (`syncWithGraph`), dead-end steel/timber buffer stops with collider placement metadata, and optional progressive `.webp` PBR texture attachment (`steel_brushed`, `timber_sleeper`, `gravel_ballast`).
- **Train Consists & Articulated Hybrid Physics (`src/trains/TrainConsists.ts`, `src/trains/ArticulatedTrain.ts`, `src/physics/PhysicsWorld.ts`):**
  - Defined all 4 V1 consists (`heavy_freight`, `bullet_express`, `tanker_boom`, `steam_northern`) using the Sprint 1 glTF catalog assets (`loco_diesel_heavy`, `loco_bullet_hsr`, `loco_steam_express`, `car_steam_tender`, `car_bullet_coach`, `car_boxcar_freight`, `car_tanker_fuel`, `car_flatbed_containers`, `car_hopper_coal`) and 4 throttle tiers up to Throttle 4 Rocket Overdrive.
  - Implemented `ArticulatedTrain` spawning cars with exact `socket_coupler_front` / `socket_coupler_rear` spacing, rotating `bogie_front` / `bogie_rear` yaw to local track tangent, and spinning `wheelset_*` parts proportional to `velocity / wheelRadius` (including per-wheelset radii for the 4-8-4 steam drivers vs pilot/trailing trucks).
  - Implemented the hybrid spline-guided `on_rail` -> full 6-DOF `derailed` Rapier rigid-body solver with CoM-accurate velocity/angular steering, `setCcdEnabled(true)`, and all 4 derailment triggers: (a) external collision impulse (`collision_impulse`), (b) curve overspeed centrifugal lateral G threshold (`curve_overspeed`), (c) collapsed support structure (`collapsed_structure`), and (d) ramp / dead-end exits (`ramp_exit` / `dead_end`), plus `coupler_drag` propagation.
  - Implemented dual-mode coupler physics: `heavy_iron` upgrades from slack on-rail tether to stiff `spherical` joints on derailment and snaps (`coupler.broken = true`) under jackknife angles (`>= 0.48 rad`) or separation (`>= 2.1 m`), while `cartoon_chaos` switches to unbreakable `elastic_slinky` spring joints stretching up to `4×` rest length (`maxStretchM`) with amplified upward pop and spin impulses.
  - Added `PhysicsStepListener` (`addStepListener`, `removeStepListener`, `onPhysicsModeChanged`) to `PhysicsWorld.ts` so `ArticulatedTrain` steps in lockstep with every fixed `1/60 s` tick and updates active coupler joints live when `setPhysicsMode()` toggles mid-crash.
- **Playable Sprint 2 Sandbox Scene (`src/main.ts`):**
  - Replaced the Sprint 0/1 calibration showcase with the playable Sprint 2 oval + jump-ramp crossover + buffer siding + collapsible bridge curve + target prop cluster + oncoming head-on train spawner, temporary dev controls, keyboard shortcuts (`Space`, `R`, `1–4`, `T`, `Y`, `P`, `C`, `O`, `B`, `L`), and `window.__GAME_DEBUG__` live state & control API.
- **Automated Verification Suites (`tests/track-graph.test.ts`, `tests/train-derailment.test.ts`):**
  - Added 11 new Vitest tests covering arc-length continuity, switch routing, collapsed structures, ramp/dead-end exits, `TrackMeshBuilder` materials/instances/switches, all 4 consists' coupler spacing, bogie yaw & wheel rotation, all 4 derailment triggers, head-on two-train collision, `heavy_iron` coupler jackknife snapping vs `cartoon_chaos` slinky springs, live mid-crash mode switching without NaNs, and full-lap oval stability.

## Deviations from the brief
- **Added `src/tracks/Sprint2TestTrack.ts`:** Extracted the Sprint 2 test oval/switch/ramp track graph definition into its own module instead of inlining coordinates inside `src/main.ts`, keeping `main.ts` concise and allowing `tests/track-graph.test.ts` and `tests/train-derailment.test.ts` to test against the exact same track layout.
- **Added `PhysicsStepListener` API in `src/physics/PhysicsWorld.ts`:** Extended `PhysicsWorld` with `addStepListener`, `removeStepListener`, and `onPhysicsModeChanged` notifications (cleared on `reset()`/`dispose()`) so `ArticulatedTrain` runs automatically on every fixed `1/60 s` sub-step and hot-swaps coupler joints live on `setPhysicsMode()`.

## Implementation decisions
- **Pure Lateral Curvature & Bogie-Span Averaging (`TrackSplineGraph.ts`):** Computed curvature from the horizontal/lateral component `|dT/ds · flatRight|` over a `±2.0 m` wheelbase window rather than 3D `||dT/ds||` so vertical ramp pitch transitions and spline knot micro-variations never false-trigger lateral centrifugal derailment.
- **Center-of-Mass Velocity Steering While `on_rail` (`ArticulatedTrain.ts`):** Steered `on_rail` dynamic bodies via `worldCom()` offset (`targetOrigin + rotate(colliderCenter, targetQuat)`) because car colliders have elevated centers (`y ≈ 2.05–2.36 m`), eliminating spurious linear velocity deltas during pitched ramps and banked curves.
- **Mass-Scaled Slinky Spring Stiffness (`ArticulatedTrain.ts`):** Scaled `PHYSICS_MODE_PRESETS.cartoon_chaos.couplerSpringStiffness` (`180`) by `0.35 * effectivePairMass` for Rapier `JointData.spring` (`~7.9 rad/s` natural frequency) because raw `180 N/m` has negligible effect on `52–215 tonne` railcars; used a slack `rope(2.8)` tether while both adjacent cars are `on_rail` so curve chord shortening does not fight spline guidance before derailment.

## What you need to do once
- None (optional manual playtest via `npm run dev` on `http://localhost:5173` using `Space` to launch, `1–4` for throttle/Rocket Overdrive, `T` for jump ramp switch, `O` for head-on oncoming train, `B` to collapse the East bridge curve, and `P` to toggle `Heavy Iron` <-> `Cartoon Chaos` mid-crash).

## What's deferred
- **Sprint 3:** Load-bearing collapsible bridge piers/spans, destructible modular skyscrapers, explosive tanker chain reactions, cargo bursts, and all 3 diorama stages (`canyon_bridge`, `downtown_crossing`, `domino_viaduct`).
- **Sprints 4–5:** Pooled HDR Crash VFX, procedural WebAudio synthesizer + train horn, Nose/Action cameras + Slow-Mo Bullet Time, and kid-friendly zero-reading HUD + 3D world hotspots.

## Verification
- **`npm test` (`vitest run`):**
  - Result: **PASS** — `5 passed (5)` test files, `28 passed (28)` tests in `763ms` (`tests/track-graph.test.ts`: 3 passed; `tests/train-derailment.test.ts`: 8 passed; `tests/config-invariants.test.ts`: 6 passed; `tests/asset-catalog.test.ts`: 4 passed; `tests/physics-world.test.ts`: 7 passed).
- **`npm run build` (`tsc --noEmit && vite build`):**
  - Result: **PASS** — zero TypeScript errors; Vite `8.4.2` built `dist/index.html` (`1.29 kB`) and `dist/assets/index-BkNS7i-0.js` (`5,102.20 kB` / `1,866.23 kB` gzip) across `37` transformed modules in `315ms`.
- **`python tools/art/gltf_gates.py`:**
  - Result: **PASS** — `29/29` runtime glTF assets passed all mechanical gates.
- **What was NOT checked and why:**
  - Interactive WebGL browser screenshot inspection of `src/main.ts` was not executed in a headless browser from this Builder turn; Three.js track mesh construction, material setup, switch animation, glTF socket/part integration, and Rapier hybrid physics were verified via automated Vitest suites and the production Vite build.

---

## Fix round — 2026-12-12

### Must-fix items addressed
1. **Smoothed `Sprint2TestTrack` curves, turnouts, and spawn placement (`src/tracks/Sprint2TestTrack.ts`, `src/main.ts`, `src/tracks/TrackMeshBuilder.ts`):**
   - Replaced the raw 17-point semicircles on `seg_east_bridge_curve` and `seg_west_curve` with `buildEasedUturnControlPoints()` (`4 m` collinear tangent lead-in/out + `12 m` smoothstep clothoid transitions + `R = 44.8669 m` circular core, `bankAngleRad = 0.45`), eliminating Catmull-Rom endpoint curvature spikes (`maxCurvature < 0.024 m^-1`) and enabling continuous oval laps at Throttles 1–2 in `heavy_iron` across all 4 consists.
   - Replaced `seg_crossover_ramp` and `seg_dead_end_siding` with `buildSmoothTurnoutControlPoints()` (`0.5 m` straight entry + sinusoidal curvature profile `peakKappa = 0.0033 m^-1` / `bankAngleRad = 0.18` with smooth C1 sag elevation `u^2 * (1.5 - 0.5 * u)` climbing to `y = 6.8 m` on `seg_crossover_ramp`, and `peakKappa = ±0.0065 m^-1` smooth S-turn on `seg_dead_end_siding`), eliminating the `0.0705 m^-1` and `0.0479 m^-1` spikes so all 4 consists at Throttles 1–4 launch off `n_ramp_tip` (`ramp_exit` at `y >= 6.8 m`) and Throttle 2 trains reach the `seg_dead_end_siding` buffer stop (`dead_end`) without premature `curve_overspeed` or floor scraping.
   - Adjusted `TrackMeshBuilder.ts` switch blade sample lookahead from `4.0 m` to `10.0 m` so gentle high-speed turnouts display visible switch blade divergence.
   - Updated `src/main.ts` to lengthen `seg_north_entry` (`62 m` straight) and spawn `primaryTrain` near the east end (`lengthM - 4`) so trailing cars do not sit on `seg_west_curve` at Throttle 4, and moved ramp landing-zone target props clear of `seg_east_bridge_curve`.
2. **Clamped spawn `s` & valid `oncomingTrain` placement (`src/trains/ArticulatedTrain.ts`, `src/main.ts`):**
   - Updated `ArticulatedTrain` constructor to initialize the spawn cursor via `sampleSegment(options.startSegmentId, options.startS)` and clamp stored `car.segmentId` / `car.s` to `sample.segmentId` / `sample.s` (including `backRes.sample.s` for trailing cars).
   - Updated `spawnOncomingTrain()` in `src/main.ts` to spawn `oncomingTrain` at `Math.max(0, (northMainSeg?.lengthM ?? 46) - 2)` strictly within `seg_north_main` bounds.
3. **`TrackMeshBuilder` GPU disposal & async texture callback guard (`src/tracks/TrackMeshBuilder.ts`):**
   - Added a `disposed` guard flag in `buildTrackMeshes()`; `dispose()` now sets `disposed = true` (idempotent) and calls `.dispose()` on `sleepersMesh` and `tiePlatesMesh`, while all three `texLoader.load` callbacks (`_albedo`, `_normal`, `_orm`) immediately dispose late textures and return without mutating materials or `textures` if `disposed` is true.
4. **Expanded integration test coverage (`tests/train-derailment.test.ts`, `tests/track-graph.test.ts`):**
   - Added Vitest coverage in `tests/train-derailment.test.ts` for: continuous `heavy_iron` oval laps across all 4 consists at Throttles 1–2, `sw_crossover = 1` across all 4 consists and Throttles 1–4 (`ramp_exit` at `y >= 6.8 m` without `curve_overspeed`), `sw_siding = 1` at Throttle 2 (`dead_end` at buffer stop), and clamped `startS` + `direction: -1` oncoming spawn on `seg_north_main` without velocity spikes.
   - Added Vitest coverage in `tests/track-graph.test.ts` verifying `InstancedMesh.dispose()` calls, curvature ceilings across `Sprint2TestTrack` curves/turnouts, and late async `TextureLoader` callback disposal after `dispose()`.

### Fix round verification
- **`npm test` (`vitest run`):** **PASS** — `5 passed (5)` test files, `32 passed (32)` tests in `1.62s` (`tests/track-graph.test.ts`: 4; `tests/asset-catalog.test.ts`: 4; `tests/config-invariants.test.ts`: 6; `tests/physics-world.test.ts`: 7; `tests/train-derailment.test.ts`: 11).
- **`npm run build` (`tsc --noEmit && vite build`):** **PASS** — zero TypeScript errors; Vite `8.4.2` built `dist/index.html` (`1.29 kB`) and `dist/assets/index-B6A1D3pr.js` (`5,104.58 kB` / `1,867.04 kB` gzip) across `37` transformed modules in `404ms`.
- **`python tools/art/gltf_gates.py`:** **PASS** — `29/29` runtime glTF assets passed all mechanical gates.
