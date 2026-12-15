# Sprint 3 — Collapsing Bridges, Destructible Buildings & 3 Diorama Stages

## What shipped
- **Load-Bearing Collapsing Bridges & Domino Piers (`src/destruction/CollapsibleBridge.ts`):**
  - Implemented `CollapsibleBridgeSystem` supporting chunked concrete piers (`bridge_pier_chunk_base`, `bridge_pier_chunk_mid`, `bridge_pier_chunk_cap` joined by Rapier `fixed` structural joints), tall domino monolith piers (`bridge_pier_tall` with `1.25` base friction and upper-third topple impulse transfer), and collapsible bridge spans (`bridge_truss_span` with compound through-truss colliders, `bridge_girder_deck`, and `bridge_arch_segment`).
  - Intact piers and spans start locked and sleeping (`gravityScale = 0`, `lockTranslations`, `lockRotations`, `sleep()`) at `t = 0` for idle stability; impact above threshold or blast impulses sever joints, unlock 6-DOF gravity physics, collapse supported spans, and call `trackGraph.markStructureCollapsed(structureId)` so crossing trains immediately derail (`collapsed_structure`).
- **Modular Destructible Skyscrapers & Commercial Towers (`src/destruction/DestructibleBuilding.ts`):**
  - Implemented `DestructibleBuildingSystem` assembling multi-story `glass_tower` (`bldg_glass_column`, `bldg_glass_floor_slab`, `bldg_curtain_panel`, `bldg_roof_mechanical`) and `brick_tower` (`bldg_brick_tier`) structures that remain asleep/locked at `t = 0` and progressively wake, shatter adjacent facade curtain walls, and pancake/topple upper stories when columns/tiers fracture or lose support, with lively bounce (`0.88` debris restitution) and angular wobble in `Cartoon Chaos`.
- **Explosive Chain Reactions & Mode-Aware Cargo Bursts (`src/destruction/ExplosionAndCargoSystem.ts`, `src/destruction/DestructionTypes.ts`, `src/assets/AssetLoader.ts`):**
  - Implemented radial blast impulses (`blastRadiusM`, `peakImpulse`) on `car_tanker_fuel` and `prop_fuel_barrel_cluster` impacts with deterministic `80–150 ms` staggered chain detonations across neighboring explosives, blasting nearby bridges, piers, buildings, and trains.
  - Implemented flatbed container detachment (`car_flatbed_containers` -> independent `prop_shipping_container` rigid body) and mode-aware freight cargo bursts (`realistic_freight` crates/coal in `heavy_iron` vs `funny_props` giant bouncing `prop_bowling_pin_giant` and `prop_watermelon_giant` in `cartoon_chaos`), strictly enforcing `maxCargoPoolSize` (`64`) and `<= 600` active dynamic rigid bodies (`MAX_ACTIVE_DYNAMIC_BODIES`).
  - Added synchronous `AssetLoader.instantiateCached(id)` and `STRUCTURE_CATALOG_SPECS` mirroring `public/assets/catalog.json` collider/mass/explosive data for headless Vitest + browser parity.
