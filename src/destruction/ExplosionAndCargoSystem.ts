import * as THREE from 'three';
import type { AssetLoader } from '../assets/AssetLoader';
import {
  MAX_ACTIVE_DYNAMIC_BODIES,
  type PhysicsStepListener,
  PhysicsWorld,
  RAPIER,
} from '../physics/PhysicsWorld';
import type { ArticulatedTrain, TrainCarState } from '../trains/ArticulatedTrain';
import type { CollapsibleBridgeSystem } from './CollapsibleBridge';
import type { DestructibleBuildingSystem } from './DestructibleBuilding';
import {
  type DestructionEventListener,
  hasActiveContact,
  STRUCTURE_CATALOG_SPECS,
} from './DestructionTypes';

export interface ExplosiveTargetRecord {
  readonly id: string;
  readonly assetId: string;
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly visualRoot: THREE.Object3D | null;
  readonly blastRadiusM: number;
  readonly peakImpulse: number;
  readonly triggerSpeedThresholdMps: number;
  readonly isTrainCar: boolean;
  detonated: boolean;
  pendingTimerS: number | null;
}

export interface PooledCargoDebris {
  readonly body: RAPIER.RigidBody;
  readonly visual: THREE.Object3D | null;
}

export interface ExplosionAndCargoOptions {
  assetLoader?: AssetLoader | null;
  bridgeSystem?: CollapsibleBridgeSystem | null;
  buildingSystem?: DestructibleBuildingSystem | null;
  maxCargoPoolSize?: number;
}

const DEFAULT_CARGO_POOL_SIZE = 64;
const CHAIN_DELAY_MIN_S = 0.08;
const CHAIN_DELAY_MAX_S = 0.15;

/**
 * Handles explosive tanker/fuel-barrel radial blasts, 80-150 ms staggered chain detonations,
 * freight container detachment, and mode-aware cargo bursts (realistic freight vs funny props)
 * while strictly enforcing the <= 600 dynamic rigid body pool ceiling.
 */
export class ExplosionAndCargoSystem {
  public readonly visualGroup = new THREE.Group();
  public readonly explosives: ExplosiveTargetRecord[] = [];
  public readonly cargoPool: PooledCargoDebris[] = [];

  private readonly physicsWorld: PhysicsWorld;
  private readonly assetLoader: AssetLoader | null;
  private bridgeSystem: CollapsibleBridgeSystem | null;
  private buildingSystem: DestructibleBuildingSystem | null;
  private readonly maxCargoPoolSize: number;

  private readonly explosiveByBodyHandle = new Map<number, ExplosiveTargetRecord>();
  private readonly registeredTrains = new Set<ArticulatedTrain>();
  private readonly burstCarHandles = new Set<number>();
  private readonly listeners = new Set<DestructionEventListener>();
  private readonly fallbackGeometries: THREE.BufferGeometry[] = [];
  private readonly fallbackMaterials: THREE.Material[] = [];
  private readonly stepListener: PhysicsStepListener;
  private chainCounter = 0;
  private disposed = false;

  public constructor(physicsWorld: PhysicsWorld, options: ExplosionAndCargoOptions = {}) {
    this.physicsWorld = physicsWorld;
    this.assetLoader = options.assetLoader ?? null;
    this.bridgeSystem = options.bridgeSystem ?? null;
    this.buildingSystem = options.buildingSystem ?? null;
    this.maxCargoPoolSize = options.maxCargoPoolSize ?? DEFAULT_CARGO_POOL_SIZE;
    this.visualGroup.name = 'ExplosionAndCargoSystem';

    this.stepListener = {
      onAfterStep: (dt) => this.onAfterPhysicsStep(dt),
    };
    this.physicsWorld.addStepListener(this.stepListener);
  }

  public setDestructionTargets(
    bridgeSystem: CollapsibleBridgeSystem | null,
    buildingSystem: DestructibleBuildingSystem | null,
  ): void {
    this.bridgeSystem = bridgeSystem;
    this.buildingSystem = buildingSystem;
  }

  public addEventListener(listener: DestructionEventListener): void {
    this.listeners.add(listener);
  }

  public get detonatedCount(): number {
    let count = 0;
    for (const ex of this.explosives) {
      if (ex.detonated) count += 1;
    }
    return count;
  }

  public get activeCargoCount(): number {
    return this.cargoPool.length;
  }

