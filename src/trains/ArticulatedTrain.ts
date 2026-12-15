import * as THREE from 'three';
import type { AssetInstance, AssetLoader } from '../assets/AssetLoader';
import type { PhysicsModeId, ThrottleLevel, TrainConsistId } from '../core/types';
import { type PhysicsStepListener, PhysicsWorld, RAPIER } from '../physics/PhysicsWorld';
import type { TrackSplineGraph } from '../tracks/TrackSplineGraph';
import { hasActiveContact } from '../destruction/DestructionTypes';
import { type CarAssetSpec, getTrainConsistSpec, type TrainConsistSpec } from './TrainConsists';

export type TrainCarRailState = 'on_rail' | 'derailed';

export type DerailmentReason =
  | 'none'
  | 'collision_impulse'
  | 'curve_overspeed'
  | 'collapsed_structure'
  | 'ramp_exit'
  | 'dead_end'
  | 'coupler_drag';

export type TrainEvent =
  | {
      kind: 'car_derailed';
      consistId: TrainConsistId;
      carIndex: number;
      reason: DerailmentReason;
      position: [number, number, number];
      speedMps: number;
    }
  | {
      kind: 'coupler_snapped';
      consistId: TrainConsistId;
      couplerIndex: number;
      position: [number, number, number];
    }
  | {
      kind: 'car_impact';
      consistId: TrainConsistId;
      carIndex: number;
      position: [number, number, number];
      deltaV: number;
    };

export type TrainEventListener = (event: TrainEvent) => void;

export interface TrainCarState {
  readonly index: number;
  readonly spec: CarAssetSpec;
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  state: TrainCarRailState;
  derailReason: DerailmentReason;
  segmentId: string;
  s: number;
  speedMps: number;
  wheelAngleRad: number;
  readonly bogieFrontZ: number;
  readonly bogieRearZ: number;
  readonly frontCouplerLocal: THREE.Vector3;
  readonly rearCouplerLocal: THREE.Vector3;
  readonly headlightLocal: THREE.Vector3;
  readonly exhaustLocal: THREE.Vector3;
  visual: AssetInstance | null;
  cargoVisual: AssetInstance | null;
  expectedLinvel: THREE.Vector3;
  prevLinvel: THREE.Vector3;
  lastForwardDir: THREE.Vector3;
  impactCooldownS: number;
  hasAppliedCartoonImpactBoost: boolean;
}

export interface CouplerState {
  readonly index: number;
  readonly frontCarIndex: number;
  readonly rearCarIndex: number;
  kind: 'stiff_breakable' | 'elastic_slinky';
  broken: boolean;
  restLengthM: number;
  maxStretchM: number;
  currentStretchM: number;
  jackknifeAngleRad: number;
  anchor1: THREE.Vector3;
  anchor2: THREE.Vector3;
  joint: RAPIER.ImpulseJoint | null;
  usingSpherical: boolean;
}

export interface ArticulatedTrainOptions {
  consistId: TrainConsistId;
  startSegmentId: string;
  startS: number;
  throttle?: ThrottleLevel;
  /** Travel direction along spline (+1 = forward along increasing s, -1 = reverse/oncoming). */
  direction?: 1 | -1;
  /** Optional initial speed in m/s (useful for rolling starts or tests). */
  initialSpeedMps?: number;
  launched?: boolean;
  /** Optional pre-loaded AssetInstances aligned 1:1 with consist.cars. */
  carVisuals?: AssetInstance[];
  /** Optional cargo AssetInstances keyed by car index (e.g. shipping container on flatbed). */
  cargoVisuals?: Map<number, AssetInstance>;
}

const COUPLER_GAP_M = 0.26;
const JACKKNIFE_BREAK_ANGLE_RAD = 0.48; // ~27.5 deg
const JACKKNIFE_BREAK_STRETCH_M = 2.1;
const SLINKY_REST_LENGTH_M = 0.85;
const SLINKY_MAX_STRETCH_MULT = 4.0;

const _tmpVecA = new THREE.Vector3();
const _tmpVecB = new THREE.Vector3();
const _tmpVecC = new THREE.Vector3();
const _tmpQuatA = new THREE.Quaternion();
const _tmpQuatB = new THREE.Quaternion();
const _tmpQuatFlip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

function isFiniteVec3(v: { x: number; y: number; z: number }): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

/**
 * Computes angular velocity vector required to rotate `current` into `target` in `dt` seconds.
 */
function computeAngularVelocityToTarget(
  current: RAPIER.Rotation,
  target: THREE.Quaternion,
  dt: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  _tmpQuatA.set(current.x, current.y, current.z, current.w).normalize();
  _tmpQuatB.copy(target).multiply(_tmpQuatA.invert());
  if (_tmpQuatB.w < 0) {
    _tmpQuatB.set(-_tmpQuatB.x, -_tmpQuatB.y, -_tmpQuatB.z, -_tmpQuatB.w);
  }
  const wClamped = THREE.MathUtils.clamp(_tmpQuatB.w, -1, 1);
  const angle = 2 * Math.acos(wClamped);
  if (angle < 1e-5 || dt <= 0) {
    return out.set(0, 0, 0);
  }
  const s = Math.sqrt(Math.max(1e-12, 1 - wClamped * wClamped));
  const rate = Math.min(angle / dt, 18.0);
  return out.set((_tmpQuatB.x / s) * rate, (_tmpQuatB.y / s) * rate, (_tmpQuatB.z / s) * rate);
}