- **Smooth Track Curve Builders & All 3 Miniature City Diorama Stages (`src/tracks/TrackCurveBuilders.ts`, `src/stages/StageTypes.ts`, `src/stages/CanyonBridgeStage.ts`, `src/stages/DowntownCrossingStage.ts`, `src/stages/DominoViaductStage.ts`, `src/stages/StageManager.ts`):**
  - **`canyon_bridge` (`CanyonBridgeStage.ts`):** Rocky canyon mesas rising to `y = 14.24 m` flanking a central `y = 0` river gorge (`x in [-36, +36]`), high `y = 15.0 m` 3-span steel through-truss bridge on 2 tall chunked concrete piers (`x = ±12`), lower `y = 0.76 m` riverside freight track passing between the tall piers with switchable pier-ram spur (`sw_canyon_lower_pier`), upper cliff jump-ramp switch (`sw_canyon_upper_ramp`), tunnel portals, pines, and 3 `HotspotSlot`s.
  - **`downtown_crossing` (`DowntownCrossingStage.ts`):** Elevated `bridge_girder_deck` descent into a central `90°` diamond rail crossing, 5 destructible glass & brick skyscrapers (`sky_glass_hero`, `sky_brick_east`, `sky_glass_north`, `sky_brick_plaza`, `sky_glass_plaza`), shipping container yard, demolition spur switch (`sw_downtown_city`), and 3 `HotspotSlot`s.
  - **`domino_viaduct` (`DominoViaductStage.ts`):** Sweeping 4-span elevated concrete arch viaduct (`bridge_arch_segment`, `y = 11.92 m`) descending smoothly to valley floor (`y = 0.76 m`), 7 tall concrete domino piers spaced at `0.62 × 14.0 m = 8.68 m` leading directly into a 4-cluster industrial fuel depot and twin-tower terminal (`twin_tower_north`, `twin_tower_south`), lower domino-ram switch (`sw_domino_cascade`), upper viaduct jump ramp (`sw_domino_upper_ramp`), and 3 `HotspotSlot`s.
  - **`StageManager.ts` & `src/main.ts`:** Manages stage loading, switch states, all 5 `HotspotObstacleKind` placements (`launch_ramp`, `domino_tower`, `fuel_barrels`, `bowling_pins`, `oncoming_train`), live destruction event scoring (`score`, `collapsedBridges`, `fracturedPiers`, `fracturedBuildings`, `explosions`, `cargoBursts`), 100% leak-free `resetStage()`, and dev HUD / keyboard / `window.__GAME_DEBUG__` hooks.
- **Automated Verification (`tests/destruction-and-stages.test.ts`):**
  - Initial Sprint 3 commit added 7 Vitest integration tests covering `< 0.005 m` junction continuity & `>= 3.0 m` track clearance across all 3 stages, 200-tick Throttle 2 cruising + Throttle 4 `curve_overspeed`, pier-impact span collapse & crossing derailment, `>= 4` sequential domino pier cascade in headless Rapier, `t = 0` skyscraper sleep stability + impact fracture + live `Cartoon Chaos` toggle, `80–150 ms` staggered barrel/tanker chain detonations & dual-mode cargo bursts, 180-tick NaN-free runs across all 3 stages, all 5 hotspot kinds, and a 25-cycle `resetStage()` leak check (`<= 600` body ceiling). *(Note: full 750-tick T1–T2 cruising, `spanC` gravity drop, `sw_domino_cascade` T1–T3, `sw_canyon_upper_ramp` clearance/launch, and `launch_ramp`/`oncoming_train` hotspot assertions were expanded and fixed in the 2026-12-15 fix round below.)*

## Deviations from the brief
- **Added `AssetLoader.instantiateCached(id)` (`src/assets/AssetLoader.ts`):** Added a synchronous clone helper for already-preloaded glTF prototypes so `ExplosionAndCargoSystem` can spawn cached cargo props immediately inside fixed-step physics ticks without `await`.
- **Added `src/tracks/TrackCurveBuilders.ts` & `src/destruction/DestructionTypes.ts`:** Extracted generalized clothoid-eased turn/straight builders, junction continuity verifier, and synchronous catalog collider/mass lookup table (`STRUCTURE_CATALOG_SPECS`) so headless Vitest suites and runtime stages share exact geometry without `fetch()`.
- **Grouped 3 `bldg_curtain_panel` visuals per facade body in `DestructibleBuilding.ts`:** Combined 3 visual curtain-wall panels onto 1 rigid body per tower side per story so 5 multi-story skyscrapers achieve full architectural enclosure while staying well below the `<= 600` dynamic rigid-body ceiling.

