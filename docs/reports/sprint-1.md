# Sprint 1 — Realistic Train Fleet, Destructible Structures & PBR Catalog

## What shipped
- **Shared Lossless WebP PBR Texture Library (`art/build_textures.py`, `public/assets/textures/`):**
  - Generated 25 seamless procedural PBR material sets (`77` 8-bit lossless `VP8L` `.webp` maps: `_albedo`, `_normal` OpenGL `+Y`, `_orm` packed `R=AO/G=Roughness/B=Metalness`, plus `_emissive` on `headlamp_warm` and `firebox_glow`) covering bare true metals (`steel_brushed`, `chrome_trim`, `iron_cast_dark`, `brass_polished`), painted locomotive & rolling-stock liveries with ORM rivet/edge wear (`livery_freight_amber_red`, `livery_bullet_white_cobalt`, `livery_tanker_hazard`, `livery_boxcar_oxide`, `container_teal`, `container_orange`, `steam_enamel_black`), structural/scenic materials (`bridge_steel_weathering`, `concrete_pier`, `concrete_fracture_core`, `skyscraper_curtain_glass`, `brick_commercial`, `timber_sleeper`, `gravel_ballast`, `rock_canyon`, `cab_glass_dark`, `foliage_pine`), and Cartoon Chaos props (`funny_pin_enamel`, `funny_watermelon`).
- **Realistic Train Fleet (`art/build_trains.py`, `public/assets/models/locomotives/*`, `public/assets/models/rolling_stock/*`):**
  - Built 3 realistic locomotives (`loco_diesel_heavy`, `loco_bullet_hsr`, `loco_steam_express`) and 6 rolling-stock cars (`car_steam_tender`, `car_bullet_coach`, `car_boxcar_freight`, `car_tanker_fuel` with `explosive` metadata, `car_flatbed_containers` with cargo sockets, `car_hopper_coal`) in headless Blender 5.2 using `tools/art/blender_kit.py`.
  - Every train asset exports with `WEIGHTED_NORMAL` shading, MikkTSpace tangents, `min_y = 0.0000 m`, articulated child nodes (`bogie_front`, `bogie_rear`, `wheelset_0..N`), and named sockets (`socket_coupler_front`, `socket_coupler_rear`, plus `socket_headlight` and `socket_exhaust` on all locomotives).
  - Updated the pre-existing `art/build_trains.py` draft so all 9 trains fit comfortably inside locked lane ceilings (`loco_diesel_heavy`: `9,328`, `loco_bullet_hsr`: `6,472`, `loco_steam_express`: `9,552`, rolling stock: `4,164–4,968`) and replaced `loco_bullet_hsr` pantograph `swept_tube` arms with bevelled struts to satisfy `|N·T| < 1e-3`.
- **Destructible Bridges, Buildings & Props (`art/build_structures.py`, `public/assets/models/bridges/*`, `buildings/*`, `props/*`):**
  - Built 7 bridge assets (`bridge_truss_span`, `bridge_girder_deck`, `bridge_arch_segment`, `bridge_pier_tall` with `fractureChunkIds`, and pre-sliced chunks `bridge_pier_chunk_base`, `bridge_pier_chunk_mid`, `bridge_pier_chunk_cap` featuring `concrete_fracture_core` jagged interior cross-sections and protruding rebar stubs).
  - Built 5 modular skyscraper/building pieces (`bldg_glass_column`, `bldg_glass_floor_slab`, `bldg_curtain_panel`, `bldg_brick_tier`, `bldg_roof_mechanical`).
  - Built 8 diorama/gameplay props (`prop_shipping_container`, `prop_launch_ramp`, `prop_fuel_barrel_cluster` with `explosive` metadata, `prop_concrete_barrier`, `prop_pine_tree`, `prop_signal_gantry`, `prop_bowling_pin_giant`, `prop_watermelon_giant`).
- **End-to-End Pipeline & Sealed Catalog (`tools/art/build_all_assets.py`, `public/assets/catalog.json`):**
  - Implemented `tools/art/build_all_assets.py` supporting full builds as well as `--only`, `--skip-textures`, `--no-renders`, and `--catalog-only` incremental modes, merging train & structure metadata, computing exact triangle counts and SHA-256 seals into `public/assets/catalog.json` (29 assets), and running `gltf_gates.py` verification.