/**
 * Multi-car articulated train with:
 * - Exact socket_coupler_front / socket_coupler_rear spacing
 * - Bogie yaw alignment & velocity-proportional wheelset rotation
 * - Hybrid spline-guided on_rail -> full 6-DOF Rapier derailment across all 4 triggers
 * - Heavy Iron stiff breakable spherical couplers vs Cartoon Chaos 4x elastic slinky springs
 */
export class ArticulatedTrain {
  public readonly consist: TrainConsistSpec;
  public readonly direction: 1 | -1;
  public readonly cars: TrainCarState[] = [];
  public readonly couplers: CouplerState[] = [];
  public readonly visualGroup = new THREE.Group();

  private readonly physicsWorld: PhysicsWorld;
  private readonly trackGraph: TrackSplineGraph;
  private readonly stepListener: PhysicsStepListener;
  private readonly eventListeners = new Set<TrainEventListener>();
  private readonly carBodyHandles = new Set<number>();
  private readonly carColliderHandles = new Set<number>();

  private throttleLevel: ThrottleLevel;
  private isLaunched: boolean;
  private disposed = false;

  public constructor(
    physicsWorld: PhysicsWorld,
    trackGraph: TrackSplineGraph,
    options: ArticulatedTrainOptions,
  ) {
    this.physicsWorld = physicsWorld;
    this.trackGraph = trackGraph;
    this.consist = getTrainConsistSpec(options.consistId);
    this.direction = options.direction ?? 1;
    this.throttleLevel = options.throttle ?? 2;
    this.isLaunched = options.launched ?? false;
    this.visualGroup.name = `Train_${this.consist.id}`;

    const initialSpeed = options.initialSpeedMps ?? 0;

    const startSample = this.trackGraph.sampleSegment(options.startSegmentId, options.startS);
    let cursorSegId = startSample.segmentId;
    let cursorS = startSample.s;

    for (let i = 0; i < this.consist.cars.length; i += 1) {
      const spec = this.consist.cars[i];
      const visual = options.carVisuals?.[i] ?? null;
      const cargoVisual = options.cargoVisuals?.get(i) ?? null;

      // Read exact coupler & bogie offsets from glTF visual sockets/parts when available
      const frontCouplerSock = visual?.getSocket('socket_coupler_front');
      const rearCouplerSock = visual?.getSocket('socket_coupler_rear');
      const headlightSock = visual?.getSocket('socket_headlight');
      const exhaustSock = visual?.getSocket('socket_exhaust');
      const frontCouplerLocal = frontCouplerSock
        ? frontCouplerSock.position.clone()
        : new THREE.Vector3(0, spec.couplerY, spec.frontCouplerZ);
      const rearCouplerLocal = rearCouplerSock
        ? rearCouplerSock.position.clone()
        : new THREE.Vector3(0, spec.couplerY, spec.rearCouplerZ);
      const headlightLocal = headlightSock
        ? headlightSock.position.clone()
        : new THREE.Vector3(
            ...(spec.headlightOffset ?? [0, spec.halfExtents[1] * 1.45, spec.frontCouplerZ * 0.78]),
          );
      const exhaustLocal = exhaustSock
        ? exhaustSock.position.clone()
        : new THREE.Vector3(
            ...(spec.exhaustOffset ?? [0, spec.halfExtents[1] * 1.95, 0]),
          );

      const bogieFrontPart = visual?.getPart('bogie_front');
      const bogieRearPart = visual?.getPart('bogie_rear');
      const bogieFrontZ = bogieFrontPart ? bogieFrontPart.position.z : spec.bogieFrontZ;
      const bogieRearZ = bogieRearPart ? bogieRearPart.position.z : spec.bogieRearZ;

      if (i > 0) {
        const prev = this.cars[i - 1];
        const spacing =
          Math.abs(prev.rearCouplerLocal.z) + Math.abs(frontCouplerLocal.z) + COUPLER_GAP_M;
        const backRes = this.trackGraph.advance(
          prev.segmentId,
          prev.s,
          -this.direction * spacing,
        );
        cursorSegId = backRes.segmentId;
        cursorS = backRes.sample.s;
      }

      const sample =
        i === 0 ? startSample : this.trackGraph.sampleSegment(cursorSegId, cursorS);
      const spawnQuat = sample.quaternion.clone();
      if (this.direction === -1) {
        spawnQuat.multiply(_tmpQuatFlip);
      }
      const forwardDir = sample.tangent.clone().multiplyScalar(this.direction);

      const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(sample.position.x, sample.position.y, sample.position.z)
        .setRotation({ x: spawnQuat.x, y: spawnQuat.y, z: spawnQuat.z, w: spawnQuat.w })
        .setGravityScale(0.0)
        .setLinearDamping(0.06)
        .setAngularDamping(0.16)
        .setCcdEnabled(true);

      const [hx, hy, hz] = spec.halfExtents;
      const [cx, cy, cz] = spec.colliderCenter;
      const colDesc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(cx, cy, cz)
        .setMass(spec.massKg);

      const { body, colliders } = this.physicsWorld.createTrackedBody(bodyDesc, [colDesc], 'car');
      const collider = colliders[0];
      this.carBodyHandles.add(body.handle);
      this.carColliderHandles.add(collider.handle);

      if (initialSpeed !== 0) {
        body.setLinvel(
          {
            x: forwardDir.x * initialSpeed,
            y: forwardDir.y * initialSpeed,
            z: forwardDir.z * initialSpeed,
          },
          true,
        );
      }

      if (visual) {
        visual.root.position.copy(sample.position);
        visual.root.quaternion.copy(spawnQuat);
        this.visualGroup.add(visual.root);
        if (cargoVisual) {
          const cargoSocket = visual.getSocket('socket_cargo_0');
          if (cargoSocket) {
            cargoSocket.add(cargoVisual.root);
          } else {
            visual.root.add(cargoVisual.root);
          }
        }
      }

      this.cars.push({
        index: i,
        spec,
        body,
        collider,
        state: 'on_rail',
        derailReason: 'none',
        segmentId: sample.segmentId,
        s: sample.s,
        speedMps: initialSpeed,
        wheelAngleRad: 0,
        bogieFrontZ,
        bogieRearZ,
        frontCouplerLocal,
        rearCouplerLocal,
        headlightLocal,
        exhaustLocal,
        visual,
        cargoVisual,
        expectedLinvel: forwardDir.clone().multiplyScalar(initialSpeed),
        prevLinvel: forwardDir.clone().multiplyScalar(initialSpeed),
        lastForwardDir: forwardDir,
        impactCooldownS: 0,
        hasAppliedCartoonImpactBoost: false,
      });
    }

    // Create Rapier coupler joints between adjacent cars
    for (let i = 0; i < this.cars.length - 1; i += 1) {
      const frontCar = this.cars[i];
      const rearCar = this.cars[i + 1];
      const anchor1 = new THREE.Vector3(
        0,
        frontCar.rearCouplerLocal.y,
        frontCar.rearCouplerLocal.z - COUPLER_GAP_M * 0.5,
      );
      const anchor2 = new THREE.Vector3(
        0,
        rearCar.frontCouplerLocal.y,
        rearCar.frontCouplerLocal.z + COUPLER_GAP_M * 0.5,
      );

      const coupler: CouplerState = {
        index: i,
        frontCarIndex: i,
        rearCarIndex: i + 1,
        kind: this.physicsWorld.config.couplerKind,
        broken: false,
        restLengthM:
          this.physicsWorld.mode === 'cartoon_chaos' ? SLINKY_REST_LENGTH_M : COUPLER_GAP_M,
        maxStretchM:
          this.physicsWorld.mode === 'cartoon_chaos'
            ? SLINKY_REST_LENGTH_M * SLINKY_MAX_STRETCH_MULT
            : JACKKNIFE_BREAK_STRETCH_M,
        currentStretchM: 0,
        jackknifeAngleRad: 0,
        anchor1,
        anchor2,
        joint: null,
        usingSpherical: false,
      };
      this.couplers.push(coupler);
      this.rebuildCouplerJoint(coupler);
    }

    this.stepListener = {
      onBeforeStep: (dt) => this.onBeforePhysicsTick(dt),
      onAfterStep: (dt) => this.onAfterPhysicsTick(dt),
      onPhysicsModeChanged: (mode) => this.onPhysicsModeChanged(mode),
    };
    this.physicsWorld.addStepListener(this.stepListener);
  }