## Implementation decisions
- **Canyon Mesa Framing at `y >= 0` (`CanyonBridgeStage.ts`):** Because `DioramaPlinth` and `PhysicsWorld` place the solid tabletop floor at `y = 0`, the canyon gorge river bed sits at `y = 0.08 m` with the lower track at `y = 0.76 m`, while sculpted canyon mesas rise to `y = 14.24 m` carrying the upper `y = 15.0 m` 3-span steel truss bridge on `13.8 m` tall chunked piers.
- **Compound Through-Truss & Lowered Deck Colliders (`CollapsibleBridge.ts`):** Initial commit built `bridge_truss_span` with 4 compound colliders (including an overhead portal) and `bridge_girder_deck` / `bridge_arch_segment` deck colliders; in the 2026-12-15 fix round, the overhead portal collider was removed (so `launch_ramp` jumps clear the open truss top), span end half-lengths were given `0.35 m` expansion clearance (`11.65 m`), and girder/arch collider tops were lowered (`0.9 m` / `5.4 m` half-heights) to prevent curve snagging.
- **Locked/Sleeping Intact Structures (`CollapsibleBridge.ts`, `DestructibleBuilding.ts`):** Intact piers, spans, and building chunks start with `gravityScale = 0`, `lockTranslations()`, `lockRotations()`, and `sleep()`, unlocking into full 6-DOF dynamic bodies on impact/blast/support-loss to prevent `t = 0` sag or jitter.

## What you need to do once
- None (optional interactive playtest via `npm run dev` on `http://localhost:5173`; press `G` to cycle stages, `Space` to launch, `1–4` for throttle, `T`/`Y` for switches, `X` to cycle hotspot obstacle, `P` for `Heavy Iron` <-> `Cartoon Chaos`, `O` for oncoming train, `B` to collapse a span, and `R` to reset).

## What's deferred
- **Sprint 4:** Pooled GPU/instanced HDR Crash VFX (`CrashVfxManager.ts`), procedural WebAudio synthesizer + train horn (`SoundEngine.ts`), and Nose/Action cameras + Slow-Mo Bullet Time (`CameraDirector.ts`).
- **Sprint 5:** Kid-friendly zero-reading tactile HUD (`KidHud.ts`), clickable 3D world switch & hotspot pads (`WorldHotspots.ts`), Chaos Star Meter, and final README / E2E polish.

## Verification
- **`npm test` (`vitest run`):**
  - Result: **PASS** — `6 passed (6)` test files, `39 passed (39)` tests in `3.04s` (`tests/track-graph.test.ts`: 4; `tests/config-invariants.test.ts`: 6; `tests/asset-catalog.test.ts`: 4; `tests/physics-world.test.ts`: 7; `tests/train-derailment.test.ts`: 11; `tests/destruction-and-stages.test.ts`: 7).
- **`npm run build` (`tsc --noEmit && vite build`):**
  - Result: **PASS** — zero TypeScript errors; Vite `8.4.2` built `dist/index.html` (`1.29 kB`) and `dist/assets/index-D00nqh1W.js` (`5,167.40 kB` / `1,881.94 kB` gzip) across `45` transformed modules in `410ms`.
- **`python tools/art/gltf_gates.py`:**
  - Result: **PASS** — `29/29` runtime glTF assets passed all mechanical gates.
- **What was NOT checked and why:**
  - Live headless browser WebGL screenshot inspection of `src/main.ts` was not run in this Builder turn; all 3 stage geometries, track clearances, bridge collapses, domino cascades, building fractures, chain explosions, cargo bursts, and 25-cycle `resetStage()` disposal were verified via automated Vitest Rapier/Three.js integration tests and the clean production Vite build.

---

## Fix round — 2026-12-15

### What was fixed
1. **Narrow-phase contact filtering (`src/destruction/DestructionTypes.ts`, `src/destruction/CollapsibleBridge.ts`, `src/destruction/DestructibleBuilding.ts`, `src/destruction/ExplosionAndCargoSystem.ts`, `src/trains/ArticulatedTrain.ts`):**
   - Added `hasActiveContact(rawWorld, colA, colB)` checking `manifold.numSolverContacts() > 0` or `manifold.contactDist(k) <= 0.02` inside `rawWorld.contactPairsWith(...)` callbacks. Previously, Rapier broad-phase AABB/CCD overlap pairs with zero contact points triggered phantom span collapses (`downtown_elevated_span` on `downtown_crossing` at T1) and phantom external train collisions.