- **Runtime PBR Asset Loader & Tabletop Showcase (`src/assets/AssetLoader.ts`, `src/main.ts`):**
  - Implemented `AssetLoader` to fetch `catalog.json`, load & cache Three.js `GLTF` prototypes, wire packed `_orm.webp` across `aoMap`, `roughnessMap`, and `metalnessMap` (`THREE.NoColorSpace`, `anisotropy = 8`), enable `castShadow`/`receiveShadow`, and clone independent `AssetInstance`s with indexed `parts` and `sockets` while sharing GPU geometries/materials.
  - Updated `src/main.ts` to instantiate a live miniature showcase lineup of the 3 locomotives, rolling stock (including `prop_shipping_container` mounted on `car_flatbed_containers`'s `socket_cargo_0`), truss/girder/arch bridges, pre-sliced pier fracture chunks, modular glass skyscraper, brick tiers, and props on `DioramaPlinth`.
- **Asset Catalog & Loader Tests (`tests/asset-catalog.test.ts`):**
  - Added 4 Vitest tests verifying all 29 V1 asset IDs, `.gltf`/`.bin`/lossless `VP8L` `.webp` existence on disk, positive collision hulls, triangle ceilings, `parts`/`sockets`, `explosive`/`fractureChunkIds` contracts, SHA-256 seals, and `AssetLoader` ORM + prototype cloning behavior.

## Deviations from the brief
None.

## Implementation decisions
- **Targeted Bevel Segment Counts & Wheel Sides (`art/build_trains.py`, `art/build_structures.py`):** Kept `segments=2` bevels on primary hulls, cabs, slabs, and containers while using `segments=1` bevels on small repeating structural ribs, fasteners, and bogie brackets, and `16–20` wheel sides (multiples of 4 for exact `z = 0.0000 m` flange grounding) so every asset maintains crisp bevelled highlights well within locked triangle budgets.
- **Bevelled Pantograph Struts (`loco_bullet_hsr`):** Replaced the un-bevelled 3-point `swept_tube` pantograph arm with `bevel_box` struts so the glTF export satisfies strict MikkTSpace `|N·T| < 1e-3` orthogonality on every vertex.
- **Grounded Pre-Sliced Structural Modules (`min_y = 0.0000 m`):** Authored every structure, floor slab, curtain panel, and pier fracture chunk with its local base at `y = 0.0000 m` so every catalog entry passes the `|min_y| <= 0.03 m` grounding gate cleanly and stacks predictably in Sprint 3 stage assembly.

## What you need to do once
- None for Sprint 1 (`art/renders/` Workbench sheets and `art/.cache/` remain gitignored; run `python tools/art/build_all_assets.py` locally anytime to regenerate or inspect Workbench PNGs).

## What's deferred
- **Sprint 2:** 3D spline track & switch mesh/graph engine, articulated bogie yaw & wheelset rotation from velocity, hybrid on-rail to 6-DOF Rapier derailment, coupler jackknifing vs slinky slingshot, 4 throttle tiers, and `Heavy Iron` <-> `Cartoon Chaos` train physics.
- **Sprints 3–5:** Collapsing bridges & destructible skyscrapers, chain-reaction explosions & cargo bursts, 3 playable diorama stages, crash VFX + procedural WebAudio synth + cameras, and kid-friendly zero-reading HUD.

## Verification
- **`python tools/art/build_all_assets.py`:**
  - Result: **PASS** — built 25 lossless `.webp` PBR material sets (`77` files), exported 9 train assets + 20 structure/building/prop assets via headless Blender `5.2.2 LTS`, rendered 29 Workbench 4-view sheets to `art/renders/`, wrote `public/assets/catalog.json` (29 assets), and passed `29/29` mechanical glTF gates (`min_y = 0.0000 m` across all 29 assets).
- **`python tools/art/gltf_gates.py`:**
  - Result: **PASS** — `29/29` assets passed (`loco_diesel_heavy 9328/16000`, `loco_bullet_hsr 6472/15000`, `loco_steam_express 9552/16000`, `car_steam_tender 4404/8500`, `car_bullet_coach 4968/8500`, `car_boxcar_freight 4272/8500`, `car_tanker_fuel 4332/8800`, `car_flatbed_containers 4164/8500`, `car_hopper_coal 4404/8500`, `bridge_truss_span 3528/8000`, `bridge_girder_deck 2728/6500`, `bridge_arch_segment 2684/7000`, `bridge_pier_tall 292/4500`, `bridge_pier_chunk_base 198/3500`, `bridge_pier_chunk_mid 192/3500`, `bridge_pier_chunk_cap 286/3500`, `bldg_glass_column 372/1800`, `bldg_glass_floor_slab 396/3200`, `bldg_curtain_panel 484/2000`, `bldg_brick_tier 1716/5600`, `bldg_roof_mechanical 720/4800`, `prop_shipping_container 540/2400`, `prop_launch_ramp 264/2400`, `prop_fuel_barrel_cluster 908/2800`, `prop_concrete_barrier 136/900`, `prop_pine_tree 332/1800`, `prop_signal_gantry 1136/2800`, `prop_bowling_pin_giant 668/1800`, `prop_watermelon_giant 464/1600`).
- **Workbench Sheet Visual Inspection (`read_file` on `art/renders/*.png`):**
  - Inspected `loco_diesel_heavy_sheet.png`, `loco_steam_express_sheet.png`, `loco_bullet_hsr_sheet.png`, `bridge_truss_span_sheet.png`, `bridge_arch_segment_sheet.png`, `bridge_pier_chunk_mid_sheet.png`, `bldg_brick_tier_sheet.png`, `bldg_roof_mechanical_sheet.png`, `prop_launch_ramp_sheet.png`, `prop_fuel_barrel_cluster_sheet.png`, `prop_signal_gantry_sheet.png`, and `prop_bowling_pin_giant_sheet.png`. Confirmed clean proportions, bevel highlights, articulated bogies/wheelsets, fracture core rebar stubs, and clean ground contact.
- **`npm test` (`vitest run`):**
  - Result: **PASS** — `3 passed (3)` test files, `17 passed (17)` tests in `782ms` (`tests/asset-catalog.test.ts`: 4 passed; `tests/config-invariants.test.ts`: 6 passed; `tests/physics-world.test.ts`: 7 passed).
- **`npm run build` (`tsc --noEmit && vite build`):**
  - Result: **PASS** — zero TypeScript errors; Vite `8.4.2` built `dist/index.html` (`1.29 kB`), `dist/assets/index-CMdOvWNE.js` (`5,064.35 kB` / `1,854.79 kB` gzip), plus `dist/assets/catalog.json`, 29 `.gltf`/`.bin` models, and 77 `.webp` textures in `289ms`.
- **What was NOT checked and why:**
  - Live browser WebGL screenshot rendering of `src/main.ts` (`populateSprint1Showcase`) was not executed in an external headless browser in this Builder turn; `AssetLoader` material/ORM wiring, prototype cloning, and `vite build` asset bundling were verified via unit tests and `dist/` output checks, and live WebGL showcase rendering is ready for Verifier / preview inspection.
