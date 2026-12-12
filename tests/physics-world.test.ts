import { describe, expect, it } from 'vitest';
import {
  FIXED_TIMESTEP_S,
  initRapier,
  MAX_ACTIVE_DYNAMIC_BODIES,
  OUT_OF_BOUNDS_Y_M,
  PHYSICS_MODE_PRESETS,
  PhysicsWorld,
  RAPIER,
} from '../src/physics/PhysicsWorld';

function spawnTwoCarCoupledPair(world: PhysicsWorld): {
  lead: RAPIER.RigidBody;
  trail: RAPIER.RigidBody;
} {
  const { body: lead } = world.createTrackedBody(
    RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 2.2, 0).setLinvel(18, 0, 2.5),
    [RAPIER.ColliderDesc.cuboid(1.5, 1.8, 6.5).setDensity(900)],
    'car',
  );
  const { body: trail } = world.createTrackedBody(
    RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 2.2, -14.2).setLinvel(18, 0, -1.5),
    [RAPIER.ColliderDesc.cuboid(1.5, 1.8, 6.5).setDensity(750)],
    'car',
  );
  world.createImpulseJoint(
    RAPIER.JointData.spherical({ x: 0, y: -0.5, z: -6.8 }, { x: 0, y: -0.5, z: 6.8 }),
    lead,
    trail,
    true,
  );
  return { lead, trail };
}

