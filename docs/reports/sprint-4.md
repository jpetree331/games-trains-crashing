# Sprint 4 — Crash VFX, Dynamic WebAudio Synth & Cinematic Cameras

## What shipped
- **Pooled GPU/Instanced Crash VFX System (`src/vfx/CrashVfxManager.ts`):**
  - Implemented 10 fixed ring-buffer `InstancedMesh` pools strictly totaling `2,000` instances (`sparks: 520`, `exhaust: 300`, `rocket: 120`, `fireballs: 240`, `shockwaves: 32`, `scorchMarks: 48`, `dust: 360`, `glassShards: 160`, `waterSplashes: 140`, `popStars: 80`) matching `SIMULATION_BUDGETS.maxInstancedParticles`.
  - Pre-allocated `Float32Array` / `Uint8Array` SoA particle state and module-level Three.js scratch vectors/quaternions/matrices for zero per-frame heap allocations during `emit*()` and `update()`, plus clean `reset()` clearing all live particles and `InstancedMesh.count` to `0`.
  - **Visual effects implemented:** velocity-stretched HDR metallic sparks (`> 2.5` linear RGB for crisp `UnrealBloomPass` glow + ground bounce), diesel soot wisps & chuff-synced white steam puffs from `socket_exhaust`, roaring blue-orange HDR Throttle 4 Rocket Overdrive plumes, volumetric HDR-core + dark-smoke-rim fireball puffs + expanding shockwave rings + persistent ground scorch decals, billowing collapse dust clouds, tumbling reflective glass shards for glass skyscrapers, canyon river water-spray plumes (`canyon_bridge`), and Cartoon Chaos star bursts on big bounces/impacts.
- **Procedural WebAudio Sound Engine (`src/audio/SoundEngine.ts`):**
  - Implemented zero-asset procedural WebAudio synthesizer routed through a master `DynamicsCompressorNode` (`-14 dB` threshold, `8:1` ratio) and `masterGain`, with `setMuted()`/`isMuted()`/`toggleMuted()`, pointer/key gesture `AudioContext.resume()` unlock, per-category cooldowns + `16`-voice polyphony cap, and a headless-safe fallback when `AudioContext` is absent.
  - **`triggerHorn(consistId, mode)`:** 4-chime North American air horn (`heavy_freight`, `tanker_boom`), dual-tone high-speed horn (`bullet_express`), 5-chime vibrato steam whistle (`steam_northern`), and pitch-wobbling squeeze/slide-honk in `cartoon_chaos`.
  - **Rolling & Propulsion Loop (`update()`):** speed-synced rail joint *clack-clack* every `12.0 m`, wheel-synced steam chuffs, continuous diesel/bullet propulsion hum, Throttle 4 rocket roar, and `timeScale` pitch scaling.
  - **Dual-Mode Impact & Destruction Voices:** `heavy_iron` (metallic crunch, high-Q flange derailment screech, sub-bass concrete collapse rumble, crystal glass shatter, sub-bass explosion boom, coupler snap, water splash, switch clank) vs `cartoon_chaos` (pitch-bent rubber *boing* bounces, 4-hit bowling-pin strike clatter, elastic slinky *twang*, upward slide-whistle airborne launch, comical explosion boom).