  /**
   * Async helper that preloads and instantiates all glTF car visuals + flatbed cargo for a consist.
   */
  public static async loadConsistVisuals(
    assetLoader: AssetLoader,
    consistId: TrainConsistId,
  ): Promise<{ carVisuals: AssetInstance[]; cargoVisuals: Map<number, AssetInstance> }> {
    const spec = getTrainConsistSpec(consistId);
    const carVisuals = await Promise.all(
      spec.cars.map((car) => assetLoader.instantiateAsset(car.assetId)),
    );
    const cargoVisuals = new Map<number, AssetInstance>();
    await Promise.all(
      spec.cars.map(async (car, idx) => {
        if (car.cargoAssetId) {
          const cargo = await assetLoader.instantiateAsset(car.cargoAssetId);
          cargoVisuals.set(idx, cargo);
        }
      }),
    );
    return { carVisuals, cargoVisuals };
  }

  public get throttle(): ThrottleLevel {
    return this.throttleLevel;
  }

  public get launched(): boolean {
    return this.isLaunched;
  }

  public get leadCar(): TrainCarState {
    return this.cars[0];
  }

  public get derailedCarCount(): number {
    let count = 0;
    for (const c of this.cars) {
      if (c.state === 'derailed') count += 1;
    }
    return count;
  }

  public get brokenCouplerCount(): number {
    let count = 0;
    for (const c of this.couplers) {
      if (c.broken) count += 1;
    }
    return count;
  }