  public registerExplosiveProp(options: {
    id: string;
    assetId?: string;
    body: RAPIER.RigidBody;
    collider: RAPIER.Collider;
    visualRoot?: THREE.Object3D | null;
    blastRadiusM?: number;
    peakImpulse?: number;
    triggerSpeedThresholdMps?: number;
  }): ExplosiveTargetRecord {
    const spec = STRUCTURE_CATALOG_SPECS[options.assetId ?? 'prop_fuel_barrel_cluster'];
    const rec: ExplosiveTargetRecord = {
      id: options.id,
      assetId: options.assetId ?? 'prop_fuel_barrel_cluster',
      body: options.body,
      collider: options.collider,
      visualRoot: options.visualRoot ?? null,
      blastRadiusM: options.blastRadiusM ?? spec?.explosive?.blastRadiusM ?? 12.0,
      peakImpulse: options.peakImpulse ?? spec?.explosive?.peakImpulse ?? 420_000,
      triggerSpeedThresholdMps: options.triggerSpeedThresholdMps ?? 2.2,
      isTrainCar: false,
      detonated: false,
      pendingTimerS: null,
    };
    this.explosives.push(rec);
    this.explosiveByBodyHandle.set(options.body.handle, rec);
    return rec;
  }

  public registerTrain(train: ArticulatedTrain): void {
    if (this.registeredTrains.has(train)) return;
    this.registeredTrains.add(train);

    for (const car of train.cars) {
      if (car.spec.assetId === 'car_tanker_fuel' || car.spec.explosive) {
        const rec: ExplosiveTargetRecord = {
          id: `${train.consist.id}_tanker_${car.index}`,
          assetId: car.spec.assetId,
          body: car.body,
          collider: car.collider,
          visualRoot: car.visual?.root ?? null,
          blastRadiusM: car.spec.explosive?.blastRadiusM ?? 22.0,
          peakImpulse: car.spec.explosive?.peakImpulse ?? 950_000,
          triggerSpeedThresholdMps: 3.4,
          isTrainCar: true,
          detonated: false,
          pendingTimerS: null,
        };
        this.explosives.push(rec);
        this.explosiveByBodyHandle.set(car.body.handle, rec);
      }
    }
  }

  public unregisterTrain(train: ArticulatedTrain): void {
    this.registeredTrains.delete(train);
    for (const car of train.cars) {
      this.burstCarHandles.delete(car.body.handle);
      const ex = this.explosiveByBodyHandle.get(car.body.handle);
      if (ex) {
        ex.detonated = true;
        ex.pendingTimerS = null;
        this.explosiveByBodyHandle.delete(car.body.handle);
      }
    }
  }

  /**
   * Immediately detonates an explosive target by its Rapier body handle (or schedules it if delayed).
   */
  public triggerExplosiveByBodyHandle(bodyHandle: number): boolean {
    const rec = this.explosiveByBodyHandle.get(bodyHandle);
    if (!rec || rec.detonated) return false;
    this.executeDetonation(rec);
    return true;
  }

  /**
   * Immediately detonates an explosive target by ID.
   */
  public triggerExplosiveById(id: string): boolean {
    const rec = this.explosives.find((e) => e.id === id && !e.detonated);
    if (!rec) return false;
    this.executeDetonation(rec);
    return true;
  }