2. **Clothoid-tracked banking & spline endpoint stub guard (`src/tracks/TrackSplineGraph.ts`, `src/tracks/TrackCurveBuilders.ts`):**
   - Updated `evaluateSegmentBankAngle` so curved segments (`maxCurvature > 1e-3`) track `curvature / maxCurvature`, returning banking cleanly to `0 rad` on straight lead/exit transitions before bridges and switches.
   - Guarded `buildEasedTurnControlPoints` and `buildSmoothTurnoutControlPoints` against sub-`0.45 * sampleStepM` terminal sample stubs so `CatmullRomCurve3` never flips end tangents when snapping final node endpoints; added `elevationProfile: 'sag_cubic'` for upward cliff jump ramps.
3. **Bridge span expansion clearance, gravity drop, and `launch_ramp` headroom (`src/destruction/CollapsibleBridge.ts`):**
   - Adjusted `bridge_girder_deck` (`halfHeight = 0.9`) and `bridge_arch_segment` (`halfHeight = 5.4`) collider heights, set `bridge_truss_span` half-length to `11.65 m` (providing `0.70 m` expansion gap between adjacent spans so `canyon_span_c` no longer wedges on intact `canyon_span_w` / `pier_canyon_w` and drops cleanly below `initialSpanY - 2.0`), removed the overhead portal collider from `bridge_truss_span` so `launch_ramp` jumps inside `canyon_span_c` climb freely above `16.5 m`, added mild-contact filtering between adjacent intact spans, and increased `monolith_domino` topple impulse slightly (`4.6 * mass`) for crisp sequential pier cascade.
4. **Prop launch ramp orientation & oncoming spawn overrides (`src/core/types.ts`, `src/stages/StageManager.ts`):**
   - Corrected `prop_launch_ramp` collider tilt sign to `+0.238 rad` around `+X` (matching `socket_entry` `+Z` low `0.08 m` -> `socket_exit` `-Z` high `1.85 m`) with low friction (`0.02`).
   - Added `HotspotSlot.oncomingSpawnOverride` and aligned `rotationYRad` across all 6 track hotspots (`atan2(-fx, -fz)`) so ramps face incoming trains and `oncoming_train` hotspots produce real collisions.
5. **Canyon Bridge stage curves & clearances (`src/stages/CanyonBridgeStage.ts`):**
   - Placed `slot_canyon_river_crossing` on the exact `seg_low_gorge_center` centerline (`lowerTrackX`), updated `oncomingSpawn.s = 6` (`seg_low_south`) for reliable `pier_canyon_e` ramming, widened `seg_low_entry` to `R = 48.0 m` (`bankAngleRad = -0.48`) for clean T2–T3 cruising, widened `eastCurvePts`/`westCurvePts` (`R = 47.0 m`, `bankAngleRad = 0.52`, south viaduct aligned at `z = 49`), and re-tuned `seg_up_cliff_ramp` (`R = 47.0 m`, `totalTurnAngleRad = 1.45`, `tailStraightM = 20.0`, `bankAngleRad = 0.52`, `sag_cubic`) from `n_up_nw` (`x = -62.5`) so T1–T3 clear `canyon_span_w` by `>= 4.5 m`, avoid West Mesa scraping, and launch via `ramp_exit` with `0` bridge collapses.
6. **Downtown Crossing stage descent & T-bone timing (`src/stages/DowntownCrossingStage.ts`):**
   - Extended `seg_b_descent` to `30 m` (`x = -36` to `-6`, shifting `downtown_elevated_span` to `x = -46`) so `loco_diesel_heavy` nose pitch clears the `y = 0` tabletop floor across 750+ ticks at T1–T2, widened `seg_a_nw_curve` (`startX = -94`, `leadStraightM = 56`), and tuned `primarySpawn.s = 148` + `oncomingSpawn.s = 82` for reliable diamond T-bone collisions.
7. **Domino Viaduct stage geometry (`src/stages/DominoViaductStage.ts`):**
   - Placed viaduct at `z = -48` (`R = 60.5 m`, `eastEnd = [46, 0.76, 73]`), converted `seg_domino_ram_spur` to a smooth `90°` `R = 43.0 m` (`bankAngleRad = 0.465`) curve heading `-Z` along `dominoRowX` into the 7 domino piers (`0.62 × 14.0 m = 8.68 m` spacing), 4 fuel depot clusters, and flanking twin towers (`>= 3.0 m` track clearance), eliminating ground-floor scraping and `curve_overspeed` across T1–T3 while toppling `>= 4` piers and detonating the depot within 680/780 ticks.