  public addEventListener(listener: TrainEventListener): void {
    this.eventListeners.add(listener);
  }

  public removeEventListener(listener: TrainEventListener): void {
    this.eventListeners.delete(listener);
  }

  private emitTrainEvent(event: TrainEvent): void {
    for (const listener of this.eventListeners) {
      listener(event);
    }
  }

  public launch(throttle?: ThrottleLevel): void {
    if (throttle !== undefined) {
      this.throttleLevel = throttle;
    }
    this.isLaunched = true;
    for (const car of this.cars) {
      car.body.wakeUp();
    }
  }

  public setThrottle(throttle: ThrottleLevel): void {
    this.throttleLevel = throttle;
  }

  public stop(): void {
    this.isLaunched = false;
  }

  /**
   * Immediately transitions an `on_rail` car into an unconstrained 6-DOF Rapier dynamic rigid body
   * while preserving exact linear velocity and applying trigger-specific physical impulses.
   */
  public derailCar(
    car: TrainCarState,
    reason: DerailmentReason,
    outwardNormal?: THREE.Vector3,
    lateralG?: number,
  ): void {
    if (car.state === 'derailed') {
      return;
    }

    car.state = 'derailed';
    car.derailReason = reason;
    car.body.setGravityScale(1.0, true);
    car.body.wakeUp();

    const modeCfg = this.physicsWorld.config;
    const fwd = car.lastForwardDir.clone().normalize();
    const speed = car.speedMps;

    if (reason === 'ramp_exit' || reason === 'dead_end') {
      car.body.setLinvel(
        { x: fwd.x * speed, y: fwd.y * speed, z: fwd.z * speed },
        true,
      );
      if (reason === 'ramp_exit' && modeCfg.id === 'cartoon_chaos') {
        const curV = car.body.linvel();
        car.body.setLinvel(
          { x: curV.x, y: curV.y + Math.max(4.0, speed * 0.25), z: curV.z },
          true,
        );
      }
    } else if (reason === 'curve_overspeed') {
      const out = outwardNormal?.clone().normalize() ?? new THREE.Vector3(1, 0, 0);
      const excessG = Math.max(0.15, (lateralG ?? 1.2) - modeCfg.derailLateralGThreshold);
      const lateralKick = THREE.MathUtils.clamp(3.0 + excessG * 4.2, 3.0, 14.0);
      const upKick = modeCfg.id === 'cartoon_chaos' ? 3.5 : 0.6;
      car.body.setLinvel(
        {
          x: fwd.x * speed + out.x * lateralKick,
          y: fwd.y * speed + upKick,
          z: fwd.z * speed + out.z * lateralKick,
        },
        true,
      );
      // Realistic outward tipping roll around forward tangent
      const rollSign = fwd.clone().cross(out).y >= 0 ? -1 : 1;
      const rollRate = rollSign * THREE.MathUtils.clamp(1.1 + excessG * 0.75, 1.0, 4.5);
      car.body.setAngvel(
        { x: fwd.x * rollRate, y: out.y * 0.3, z: fwd.z * rollRate },
        true,
      );
    } else if (reason === 'collapsed_structure') {
      car.body.setLinvel(
        { x: fwd.x * speed, y: Math.min(-1.2, fwd.y * speed - 1.2), z: fwd.z * speed },
        true,
      );
      car.body.setAngvel({ x: fwd.z * 0.35, y: 0, z: -fwd.x * 0.35 }, true);
    } else if (reason === 'collision_impulse') {
      if (modeCfg.id === 'cartoon_chaos' && !car.hasAppliedCartoonImpactBoost) {
        car.hasAppliedCartoonImpactBoost = true;
        const curV = car.body.linvel();
        const boostMult = Math.min(1.65, modeCfg.impactImpulseMultiplier * 0.62);
        const popY = Math.max(3.5, Math.abs(speed) * modeCfg.impactUpwardPop * 0.55);
        car.body.setLinvel(
          {
            x: curV.x * boostMult,
            y: Math.max(curV.y, 0) + popY,
            z: curV.z * boostMult,
          },
          true,
        );
        const spinSign = car.index % 2 === 0 ? 1 : -1;
        car.body.setAngvel(
          { x: spinSign * 1.8, y: spinSign * 3.2, z: -spinSign * 1.4 },
          true,
        );
      }
    }

    // Upgrade adjacent couplers from slack on-rail tether to active spherical / slinky spring joint
    for (const coupler of this.couplers) {
      if (
        !coupler.broken &&
        (coupler.frontCarIndex === car.index || coupler.rearCarIndex === car.index) &&
        !coupler.usingSpherical
      ) {
        this.rebuildCouplerJoint(coupler);
      }
    }

    const pos = car.body.translation();
    this.emitTrainEvent({
      kind: 'car_derailed',
      consistId: this.consist.id,
      carIndex: car.index,
      reason,
      position: [pos.x, pos.y + 0.8, pos.z],
      speedMps: speed,
    });
  }