  /**
   * Synchronizes pooled cargo debris visuals with their Rapier bodies.
   */
  public syncVisuals(): void {
    for (const item of this.cargoPool) {
      if (!item.visual || !item.body.isValid()) continue;
      if (!item.body.isEnabled()) {
        item.visual.visible = false;
        continue;
      }
      const p = item.body.translation();
      const r = item.body.rotation();
      item.visual.visible = true;
      item.visual.position.set(p.x, p.y, p.z);
      item.visual.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.physicsWorld.removeStepListener(this.stepListener);

    for (const item of this.cargoPool) {
      if (item.body.isValid()) {
        this.physicsWorld.removeTrackedBody(item.body.handle);
      }
    }
    this.cargoPool.length = 0;

    for (const geo of this.fallbackGeometries) {
      geo.dispose();
    }
    for (const mat of this.fallbackMaterials) {
      mat.dispose();
    }
    this.fallbackGeometries.length = 0;
    this.fallbackMaterials.length = 0;

    this.explosives.length = 0;
    this.explosiveByBodyHandle.clear();
    this.registeredTrains.clear();
    this.burstCarHandles.clear();
    this.listeners.clear();
    this.visualGroup.clear();
  }

  private onAfterPhysicsStep(dt: number): void {
    if (this.disposed) return;

    // 1. Advance staggered chain-detonation timers (80-150 ms)
    for (const ex of this.explosives) {
      if (ex.detonated || ex.pendingTimerS === null) continue;
      ex.pendingTimerS -= dt;
      if (ex.pendingTimerS <= 0) {
        ex.pendingTimerS = null;
        this.executeDetonation(ex);
      }
    }

    // 2. Detect impact triggers on un-detonated explosives
    const rawWorld = this.physicsWorld.rawWorld;
    for (const ex of this.explosives) {
      if (ex.detonated || ex.pendingTimerS !== null || !ex.body.isValid() || !ex.body.isEnabled()) {
        continue;
      }

      let maxClosingSpeed = 0;
      let externalContact = false;
      const selfTrain = ex.isTrainCar ? this.findTrainForCarBody(ex.body.handle) : null;
      const selfTrainCar = selfTrain?.cars.find((c) => c.body.handle === ex.body.handle) ?? null;

      if (selfTrainCar) {
        const dv = Math.hypot(
          ex.body.linvel().x - selfTrainCar.expectedLinvel.x,
          ex.body.linvel().y - selfTrainCar.expectedLinvel.y,
          ex.body.linvel().z - selfTrainCar.expectedLinvel.z,
        );
        if (selfTrainCar.state === 'derailed') {
          const speedNow = Math.hypot(
            ex.body.linvel().x,
            ex.body.linvel().y,
            ex.body.linvel().z,
          );
          rawWorld.contactPairsWith(ex.collider, (otherCol) => {
            if (!hasActiveContact(rawWorld, ex.collider, otherCol)) return;
            const otherParent = otherCol.parent();
            if (!otherParent) return;
            // Ignore static floor scraping unless slamming hard
            const isFloor =
              this.physicsWorld.floorBodyHandle !== null &&
              otherParent.handle === this.physicsWorld.floorBodyHandle;
            if (isFloor && Math.abs(ex.body.linvel().y) < 3.5 && speedNow < 10.0) {
              return;
            }
            externalContact = true;
            maxClosingSpeed = Math.max(maxClosingSpeed, speedNow, Math.abs(selfTrainCar.speedMps));
          });
        } else if (dv > ex.triggerSpeedThresholdMps) {
          rawWorld.contactPairsWith(ex.collider, (otherCol) => {
            if (!hasActiveContact(rawWorld, ex.collider, otherCol)) return;
            const otherParent = otherCol.parent();
            if (!otherParent) return;
            const sameTrainCar = selfTrain?.cars.find((c) => c.body.handle === otherParent.handle);
            if (!sameTrainCar || sameTrainCar.state === 'derailed') {
              externalContact = true;
              maxClosingSpeed = Math.max(maxClosingSpeed, dv, Math.abs(selfTrainCar.speedMps));
            }
          });
        }
      } else {
        // Fuel barrel cluster prop: triggers on contact with any moving train car or fast debris
        rawWorld.contactPairsWith(ex.collider, (otherCol) => {
          if (!hasActiveContact(rawWorld, ex.collider, otherCol)) return;
          const otherParent = otherCol.parent();
          if (!otherParent || !otherParent.isDynamic()) return;
          const v = otherParent.linvel();
          let speed = Math.hypot(v.x, v.y, v.z);
          const train = this.findTrainForCarBody(otherParent.handle);
          const car = train?.cars.find((c) => c.body.handle === otherParent.handle);
          if (car) {
            speed = Math.max(speed, Math.abs(car.speedMps));
          }
          if (speed >= ex.triggerSpeedThresholdMps) {
            externalContact = true;
            maxClosingSpeed = Math.max(maxClosingSpeed, speed);
          }
        });
      }

      if (externalContact && maxClosingSpeed >= ex.triggerSpeedThresholdMps) {
        this.executeDetonation(ex);
      }
    }

    // 3. Check freight cars for cargo burst / container detachment
    for (const train of this.registeredTrains) {
      for (const car of train.cars) {
        if (this.burstCarHandles.has(car.body.handle) || !car.body.isValid()) continue;
        const isCargoCarrier =
          car.spec.assetId === 'car_flatbed_containers' ||
          car.spec.assetId === 'car_boxcar_freight' ||
          car.spec.assetId === 'car_hopper_coal';
        if (!isCargoCarrier) continue;

        if (car.state === 'derailed') {
          this.burstCarCargo(train, car);
        }
      }
    }
  }

  private executeDetonation(source: ExplosiveTargetRecord): void {
    if (source.detonated || !source.body.isValid()) return;
    source.detonated = true;
    source.pendingTimerS = null;

    const p = source.body.translation();
    const origin = { x: p.x, y: p.y + (source.isTrainCar ? 2.2 : 0.6), z: p.z };
    const modeCfg = this.physicsWorld.config;
    const impulseMult = modeCfg.id === 'cartoon_chaos' ? 1.65 : 1.0;
    const effectiveImpulse = source.peakImpulse * impulseMult;
    const radius = source.blastRadiusM;

    // 1. Blast prop / barrel out of the way (or hide intact barrel prop visual)
    if (!source.isTrainCar) {
      source.body.applyImpulse(
        { x: 0, y: source.body.mass() * 14.0, z: 0 },
        true,
      );
      if (source.visualRoot) {
        source.visualRoot.visible = false;
      }
      source.body.setEnabled(false);
    } else {
      // Derail & kick the exploding tanker itself
      const ownerTrain = this.findTrainForCarBody(source.body.handle);
      const car = ownerTrain?.cars.find((c) => c.body.handle === source.body.handle);
      if (ownerTrain && car && car.state === 'on_rail') {
        ownerTrain.derailCar(car, 'collision_impulse');
      }
      source.body.applyImpulse(
        { x: 0, y: source.body.mass() * (modeCfg.id === 'cartoon_chaos' ? 8.5 : 4.2), z: 0 },
        true,
      );
    }

    // 2. Apply radial impulse to dynamic rigid bodies within blastRadiusM
    const rawWorld = this.physicsWorld.rawWorld;
    rawWorld.bodies.forEach((otherBody) => {
      if (
        !otherBody.isDynamic() ||
        !otherBody.isEnabled() ||
        otherBody.handle === source.body.handle
      ) {
        return;
      }
      const op = otherBody.translation();
      const dx = op.x - origin.x;
      const dy = op.y + 1.0 - origin.y;
      const dz = op.z - origin.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > radius || dist < 1e-4) return;

      const falloff = Math.max(0.08, 1 - dist / radius);
      const mass = Math.max(100, otherBody.mass());
      const rawImp = effectiveImpulse * falloff;
      // Cap velocity delta at 34 m/s per detonation so Rapier stays completely NaN-free
      const safeImp = Math.min(rawImp, mass * 34.0);
      const inv = 1 / Math.max(0.5, dist);
      otherBody.wakeUp();
      otherBody.applyImpulse(
        {
          x: dx * inv * safeImp,
          y: Math.max(0.35, dy * inv + 0.45) * safeImp,
          z: dz * inv * safeImp,
        },
        true,
      );
    });

    // 3. Derail nearby on_rail train cars within blast zone
    for (const train of this.registeredTrains) {
      for (const car of train.cars) {
        if (car.state !== 'on_rail' || !car.body.isValid()) continue;
        const cp = car.body.translation();
        const dist = Math.hypot(cp.x - origin.x, cp.y - origin.y, cp.z - origin.z);
        if (dist <= radius * 0.9) {
          train.derailCar(car, 'collision_impulse');
        }
      }
    }

    // 4. Sever/fracture nearby bridges & buildings
    this.bridgeSystem?.applyBlast(origin, radius, effectiveImpulse);
    this.buildingSystem?.applyBlast(origin, radius, effectiveImpulse);

    // 5. Queue staggered 80-150 ms chain detonations for neighboring explosives
    for (const other of this.explosives) {
      if (
        other.detonated ||
        other.pendingTimerS !== null ||
        other.body.handle === source.body.handle ||
        !other.body.isValid()
      ) {
        continue;
      }
      const op = other.body.translation();
      const dist = Math.hypot(op.x - origin.x, op.y - origin.y, op.z - origin.z);
      if (dist <= radius * 1.08) {
        const frac = (this.chainCounter % 5) / 4;
        this.chainCounter += 1;
        other.pendingTimerS =
          CHAIN_DELAY_MIN_S + frac * (CHAIN_DELAY_MAX_S - CHAIN_DELAY_MIN_S);
      }
    }

    this.emit({
      kind: 'explosion',
      sourceId: source.id,
      position: [origin.x, origin.y, origin.z],
      blastRadiusM: radius,
      peakImpulse: effectiveImpulse,
    });
  }

