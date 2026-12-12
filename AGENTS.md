# AGENTS.md — Trains Crashing (3D Miniature-City Train Physics Game)

## 1. What This Project Is
**Trains Crashing** (`games-trains-crashing`) is a browser-based 3D miniature-city train-crash and domino-chain-reaction physics game built for kids (4-year-old + older sibling) and adults who love watching realistic trains smash through collapsing steel bridges, concrete viaducts, and destructible skyscrapers—with a live toggle between **Heavy Iron (Realistic Physics)** and **Cartoon Chaos (Funny Physics)**.

- **Repository:** `https://github.com/jpetree331/games-trains-crashing.git` (public)
- **Deploy Target:** GitHub Pages (`https://jpetree331.github.io/games-trains-crashing/`)
- **Art Methodology:** Adapted from `JamesIV4/art-pipeline` — deterministic headless Blender 5.2 procedural hard-surface meshes (2-segment bevels + `WeightedNormal` + MikkTSpace tangents), realistic PBR lossless WebP textures, graded neutral-grey reflection sky (`0.50 / 0.42 / 0.25`) for true-metal gleaming steel, dual-scale AO, HDR bloom, and optional tilt-shift miniature lens.

## 2. Where the Other Docs Live (Read Before Any Work)
1. [`HOW_I_WORK.md`](./HOW_I_WORK.md) — Role split (Architect / Builder / Verifier), sprint contract, report template.
2. [`BUILD_BRIEF.md`](./BUILD_BRIEF.md) — **Standing technical contract**: pinned stack versions, ports, autonomy clause, invariants, locked decisions, schemas, guardrails.
3. [`trains_crashing_master_plan.md`](./trains_crashing_master_plan.md) — Numbered sprint blocks (`Sprint 0`..`Sprint 5`) and independent `Verify` blocks.
4. `docs/research/` — Pre-code architectural & art-pipeline research notes.
5. `docs/reports/` — Sprint history (`sprint-0.md`, `sprint-1.md`, …).

## 3. How to Run, Test & Build
- **Install dependencies:** `npm install` (exact pinned versions in `package.json`)
- **Dev server:** `npm run dev` (claims port `5173`, strict port)
- **Unit & integration tests:** `npm test` (`vitest run`)
- **Typecheck + production build:** `npm run build` (`tsc --noEmit && vite build`)
- **Preview production build:** `npm run preview` (claims port `4173`)
- **Build 3D assets (headless Blender 5.2):** `python tools/art/build_all_assets.py`
- **Run mechanical 3D glTF & catalog gates:** `python tools/art/gltf_gates.py`

## 4. Environment & Windows Workstation Gotchas
- **OS / Shell:** Windows + PowerShell. In PowerShell 5.1, avoid bash-isms; check exit codes cleanly.
- **Blender 5.2 LTS:** Installed at `E:\Program Files\Blender Foundation\Blender 5.2\blender.exe`. Always invoke headless with `--background --factory-startup --python <script.py> -- <args>`. Runs inside the standard sandbox.
- **Python 3.13:** `python` on `PATH` has `numpy 2.4.3`, `Pillow 12.3.0` (supports lossless WebP `exact=True`), `opencv-python 4.13.0`, and `pyyaml 6.0.3` pre-installed. Runs inside the standard sandbox.
- **Local Web Servers & Windows Sandbox:** A server started inside the Windows command sandbox is only reachable from the same command process. If starting `vite` for external browser/subagent inspection, start the server process with `BypassSandbox: true` and stop it when finished.
- **Git Push / Network Commands:** Standard sandbox has no outbound network; run `npm install` and `git push` with `BypassSandbox: true`.

## 5. Hard Rules
- **Never commit directly to `main` from a Builder thread.** Work on `sprint-N`, write `docs/reports/sprint-N.md`, commit `"Sprint N: <summary>"`, and push `origin sprint-N`. Only merge into `main` after an independent Verifier returns `VERDICT: PASS`.
- **Never change pinned package versions** in `BUILD_BRIEF.md` / `package.json` without an approved Architect brief update.
- **Never commit secrets, API keys, `.blend1` backups, or raw multi-hundred-MB CC0 zip caches.**
- **Every 3D runtime asset** under `public/assets/models/` must pass `python tools/art/gltf_gates.py` (valid normals, finite MikkTSpace tangents, triangle ceiling, socket integrity, lossless WebP textures, catalog registration).
