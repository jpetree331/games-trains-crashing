# BUILD_BRIEF.md — Trains Crashing (`games-trains-crashing`)

## 1. Stack & Environment (Locked — Exact Pinned Versions)

| Layer | Package / Binary | Exact Pinned Version / Value | Notes |
|---|---|---|---|
| **Runtime Language** | `typescript` | `5.9.3` | Strict mode (`strict: true`), ES2023 target |
| **Bundler / Dev Server** | `vite` | `8.4.2` | `base: './'`, dev port **`5173`** (`strictPort: true`), preview port **`4173`** (`strictPort: true`) |
| **3D Renderer** | `three` | `0.187.0` | `WebGLRenderer`, `ACESFilmicToneMapping`, `PCFSoftShadowMap`, `three/addons/postprocessing/*` |
| **Three.js Types** | `@types/three` | `0.187.0` | Exact match with `three` |
| **3D Physics Engine** | `@dimforge/rapier3d-compat` | `0.21.0` | Embedded WASM, fixed `1/60 s` timestep |
| **Test Runner** | `vitest` | `5.1.2` | Runs unit + headless Rapier physics + catalog validation tests |
| **Node Types** | `@types/node` | `22.20.8` | Workstation runs `node 22.18.0` |
| **3D Asset Builder** | Headless Blender | `5.2.2 LTS` | `E:\Program Files\Blender Foundation\Blender 5.2\blender.exe` (`BLENDER_EXE`) |
| **Art Pipeline Python** | Python + `numpy` / `Pillow` / `opencv-python` / `pyyaml` | `3.13.12` (`numpy 2.4.3`, `Pillow 12.3.0`, `cv2 4.13.0`, `yaml 6.0.3`) | Lossless WebP (`exact=True`), OpenGL `+Y` normal maps, packed ORM, glTF gates |
| **Git Remote** | GitHub (Public) | `https://github.com/jpetree331/games-trains-crashing.git` | Default branch `main`; sprint work on `sprint-N` branches |
| **Deploy Target** | GitHub Pages | `https://jpetree331.github.io/games-trains-crashing/` | Built via `.github/workflows/deploy.yml` from `dist/` on push to `main` |

**`package.json` version rule:** Every `dependencies` and `devDependencies` entry MUST use exact version strings (e.g. `"0.187.0"`), never `^` or `~`.

---

## 2. Autonomy Clause

> Work autonomously to completion. Do not stop to ask for confirmation on
> reversible implementation choices: pick the sound default, note it in your
> report, and keep going. Never change the locked stack, add paid services,
> or touch auth/security boundaries without flagging first. Autonomy covers
> sensible implementation adjustments, not unrelated features or rewrites.
> Record every deviation, even ones that improve the result. If blocked,
> finish the independent work and report the specific blocker. Don't call
> the whole job done.

---

## 3. The Sprint Contract (`RECON -> BUILD -> VERIFY -> DIVERGENCE -> REPORT`)

Every sprint runs in a fresh isolated Builder context on branch `sprint-N` branched from `main`:

1. **RECON:** Read `AGENTS.md`, `HOW_I_WORK.md`, `BUILD_BRIEF.md`, the assigned Sprint block in `trains_crashing_master_plan.md`, and `docs/reports/sprint-<N-1>.md`. Check `git status` and `git branch`. Establish acceptance criteria before writing code.
2. **BUILD:** Implement **only** this sprint's scope on branch `sprint-N`.
3. **VERIFY:** Run `npm test`, `npm run build`, `python tools/art/gltf_gates.py` (when assets exist), and any sprint-specific verification checks. Record real outputs.
4. **DIVERGENCE:** Compare implementation against `BUILD_BRIEF.md` and list every deviation, addition, or omission—or `"None"` after checking.
5. **REPORT, COMMIT & PUSH:** Write `docs/reports/sprint-N.md` using the report template in `HOW_I_WORK.md`. Commit as `"Sprint N: <summary>"` and push `origin sprint-N`. Do **not** merge to `main`; an independent Verifier (`sprint_verifier` on a different model + browser verification where applicable) audits `main..sprint-N` first.