  private burstCarCargo(_train: ArticulatedTrain, car: TrainCarState): void {
    this.burstCarHandles.add(car.body.handle);

    const modeCfg = this.physicsWorld.config;
    const cp = car.body.translation();
    const cr = car.body.rotation();
    const cv = car.body.linvel();
    const carQuat = new THREE.Quaternion(cr.x, cr.y, cr.z, cr.w);

    let spawnedCount = 0;

    // Detach physical shipping container from flatbed onto its own 6-DOF body
    if (car.spec.assetId === 'car_flatbed_containers') {
      const worldOffset = new THREE.Vector3(0, 1.55, 0).applyQuaternion(carQuat);
      let visualRoot: THREE.Object3D | null = null;
      if (car.cargoVisual) {
        visualRoot = car.cargoVisual.root;
        visualRoot.removeFromParent();
        visualRoot.position.set(cp.x + worldOffset.x, cp.y + worldOffset.y, cp.z + worldOffset.z);
        visualRoot.quaternion.copy(carQuat);
        this.visualGroup.add(visualRoot);
      } else {
        visualRoot = this.instantiatePropOrFallback('prop_shipping_container', [1.22, 1.3, 6.1], 0x2b7e86);
      }

      const spec = STRUCTURE_CATALOG_SPECS.prop_shipping_container;
      const he = spec.collision.halfExtents ?? [1.22, 1.3, 6.1];
      const spawnOk = this.spawnCargoBody({
        position: [cp.x + worldOffset.x, cp.y + worldOffset.y, cp.z + worldOffset.z],
        quaternion: carQuat,
        linvel: [cv.x * 1.05, Math.max(cv.y, 2.2), cv.z * 1.05],
        angvel: [0.6, 0.9, -0.5],
        halfExtents: he,
        center: spec.collision.center ?? [0, he[1], 0],
        massKg: spec.massKg,
        visual: visualRoot,
      });
      if (spawnOk) spawnedCount += 1;
    }

    // Burst mode-aware cargo props
    if (modeCfg.cargoBurstPool === 'funny_props') {
      const count = 4;
      for (let i = 0; i < count; i += 1) {
        const isPin = i % 2 === 0;
        const assetId = isPin ? 'prop_bowling_pin_giant' : 'prop_watermelon_giant';
        const spec = STRUCTURE_CATALOG_SPECS[assetId];
        const angle = (i / count) * Math.PI * 2 + 0.4;
        const ox = Math.cos(angle) * 2.2;
        const oz = Math.sin(angle) * 2.2;
        const radius = spec.collision.radius ?? 1.0;
        const hh = spec.collision.halfHeight ?? 1.4;
        const visual = this.instantiatePropOrFallback(
          assetId,
          [radius, hh, radius],
          isPin ? 0xf2f0ea : 0x2e8b3c,
        );

        const spawnOk = this.spawnCargoBody({
          position: [cp.x + ox, cp.y + 3.2, cp.z + oz],
          quaternion: new THREE.Quaternion(),
          linvel: [cv.x * 0.7 + Math.cos(angle) * 8.5, 9.5 + i * 1.4, cv.z * 0.7 + Math.sin(angle) * 8.5],
          angvel: [Math.sin(angle) * 4.5, 5.0, Math.cos(angle) * 4.5],
          cylinder: { radius, halfHeight: hh },
          center: spec.collision.center ?? [0, hh, 0],
          massKg: spec.massKg,
          visual,
        });
        if (spawnOk) spawnedCount += 1;
      }
    } else if (car.spec.assetId === 'car_boxcar_freight' || car.spec.assetId === 'car_hopper_coal') {
      const isCoal = car.spec.assetId === 'car_hopper_coal';
      const count = isCoal ? 5 : 2;
      for (let i = 0; i < count; i += 1) {
        const angle = (i / count) * Math.PI * 2;
        const ox = Math.cos(angle) * 1.6;
        const oz = Math.sin(angle) * 1.6;
        const he: [number, number, number] = isCoal ? [0.55, 0.42, 0.55] : [0.95, 0.85, 1.35];
        const visual = this.createFallbackBoxVisual(
          he[0] * 2,
          he[1] * 2,
          he[2] * 2,
          isCoal ? 0x1e2024 : 0x9b5d33,
        );

        const spawnOk = this.spawnCargoBody({
          position: [cp.x + ox, cp.y + 2.8, cp.z + oz],
          quaternion: carQuat,
          linvel: [cv.x * 0.8 + Math.cos(angle) * 4.2, 4.5 + i * 0.8, cv.z * 0.8 + Math.sin(angle) * 4.2],
          angvel: [1.8, 2.2, -1.5],
          halfExtents: he,
          center: [0, 0, 0],
          massKg: isCoal ? 1_800 : 5_500,
          visual,
        });
        if (spawnOk) spawnedCount += 1;
      }
    }

    if (spawnedCount > 0) {
      this.emit({
        kind: 'cargo_burst',
        carIndex: car.index,
        mode: modeCfg.id,
        position: [cp.x, cp.y + 2.0, cp.z],
        spawnedCount,
      });
    }
  }

