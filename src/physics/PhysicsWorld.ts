import RAPIER from '@dimforge/rapier3d-compat';
import {
  DIORAMA_BOUNDS,
  type PhysicsModeConfig,
  type PhysicsModeId,
  SIMULATION_BUDGETS,
} from '../core/types';

export const FIXED_TIMESTEP_S = SIMULATION_BUDGETS.fixedTimestepS;
export const OUT_OF_BOUNDS_Y_M = DIORAMA_BOUNDS.outOfBoundsYM;
export const MAX_ACTIVE_DYNAMIC_BODIES = SIMULATION_BUDGETS.maxActiveDynamicBodies;

/**
 * Locked dual physics mode presets (Heavy Iron vs Cartoon Chaos)
 * per BUILD_BRIEF.md Section 7.2 & Research Note.
 */
export const PHYSICS_MODE_PRESETS: Readonly<Record<PhysicsModeId, PhysicsModeConfig>> = {
  heavy_iron: {
    id: 'heavy_iron',
    gravityY: -9.81,
    solverIterations: 8,
    carRestitution: 0.12,
    debrisRestitution: 0.15,
    friction: 0.65,
    couplerKind: 'stiff_breakable',
    couplerBreakImpulse: 280_000,
    couplerSpringStiffness: 4_500,
    impactImpulseMultiplier: 1.0,
    impactUpwardPop: 0.05,
    derailLateralGThreshold: 0.85,
    cargoBurstPool: 'realistic_freight',
  },
  cartoon_chaos: {
    id: 'cartoon_chaos',
    gravityY: -6.2,
    solverIterations: 4,
    carRestitution: 0.84,
    debrisRestitution: 0.88,
    friction: 0.24,
    couplerKind: 'elastic_slinky',
    couplerBreakImpulse: Number.POSITIVE_INFINITY,
    couplerSpringStiffness: 180,
    impactImpulseMultiplier: 2.6,
    impactUpwardPop: 0.65,
    derailLateralGThreshold: 1.15,
    cargoBurstPool: 'funny_props',
  },
};

export type PhysicsBodyRole = 'static' | 'car' | 'debris' | 'structure';

export interface TrackedBodyRecord {
  handle: number;
  role: PhysicsBodyRole;
  colliderHandles: number[];
  deactivatedOutOfBounds: boolean;
}

export interface PhysicsStepListener {
  onBeforeStep?: (dtSeconds: number) => void;
  onAfterStep?: (dtSeconds: number) => void;
  onPhysicsModeChanged?: (modeId: PhysicsModeId) => void;
}

export interface PhysicsWorldOptions {
  initialMode?: PhysicsModeId;
  createTabletopFloor?: boolean;
  onBodyOutOfBounds?: (bodyHandle: number, role: PhysicsBodyRole) => void;
}

let rapierInitPromise: Promise<void> | null = null;
let rapierInitialized = false;

/**
 * Idempotent async WASM initialization for @dimforge/rapier3d-compat.
 * Safe to call multiple times in browser startup and Vitest suites.
 */
export async function initRapier(): Promise<typeof RAPIER> {
  if (!rapierInitialized) {
    if (!rapierInitPromise) {
      rapierInitPromise = RAPIER.init().then(() => {
        rapierInitialized = true;
      });
    }
    await rapierInitPromise;
  }
  return RAPIER;
}

export class PhysicsWorld {
  private world: RAPIER.World;
  private modeConfig: PhysicsModeConfig;
  private accumulatorS = 0;
  private tickCount = 0;
  private readonly createTabletopFloor: boolean;
  private tabletopFloorBodyHandle: number | null = null;
  private readonly trackedBodies = new Map<number, TrackedBodyRecord>();
  private readonly stepListeners = new Set<PhysicsStepListener>();
  private readonly onBodyOutOfBounds?: (bodyHandle: number, role: PhysicsBodyRole) => void;
  private disposed = false;

  private constructor(options: PhysicsWorldOptions = {}) {
    if (!rapierInitialized) {
      throw new Error('PhysicsWorld requires await initRapier() or PhysicsWorld.create() first.');
    }
    const modeId = options.initialMode ?? 'heavy_iron';
    this.modeConfig = { ...PHYSICS_MODE_PRESETS[modeId] };
    this.createTabletopFloor = options.createTabletopFloor ?? true;
    this.onBodyOutOfBounds = options.onBodyOutOfBounds;
    this.world = this.buildFreshRapierWorld();
  }

  public static async create(options: PhysicsWorldOptions = {}): Promise<PhysicsWorld> {
    await initRapier();
    return new PhysicsWorld(options);
  }

  public get rawWorld(): RAPIER.World {
    this.assertNotDisposed();
    return this.world;
  }

  public get mode(): PhysicsModeId {
    return this.modeConfig.id;
  }

  public get config(): Readonly<PhysicsModeConfig> {
    return this.modeConfig;
  }

  public get fixedTimestepS(): number {
    return FIXED_TIMESTEP_S;
  }

  public get ticks(): number {
    return this.tickCount;
  }