8. **Expanded regression & Verifier suite (`tests/destruction-and-stages.test.ts`):**
   - Updated relative tanker crash test coordinate in `domino_viaduct` (tracking `twinNorth.config.position`), tracked peak airborne Y during the 720-tick `sw_canyon_upper_ramp` test, and added checks for all 6 `launch_ramp` hotspots across all 3 stages (`> 1.5 m` climb above rail height).

### Verification (Post-Fix Round)
- **`npm test` (`vitest run`):**
  - Result: **PASS** — `6 passed (6)` test files, `42 passed (42)` tests in `9.06s`:
    - `tests/track-graph.test.ts`: `4 passed`
    - `tests/config-invariants.test.ts`: `6 passed`
    - `tests/asset-catalog.test.ts`: `4 passed`
    - `tests/physics-world.test.ts`: `7 passed`
    - `tests/train-derailment.test.ts`: `11 passed`
    - `tests/destruction-and-stages.test.ts`: `10 passed`
- **`npm run build` (`tsc --noEmit && vite build`):**
  - Result: **PASS** — `0` TypeScript errors; Vite `8.4.2` built `dist/index.html` (`1.29 kB`) and `dist/assets/index-DqaKYN6A.js` (`5,169.09 kB` / `1,882.71 kB` gzip) across `45` modules in `347ms`.
- **`python tools/art/gltf_gates.py`:**
  - Result: **PASS** — `29/29` runtime glTF assets passed all mechanical gates (`0` errors).

---

## Fix round 2 — 2026-12-15

### What was fixed
1. **Unconditional Rapier buffer-stop parity (`src/core/types.ts`, `src/tracks/TrackMeshBuilder.ts`, `src/stages/StageManager.ts`):**
   - Added optional `openEnds?: 'start' | 'end' | 'both'` to `TrackSegment` (`src/core/types.ts`).
   - Extracted pure helper `export function computeTrackBufferStops(graph: TrackSplineGraph): BufferStopPlacement[]` in `src/tracks/TrackMeshBuilder.ts`, skipping `'end'` buffer stops when `isRampExit` or `openEnds === 'end' | 'both'` and skipping `'start'` buffer stops when `openEnds === 'start' | 'both'`, and reused it inside `buildTrackMeshes()`.
   - Updated `StageManager.resetStage()` (`src/stages/StageManager.ts`) to compute `computeTrackBufferStops(graph)` and spawn the static Rapier `bufferStop` colliders **unconditionally** outside `if (this.useVisualMeshes)`, guaranteeing 100% Rapier rigid-body, collider, and impulse-joint count parity between headless (`useVisualMeshes: false`) and live browser (`useVisualMeshes: true`) modes.
2. **Open demolition/spawn track ends (`src/stages/DominoViaductStage.ts`, `src/stages/DowntownCrossingStage.ts`, `src/stages/CanyonBridgeStage.ts`):**
   - `DominoViaductStage.ts`: marked `seg_domino_ram_spur` with `openEnds: 'end'` so buffer stops no longer block trains ramming `domino_pier_0`.
   - `DowntownCrossingStage.ts`: marked `seg_b_skyscraper_spur` with `openEnds: 'end'` (unblocking `sky_glass_hero` demolition) and `seg_a_nw_curve` with `openEnds: 'start'`.
   - `CanyonBridgeStage.ts`:
     - Added south tunnel lead-in node `n_low_tunnel_portal` (`[-88, lowY, 74]`) and `64 m` straight segment `seg_low_tunnel_lead` (`n_low_tunnel_portal -> n_low_entry`, `openEnds: 'start'`) before `seg_low_entry` (with `0.000 m` junction continuity at `n_low_entry` and `>= 134 m` lower track behind `n_low_sw`), and carved a matching tunnel bore (`z in [66, 78], y < 6.5 m`) beneath a West Mesa overhang roof collider (`[-72.25, 10.35, 72]`, `halfExtents: [35.75, 3.85, 6]`) so trains traversing `seg_low_tunnel_lead` do not collide with the solid West Mesa collider (`z in [-78, +66]`).
     - Marked `seg_low_pier_ram` and `seg_low_gorge_center` with `openEnds: 'end'`.
     - Added `oncomingSpawnOverride: { segmentId: 'seg_low_south', s: 6, direction: 1 }` on `slot_canyon_river_crossing` while keeping `slot_canyon_bridge_deck` `oncoming_train` colliding head-on on the upper bridge.