- **Cinematic Camera Director & Slow-Mo Bullet Time (`src/renderer/CameraDirector.ts`):**
  - **3 Camera Modes:** `helicopter_orbit` (delegating to `DioramaCamera` with stage presets), `nose_cam` (mounted forward of the lead locomotive's `socket_headlight` with stabilized horizon roll clamping `±0.28 rad` so derailing/flipping locomotives remain readable), and `action_cam` (dynamic crash-follow camera tracking the lead train and swinging toward high-energy collapses/explosions with decaying trauma screen-shake).
  - **Invariant #5 Clamping (`clampCameraPositionToDiorama`):** enforces `y >= 2.0 m` and `x ∈ [-135, 135], z ∈ [-105, 105]` across all 3 camera modes and survives `resetStage()` cleanly while preserving the active mode.
  - **Slow-Mo Bullet Time (`timeScale`):** manual `0.25x` toggle (`setBulletTimeEnabled` / `toggleBulletTime`) plus brief automatic impact slow-mo pulse on catastrophic tanker explosions, smoothly ramping physics step `scaledDt`, VFX playback, and audio pitch.
- **Train & Stage Integration (`src/trains/TrainConsists.ts`, `src/trains/ArticulatedTrain.ts`, `src/stages/StageManager.ts`, `src/main.ts`):**
  - Added `headlightOffset`/`exhaustOffset` specs and `TrainEvent` listeners (`car_derailed`, `coupler_snapped`, `car_impact`) on `ArticulatedTrain`.
  - Wired `CrashVfxManager`, `SoundEngine`, and `CameraDirector` into `StageManager` (including canyon river splash zone checks and Cartoon Chaos vertical bounce pop-stars) and `src/main.ts` (dev badge controls for Horn `H`, Camera `V`, Slow-Mo `F`, Mute `M`, and `window.__GAME_DEBUG__` hooks).
- **Automated Verification Suite (`tests/vfx-audio-camera.test.ts`):**
  - Added 4 Vitest integration tests covering `<= 2,000` ring-buffer bounds under 5,000 simulated emissions & `reset()` cleanup, headless `SoundEngine` consist horns / mute gating / rail clacks / steam chuffs / 16-voice polyphony cap, all 3 camera modes & Invariant #5 clamping across upside-down derailments & resets + Bullet-Time `0.25x` scaling, and end-to-end `StageManager` explosion/Rocket Overdrive/glass-tower destruction.

## Deviations from the brief
- **Added `TrainEvent` hooks & socket fallbacks (`src/trains/ArticulatedTrain.ts`, `src/trains/TrainConsists.ts`):** Added discrete `car_derailed`, `coupler_snapped`, and `car_impact` event callbacks plus `headlightLocal`/`exhaustLocal` socket offsets matching the Sprint 1 glTF nodes so VFX, audio, and `nose_cam` bind identically in both live glTF and headless Vitest runs.
- **Procedural `DataTexture` sprites on `InstancedMesh` billboards (`src/vfx/CrashVfxManager.ts`):** Used pure-CPU `THREE.DataTexture` radial puff, HDR-core-with-dark-soot-rim fireball, and ground scorch textures rather than external flipbook images or DOM `<canvas>` generation so `CrashVfxManager` runs identically in headless Node Vitest and browser WebGL2 with zero external dependencies.
- **Added temporary Sprint 4 dev controls in `src/main.ts`:** Extended the temporary dev HUD badge (`Horn! (H)`, `Cam (V)`, `Slow-Mo (F)`, `Audio (M)`) and `window.__GAME_DEBUG__` until Sprint 5's `KidHud` replaces the dev badge.

## Implementation decisions
- **Fixed Pool Capacity Split (`2,000` total):** Allocated `520` sparks, `360` dust, `300` exhaust, `240` fireballs, `160` glass shards, `140` water splashes, `120` rocket overdrive plumes, `80` cartoon pop stars, `48` scorch marks, and `32` shockwaves—totaling `2,000` instances pre-allocated once at startup.
- **Logical Clock & Polyphony Cooldowns (`src/audio/SoundEngine.ts`):** Used per-category cooldowns (`45–220 ms`) alongside a `16`-voice polyphony ceiling and a master `DynamicsCompressorNode` so multi-tanker chain detonations sound punchy without clipping or dropping key events.
- **Canyon River Splash Zone (`src/stages/StageManager.ts`):** Matched `CanyonBridgeStage` river plane coordinates (`y <= 1.35 m`, `vy < -2.2 m/s`, `|z| <= 78 m`, `x ∈ [-28, -4] ∪ [4, 28]`) with a per-reset `splashedBodyHandles` `Set` so falling bridge trusses, cars, and debris splash once on water entry.

## What you need to do once
- None (optional manual playtest via `npm run dev` on `http://localhost:5173`: press `Space` to launch, `4` for Rocket Overdrive, `H` for Horn, `V` to cycle Helicopter / Nose Cam / Action Cam, `F` for `0.25x` Bullet Time, `M` to Mute, `P` to toggle Heavy Iron <-> Cartoon Chaos, and `R` to reset).

## What's deferred
- **Sprint 5:** Kid-friendly zero-reading tactile icon HUD (`KidHud.ts`), clickable 3D track switch & obstacle hotspot pads (`WorldHotspots.ts`), Chaos Destruction Star Meter, final `README.md`, and live browser E2E verification.

## Verification
- **`npm test` (`vitest run`):**
  - Result: **PASS** — `7 passed (7)` test files, `48 passed (48)` tests in `11.49s`:
    - `tests/track-graph.test.ts`: `4 passed`
    - `tests/asset-catalog.test.ts`: `4 passed`
    - `tests/config-invariants.test.ts`: `6 passed`
    - `tests/physics-world.test.ts`: `7 passed`
    - `tests/train-derailment.test.ts`: `11 passed`
    - `tests/destruction-and-stages.test.ts`: `12 passed`
    - `tests/vfx-audio-camera.test.ts`: `4 passed`
- **`npm run build` (`tsc --noEmit && vite build`):**
  - Result: **PASS** — `0` TypeScript errors; Vite `8.4.2` built `dist/index.html` (`1.29 kB`) and `dist/assets/index-De4TZfxi.js` (`5,224.83 kB` / `1,898.01 kB` gzip) across `48` transformed modules in `399ms`.
- **`python tools/art/gltf_gates.py`:**
  - Result: **PASS** — `29/29` runtime glTF assets passed all mechanical gates (`0` errors).
- **What was NOT checked and why:**
  - Live browser WebGL / WebAudio interactive playback was not launched in this headless Builder turn; all particle ring-buffer bounds, headless WebAudio synthesis/polyphony/mute paths, 3-mode camera Invariant #5 bounds, `nose_cam` roll clamping, Bullet-Time `timeScale`, and `StageManager` destruction integration were verified via automated Vitest suites and clean TypeScript/Vite build.

## Fix round — 2026-12-15

### Must-fix items addressed
1. **Archetype-based glass tower shatter detection (`src/stages/StageManager.ts`):**
   - Updated `handleDestructionEvent` (`case 'building_fractured'`) to look up the fractured building in `this.buildingSystem?.buildings` by `ev.buildingId` and check `building.config.archetype === 'glass_tower'` (with `ev.buildingId.includes('glass')` only as a fallback if no matching instance is present). `twin_tower_north` (`archetype: 'glass_tower'`) on `domino_viaduct` now emits `glassShards` and triggers `playGlassShatter`, while `twin_tower_south` (`archetype: 'brick_tower'`) triggers `playCollapse`.
2. **Unoccluded ground scorch decal height (`src/vfx/CrashVfxManager.ts`):**
   - Added an optional `scorchY = 0.14` parameter to `emitExplosion()` and changed the `scorchMarks` spawn height from `0.05` to `scorchY` (`0.14` m default), placing scorch decals above `0.08–0.12` m downtown plaza/avenue/container-yard and domino depot/hazard-stripe meshes.
3. **Regression tests (`tests/vfx-audio-camera.test.ts`):**
   - Added test verifying `emitExplosion()` places `VfxPool_scorchMarks` instance matrices at `y >= 0.13`.
   - Added test verifying `twin_tower_north` (`archetype: 'glass_tower'`) on `domino_viaduct` emits `glassShards` and increments `glassShatterCount`, while `twin_tower_south` (`archetype: 'brick_tower'`) does not.

### Re-verification
- **`npm test` (`vitest run`):** **PASS** — `7 passed (7)` test files, `50 passed (50)` tests in `11.92s` (`tests/vfx-audio-camera.test.ts`: `6 passed`).
- **`npm run build` (`tsc --noEmit && vite build`):** **PASS** — `0` TypeScript errors; Vite `8.4.2` built `dist/index.html` (`1.29 kB`) and `dist/assets/index-YQbn2pfU.js` (`5,224.95 kB` / `1,898.05 kB` gzip) across `48` transformed modules in `334ms`.
- **`python tools/art/gltf_gates.py`:** **PASS** — `29/29` runtime glTF assets passed all mechanical gates (`0` errors).
