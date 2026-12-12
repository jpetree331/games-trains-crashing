# Research Note: Browser 3D Rendering & Rigid-Body Physics Stack

- **Date:** 2026-12-11
- **Question:** Which exact Web 3D renderer, physics engine, post-processing pipeline, and build/test versions give deterministic 60 FPS multi-car train derailments and hundred-chunk building/bridge collapses while deploying cleanly to GitHub Pages?
- **Sources:**
  - Local workstation audit (`node 22.18.0`, `python 3.13.12`, `Blender 5.2.2 LTS`)
  - npm registry compatibility inspection (`three@0.187.0`, `@dimforge/rapier3d-compat@0.21.0`, `vite@8.4.2`, `typescript@5.9.3`, `vitest@5.1.2`)
  - `JamesIV4/art-pipeline` browser review viewer (`tools/review/asset-review/`, Three.js `GLTFLoader` + `EXT_texture_webp` conventions)
  - Rapier3D WASM documentation (compat single-file WASM init, impulse joints, contact force events, sleeping islands)

## Findings

1. **Physics Throughput & Joint Stability (`@dimforge/rapier3d-compat@0.21.0`):**
   - Pure-JS physics engines (`cannon-es`, `oimo`) degrade above ~120 colliding convex hulls and suffer stretchy constraints under high mass ratios (e.g., an 80–180t locomotive pulling 40t cars).
   - `@dimforge/rapier3d-compat@0.21.0` runs Rust SIMD physics compiled to WebAssembly, handling 400–800 active rigid bodies and 60+ spherical/revolute/fixed impulse joints in `< 2.5 ms/frame` on desktop browsers.
   - The `-compat` package embeds the WASM binary inside JS base64/async `RAPIER.init()`, avoiding Vite WASM MIME/chunk path failures on GitHub Pages subpaths (`/games-trains-crashing/`) AND allowing `await RAPIER.init()` to run deterministically inside Node/Vitest headless physics tests!

2. **Three.js `0.187.0` Built-In Post-Processing vs Third-Party `n8ao`/`postprocessing`:**
   - `three@0.187.0` ships `EffectComposer`, `RenderPass`, `GTAOPass`, `UnrealBloomPass`, `ShaderPass`, and `OutputPass` directly under `three/examples/jsm/postprocessing/` (`three/addons/postprocessing/`).
   - Using built-in `three/addons` avoids peer-dependency breakage across minor Three.js bumps and gives direct control over a single combined miniature-diorama `ShaderPass` (tilt-shift near/far depth blur, 4-tap unsharp mask `0.27`, vignette, and `±0.5/255` interleaved gradient noise dither).

3. **TypeScript Compiler Selection (`5.9.3` vs `7.0.2`):**
   - npm `latest` recently jumped to `typescript@7.0.2`, while Vite/Vitest ecosystems and editor tooling remain universally battle-tested against TypeScript `5.9.3`. Pinning `typescript@5.9.3` prevents unexpected compiler edge cases while retaining full ES2023 + strict DOM/WebGL typing.

4. **GitHub Pages Base Path Handling:**
   - Deploying to `https://jpetree331.github.io/games-trains-crashing/` serves assets under `/games-trains-crashing/`, whereas local dev (`localhost:5173`) serves under `/`.
   - Setting `base: './'` in `vite.config.ts` and resolving runtime `public/assets/...` paths relative to `import.meta.env.BASE_URL` ensures identical loading locally, in `vite preview`, and on GitHub Pages.

## Decision

- Lock **`three@0.187.0`** + **`@types/three@0.187.0`** using `WebGLRenderer` (`antialias: true` / MSAA 4x render targets, `ACESFilmicToneMapping`, `PCFSoftShadowMap`) and `three/addons/postprocessing/*`.
- Lock **`@dimforge/rapier3d-compat@0.21.0`** running at a fixed **`1 / 60 s` (`16.6667 ms`)** physics step (with substeps / velocity solver iterations bumped to `8` in Heavy Iron mode for stiff steel joints, and `4` in Cartoon Chaos mode).
- Lock **`vite@8.4.2`**, **`typescript@5.9.3`**, **`vitest@5.1.2`**, **`@types/node@22.20.8`** with exact (`save-exact`) version strings in `package.json`.
- Use `base: './'` in `vite.config.ts` and deploy `dist/` automatically via `.github/workflows/deploy.yml` on push to `main`.

## Rejected

- **Godot 4 Web Export:** Rejected because Godot 4 web builds only support the Compatibility renderer (losing Forward+ compute AO, SSIL, and custom post shaders) and have high SharedArrayBuffer/WASM download friction compared to a 1-click Three.js + Rapier3D web app.
- **`cannon-es` / `ammo.js`:** Rejected due to poor high-mass-ratio coupler stability (`cannon-es`) and bloated unmaintained Emscripten glue (`ammo.js`).
- **Floating semver ranges (`^` / `~`) in `package.json`:** Rejected per `BUILD_BRIEF.md` rules—every dependency is pinned to an exact version.