  public get interpolationAlpha(): number {
    return this.accumulatorS / FIXED_TIMESTEP_S;
  }

  /**
   * Count of currently enabled dynamic rigid bodies in the world.
   */
  public get activeDynamicBodyCount(): number {
    this.assertNotDisposed();
    let count = 0;
    this.world.bodies.forEach((body) => {
      if (body.isDynamic() && body.isEnabled()) {
        count += 1;
      }
    });
    return count;
  }

  public get totalRigidBodyCount(): number {
    this.assertNotDisposed();
    return this.world.bodies.len();
  }

  public get totalColliderCount(): number {
    this.assertNotDisposed();
    return this.world.colliders.len();
  }

  public get totalImpulseJointCount(): number {
    this.assertNotDisposed();
    return this.world.impulseJoints.len();
  }

  public get floorBodyHandle(): number | null {
    return this.tabletopFloorBodyHandle;
  }

  /**
   * Live physics mode switch (Invariant #4): safely hot-swaps Heavy Iron <-> Cartoon Chaos
   * before launch or mid-crash without NaN-ing or resetting active trajectories.
   */
  public setPhysicsMode(modeId: PhysicsModeId): void {
    this.assertNotDisposed();
    const next = PHYSICS_MODE_PRESETS[modeId];
    this.modeConfig = { ...next };

    this.world.gravity = { x: 0, y: next.gravityY, z: 0 };
    this.world.numSolverIterations = next.solverIterations;

    for (const record of this.trackedBodies.values()) {
      const body = this.world.getRigidBody(record.handle);
      if (!body) {
        continue;
      }
      const restitution = this.restitutionForRole(record.role);
      const combineRule = this.restitutionCombineRuleForMode(this.modeConfig.id, record.role);
      for (const colHandle of record.colliderHandles) {
        const collider = this.world.getCollider(colHandle);
        if (collider) {
          collider.setRestitution(restitution);
          collider.setRestitutionCombineRule(combineRule);
          collider.setFriction(next.friction);
        }
      }
      if (body.isDynamic() && body.isEnabled() && !record.deactivatedOutOfBounds) {
        body.wakeUp();
      }
    }

    for (const listener of this.stepListeners) {
      listener.onPhysicsModeChanged?.(modeId);
    }
  }

  public addStepListener(listener: PhysicsStepListener): void {
    this.assertNotDisposed();
    this.stepListeners.add(listener);
  }

  public removeStepListener(listener: PhysicsStepListener): void {
    this.stepListeners.delete(listener);
  }

  /**
   * Creates a tracked rigid body + one or more colliders, automatically applying the active
   * PhysicsModeConfig restitution & friction and enforcing the dynamic body ceiling guardrail.
   */
  public createTrackedBody(
    bodyDesc: RAPIER.RigidBodyDesc,
    colliderDescs: RAPIER.ColliderDesc[],
    role: PhysicsBodyRole = 'debris',
  ): { body: RAPIER.RigidBody; colliders: RAPIER.Collider[] } {
    this.assertNotDisposed();

    const isDynamic = bodyDesc.status === RAPIER.RigidBodyType.Dynamic;
    if (isDynamic && this.activeDynamicBodyCount >= MAX_ACTIVE_DYNAMIC_BODIES) {
      throw new Error(
        `Dynamic rigid-body ceiling (${MAX_ACTIVE_DYNAMIC_BODIES}) reached; recycle debris before spawning.`,
      );
    }

    const body = this.world.createRigidBody(bodyDesc);
    const restitution = this.restitutionForRole(role);
    const combineRule = this.restitutionCombineRuleForMode(this.modeConfig.id, role);
    const colliderHandles: number[] = [];
    const colliders: RAPIER.Collider[] = [];

    for (const desc of colliderDescs) {
      desc.setRestitution(restitution);
      desc.setRestitutionCombineRule(combineRule);
      desc.setFriction(this.modeConfig.friction);
      const col = this.world.createCollider(desc, body);
      colliders.push(col);
      colliderHandles.push(col.handle);
    }

    this.trackedBodies.set(body.handle, {
      handle: body.handle,
      role,
      colliderHandles,
      deactivatedOutOfBounds: false,
    });

    return { body, colliders };
  }

  public createImpulseJoint(
    params: RAPIER.JointData,
    parent1: RAPIER.RigidBody,
    parent2: RAPIER.RigidBody,
    wakeUp = true,
  ): RAPIER.ImpulseJoint {
    this.assertNotDisposed();
    return this.world.createImpulseJoint(params, parent1, parent2, wakeUp);
  }

  public removeTrackedBody(bodyHandle: number): void {
    this.assertNotDisposed();
    this.trackedBodies.delete(bodyHandle);
    const body = this.world.getRigidBody(bodyHandle);
    if (body) {
      this.world.removeRigidBody(body);
    }
  }

  public isBodyDeactivatedOutOfBounds(bodyHandle: number): boolean {
    return this.trackedBodies.get(bodyHandle)?.deactivatedOutOfBounds ?? false;
  }

