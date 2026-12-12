# Research Note: Adapting `JamesIV4/art-pipeline` to Blender 5.2 + Three.js PBR

- **Date:** 2026-12-11
- **Question:** How do we apply the core techniques of `JamesIV4/art-pipeline` so our 3D trains, steel bridges, and miniature city buildings look crisp, metallic, and grounded in Three.js rather than like flat plastic AI meshes?
- **Sources:**
  - `JamesIV4/art-pipeline` (`README.md`, `docs/asset-conventions.md`, `docs/quality-contract.md`, `docs/review-gates.md`, `techniques/reflections.md`, `techniques/pbr-map-derivation.md`, `techniques/tangent-integrity.md`, `techniques/post-processing-stack.md`, `techniques/readability-at-distance.md`, `kits/xcom/geometry.py`, `kits/xcom/avgeo.py`)
  - Local Blender 5.2.2 LTS (`E:\Program Files\Blender Foundation\Blender 5.2\blender.exe`) & Python 3.13 (`numpy 2.4.3`, `Pillow 12.3.0`, `cv2 4.13.0`)

## Findings

1. **Deterministic Hard-Surface Blender-as-Code (`build_*.py`) Over Text-to-3D:**
   - Raw AI mesh generators fail on trains (melted wheels, crooked rails, wrong `metallic` values on non-metals, missing MikkTSpace tangents, arbitrary pivots).
   - Building trains and structures via parametric Python scripts in headless Blender 5.2 gives:
     - **2-segment manufactured-edge bevels (`0.015–0.04 m`) + `WEIGHTED_NORMAL` (`keep_sharp=True`)**: flat locomotive steel hoods and skyscraper curtain walls stay razor-flat without "pillow shading," while bevelled edges catch bright sunlight highlights.
     - **Explicit `Triangulate` (`keep_custom_normals=True`) + degenerate dissolve (`1e-7`) before glTF export**: guarantees Blender exports valid MikkTSpace `TANGENT` attributes (`|T.w| == 1`, `|N·T| < 1e-3`) so normal maps never invert or seam-split in Three.js.
     - **Exact articulated hierarchy & sockets**: grounded root at `y = 0` in glTF (`z = 0` in Blender, tolerance `±0.03 m`), child parts (`bogie_front`, `bogie_rear`, `wheelset_0..N`), and named empty sockets (`socket_coupler_front`, `socket_coupler_rear`, `socket_headlight`, `socket_exhaust`).

2. **True-Metal Authoring + Graded Neutral Reflection Sky (`reflections.md`):**
   - Bare metal (`metalness = 1.0`) renders nearly black in Three.js if `scene.environment` is absent or dark, tempting builders to fake metal with grey `metalness = 0.3` plastic.
   - `art-pipeline` proved that binding a **graded neutral-grey reflection environment** (`0.50` linear grey zenith, `0.42` horizon, `0.25` nadir—with subtle warm sun specular lobe) raises brushed steel luma from `66 -> 114` and chrome from `7 -> 94` without shifting painted dielectrics!
   - In Three.js, we generate this calibrated equirectangular reflection sky on startup into `PMREMGenerator` (`scene.environment`), enabling true-metal PBR values:
     - Bare steel / rail heads / wheels: `metalness = 1.0`, sRGB reflectance `0.58–0.75`, `roughness = 0.28–0.45`
     - Chrome / buffers / bullet-train trim: `metalness = 1.0`, sRGB `0.78–0.88`, `roughness = 0.08–0.15`
     - Brass steam fittings / bell: `metalness = 1.0`, sRGB `(0.92, 0.80, 0.52)`, `roughness = 0.20`
     - Painted locomotive steel: dielectric coat `metalness = 0.0–0.15`, `roughness = 0.32–0.48` with metallic edge-wear / rivet masks in the ORM blue channel.

3. **Lossless WebP PBR Maps + Derived Normal/ORM (`pbr-map-derivation.md`):**
   - `Pillow 12.3.0` supports 8-bit lossless WebP (`save(..., format="WEBP", lossless=True, exact=True)`), and modern Chromium/Firefox/Safari + Three.js `GLTFLoader` (`EXT_texture_webp` or standard image URI) decode WebP natively with automatic mipmap generation (`generateMipmaps = true`, `anisotropy = 8`).
   - Every material family uses matched `_albedo.webp` (sRGB), `_normal.webp` (OpenGL `+Y` tangent-space, Linear), and `_orm.webp` (`R` = Ambient Occlusion, `G` = Roughness, `B` = Metalness, Linear—wired to `aoMap`, `roughnessMap`, and `metalnessMap` in Three.js!).
   - In addition, baking per-vertex BVH hemisphere AO (`COLOR_0` / crease darkening) in Blender deepens bogie undercarriages, truss joints, and window recesses at zero runtime cost.

4. **Miniature-City Diorama Readability & Post-Processing (`post-processing-stack.md`, `readability-at-distance.md`):**
   - Framing the world on a physical **tabletop diorama plinth** (bevelled dark wood/slate rim + cross-section earth/rock fascia around the miniature city/canyon!) immediately sells the museum-miniature aesthetic while keeping the trains 100% realistic.
   - Post stack in Three.js:
     1. Warm directional sun (`45.5°` elevation) + hemisphere cool sky fill (`#4f6995`) + `4096×4096` tight frustum soft shadows.
     2. Screen-space `GTAOPass` tuned to dual-scale contact grounding (anchoring rail sleepers, wheels, and building bases).
     3. Selective HDR `UnrealBloomPass` (`threshold = 1.0`, `strength = 0.45`, `radius = 0.35`) driven by HDR emissives (`emissiveIntensity > 1.5`) on locomotive headlights, ditch lights, firebox glow, sparks, and tank-car fireballs.
     4. Miniature Diorama Final Pass: subtle optional **Tilt-Shift Depth-of-Field** (near/far vertical screen-band defocus mimicking `camera_toy_lens.tres`), crisp `0.22` unsharp mask, soft vignette, and anti-banding dither.

## Decision

- Author all runtime 3D models via deterministic headless **Blender 5.2** Python scripts (`art/build_*.py`) sharing a common hard-surface kit (`tools/art/blender_kit.py`) and PBR texture builder (`tools/art/pbr_textures.py`).
- Export `GLTF_SEPARATE` (`.gltf` + `.bin` + lossless `.webp` textures) into `public/assets/models/<lane>/<id>/` and register physical collision hulls, sockets, mass class, and fracture links in `public/assets/catalog.json`.
- Enforce automated mechanical gates (`python tools/art/gltf_gates.py`) on every sprint that touches assets: triangle ceilings, `y = 0` ground contact (`±0.03 m`), finite unit normals & MikkTSpace tangents, non-degenerate UVs, lossless WebP existence, and required sockets/parts.
- Render Blender Workbench 4-view sheets (`art/renders/<id>_sheet.png`) during asset sprints and verify final in-engine Three.js appearance in live browser screenshots.

## Rejected

- **Runtime procedural `THREE.BoxGeometry` primitive trains:** Rejected—looks like blocks/toys and violates the 4-year-old's request for realistic trains.
- **Unvalidated external Sketchfab/Tripo downloads:** Rejected—inconsistent scale, broken normals/tangents, unoptimized 200k+ poly counts, and licensing noise.