  /**
   * Synchronizes Three.js car roots, articulated bogie yaw, and velocity-driven wheel rotation.
   */
  public syncVisuals(dtSeconds: number): void {
    const dt = Math.max(0, dtSeconds);
    for (const car of this.cars) {
      if (!car.body.isValid()) {
        continue;
      }

      // Advance wheel rotation angle from linear velocity
      const activeSpeed =
        car.state === 'on_rail'
          ? car.speedMps
          : _tmpVecA
              .set(car.body.linvel().x, car.body.linvel().y, car.body.linvel().z)
              .dot(car.lastForwardDir);

      if (car.state === 'derailed') {
        car.speedMps *= Math.exp(-1.5 * dt);
      }

      const baseWheelRadius = Math.max(0.2, car.spec.wheelRadiusM);
      car.wheelAngleRad += (activeSpeed * dt) / baseWheelRadius;

      const visual = car.visual;
      if (!visual) {
        continue;
      }

      if (!car.body.isEnabled()) {
        visual.root.visible = false;
        continue;
      }

      const pos = car.body.translation();
      const rot = car.body.rotation();
      if (!isFiniteVec3(pos) || !Number.isFinite(rot.w)) {
        continue;
      }

      visual.root.visible = true;
      visual.root.position.set(pos.x, pos.y, pos.z);
      visual.root.quaternion.set(rot.x, rot.y, rot.z, rot.w);

      // Rotate all wheelset_* parts around local +X proportional to linear speed / wheelRadius
      for (const [partName, partObj] of visual.parts.entries()) {
        if (partName.startsWith('wheelset_')) {
          const radius = car.spec.wheelsetRadii?.[partName] ?? baseWheelRadius;
          partObj.rotation.x += (activeSpeed * dt) / Math.max(0.2, radius);
        }
      }

      // Align front/rear bogie yaw to local track tangent while on_rail
      if (car.state === 'on_rail') {
        this.alignBogieToTrack(car, visual, 'bogie_front', car.bogieFrontZ, rot);
        this.alignBogieToTrack(car, visual, 'bogie_rear', car.bogieRearZ, rot);
      }
    }
  }

  public hasAnyNaN(): boolean {
    for (const car of this.cars) {
      if (!car.body.isValid()) continue;
      const p = car.body.translation();
      const r = car.body.rotation();
      const v = car.body.linvel();
      const w = car.body.angvel();
      if (
        !isFiniteVec3(p) ||
        !isFiniteVec3(v) ||
        !isFiniteVec3(w) ||
        !Number.isFinite(r.x) ||
        !Number.isFinite(r.y) ||
        !Number.isFinite(r.z) ||
        !Number.isFinite(r.w)
      ) {
        return true;
      }
    }
    return false;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.physicsWorld.removeStepListener(this.stepListener);
    this.eventListeners.clear();

    const rawWorld = this.physicsWorld.rawWorld;
    for (const coupler of this.couplers) {
      if (coupler.joint && coupler.joint.isValid()) {
        rawWorld.removeImpulseJoint(coupler.joint, false);
      }
      coupler.joint = null;
    }
    for (const car of this.cars) {
      this.physicsWorld.removeTrackedBody(car.body.handle);
    }
    this.visualGroup.clear();
  }

  private alignBogieToTrack(
    car: TrainCarState,
    visual: AssetInstance,
    bogieName: string,
    localBogieZ: number,
    carRot: RAPIER.Rotation,
  ): void {
    const bogie = visual.getPart(bogieName);
    if (!bogie) {
      return;
    }
    const bogieAdv = this.trackGraph.advance(
      car.segmentId,
      car.s,
      this.direction * localBogieZ,
    );
    const tangentWorld = bogieAdv.sample.tangent.clone().multiplyScalar(this.direction);
    _tmpQuatA.set(carRot.x, carRot.y, carRot.z, carRot.w).invert();
    tangentWorld.applyQuaternion(_tmpQuatA);
    const yaw = THREE.MathUtils.clamp(Math.atan2(tangentWorld.x, tangentWorld.z), -0.45, 0.45);
    bogie.rotation.y = yaw;
  }