3. **Expanded parity & live-mode verification (`tests/destruction-and-stages.test.ts`):**
   - Added `computeTrackBufferStops` `openEnds` assertions across all 3 stages, `< 0.0005 m` junction continuity check at `n_low_entry`, and `>= 134 m` lower track length check behind `n_low_sw`.
   - Added `slot_canyon_river_crossing` `oncoming_train` verification, exact Rapier body/collider/joint parity assertions across all 3 stages between `useVisualMeshes: true` and `useVisualMeshes: false`, and end-to-end checks with `useVisualMeshes: true` (`domino_viaduct` `sw_domino_cascade = 1`, `downtown_crossing` `sw_downtown_city = 1` Heavy Iron skyscraper fracture, `canyon_bridge` `slot_canyon_river_crossing` `oncoming_train` on both `sw_canyon_lower_pier = 0` and `1`, lower `launch_ramp`, and `slot_canyon_bridge_deck` `oncoming_train`).

### Verification (Post-Fix Round 2)
- **`npm test` (`vitest run`):**
  - Result: **PASS** — `6 passed (6)` test files, `43 passed (43)` tests in `14.83s`:
    - `tests/track-graph.test.ts`: `4 passed`
    - `tests/asset-catalog.test.ts`: `4 passed`
    - `tests/config-invariants.test.ts`: `6 passed`
    - `tests/physics-world.test.ts`: `7 passed`
    - `tests/train-derailment.test.ts`: `11 passed`
    - `tests/destruction-and-stages.test.ts`: `11 passed`
- **`npm run build` (`tsc --noEmit && vite build`):**
  - Result: **PASS** — `0` TypeScript errors; Vite `8.4.2` built `dist/index.html` (`1.29 kB`) and `dist/assets/index-B4uWlVAC.js` (`5,169.55 kB` / `1,882.85 kB` gzip) across `45` modules in `452ms`.
- **`python tools/art/gltf_gates.py`:**
  - Result: **PASS** — `29/29` runtime glTF assets passed all mechanical gates (`0` errors).

---

## Fix round 3 — 2026-12-15

### What was fixed
1. **Tangent-continuous lower tunnel junction (`src/stages/CanyonBridgeStage.ts`):**
   - Replaced `lowerEntryPts` with the `0.000°` tangent-continuous curve (`startX: -52.1411, startZ: 76.0, startY: lowY, endY: lowY, startAngleRad: 0, totalTurnAngleRad: -Math.PI * 0.5, leadStraightM: 4, tailStraightM: 4, clothoidM: 8, nominalRadiusM: 48.0, sampleStepM: 4.5`), landing at `n_low_s` (`[lowerEntryEnd[0], lowY, lowerEntryEnd[2]]` ≈ `[3.8818, 0.76, 19.9753]`, preserving `lowerTrackX = 3.8818` and `0.0000 m` position gap) into `seg_low_south` (`-> [3.8818, 0.76, 14]`).
   - Updated `n_low_tunnel_portal` to `[-106, lowY, 76.0]`, `n_low_entry` to `[-52.1411, lowY, 76.0]`, and `seg_low_tunnel_lead` control points to `[-106, lowY, 76.0] -> [-52.1411, lowY, 76.0]` (`~53.86 m` straight east at `0.00°`, keeping `openEnds: 'start'`).