  /**
   * Fixed-timestep accumulator loop (1/60 s). Clamps frame delta so background tab
   * stalls never cause a spiral of death.
   */
  public step(frameDeltaSeconds: number, maxSubSteps = 5): number {
    this.assertNotDisposed();
    if (!Number.isFinite(frameDeltaSeconds) || frameDeltaSeconds <= 0) {
      return 0;
    }
    const clampedDelta = Math.min(frameDeltaSeconds, FIXED_TIMESTEP_S * maxSubSteps);
    this.accumulatorS += clampedDelta;

    let subStepsRun = 0;
    while (this.accumulatorS + 1e-9 >= FIXED_TIMESTEP_S && subStepsRun < maxSubSteps) {
      this.stepSingleTick();
      this.accumulatorS = Math.max(0, this.accumulatorS - FIXED_TIMESTEP_S);
      subStepsRun += 1;
    }
    return subStepsRun;
  }

  /**
   * Executes an exact number of fixed 1/60 s physics ticks (ideal for deterministic tests).
   */
  public stepFixed(ticks = 1): void {
    this.assertNotDisposed();
    for (let i = 0; i < ticks; i += 1) {
      this.stepSingleTick();
    }
  }

  /**
   * Deterministic 1-click reset (Invariant #3): frees the current Rapier WASM world
   * and instantiates a fresh, bit-identical world preserving the active PhysicsModeId.
   */
  public reset(): void {
    this.assertNotDisposed();
    this.stepListeners.clear();
    this.trackedBodies.clear();
    this.tabletopFloorBodyHandle = null;
    this.accumulatorS = 0;
    this.tickCount = 0;
    this.world.free();
    this.world = this.buildFreshRapierWorld();
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.stepListeners.clear();
    this.trackedBodies.clear();
    this.tabletopFloorBodyHandle = null;
    this.world.free();
    this.disposed = true;
  }

  private buildFreshRapierWorld(): RAPIER.World {
    const world = new RAPIER.World({ x: 0, y: this.modeConfig.gravityY, z: 0 });
    world.timestep = FIXED_TIMESTEP_S;
    world.lengthUnit = 1.0;
    world.numSolverIterations = this.modeConfig.solverIterations;

    if (this.createTabletopFloor) {
      const floorThicknessHalf = DIORAMA_BOUNDS.plinthThicknessM * 0.5;
      const floorBody = world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(0, -floorThicknessHalf, 0),
      );
      const floorColliderDesc = RAPIER.ColliderDesc.cuboid(
        DIORAMA_BOUNDS.halfWidthM,
        floorThicknessHalf,
        DIORAMA_BOUNDS.halfDepthM,
      )
        .setRestitution(0.1)
        .setFriction(this.modeConfig.friction);
      const floorCollider = world.createCollider(floorColliderDesc, floorBody);
      this.tabletopFloorBodyHandle = floorBody.handle;
      this.trackedBodies.set(floorBody.handle, {
        handle: floorBody.handle,
        role: 'static',
        colliderHandles: [floorCollider.handle],
        deactivatedOutOfBounds: false,
      });
    }

    return world;
  }

  private stepSingleTick(): void {
    for (const listener of this.stepListeners) {
      listener.onBeforeStep?.(FIXED_TIMESTEP_S);
    }
    this.world.step();
    this.tickCount += 1;
    this.deactivateOutOfBoundsBodies();
    for (const listener of this.stepListeners) {
      listener.onAfterStep?.(FIXED_TIMESTEP_S);
    }
  }

  /**
   * Invariant #5: Any dynamic object falling below y = -40 m off the tabletop edge
   * is cleanly deactivated so coordinates never overflow or waste solver islands.
   */
  private deactivateOutOfBoundsBodies(): void {
    this.world.bodies.forEach((body) => {
      if (!body.isDynamic() || !body.isEnabled()) {
        return;
      }
      const pos = body.translation();
      if (pos.y < OUT_OF_BOUNDS_Y_M) {
        body.setLinvel({ x: 0, y: 0, z: 0 }, false);
        body.setAngvel({ x: 0, y: 0, z: 0 }, false);
        body.setEnabled(false);

        const tracked = this.trackedBodies.get(body.handle);
        if (tracked) {
          tracked.deactivatedOutOfBounds = true;
          this.onBodyOutOfBounds?.(body.handle, tracked.role);
        } else {
          this.onBodyOutOfBounds?.(body.handle, 'debris');
        }
      }
    });
  }

  private restitutionForRole(role: PhysicsBodyRole): number {
    switch (role) {
      case 'car':
        return this.modeConfig.carRestitution;
      case 'debris':
      case 'structure':
        return this.modeConfig.debrisRestitution;
      case 'static':
        return 0.1;
    }
  }

  private restitutionCombineRuleForMode(
    modeId: PhysicsModeId,
    role: PhysicsBodyRole,
  ): RAPIER.CoefficientCombineRule {
    if (role !== 'static' && modeId === 'cartoon_chaos') {
      return RAPIER.CoefficientCombineRule.Max;
    }
    return RAPIER.CoefficientCombineRule.Average;
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new Error('PhysicsWorld has already been disposed.');
    }
  }
}

export { RAPIER };