  private spawnCargoBody(params: {
    position: [number, number, number];
    quaternion: THREE.Quaternion;
    linvel: [number, number, number];
    angvel: [number, number, number];
    halfExtents?: [number, number, number];
    cylinder?: { radius: number; halfHeight: number };
    center: [number, number, number];
    massKg: number;
    visual: THREE.Object3D | null;
  }): boolean {
    // Enforce both the local cargo pool ceiling and global <= 600 dynamic body ceiling
    if (
      this.cargoPool.length >= this.maxCargoPoolSize ||
      this.physicsWorld.activeDynamicBodyCount >= MAX_ACTIVE_DYNAMIC_BODIES - 12
    ) {
      this.recycleOldestCargo();
    }
    if (this.physicsWorld.activeDynamicBodyCount >= MAX_ACTIVE_DYNAMIC_BODIES - 4) {
      if (params.visual) {
        params.visual.removeFromParent();
      }
      return false;
    }

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(params.position[0], params.position[1], params.position[2])
      .setRotation({
        x: params.quaternion.x,
        y: params.quaternion.y,
        z: params.quaternion.z,
        w: params.quaternion.w,
      })
      .setLinvel(params.linvel[0], params.linvel[1], params.linvel[2])
      .setAngvel({ x: params.angvel[0], y: params.angvel[1], z: params.angvel[2] })
      .setLinearDamping(0.08)
      .setAngularDamping(0.14);

    const colDesc = params.cylinder
      ? RAPIER.ColliderDesc.cylinder(params.cylinder.halfHeight, params.cylinder.radius)
          .setTranslation(params.center[0], params.center[1], params.center[2])
          .setMass(params.massKg)
      : RAPIER.ColliderDesc.cuboid(
          params.halfExtents?.[0] ?? 0.6,
          params.halfExtents?.[1] ?? 0.6,
          params.halfExtents?.[2] ?? 0.6,
        )
          .setTranslation(params.center[0], params.center[1], params.center[2])
          .setMass(params.massKg);

    const { body } = this.physicsWorld.createTrackedBody(bodyDesc, [colDesc], 'debris');
    if (params.visual) {
      params.visual.position.set(...params.position);
      params.visual.quaternion.copy(params.quaternion);
      this.visualGroup.add(params.visual);
    }

    this.cargoPool.push({ body, visual: params.visual });
    return true;
  }