---

## 4. Invariants (Must Always Stay True)

1. **Realistic Train Visuals, Never Toy Proportions:** Trains must have realistic locomotive/rolling-stock proportions, bevelled metallic/painted PBR surfaces, articulated bogies & wheels, headlights, and railroad liveries—never cartoon chibi/wooden-toy shapes (requested specifically for the 4-year-old player).
2. **Miniature-City Tabletop Framing:** Every stage sits on a physical tabletop diorama plinth (bevelled border + terrain cross-section fascia), lit by the calibrated daylight rig + graded neutral-grey reflection sky (`0.50 / 0.42 / 0.25` linear luminance) so `metalness = 1.0` steel rails, wheels, and trusses gleam realistically instead of rendering black.
3. **Deterministic 1-Click Reset & Zero Memory Leaks:** Pressing **Reset** destroys and cleanly recreates the active stage's Rapier rigid bodies, joints, particles, and dynamic Three.js instances while preserving the player's chosen train, throttle, physics mode, switch states, and placed hotspot obstacles. Running 25 consecutive Launch -> Crash -> Reset cycles must not leak GPU geometries/textures/materials or degrade FPS.
4. **Live Physics Mode Switching (`heavy_iron` vs `cartoon_chaos`):** Players can toggle between **Heavy Iron (Realistic)** and **Cartoon Chaos (Funny)** before launch *or mid-crash* without crashing or NaN-ing the Rapier simulation.
5. **Kid-Safe Camera & Bounds:** Camera controls clamp elevation, distance, and target pan inside the diorama envelope so a 4-year-old tapping/dragging wildly can never clip underground or lose sight of the diorama. Any object falling below `y = -40 m` off the tabletop edge is cleanly deactivated/recycled.
6. **Zero-Reading Usability:** Every primary game action (pick stage, pick train, set speed throttle, blow horn, flip physics mode, tap track switch / obstacle pad, Launch, Slow-Mo, Camera switch, Reset) is operable via large (`>= 56 px`), high-contrast illustrated icon buttons with immediate visual + audio feedback.
7. **Mechanical glTF Asset Gate Compliance:** Every shipped `.gltf` under `public/assets/models/` must pass `python tools/art/gltf_gates.py`: triangle count within lane ceiling, grounded origin `|min_y| <= 0.03 m` (unless `floating: true`), finite unit `NORMAL` and MikkTSpace `TANGENT` (`|T.w| == 1`, `|N·T| < 1e-3`), zero degenerate UV/geo faces, 8-bit lossless `.webp` PBR maps (`_albedo`, `_normal`, `_orm`), and all catalog-declared `parts` and `sockets` present.
8. **Offline / Static Hosting Compatibility:** The built `dist/` bundle requires zero backend server, zero external CDN fetches at runtime, and zero API keys—everything runs 100% client-side on GitHub Pages.

---

## 5. Locked Decisions (*Do Not Relitigate*)

