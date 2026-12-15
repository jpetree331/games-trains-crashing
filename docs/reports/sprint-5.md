# Sprint 5 — Kid-Friendly Zero-Reading UI, Interactive Hotspots & Final Ship Polish

## What shipped
- **Central Game Controller & Diagnostic API (`src/core/GameController.ts`, `src/main.ts`):**
  - Added headless-compatible `GameController` coordinating `PhysicsWorld`, `StageManager`, `CameraDirector`, `SoundEngine`, `RenderRig`, and `CrashVfxManager` with state subscriptions and stage-rebuild notifications.
  - Replaced Sprint 4's temporary `.rig-badge` dev overlay in `index.html` and `src/main.ts` with `KidHud` and `WorldHotspots`.
  - Exposed `window.__TRAIN_GAME__` (and preserved `window.__GAME_DEBUG__` as an alias) providing `getState()`, `launch()`, `stop()`, `reset()`, `setStage()`, `setConsist()`, `setPhysicsMode()`, `setThrottle()`, `setCameraMode()`, `cycleCameraMode()`, `toggleSlowMo()`, `toggleTiltShift()`, `toggleMute()`, `cycleHotspot()`, `setHotspotKind()`, `toggleSwitch()`, and `triggerHorn()`.
  - Wired keyboard shortcuts (`Space` = Launch or toggle Slow-Mo once launched, `H` = Horn, `R` = Instant Reset, `P` = Toggle Heavy Iron / Cartoon Chaos, `C` = Cycle Camera, `1–4` = Throttle, plus convenience aliases `F` Slow-Mo, `M` Mute, `L` Tilt-Shift, `T` Switch, `X` Hotspot, `V` Camera).
- **Kid-Friendly Zero-Reading Tactile HUD (`src/ui/icons.ts`, `src/ui/hud.css`, `src/ui/KidHud.ts`):**
  - Created crisp custom inline SVG illustrations (`icons.ts`) with zero external assets, zero CDN links, and zero Google Fonts.
  - Built chunky bevelled toy-cockpit decks (`hud.css`, `KidHud.ts`) where every primary interactive button enforces `min-width: 56px; min-height: 56px` (`56–84 px`) with springy press bounce animations and compact perimeter framing leaving `>= 80%` of the viewport open for the 3D miniature city:
    - **Top Bar:** 3 Stage Picture Cards (`canyon_bridge`, `downtown_crossing`, `domino_viaduct`), animated **Crash Chaos Meter** + **1–5 Golden Crash Stars** that pop & chime as bridges collapse, buildings topple, explosions detonate, and cars derail, plus Tilt-Shift & Audio Mute utility toggles.
    - **Left-Bottom Deck:** 4 Train Consist Picture Buttons (`heavy_freight`, `bullet_express`, `tanker_boom`, `steam_northern`) + notched 4-step Throttle Lever (`1` Cruise to `4` Rocket Overdrive flame).
    - **Bottom-Right Action Deck:** Press/hold **Horn** button with burst pulse, live **Heavy Iron** (steel anvil) <-> **Cartoon Chaos** (bouncy spring) physics switch, **Slow-Mo Bullet Time** (`0.25x`), **Camera Mode Switcher** (Helicopter / Nose Cam / Action Cam), **1-Click Instant Reset**, and oversized **Launch / Stop** railway plunger.
- **Interactive 3D Track Switches & Obstacle Hotspot Pads (`src/ui/WorldHotspots.ts`):**
  - Renders pulsing 3D glowing ground rings, floating 3D beacons, invisible `4.6 m` raycast hit spheres, and projected `pointer-events: none` SVG pins over every `TrackSwitch` and `HotspotSlot`, properly disposing all Three.js geometries/materials on stage reload/reset and hiding pins in `nose_cam`/`action_cam`.
  - Distinguishes short canvas taps (`< 8 px` drag via `isShortTap`) from `DioramaCamera` orbit drags: tapping a **Track Switch** flips `activeBranchIndex` (`0 <-> 1`) with clank SFX and visual arrow/lantern flip; tapping an **Obstacle Hotspot Pad** opens a 1-click `>= 56 px` icon picker bubble (`none`, `launch_ramp`, `domino_tower`, `fuel_barrels`, `bowling_pins`, `oncoming_train`) that places the 3D prop onto the pad immediately with an elastic pop animation and pop SFX.
- **Chaos Star Scoring & Audio Chimes (`src/stages/StageManager.ts`, `src/audio/SoundEngine.ts`):**
  - Added `derailedCars` and `chaosStars` (`0..5`, `CHAOS_STAR_THRESHOLDS = [300, 900, 1800, 3200, 5000]`) to `StageDestructionStats`, scoring car derailments (`+180`), coupler snaps (`+120`), and high-energy impacts alongside bridge collapses, pier fractures, building fractures, explosions, and cargo bursts.
  - Added `SoundEngine.playStarChime(starLevel)` and `SoundEngine.playHotspotPop()` in pure WebAudio (with headless fallback).