describe('PhysicsWorld (Rapier3D 0.21 fixed-step simulation)', () => {
  it('initializes Rapier WASM idempotently and configures fixed 1/60s world with tabletop floor', async () => {
    const r1 = await initRapier();
    const r2 = await initRapier();
    expect(r1).toBe(r2);

    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    expect(pw.mode).toBe('heavy_iron');
    expect(pw.fixedTimestepS).toBeCloseTo(1 / 60, 8);
    expect(pw.rawWorld.timestep).toBeCloseTo(FIXED_TIMESTEP_S, 8);
    expect(pw.rawWorld.numSolverIterations).toBe(PHYSICS_MODE_PRESETS.heavy_iron.solverIterations);
    expect(pw.floorBodyHandle).not.toBeNull();
    expect(pw.totalRigidBodyCount).toBe(1);
    expect(pw.activeDynamicBodyCount).toBe(0);
    pw.dispose();
  });

  it('produces bit-identical trajectories across deterministic fixed-step runs', async () => {
    const runTrajectory = async (): Promise<number[]> => {
      const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
      const { lead, trail } = spawnTwoCarCoupledPair(pw);
      const { body: obstacle } = pw.createTrackedBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(12, 2.0, 1.0),
        [RAPIER.ColliderDesc.cuboid(2.0, 2.0, 2.0).setDensity(1200)],
        'structure',
      );

      pw.stepFixed(150);

      const lp = lead.translation();
      const tp = trail.translation();
      const op = obstacle.translation();
      const snapshot = [lp.x, lp.y, lp.z, tp.x, tp.y, tp.z, op.x, op.y, op.z];
      pw.dispose();
      return snapshot;
    };

    const runA = await runTrajectory();
    const runB = await runTrajectory();
    expect(runA).toEqual(runB);
    expect(runA.every((v) => Number.isFinite(v))).toBe(true);
  });

  it('steps via frame-delta accumulator and clamps stall frames cleanly', async () => {
    const pw = await PhysicsWorld.create();
    // Half a tick advances accumulator without stepping
    expect(pw.step(FIXED_TIMESTEP_S * 0.5)).toBe(0);
    expect(pw.ticks).toBe(0);
    expect(pw.interpolationAlpha).toBeCloseTo(0.5, 4);

    // Another 0.6 tick crosses 1/60s threshold and runs 1 fixed step
    expect(pw.step(FIXED_TIMESTEP_S * 0.6)).toBe(1);
    expect(pw.ticks).toBe(1);

    // Massive 2-second tab-stall frame clamps to maxSubSteps (default 5)
    expect(pw.step(2.0, 5)).toBe(5);
    expect(pw.ticks).toBe(6);
    pw.dispose();
  });

  it('switches live between heavy_iron and cartoon_chaos pre-launch and mid-crash without NaNs', async () => {
    // 1. Compare bounce height between Heavy Iron and Cartoon Chaos
    const measurePeakBounceY = async (mode: 'heavy_iron' | 'cartoon_chaos'): Promise<number> => {
      const pw = await PhysicsWorld.create({ initialMode: mode });
      const { body } = pw.createTrackedBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 8.0, 0),
        [RAPIER.ColliderDesc.ball(1.0).setDensity(500)],
        'car',
      );
      let hitFloor = false;
      let peakReboundY = 0;
      for (let i = 0; i < 180; i += 1) {
        pw.stepFixed(1);
        const y = body.translation().y;
        const vy = body.linvel().y;
        if (y < 1.3 && vy > 0) {
          hitFloor = true;
        }
        if (hitFloor && y > peakReboundY) {
          peakReboundY = y;
        }
      }
      pw.dispose();
      return peakReboundY;
    };

    const heavyRebound = await measurePeakBounceY('heavy_iron');
    const cartoonRebound = await measurePeakBounceY('cartoon_chaos');
    expect(cartoonRebound).toBeGreaterThan(heavyRebound + 2.0);

    // 2. Live mid-crash mode toggle stress check (zero NaNs, live collider & gravity update)
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
    const { lead, trail } = spawnTwoCarCoupledPair(pw);
    const { colliders: debrisCols, body: debrisBody } = pw.createTrackedBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(8, 2.0, 0.5),
      [RAPIER.ColliderDesc.cuboid(1.2, 1.2, 1.2).setDensity(600)],
      'debris',
    );

    pw.stepFixed(25);
    pw.setPhysicsMode('cartoon_chaos');
    expect(pw.mode).toBe('cartoon_chaos');
    expect(pw.rawWorld.gravity.y).toBeCloseTo(PHYSICS_MODE_PRESETS.cartoon_chaos.gravityY, 5);
    expect(pw.rawWorld.numSolverIterations).toBe(PHYSICS_MODE_PRESETS.cartoon_chaos.solverIterations);
    expect(debrisCols[0].restitution()).toBeCloseTo(
      PHYSICS_MODE_PRESETS.cartoon_chaos.debrisRestitution,
      5,
    );
    expect(debrisCols[0].friction()).toBeCloseTo(PHYSICS_MODE_PRESETS.cartoon_chaos.friction, 5);

    pw.stepFixed(45);
    pw.setPhysicsMode('heavy_iron');
    expect(pw.mode).toBe('heavy_iron');
    expect(debrisCols[0].restitution()).toBeCloseTo(
      PHYSICS_MODE_PRESETS.heavy_iron.debrisRestitution,
      5,
    );
    pw.stepFixed(45);

    for (const b of [lead, trail, debrisBody]) {
      const p = b.translation();
      const r = b.rotation();
      const v = b.linvel();
      expect([p.x, p.y, p.z, r.x, r.y, r.z, r.w, v.x, v.y, v.z].every(Number.isFinite)).toBe(true);
    }
    pw.dispose();
  });

  it('deactivates dynamic bodies falling below y = -40 m off the tabletop edge (Invariant #5)', async () => {
    const deactivatedHandles: number[] = [];
    const pw = await PhysicsWorld.create({
      initialMode: 'heavy_iron',
      onBodyOutOfBounds: (handle) => deactivatedHandles.push(handle),
    });

    // Spawn outside the 220m x 160m tabletop (halfWidth = 110m) so it falls into the void
    const { body } = pw.createTrackedBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(125, 1.0, 0).setLinvel(0, -15, 0),
      [RAPIER.ColliderDesc.ball(0.8)],
      'debris',
    );
    expect(pw.activeDynamicBodyCount).toBe(1);

    pw.stepFixed(160);

    expect(body.translation().y).toBeLessThan(OUT_OF_BOUNDS_Y_M);
    expect(body.isEnabled()).toBe(false);
    expect(pw.isBodyDeactivatedOutOfBounds(body.handle)).toBe(true);
    expect(deactivatedHandles).toContain(body.handle);
    expect(pw.activeDynamicBodyCount).toBe(0);
    pw.dispose();
  });

  it('enforces the 600 active dynamic rigid-body guardrail ceiling', async () => {
    const pw = await PhysicsWorld.create({ createTabletopFloor: false });
    for (let i = 0; i < MAX_ACTIVE_DYNAMIC_BODIES; i += 1) {
      pw.createTrackedBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation((i % 25) * 2, 5 + Math.floor(i / 25) * 2, 0),
        [RAPIER.ColliderDesc.ball(0.4)],
        'debris',
      );
    }
    expect(pw.activeDynamicBodyCount).toBe(MAX_ACTIVE_DYNAMIC_BODIES);
    expect(() =>
      pw.createTrackedBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 100, 0),
        [RAPIER.ColliderDesc.ball(0.4)],
        'debris',
      ),
    ).toThrow(/ceiling/);
    pw.dispose();
  });

  it('runs 25 consecutive Launch -> Crash -> Reset cycles cleanly with zero leaks and exact determinism', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    let cycle1FinalX = 0;
    let cycle25FinalX = 0;

    for (let cycle = 1; cycle <= 25; cycle += 1) {
      expect(pw.totalRigidBodyCount).toBe(1); // Only the static tabletop floor
      expect(pw.totalColliderCount).toBe(1);
      expect(pw.totalImpulseJointCount).toBe(0);
      expect(pw.ticks).toBe(0);

      const { lead } = spawnTwoCarCoupledPair(pw);
      for (let d = 0; d < 8; d += 1) {
        pw.createTrackedBody(
          RAPIER.RigidBodyDesc.dynamic().setTranslation(10 + d * 1.1, 1.5 + (d % 3) * 1.4, 0),
          [RAPIER.ColliderDesc.cuboid(0.6, 0.6, 0.6).setDensity(700)],
          'debris',
        );
      }

      expect(pw.activeDynamicBodyCount).toBe(10);
      expect(pw.totalImpulseJointCount).toBe(1);

      pw.stepFixed(60);

      if (cycle === 1) {
        cycle1FinalX = lead.translation().x;
      }
      if (cycle === 25) {
        cycle25FinalX = lead.translation().x;
      }

      pw.reset();
    }

    expect(pw.totalRigidBodyCount).toBe(1);
    expect(pw.totalColliderCount).toBe(1);
    expect(pw.totalImpulseJointCount).toBe(0);
    expect(pw.activeDynamicBodyCount).toBe(0);
    expect(cycle25FinalX).toBe(cycle1FinalX);
    pw.dispose();
  });
});