2. **Open West Mesa tunnel bore visual & concrete portal (`src/stages/CanyonBridgeStage.ts`):**
   - Shortened West Mesa (`sign === -1`) main visual `westMesa`, `westCap`, and `westLedge` boxes (`lengthZ = 147, centerZ = -4.5`) and main West Mesa collider (`halfExtents: [35.75, 7.1, 73.5], position: [-72.25, 7.1, -4.5]`) to `z ∈ [-78, +69]`, keeping `z < 69` completely clear of the `z = 76` tunnel track.
   - Added matching West Mesa tunnel overhang roof visual meshes (`westOverhangMesa`, `westOverhangCap`, `westOverhangLedge`) and collider (`halfExtents: [35.75, 3.87, 5.5], position: [-72.25, 10.37, 74.5]`, covering `y ∈ [6.5, 14.24], z ∈ [69, 80]`) plus a concrete tunnel portal frame (`lowPortalLintel` and `lowPortalPillar` meshes around `x = -30.75, z = 76`), leaving the `y < 6.5 m, z ∈ [69, 80]` tunnel bore both visually and physically open.
3. **Junction tangent, tunnel cruise, and ramp derailment regression tests (`tests/destruction-and-stages.test.ts`):**
   - Added `<= 1.0°` horizontal tangent angle delta assertions across every 1-in/1-out non-switch junction across all 3 stages.
   - Added a dedicated regression test driving a full 5-car `heavy_freight` train starting inside the West Mesa tunnel (`startSegmentId: 'seg_low_entry', startS: 20`, placing `leadCar` inside the overhang behind `x = -30.75` and rear cars `cars[2..4]` on `seg_low_tunnel_lead` before `n_low_entry`) across `n_low_entry` and `seg_low_entry` into `seg_low_gorge_center` across Throttles 1–3 with `0` derailments. *(Note: because `seg_low_tunnel_lead` is `53.86 m` long while 5-car `heavy_freight` spans `71.57 m` center-to-center, spawning `leadCar` on `seg_low_tunnel_lead` at `s = 44` or `50` clamps cars 3 and 4 onto `s = 0` (`dead_end`); starting `leadCar` at `seg_low_entry, s = 20` keeps all 5 cars inside the tunnel overhang without `s = 0` overlap while driving cars 2–4 across `n_low_entry`.)*
   - Tightened both `gorgeRampTrain` and `visualGorgeRamp` (`slot_canyon_river_crossing` `launch_ramp`, starting safely at `seg_low_entry, startS: 20` with rear cars on `seg_low_tunnel_lead` before `n_low_entry`) to assert `leadCar.derailReason === 'collision_impulse'`, proving clean `on_rail` transit past `n_low_entry` into the ramp rather than premature `'coupler_drag'`.
   - Note on `seg_domino_ram_spur` (`domino_viaduct`) at Throttle 3: in `Heavy Iron`, `heavy_freight` (`24 m/s`) negotiates `R = 43.0 m` (`bankAngleRad = 0.465 rad`) without `curve_overspeed`, while higher-top-speed consists like `bullet_express` (`33 m/s`) exceed the `0.85 g` lateral threshold at Throttle 3.

### Verification (Post-Fix Round 3)
- **`npm test` (`vitest run`):**
  - Result: **PASS** — `6 passed (6)` test files, `44 passed (44)` tests in `8.96s` (`tests/track-graph.test.ts`: `4 passed`; `tests/asset-catalog.test.ts`: `4 passed`; `tests/config-invariants.test.ts`: `6 passed`; `tests/physics-world.test.ts`: `7 passed`; `tests/train-derailment.test.ts`: `11 passed`; `tests/destruction-and-stages.test.ts`: `12 passed`).
- **`npm run build` (`tsc --noEmit && vite build`):**
  - Result: **PASS** — `0` TypeScript errors; Vite `8.4.2` built `dist/index.html` (`1.29 kB`) and `dist/assets/index-Dt-mGGi1.js` (`5,170.42 kB` / `1,883.16 kB` gzip) across `45` modules in `317ms`.
- **`python tools/art/gltf_gates.py`:**
  - Result: **PASS** — `29/29` runtime glTF assets passed all mechanical gates (`0` errors).
