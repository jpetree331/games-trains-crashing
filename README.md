# Trains Crashing

A 3D miniature-city train-crash and domino-chain-reaction physics sandbox built for kids and train enthusiasts—featuring realistic articulated locomotives, collapsing steel & concrete bridges, destructible skyscrapers, explosive fuel depots, procedural WebAudio, HDR crash VFX, and a **live toggle** between **Heavy Iron** (realistic physics) and **Cartoon Chaos** (bouncy physics).

**Play online (GitHub Pages):** `https://jpetree331.github.io/games-trains-crashing/`

---

## Features

### Dual Live Physics Modes (Toggle Pre-Launch or Mid-Crash!)
- **Heavy Iron (Realistic Physics):** Real-world gravity (`-9.81 m/s²`), high solver fidelity, low restitution (`0.12`), stiff breakable couplers that snap under jackknife shear for heavy accordion pileups, realistic freight container/coal spills, chorded air horns & steam whistles, and deep metallic crashes.
- **Cartoon Chaos (Funny Physics):** Lighter floaty gravity (`-6.20 m/s²`), rubbery super-bounce restitution (`0.84–0.88`), hyper-elastic slinky couplers that stretch and slingshot trailing cars into the wreck, upward pop impulses, exploding giant bowling pins & giant watermelons, comic star bursts, and pitch-wobbling cartoon boings & slide-honks.

### 3 Miniature-City Diorama Stages
1. **Canyon Steel Bridge (`canyon_bridge`):** Deep river gorge with reflective water, 3-span steel through-truss bridge on tall fractured concrete piers, lower riverside freight track passing right between the piers, cliff jump-ramp turnout, and water splash plumes.
2. **Downtown Skyscrapers (`downtown_crossing`):** Elevated approach dropping into a dense downtown block of 5 destructible glass & brick skyscrapers, central diamond rail intersection for T-bone collisions, shipping container yard, and plaza hotspots.
3. **Domino Viaduct Valley (`domino_viaduct`):** Multi-arch concrete viaduct curving down into an industrial fuel depot and twin towers—with a row of tall piers tuned at `0.62 × height` domino spacing to trigger a massive domino chain reaction into an explosive finale.

### 4 Realistic Articulated Train Consists
1. **Heavy Diesel Freight (`heavy_freight`):** GE/EMD wide-nose diesel locomotive pulling mixed boxcars, coal hoppers, and intermodal container flatcars.
2. **High-Speed Bullet Train (`bullet_express`):** Sleek aerodynamic duckbill HSR locomotive + streamlined passenger coaches.
3. **Explosive Tanker Train (`tanker_boom`):** Twin heavy diesel locomotives hauling pressurized explosive fuel tankers for massive chain-reaction detonations.
4. **Steam Express (`steam_northern`):** Classic 4-8-4 Northern steam locomotive + coal tender + boxcar/hopper consist with wheel-synced steam chuffs and 5-chime steam whistle.

### Kid-Friendly Zero-Reading Cockpit & 3D Hotspots
- **Oversized Tactile Icon Controls (`>= 56 px`):** Pick stages, trains, 4 throttle speeds (up to **4: Rocket Overdrive**), blow the horn, flip Heavy Iron / Cartoon Chaos, toggle `0.25x` Slow-Mo Bullet Time, cycle 3 cameras (Helicopter Orbit / Nose Cam / Crash Action Cam), toggle Tilt-Shift Miniature Lens & Mute, and 1-click **Instant Reset** (restores the entire city while keeping your train, switches, and placed obstacles).
- **Interactive 3D Track Switches & Obstacle Pads:** Tap glowing track switches directly in the 3D scene to flip rails (`0 <-> 1`), or tap obstacle hotspot pads to pop in a **Launch Ramp**, **Domino Tower**, **Explosive Barrels**, **Giant Bowling Pins**, or an **Oncoming Train**.
- **Crash Chaos Star Meter:** Earn **1 to 5 Golden Crash Stars** that pop and chime as cars derail, bridges collapse, skyscrapers topple, and fuel tankers explode.

---

## Controls (Kids, Touch, Mouse & Keyboard)

### Touch & Mouse
- **Tap any big icon button:** Switch stage, train, speed (`1–4`), Horn, Physics Mode, Launch/Stop, Slow-Mo, Camera, or Instant Reset.
- **Drag on 3D city:** Orbit camera (`Right-drag` or `Shift+Drag` pans; `Pinch` or `Scroll` zooms). Camera bounds keep the miniature city safely framed.
- **Short tap on a 3D Track Switch beacon:** Flips track turnout direction (`Main` <-> `Branch`).
- **Short tap on a 3D Hotspot Pad:** Opens the 1-click obstacle icon bubble.

### Keyboard Shortcuts
| Key | Action |
|---|---|
| `Space` | **Launch** train (or toggle **0.25x Slow-Mo Bullet Time** once launched) |
| `H` | Blast **Train Horn** / Steam Whistle / Cartoon Honk |
| `R` | **Instant Reset** (preserves stage, train, mode, switches & obstacles) |
| `P` | Toggle **Heavy Iron** <-> **Cartoon Chaos** physics (works mid-crash!) |
| `C` *(or `V`)* | Cycle **Camera** (`Helicopter` -> `Nose Cam` -> `Action Cam`) |
| `1` – `4` | Set **Throttle** (`1` Cruise, `2` Fast, `3` Full Speed, `4` Rocket Overdrive) |
| `F` | Toggle **0.25x Slow-Mo Bullet Time** |
| `T` | Toggle primary **Track Switch** |
| `X` | Cycle first **Hotspot Obstacle** |
| `M` | Mute / Unmute **Audio** |
| `L` | Toggle **Tilt-Shift Miniature Lens** |

---

## Local Development

Requires **Node.js 22+** and **npm**.

```bash
# Install exact pinned dependencies
npm install

# Start Vite dev server (http://localhost:5173)
npm run dev

# Run unit, physics, stage, VFX/audio/camera & controller tests
npm test

# Typecheck and build static bundle into dist/
npm run build

# Preview production build (http://localhost:4173)
npm run preview
```

---

## 3D Asset Pipeline (Headless Blender 5.2 LTS)

All 29 runtime `.gltf` + `.bin` + lossless `.webp` PBR models under `public/assets/` are generated deterministically via headless **Blender 5.2.2 LTS** and Python 3.13 (`numpy`, `Pillow`, `opencv-python`, `pyyaml`):

```bash
# Rebuild all PBR textures, trains, bridges, buildings & props + Workbench inspection sheets
python tools/art/build_all_assets.py

# Run mechanical glTF, tangent, grounding, lossless WebP & SHA-256 catalog gates
python tools/art/gltf_gates.py
```

---

## Deployment (GitHub Pages)

The repository is 100% static client-side (`base: './'` in `vite.config.ts`, zero external CDN or backend dependencies).
Pushing to `main` triggers [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml), which runs `npm ci`, `npm test`, `npm run build`, and deploys `./dist` to GitHub Pages (`https://jpetree331.github.io/games-trains-crashing/`).