  private onBeforePhysicsTick(dt: number): void {
    if (this.disposed) {
      return;
    }

    const modeCfg = this.physicsWorld.config;
    const targetSpeed = this.isLaunched ? this.consist.throttleSpeedsMps[this.throttleLevel] : 0;
    const accelBase =
      this.consist.accelerationMps2 *
      (this.throttleLevel === 4 ? this.consist.rocketOverdriveAccelMultiplier : 1.0);

    // Record pre-step velocities for impact detection and decrement impact cooldowns
    for (const car of this.cars) {
      if (car.impactCooldownS > 0) {
        car.impactCooldownS = Math.max(0, car.impactCooldownS - dt);
      }
      if (car.body.isValid()) {
        const v = car.body.linvel();
        car.prevLinvel.set(v.x, v.y, v.z);
      }
    }

    // 1. Update spline-guided cars before Rapier steps
    for (const car of this.cars) {
      if (car.state !== 'on_rail' || !car.body.isValid() || !car.body.isEnabled()) {
        continue;
      }

      if (this.trackGraph.isSegmentCollapsed(car.segmentId)) {
        this.derailCar(car, 'collapsed_structure');
        continue;
      }

      const currentSample = this.trackGraph.sampleSegment(car.segmentId, car.s);

      // Update speed with locomotive tractive effort + grade gravity
      if (this.isLaunched) {
        if (car.speedMps < targetSpeed) {
          car.speedMps = Math.min(targetSpeed, car.speedMps + accelBase * dt);
        } else if (car.speedMps > targetSpeed) {
          car.speedMps = Math.max(targetSpeed, car.speedMps - accelBase * 0.7 * dt);
        }
        const gradeAccel =
          modeCfg.gravityY * Math.sin(currentSample.slopeAngleRad) * this.direction * 0.65;
        car.speedMps = Math.max(0, car.speedMps + gradeAccel * dt);
      } else {
        car.speedMps = Math.max(0, car.speedMps - accelBase * 2.0 * dt);
      }

      // Check Trigger (b): Curve overspeed centrifugal lateral G threshold
      if (this.isLaunched && car.speedMps > 1.0 && currentSample.curvature > 1e-5) {
        const rawLatAccel = car.speedMps * car.speedMps * currentSample.curvature;
        const bankRelief =
          Math.abs(modeCfg.gravityY) * Math.sin(Math.abs(currentSample.bankAngleRad));
        const effectiveLatAccel = Math.max(
          0,
          rawLatAccel * Math.cos(currentSample.bankAngleRad) - bankRelief,
        );
        const lateralG = effectiveLatAccel / 9.81;
        if (lateralG > modeCfg.derailLateralGThreshold) {
          const outward = this.trackGraph.sampleOutwardNormal(car.segmentId, car.s);
          this.derailCar(car, 'curve_overspeed', outward, lateralG);
          continue;
        }
      }

      // Advance along spline
      const adv = this.trackGraph.advance(
        car.segmentId,
        car.s,
        this.direction * car.speedMps * dt,
      );
      if (!adv.ok) {
        this.derailCar(car, adv.reason);
        continue;
      }

      car.segmentId = adv.segmentId;
      car.s = adv.s;

      const targetQuat = adv.sample.quaternion.clone();
      if (this.direction === -1) {
        targetQuat.multiply(_tmpQuatFlip);
      }
      car.lastForwardDir.copy(adv.sample.tangent).multiplyScalar(this.direction);

      const curCom = car.body.worldCom();
      const targetComOffset = _tmpVecC
        .set(
          car.spec.colliderCenter[0],
          car.spec.colliderCenter[1],
          car.spec.colliderCenter[2],
        )
        .applyQuaternion(targetQuat);
      const targetComX = adv.sample.position.x + targetComOffset.x;
      const targetComY = adv.sample.position.y + targetComOffset.y;
      const targetComZ = adv.sample.position.z + targetComOffset.z;

      const desiredLinvel = _tmpVecA
        .set(
          (targetComX - curCom.x) / dt,
          (targetComY - curCom.y) / dt,
          (targetComZ - curCom.z) / dt,
        );
      // Guard against huge teleport velocity spikes if a body shifted unexpectedly
      const maxTrackVel = Math.max(60, Math.abs(car.speedMps) * 2.0 + 15);
      if (desiredLinvel.lengthSq() > maxTrackVel * maxTrackVel) {
        desiredLinvel.normalize().multiplyScalar(maxTrackVel);
      }
      car.expectedLinvel.copy(desiredLinvel);

      const desiredAngvel = computeAngularVelocityToTarget(
        car.body.rotation(),
        targetQuat,
        dt,
        _tmpVecB,
      );

      car.body.setLinvel(
        { x: desiredLinvel.x, y: desiredLinvel.y, z: desiredLinvel.z },
        true,
      );
      car.body.setAngvel(
        { x: desiredAngvel.x, y: desiredAngvel.y, z: desiredAngvel.z },
        true,
      );
    }
  }

