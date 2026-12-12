# Research Note: Articulated Train Derailment, Structural Collapse & Dual Physics Modes

- **Date:** 2026-12-11
- **Question:** How should we model track guidance, train derailment, coupler jackknifing, bridge collapse, and skyscraper destruction in Rapier3D so both **Heavy Iron (Realistic)** and **Cartoon Chaos (Funny)** feel deeply satisfying and stable at 60 FPS?
- **Sources:**
  - Rapier3D 0.21 impulse joints, rigid body damping, restitution, and contact force event APIs
  - `JamesIV4/art-pipeline` convex fracture & catalog collision contract (`docs/catalog-schema.md`, `kits/xcom/avgeo.py`)

## Findings

1. **Hybrid Spline-Guided On-Rail -> Full 6-DOF Derailment Transition:**
   - Pure flange-on-rail mesh collision at 100+ km/h in rigid-body physics suffers from tunnel/snag jitter on curved rails unless run at 500+ Hz.
   - Instead, industry train-crash games (*Derail Valley*, *Besiege* rail mods) use **kinematic/force-guided bogie tracking while `state === 'on_rail'`**, coupled with real Rapier dynamic rigid bodies and physical coupler joints:
     - While `on_rail`, each car's front and rear bogie positions track arc-length `s` along the active 3D track graph (respecting switch states, slope gravity `g * sin(theta)`, locomotive tractive force, and coupler tension/compression between adjacent cars).
     - Each physics tick checks **4 physical derailment triggers**:
       1. **External collision impulse** (`impulse > derailImpulseThreshold`) from hitting another train, ramp, boulder, building debris, or derailer block.
       2. **Centrifugal curve overspeed** (`v^2 * curvature > maxLateralAccel`, e.g., taking a sharp downtown switch at Rocket Overdrive!).
       3. **Missing/collapsed track support** (the bridge span or viaduct arch supporting track segment `segId` has fractured or dropped `> 0.35 m`).
       4. **Track dead-end / launch ramp exit** (train shoots off a ramp or broken bridge end into free flight!).
     - The instant a car derails, it transitions cleanly to **`state === 'derailed'`**—inheriting its exact linear and angular velocity as an unconstrained 6-DOF Rapier dynamic rigid body! Because adjacent cars are linked by physical Rapier coupler joints, one derailed car drags or jackknifes neighboring cars off the rails in a realistic chain reaction.

2. **Coupler Joint Mechanics (Accordion Jackknife vs. Slinky Chaos):**
   - Connecting `socket_coupler_rear` of car `i` to `socket_coupler_front` of car `i+1`:
     - **Heavy Iron Mode:** Spherical impulse joint + angular swing limit (`±32°` yaw, `±15°` pitch). When joint reaction force or jackknife angle exceeds `couplerBreakThreshold`, the coupler snaps (`world.removeImpulseJoint`), releasing metallic sparks and letting heavy freight cars accordion-pileup across the tracks!
     - **Cartoon Chaos Mode:** Spring impulse joint (`springJoint` with rest length `0.8 m`, stiffness `k = 180`, low damping) that **stretches like a giant slinky** up to `4×` length and slingshots trailing cars forward into the pileup!

3. **Load-Bearing Bridges & Domino Viaducts:**
   - Each bridge pier is composed of 2–3 stacked pre-fractured concrete blocks linked by breakable fixed joints (`pierJointThreshold`).
   - Bridge truss/girder spans rest on pier caps via breakable support joints and carry a `supportedTrackSegmentIds[]` reference.
   - When a train or explosion knocks out a lower pier (or an overloaded collision slams the span), the support joint breaks, the span becomes fully dynamic, twists under gravity, marks its track segments `collapsed = true`, and any oncoming train on the bridge plunges into the canyon!
   - In **Domino Viaduct Valley**, adjacent concrete arch piers are spaced at `0.62 × pierHeight` so one toppling pier strikes the next pier above its center of mass, creating a guaranteed, repeatable domino cascade.

4. **Destructible Skyscrapers Without 60-FPS Frame Drops:**
   - Spawning 300 awake rigid bodies at `t = 0` wastes frame budget and risks micro-settling wobble before impact.
   - Solution: Modular multi-story buildings (columns + floor slabs + glass curtain-wall panels, `16–28` rigid chunks per tower) start **sleeping / kinematically locked in structural integrity groups** until an impact exceeds `fractureImpulse` on any member chunk (or a lower support column is lost), immediately waking the structure and severing local structural bonds while spawning lightweight visual glass-shard & dust particles!

5. **Heavy Iron vs. Cartoon Chaos Parameter Matrix:**

| Parameter | Heavy Iron (Realistic) | Cartoon Chaos (Funny) |
|---|---|---|
| Gravity | `-9.81 m/s²` | `-6.20 m/s²` (floatier airtime) |
| Car / Debris Restitution | `0.08 – 0.18` (heavy steel thud) | `0.78 – 0.92` (rubber trampoline bounce!) |
| Friction | `0.55 – 0.75` | `0.25` (wild skids & spins) |
| Couplers | Stiff steel, snaps on severe jackknife | Unbreakable elastic slinky slingshot |
| Impact Knockback Multiplier | `1.0×` (true momentum `p = m·v`) | `2.6×` + upward pop impulse + spin torque |
| Cargo Burst on Car Smash | Coal/sparks/shipping containers | Giant bowling pins, oversized watermelons, bouncy crates |
| Audio Bank | Diesel rumble, steel crunch, horn, boom | Pitch-bent boings, bowling strike, slide whistle, honk |

## Decision

- Implement the hybrid spline-to-6-DOF derailment solver + Rapier impulse-joint couplers + structural support graph in TypeScript (`src/physics/`), covered by deterministic Vitest headless Rapier unit tests (`tests/physics.test.ts`).
- Drive both physics modes from a hot-swappable `PhysicsModeConfig` (`heavy_iron` | `cartoon_chaos`) that can even be toggled **mid-crash** without resetting the scene (instantly updating restitution, gravity, coupler springs, and audio!).

## Rejected

- **Mesh-trimesh wheel-flange collision for normal rail following:** Rejected due to high-speed tunneling and jitter at 60 Hz timestep.
- **Runtime CSG boolean mesh slicing in JS on impact:** Rejected because JS boolean slicing stalls frames (`40–120 ms` hitches); pre-authored Blender/convex chunks + structural joint breaking achieves zero-hitch 60 FPS collapse.