1. **Browser 3D via Three.js `0.187.0` + Rapier3D `0.21.0` + Vite `8.4.2`:** Chosen for instant zero-install play via GitHub Pages URL while supporting hundreds of rigid bodies in WASM.
2. **Headless Blender `5.2.2 LTS` Procedural Asset Pipeline (`JamesIV4/art-pipeline` adaptation):** Chosen over raw text-to-3D meshes or runtime Three.js primitive boxes so trains have crisp 2-segment bevels, `WeightedNormal` shading, clean sockets, and realistic PBR materials.
3. **Separate `.gltf` + `.bin` + Lossless `.webp` Runtime Assets:** Enables deterministic SHA-256 integrity checks in `gltf_gates.py`, mipmapped PBR textures, and clean git diffs on catalog/gltf metadata.
4. **1 Unit = 1.0 Metre Scale Convention (Miniature Diorama Scale Anchor):** Assets are authored in real-world metres (`1.435 m` standard track gauge, locomotive width `~3.1 m`, height `~4.6 m`, length `~19–22 m`, diorama tabletop `~220 m × 160 m`), while the tilt-shift lens + diorama wooden plinth give the "miniature city on a giant table" look without breaking realistic `g = -9.81 m/s²` physics intuition.
5. **Hybrid Spline-Guided On-Rail -> Full 6-DOF Rapier Derailment:** Ensures butter-smooth high-speed curve/switch following prior to impact and instant, momentum-preserving 6-DOF rigid-body derailment & coupler jackknifing upon collision, curve overspeed, ramp launch, or bridge collapse.
6. **Pre-Sliced Modular Structural Chunks + Breakable Rapier Impulse Joints:** Bridges and buildings collapse via pre-authored structural chunks and breakable support joints rather than runtime JS CSG mesh booleans, guaranteeing hitch-free 60 FPS destruction.
7. **Procedural WebAudio Sound Engine:** Synthesizes chugs, realistic dual-tone air horn, cartoon honk, rail clacks, metallic screeches, thunderous collapses, glass shatters, explosions, boings, and bowling-pin strikes in WebAudio—zero external licensed MP3 dependencies and dynamic pitch/velocity scaling.
8. **Three Built-In Stages for V1:** `canyon_bridge` (Canyon Steel Truss Bridge), `downtown_crossing` (Downtown Skyscraper Crossing), and `domino_viaduct` (Domino Viaduct Valley).
9. **Four Built-In Train Consists for V1:** `heavy_freight` (EMD/GE Heavy Diesel + mixed freight cars), `bullet_express` (Aerodynamic High-Speed Bullet Train consist), `tanker_boom` (Twin Heavy Diesel + pressurized explosive fuel tankers), and `steam_northern` (4-8-4 Steam Locomotive + tender + coal/boxcar consist).

---

## 6. Decision Gates

- ✅ **GATE A (Engine Target):** Resolved 2026-12-11 — Browser 3D (Three.js + Rapier3D + Vite, GitHub Pages).
- ✅ **GATE B (Blender Toolchain):** Resolved 2026-12-11 — Blender 5.2.2 LTS at `E:\Program Files\Blender Foundation\Blender 5.2\blender.exe`.
- ✅ **GATE C (UX & Train Style):** Resolved 2026-12-11 — Realistic-looking trains (no toy proportions) in a miniature-city diorama with kid-friendly zero-reading icon controls.
- *No blocking gates remain open for Sprints 0–5.* If any unforeseen blocker violates a locked version or invariant, the Builder must stop and report rather than silently changing the brief.

---

## 7. Core Data Shapes & Schemas

### 7.1 `public/assets/catalog.json` (`AssetCatalog`)
```ts
export type AssetLane = 'locomotives' | 'rolling_stock' | 'bridges' | 'buildings' | 'props';

export interface CollisionHullSpec {
  kind: 'box' | 'cylinder' | 'compound_boxes';
  /** Dimensions in metres: [widthX, heightY, lengthZ] around local collider center */
  halfExtents?: [number, number, number];
  center?: [number, number, number];
  radius?: number;
  halfHeight?: number;
  boxes?: Array<{ center: [number, number, number]; halfExtents: [number, number, number] }>;
}

export interface AssetCatalogEntry {
  id: string;
  lane: AssetLane;
  /** Relative to public/assets/, e.g. "models/locomotives/loco_diesel_heavy/loco_diesel_heavy.gltf" */
  path: string;
  tris: number;
  triBudget: number;
  floating?: boolean;
  massKg: number;
  collision: CollisionHullSpec;
  parts: string[];        // e.g. ["bogie_front", "bogie_rear", "wheelset_0", "wheelset_1"]
  sockets: string[];      // e.g. ["socket_coupler_front", "socket_coupler_rear", "socket_headlight", "socket_exhaust"]
  fractureChunkIds?: string[]; // optional pre-sliced debris chunk asset IDs
  explosive?: { blastRadiusM: number; peakImpulse: number };
  sha256: string;         // SHA-256 seal of .gltf + .bin + referenced .webp files
}
```