- **Documentation & Verification (`README.md`, `tests/game-controller.test.ts`):**
  - Authored `README.md` covering overview, Heavy Iron vs Cartoon Chaos features, 3 stages, 4 trains, kid/parent touch/mouse/keyboard controls, local dev commands, Blender 5.2 asset pipeline commands, and GitHub Pages deployment.
  - Added 4 Vitest integration tests in `tests/game-controller.test.ts` verifying stage/consist/switch/hotspot/camera/audio/slow-mo controls, 1..5 Golden Crash Stars awards & live mid-crash `heavy_iron` <-> `cartoon_chaos` toggle, 25-cycle leak-free `reset()` preserving player setup, and zero-external-URL SVG / `>= 56 px` CSS / tap-threshold math.

## Deviations from the brief
- **Extracted `src/core/GameController.ts` alongside `src/ui/*`:** Factored `GameController` out of `src/main.ts` so the exact diagnostic API (`window.__TRAIN_GAME__`), frame step loop, and state snapshots can run identically in headless Node Vitest (`tests/game-controller.test.ts`) and the browser. Preserved `window.__GAME_DEBUG__` as an alias alongside `window.__TRAIN_GAME__`.
- **Train derailment/impact chaos scoring (`src/stages/StageManager.ts`):** Added `derailedCars` and `chaosStars` to `StageDestructionStats` and awarded chaos score on `car_derailed`, `coupler_snapped`, and `car_impact` (`deltaV > 4.0`) so train crashes directly drive the 1–5 Golden Crash Stars meter even before hitting a bridge or skyscraper.
- **Projected `pointer-events: none` floating pins + 3D canvas raycast (`src/ui/WorldHotspots.ts`):** Rendered the projected 2D SVG pin badges with `pointer-events: none` while raycasting short taps (`< 8 px`) on the `<canvas>` against generous `4.6 m` 3D hit spheres so starting a camera orbit drag on top of a pin still orbits smoothly instead of blocking camera movement.

## Implementation decisions
- **Golden Crash Star thresholds (`CHAOS_STAR_THRESHOLDS`):** Set thresholds to `[300, 900, 1800, 3200, 5000]` so early derailments/explosions award 1–2 stars quickly while multi-structure chain reactions (domino viaduct + fuel depot + twin towers) climb smoothly to 4–5 stars.
- **Hotspot obstacle selection UX:** Tapping an obstacle hotspot pad opens a floating 1-click icon picker bubble showing all `slot.allowedKinds` (`>= 56 px` buttons) rather than blindly cycling, allowing 4-year-old players to pick their exact favorite obstacle in one tap, while `cycleHotspot` remains available via `X` key and `window.__TRAIN_GAME__.cycleHotspot()`.
- **Keyboard shortcut `C` + `V` alias:** Bound `C` to cycle camera mode per Sprint 5 spec (replacing Sprint 4's temporary consist-cycle binding on `C`) and kept `V` as a secondary camera-cycle alias alongside `F` (Slow-Mo), `M` (Mute), `L` (Tilt-Shift), `T` (Switch), and `X` (Hotspot).

## What you need to do once
- Merge `sprint-5` into `main` after independent Sprint 5 verification (`VERDICT: PASS`) to trigger `.github/workflows/deploy.yml` for GitHub Pages publishing.

## What's deferred
- None (Sprint 5 completes the planned V1 milestone; optional future live browser Playwright playtesting can target `http://localhost:5173` or the GitHub Pages URL).

## Verification
- **`npm test` (`vitest run`):**
  - Result: **PASS** — `8 passed (8)` test files, `54 passed (54)` tests in `13.01s`:
    - `tests/track-graph.test.ts`: `4 passed`
    - `tests/config-invariants.test.ts`: `6 passed`
    - `tests/asset-catalog.test.ts`: `4 passed`
    - `tests/physics-world.test.ts`: `7 passed`
    - `tests/vfx-audio-camera.test.ts`: `6 passed`
    - `tests/train-derailment.test.ts`: `11 passed`
    - `tests/game-controller.test.ts`: `4 passed`
    - `tests/destruction-and-stages.test.ts`: `12 passed`
- **`npm run build` (`tsc --noEmit && vite build`):**
  - Result: **PASS** — `0` TypeScript errors; Vite `8.4.2` built `dist/index.html` (`0.87 kB`), `dist/assets/index-CPE-Eavc.css` (`7.19 kB`), and `dist/assets/index-vTA0_cDA.js` (`5,264.50 kB` / `1,907.30 kB` gzip) across `53` modules in `359ms`.
- **`python tools/art/gltf_gates.py`:**
  - Result: **PASS** — `29/29` runtime glTF assets passed all mechanical gates (`0` errors).
- **Zero-external-network scan (`index.html`, `src/`, `dist/`):**
  - Result: **PASS** — Only standard XML/SVG namespace URIs (`http://www.w3.org/2000/svg`, `http://www.w3.org/1999/xhtml`) appear; zero external CDN, font, or network URLs.
- **What was NOT checked and why:**
  - Live WebGL/WebAudio rendering in an interactive browser window was not launched because Playwright is not installed in the active environment; `GameController`, `StageManager`, `CameraDirector`, `SoundEngine`, inline SVGs, `>= 56 px` CSS rules, tap-vs-drag raycast math, and 25-cycle leak-free resets were verified via automated Vitest suites and production build.