  private recycleOldestCargo(): void {
    const oldest = this.cargoPool.shift();
    if (!oldest) return;
    if (oldest.body.isValid()) {
      this.physicsWorld.removeTrackedBody(oldest.body.handle);
    }
    if (oldest.visual) {
      oldest.visual.removeFromParent();
    }
  }

  private instantiatePropOrFallback(
    assetId: string,
    halfExtents: [number, number, number],
    fallbackColorHex: number,
  ): THREE.Object3D {
    const cached = this.assetLoader?.instantiateCached(assetId);
    if (cached) {
      return cached.root;
    }
    return this.createFallbackBoxVisual(
      halfExtents[0] * 2,
      halfExtents[1] * 2,
      halfExtents[2] * 2,
      fallbackColorHex,
      halfExtents[1],
    );
  }

  private createFallbackBoxVisual(
    w: number,
    h: number,
    d: number,
    colorHex: number,
    offsetY = 0,
  ): THREE.Object3D {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (offsetY !== 0) {
      geo.translate(0, offsetY, 0);
    }
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.72,
      metalness: 0.05,
    });
    this.fallbackGeometries.push(geo);
    this.fallbackMaterials.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  private findTrainForCarBody(bodyHandle: number): ArticulatedTrain | null {
    for (const train of this.registeredTrains) {
      if (train.cars.some((c) => c.body.handle === bodyHandle)) {
        return train;
      }
    }
    return null;
  }

  private emit(event: Parameters<DestructionEventListener>[0]): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