  private onAfterPhysicsTick(dt: number): void {
    if (this.disposed) {
      return;
    }

    const rawWorld = this.physicsWorld.rawWorld;
    const modeCfg = this.physicsWorld.config;

    // 1. Check Trigger (a): External collision impulse derailment on on_rail cars
    for (const car of this.cars) {
      if (!car.body.isValid() || !car.body.isEnabled()) {
        continue;
      }
      if (car.state !== 'on_rail') {
        continue;
      }

      const actualVel = car.body.linvel();
      if (!isFiniteVec3(actualVel)) {
        car.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
        continue;
      }

      const dv = _tmpVecA
        .set(
          actualVel.x - car.expectedLinvel.x,
          actualVel.y - car.expectedLinvel.y,
          actualVel.z - car.expectedLinvel.z,
        )
        .length();

      const impulseNs = car.spec.massKg * dv;
      const derailImpulseThreshold = Math.min(car.spec.massKg * 2.4, 210_000);

      if (dv > 2.0 && impulseNs > derailImpulseThreshold) {
        // Confirm contact with a non-self-train collider (or derailed train car)
        let hasExternalContact = false;
        rawWorld.contactPairsWith(car.collider, (otherCollider) => {
          if (hasExternalContact) return;
          if (!hasActiveContact(rawWorld, car.collider, otherCollider)) return;
          const otherParent = otherCollider.parent();
          if (!otherParent || !this.carBodyHandles.has(otherParent.handle)) {
            hasExternalContact = true;
            return;
          }
          // Same consist car: count as external shock if that car is already derailed
          const otherCar = this.cars.find((c) => c.body.handle === otherParent.handle);
          if (otherCar && otherCar.state === 'derailed') {
            hasExternalContact = true;
          }
        });

        if (hasExternalContact) {
          this.derailCar(car, 'collision_impulse');
        }
      }
    }

    // 1b. Emit discrete car_impact events for heavy impacts (on_rail or derailed)
    for (const car of this.cars) {
      if (!car.body.isValid() || !car.body.isEnabled() || car.impactCooldownS > 0) {
        continue;
      }
      const curV = car.body.linvel();
      if (!isFiniteVec3(curV)) continue;
      const stepDv = _tmpVecA
        .set(curV.x - car.prevLinvel.x, curV.y - car.prevLinvel.y, curV.z - car.prevLinvel.z)
        .length();
      if (stepDv > 4.2) {
        let hasImpactContact = false;
        rawWorld.contactPairsWith(car.collider, (otherCollider) => {
          if (hasImpactContact) return;
          if (hasActiveContact(rawWorld, car.collider, otherCollider)) {
            hasImpactContact = true;
          }
        });
        if (hasImpactContact) {
          car.impactCooldownS = 0.16;
          const p = car.body.translation();
          this.emitTrainEvent({
            kind: 'car_impact',
            consistId: this.consist.id,
            carIndex: car.index,
            position: [p.x, p.y + 1.4, p.z],
            deltaV: stepDv,
          });
        }
      }
    }

    // 2. Coupler propagation, jackknife snapping (Heavy Iron), and 4x slinky cap (Cartoon Chaos)
    for (const coupler of this.couplers) {
      if (coupler.broken) {
        continue;
      }
      const frontCar = this.cars[coupler.frontCarIndex];
      const rearCar = this.cars[coupler.rearCarIndex];
      if (!frontCar.body.isValid() || !rearCar.body.isValid()) {
        continue;
      }

      const posA = frontCar.body.translation();
      const rotA = frontCar.body.rotation();
      const posB = rearCar.body.translation();
      const rotB = rearCar.body.rotation();

      _tmpQuatA.set(rotA.x, rotA.y, rotA.z, rotA.w);
      _tmpQuatB.set(rotB.x, rotB.y, rotB.z, rotB.w);

      const anchorWorldA = _tmpVecA
        .copy(coupler.anchor1)
        .applyQuaternion(_tmpQuatA)
        .add(new THREE.Vector3(posA.x, posA.y, posA.z));
      const anchorWorldB = _tmpVecB
        .copy(coupler.anchor2)
        .applyQuaternion(_tmpQuatB)
        .add(new THREE.Vector3(posB.x, posB.y, posB.z));

      const stretchVec = _tmpVecC.copy(anchorWorldB).sub(anchorWorldA);
      const stretchDist = stretchVec.length();
      coupler.currentStretchM = stretchDist;

      const fwdA = new THREE.Vector3(0, 0, 1).applyQuaternion(_tmpQuatA).normalize();
      const fwdB = new THREE.Vector3(0, 0, 1).applyQuaternion(_tmpQuatB).normalize();
      const jackknifeAngleRad = Math.acos(THREE.MathUtils.clamp(fwdA.dot(fwdB), -1, 1));
      coupler.jackknifeAngleRad = jackknifeAngleRad;

      const eitherDerailed = frontCar.state === 'derailed' || rearCar.state === 'derailed';

      if (modeCfg.id === 'heavy_iron') {
        if (eitherDerailed && !coupler.usingSpherical) {
          this.rebuildCouplerJoint(coupler);
        }

        // Propagate derailment along coupled cars when derailed neighbor yanks/twists
        if (frontCar.state === 'derailed' && rearCar.state === 'on_rail') {
          if (stretchDist > 0.85 || jackknifeAngleRad > 0.22) {
            this.derailCar(rearCar, 'coupler_drag');
          }
        } else if (rearCar.state === 'derailed' && frontCar.state === 'on_rail') {
          if (stretchDist > 0.85 || jackknifeAngleRad > 0.22) {
            this.derailCar(frontCar, 'coupler_drag');
          }
        }

        // Snap stiff coupler under severe jackknife or separation impulse
        if (
          frontCar.state === 'derailed' &&
          rearCar.state === 'derailed' &&
          (jackknifeAngleRad >= JACKKNIFE_BREAK_ANGLE_RAD || stretchDist >= JACKKNIFE_BREAK_STRETCH_M)
        ) {
          if (coupler.joint && coupler.joint.isValid()) {
            rawWorld.removeImpulseJoint(coupler.joint, true);
          }
          coupler.joint = null;
          coupler.broken = true;
          this.emitTrainEvent({
            kind: 'coupler_snapped',
            consistId: this.consist.id,
            couplerIndex: coupler.index,
            position: [
              (anchorWorldA.x + anchorWorldB.x) * 0.5,
              (anchorWorldA.y + anchorWorldB.y) * 0.5,
              (anchorWorldA.z + anchorWorldB.z) * 0.5,
            ],
          });
        }
      } else {
        // Cartoon Chaos: unbreakable elastic slinky up to 4x rest length + slingshot pull
        if (frontCar.state === 'derailed' && rearCar.state === 'on_rail') {
          if (stretchDist > 1.75 || jackknifeAngleRad > 0.36) {
            this.derailCar(rearCar, 'coupler_drag');
          }
        } else if (rearCar.state === 'derailed' && frontCar.state === 'on_rail') {
          if (stretchDist > 1.75 || jackknifeAngleRad > 0.36) {
            this.derailCar(frontCar, 'coupler_drag');
          }
        }

        if (stretchDist > coupler.maxStretchM && stretchDist > 1e-4) {
          const dir = stretchVec.divideScalar(stretchDist);
          const excess = stretchDist - coupler.maxStretchM;
          const mA = frontCar.body.mass();
          const mB = rearCar.body.mass();
          const mEff = (mA * mB) / Math.max(1, mA + mB);
          const pullImpulse = Math.min(excess * 14.0, 22.0) * mEff * dt * 60;
          frontCar.body.applyImpulse(
            { x: dir.x * pullImpulse, y: dir.y * pullImpulse, z: dir.z * pullImpulse },
            true,
          );
          rearCar.body.applyImpulse(
            { x: -dir.x * pullImpulse, y: -dir.y * pullImpulse, z: -dir.z * pullImpulse },
            true,
          );
        }
      }
    }

    // 3. NaN invariant guard
    for (const car of this.cars) {
      if (!car.body.isValid()) continue;
      const p = car.body.translation();
      const v = car.body.linvel();
      const w = car.body.angvel();
      if (!isFiniteVec3(p) || !isFiniteVec3(v) || !isFiniteVec3(w)) {
        car.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
        car.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
      }
    }
  }