### 7.2 Physics Mode Configuration (`PhysicsModeConfig`)
```ts
export type PhysicsModeId = 'heavy_iron' | 'cartoon_chaos';

export interface PhysicsModeConfig {
  id: PhysicsModeId;
  gravityY: number;                 // -9.81 vs -6.20
  solverIterations: number;         // 8 vs 4
  carRestitution: number;           // 0.12 vs 0.84
  debrisRestitution: number;        // 0.15 vs 0.88
  friction: number;                 // 0.65 vs 0.24
  couplerKind: 'stiff_breakable' | 'elastic_slinky';
  couplerBreakImpulse: number;      // finite threshold vs Infinity
  couplerSpringStiffness: number;   // high vs 180
  impactImpulseMultiplier: number;  // 1.0 vs 2.6
  impactUpwardPop: number;          // 0.05 vs 0.65
  derailLateralGThreshold: number;  // realistic 0.85g vs forgiving/dramatic 1.15g
  cargoBurstPool: 'realistic_freight' | 'funny_props';
}
```

### 7.3 Track Graph, Consists & Stage Definition
```ts
export type ThrottleLevel = 1 | 2 | 3 | 4; // 1=Cruise, 2=Fast, 3=Full Speed, 4=Rocket Overdrive

export interface TrackNode {
  id: string;
  position: [number, number, number];
  tangent?: [number, number, number];
}

export interface TrackSegment {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  controlPoints: Array<[number, number, number]>; // Catmull-Rom / cubic spline points in metres
  bankAngleRad?: number;
  supportingStructureId?: string; // If this bridge span collapses, segment becomes broken!
  isRampExit?: boolean;           // Launches train airborne at segment end
}

export interface TrackSwitch {
  id: string;
  nodeId: string;
  incomingSegmentId: string;
  branchSegmentIds: [string, string];
  activeBranchIndex: 0 | 1;
}

export type HotspotObstacleKind =
  | 'none'
  | 'launch_ramp'
  | 'domino_tower'
  | 'fuel_barrels'
  | 'bowling_pins'
  | 'oncoming_train';

export interface HotspotSlot {
  id: string;
  label: string;
  position: [number, number, number];
  rotationYRad: number;
  trackSegmentId?: string;
  allowedKinds: HotspotObstacleKind[];
  defaultKind: HotspotObstacleKind;
}

export type StageId = 'canyon_bridge' | 'downtown_crossing' | 'domino_viaduct';
export type TrainConsistId = 'heavy_freight' | 'bullet_express' | 'tanker_boom' | 'steam_northern';
```

---

## 8. Guardrails (What Builders Must Never Touch)

1. **Never edit `BUILD_BRIEF.md` or `HOW_I_WORK.md`** inside a Builder or Verifier sprint.
2. **Never commit directly to `main`** from a Builder sprint, and never `git push --force` to `main`.
3. **Never add external runtime network requests** (no Google Fonts CDN, no remote HDRIs, no analytics/telemetry scripts).
4. **Never bypass `gltf_gates.py`** by hardcoding fake SHA-256 hashes or raising triangle budgets above locked lane ceilings (`locomotives <= 16,000`, `rolling_stock <= 9,000`, `bridges <= 8,000`, `buildings <= 6,000`, `props <= 3,000`).
5. **Never spawn unbounded particle/debris allocations**—all spark, smoke, dust, glass, and funny-cargo emitters must enforce fixed ring-buffer ceilings (`<= 600` active dynamic rigid bodies total, `<= 2,000` instanced particles).