  private onPhysicsModeChanged(_modeId: PhysicsModeId): void {
    if (this.disposed) {
      return;
    }
    for (const coupler of this.couplers) {
      if (!coupler.broken) {
        this.rebuildCouplerJoint(coupler);
      }
    }
  }

  private rebuildCouplerJoint(coupler: CouplerState): void {
    const rawWorld = this.physicsWorld.rawWorld;
    if (coupler.joint && coupler.joint.isValid()) {
      rawWorld.removeImpulseJoint(coupler.joint, true);
      coupler.joint = null;
    }

    const frontCar = this.cars[coupler.frontCarIndex];
    const rearCar = this.cars[coupler.rearCarIndex];
    if (!frontCar.body.isValid() || !rearCar.body.isValid()) {
      return;
    }

    const a1 = { x: coupler.anchor1.x, y: coupler.anchor1.y, z: coupler.anchor1.z };
    const a2 = { x: coupler.anchor2.x, y: coupler.anchor2.y, z: coupler.anchor2.z };
    const eitherDerailed = frontCar.state === 'derailed' || rearCar.state === 'derailed';
    const modeCfg = this.physicsWorld.config;

    if (modeCfg.couplerKind === 'stiff_breakable') {
      coupler.kind = 'stiff_breakable';
      coupler.restLengthM = COUPLER_GAP_M;
      coupler.maxStretchM = JACKKNIFE_BREAK_STRETCH_M;

      if (eitherDerailed) {
        const joint = this.physicsWorld.createImpulseJoint(
          RAPIER.JointData.spherical(a1, a2),
          frontCar.body,
          rearCar.body,
          true,
        );
        joint.setContactsEnabled(true);
        coupler.joint = joint;
        coupler.usingSpherical = true;
      } else {
        const joint = this.physicsWorld.createImpulseJoint(
          RAPIER.JointData.rope(2.8, a1, a2),
          frontCar.body,
          rearCar.body,
          true,
        );
        joint.setContactsEnabled(false);
        coupler.joint = joint;
        coupler.usingSpherical = false;
      }
    } else {
      coupler.kind = 'elastic_slinky';
      coupler.restLengthM = SLINKY_REST_LENGTH_M;
      coupler.maxStretchM = SLINKY_REST_LENGTH_M * SLINKY_MAX_STRETCH_MULT;
      coupler.usingSpherical = false;

      if (eitherDerailed) {
        const m1 = frontCar.body.mass();
        const m2 = rearCar.body.mass();
        const mEff = (m1 * m2) / Math.max(1, m1 + m2);
        const stiffness = modeCfg.couplerSpringStiffness * 0.35 * mEff;
        const damping = 0.22 * Math.sqrt(stiffness * mEff);

        const joint = this.physicsWorld.createImpulseJoint(
          RAPIER.JointData.spring(SLINKY_REST_LENGTH_M, stiffness, damping, a1, a2),
          frontCar.body,
          rearCar.body,
          true,
        );
        joint.setContactsEnabled(true);
        coupler.joint = joint;
        coupler.usingSpherical = true;
      } else {
        const joint = this.physicsWorld.createImpulseJoint(
          RAPIER.JointData.rope(2.8, a1, a2),
          frontCar.body,
          rearCar.body,
          true,
        );
        joint.setContactsEnabled(false);
        coupler.joint = joint;
        coupler.usingSpherical = false;
      }
    }
  }
}
