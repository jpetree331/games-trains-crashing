import * as THREE from 'three';
import type { AssetInstance, AssetLoader } from '../assets/AssetLoader';
import { type PhysicsStepListener, PhysicsWorld, RAPIER } from '../physics/PhysicsWorld';
import type { ArticulatedTrain } from '../trains/ArticulatedTrain';
import {
  type DestructionEventListener,
  hasActiveContact,
  STRUCTURE_CATALOG_SPECS,
} from './DestructionTypes';

export type BuildingArchetype = 'glass_tower' | 'brick_tower';

export interface DestructibleBuildingConfig {
  id: string;
  archetype: BuildingArchetype;
  position: [number, number, number];
  rotationYRad?: number;
  stories: number;
  fractureImpulseThreshold?: number;
}

export type BuildingChunkRole = 'column' | 'curtain_wall' | 'floor_slab' | 'roof' | 'brick_tier';

export interface BuildingChunkState {
  readonly buildingId: string;
  readonly storyIndex: number;
  readonly role: BuildingChunkRole;
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly visualRoot: THREE.Object3D | null;
  readonly localGridX: number;
  readonly localGridZ: number;
  fractured: boolean;
}

export interface DestructibleBuildingInstance {
  readonly config: DestructibleBuildingConfig;
  readonly chunks: BuildingChunkState[];
  readonly threshold: number;
  fractured: boolean;
  fracturedChunkCount: number;
}

const DEFAULT_BUILDING_FRACTURE_IMPULSE = 35_000;

interface BuildingVisualBundle {
  chunkVisuals: Map<string, THREE.Object3D[]>;
}

/**
 * Computes the local layout of chunks for a single building so both headless Rapier tests
 * and browser visual instantiation use the exact same geometry.
 */
function buildBuildingChunkSpecs(config: DestructibleBuildingConfig): Array<{
  storyIndex: number;
  role: BuildingChunkRole;
  localPos: [number, number, number];
  localRotY: number;
  halfExtents: [number, number, number];
  center: [number, number, number];
  massKg: number;
  visualAssetIds: Array<{ assetId: string; localOffset: [number, number, number] }>;
}> {
  const specs: Array<{
    storyIndex: number;
    role: BuildingChunkRole;
    localPos: [number, number, number];
    localRotY: number;
    halfExtents: [number, number, number];
    center: [number, number, number];
    massKg: number;
    visualAssetIds: Array<{ assetId: string; localOffset: [number, number, number] }>;
  }> = [];

  if (config.archetype === 'brick_tower') {
    const tierSpec = STRUCTURE_CATALOG_SPECS.bldg_brick_tier;
    const tierHeight = 4.2;
    for (let s = 0; s < config.stories; s += 1) {
      specs.push({
        storyIndex: s,
        role: 'brick_tier',
        localPos: [0, s * tierHeight, 0],
        localRotY: 0,
        halfExtents: tierSpec.collision.halfExtents ?? [5.1, 2.1, 5.1],
        center: tierSpec.collision.center ?? [0, 2.1, 0],
        massKg: tierSpec.massKg,
        visualAssetIds: [{ assetId: 'bldg_brick_tier', localOffset: [0, 0, 0] }],
      });
    }
    return specs;
  }

  // glass_tower: 4 corner columns + 4 curtain-wall facades (3 panels each visually) + 1 floor slab per story + roof
  const colSpec = STRUCTURE_CATALOG_SPECS.bldg_glass_column;
  const slabSpec = STRUCTURE_CATALOG_SPECS.bldg_glass_floor_slab;
  const panelSpec = STRUCTURE_CATALOG_SPECS.bldg_curtain_panel;
  const roofSpec = STRUCTURE_CATALOG_SPECS.bldg_roof_mechanical;

  const colHeight = 4.5;
  const slabHeight = 0.58;
  const storyStep = colHeight + slabHeight;
  const cornerDist = 6.45;

  for (let s = 0; s < config.stories; s += 1) {
    const baseY = s * storyStep;

    // 4 structural corner columns
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        specs.push({
          storyIndex: s,
          role: 'column',
          localPos: [sx * cornerDist, baseY, sz * cornerDist],
          localRotY: 0,
          halfExtents: colSpec.collision.halfExtents ?? [0.52, 2.25, 0.52],
          center: colSpec.collision.center ?? [0, 2.25, 0],
          massKg: colSpec.massKg,
          visualAssetIds: [{ assetId: 'bldg_glass_column', localOffset: [0, 0, 0] }],
        });
      }
    }

    // 4 facade curtain walls (each combines 3 glass panels visually on one rigid body)
    const wallRadius = 6.72;
    const facadeDefs: Array<{ x: number; z: number; rotY: number }> = [
      { x: 0, z: wallRadius, rotY: 0 },
      { x: 0, z: -wallRadius, rotY: Math.PI },
      { x: wallRadius, z: 0, rotY: Math.PI * 0.5 },
      { x: -wallRadius, z: 0, rotY: -Math.PI * 0.5 },
    ];
    for (const f of facadeDefs) {
      specs.push({
        storyIndex: s,
        role: 'curtain_wall',
        localPos: [f.x, baseY, f.z],
        localRotY: f.rotY,
        halfExtents: [6.0, 2.25, 0.2],
        center: [0, 2.25, 0],
        massKg: panelSpec.massKg * 3,
        visualAssetIds: [
          { assetId: 'bldg_curtain_panel', localOffset: [-4.15, 0, 0] },
          { assetId: 'bldg_curtain_panel', localOffset: [0, 0, 0] },
          { assetId: 'bldg_curtain_panel', localOffset: [4.15, 0, 0] },
        ],
      });
    }

    // Floor slab resting atop the 4.5 m columns
    specs.push({
      storyIndex: s,
      role: 'floor_slab',
      localPos: [0, baseY + colHeight, 0],
      localRotY: 0,
      halfExtents: slabSpec.collision.halfExtents ?? [7.0, 0.29, 7.0],
      center: slabSpec.collision.center ?? [0, 0.29, 0],
      massKg: slabSpec.massKg,
      visualAssetIds: [{ assetId: 'bldg_glass_floor_slab', localOffset: [0, 0, 0] }],
    });
  }

  // Mechanical penthouse roof atop the top floor slab
  specs.push({
    storyIndex: config.stories,
    role: 'roof',
    localPos: [0, config.stories * storyStep, 0],
    localRotY: 0,
    halfExtents: roofSpec.collision.halfExtents ?? [7.0, 1.9, 7.0],
    center: roofSpec.collision.center ?? [0, 1.9, 0],
    massKg: roofSpec.massKg,
    visualAssetIds: [{ assetId: 'bldg_roof_mechanical', localOffset: [0, 0, 0] }],
  });

  return specs;
}

/**
 * Modular destructible skyscraper & commercial brick building system.
 * Buildings start locked/sleeping at t = 0 for rock-solid 60 FPS idle stability,
 * wake & fracture progressively upon train/blast impact or column loss,
 * and bounce/wobble dramatically in Cartoon Chaos mode.
 */
export class DestructibleBuildingSystem {
  public readonly visualGroup = new THREE.Group();
  public readonly buildings: DestructibleBuildingInstance[] = [];

  private readonly physicsWorld: PhysicsWorld;
  private readonly buildingById = new Map<string, DestructibleBuildingInstance>();
  private readonly chunkByBodyHandle = new Map<number, BuildingChunkState>();
  private readonly registeredTrains = new Set<ArticulatedTrain>();
  private readonly listeners = new Set<DestructionEventListener>();
  private readonly stepListener: PhysicsStepListener;
  private disposed = false;

  public constructor(
    physicsWorld: PhysicsWorld,
    configs: DestructibleBuildingConfig[],
    visualBundle?: BuildingVisualBundle,
  ) {
    this.physicsWorld = physicsWorld;
    this.visualGroup.name = 'DestructibleBuildingSystem';

    for (const cfg of configs) {
      const baseRot = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        cfg.rotationYRad ?? 0,
      );
      const basePos = new THREE.Vector3(...cfg.position);
      const chunkSpecs = buildBuildingChunkSpecs(cfg);
      const visualsForBldg = visualBundle?.chunkVisuals.get(cfg.id) ?? [];
      const chunks: BuildingChunkState[] = [];

      for (let i = 0; i < chunkSpecs.length; i += 1) {
        const spec = chunkSpecs[i];
        const localVec = new THREE.Vector3(...spec.localPos).applyQuaternion(baseRot);
        const worldPos = basePos.clone().add(localVec);
        const localQuat = new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          spec.localRotY,
        );
        const worldQuat = baseRot.clone().multiply(localQuat);

        const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(worldPos.x, worldPos.y, worldPos.z)
          .setRotation({ x: worldQuat.x, y: worldQuat.y, z: worldQuat.z, w: worldQuat.w })
          .setGravityScale(0.0)
          .lockTranslations()
          .lockRotations()
          .setLinearDamping(0.08)
          .setAngularDamping(0.14);

        const colDesc = RAPIER.ColliderDesc.cuboid(
          spec.halfExtents[0],
          spec.halfExtents[1],
          spec.halfExtents[2],
        )
          .setTranslation(spec.center[0], spec.center[1], spec.center[2])
          .setMass(spec.massKg);

        const { body, colliders } = this.physicsWorld.createTrackedBody(
          bodyDesc,
          [colDesc],
          'structure',
        );
        body.sleep();

        const visualRoot = visualsForBldg[i] ?? null;
        if (visualRoot) {
          visualRoot.position.copy(worldPos);
          visualRoot.quaternion.copy(worldQuat);
          this.visualGroup.add(visualRoot);
        }

        const chunk: BuildingChunkState = {
          buildingId: cfg.id,
          storyIndex: spec.storyIndex,
          role: spec.role,
          body,
          collider: colliders[0],
          visualRoot,
          localGridX: spec.localPos[0],
          localGridZ: spec.localPos[2],
          fractured: false,
        };
        chunks.push(chunk);
        this.chunkByBodyHandle.set(body.handle, chunk);
      }

      const inst: DestructibleBuildingInstance = {
        config: cfg,
        chunks,
        threshold: cfg.fractureImpulseThreshold ?? DEFAULT_BUILDING_FRACTURE_IMPULSE,
        fractured: false,
        fracturedChunkCount: 0,
      };
      this.buildings.push(inst);
      this.buildingById.set(cfg.id, inst);
    }

    this.stepListener = {
      onAfterStep: () => this.onAfterPhysicsStep(),
    };
    this.physicsWorld.addStepListener(this.stepListener);
  }

  public static async loadBuildingVisuals(
    assetLoader: AssetLoader,
    configs: DestructibleBuildingConfig[],
  ): Promise<BuildingVisualBundle> {
    const chunkVisuals = new Map<string, THREE.Object3D[]>();

    await Promise.all(
      configs.map(async (cfg) => {
        const specs = buildBuildingChunkSpecs(cfg);
        const list: THREE.Object3D[] = await Promise.all(
          specs.map(async (spec) => {
            if (spec.visualAssetIds.length === 1) {
              const inst: AssetInstance = await assetLoader.instantiateAsset(
                spec.visualAssetIds[0].assetId,
              );
              return inst.root;
            }
            const group = new THREE.Group();
            group.name = `${cfg.id}_s${spec.storyIndex}_${spec.role}`;
            const subInstances = await Promise.all(
              spec.visualAssetIds.map(async (sub) => {
                const inst = await assetLoader.instantiateAsset(sub.assetId);
                inst.root.position.set(...sub.localOffset);
                return inst.root;
              }),
            );
            group.add(...subInstances);
            return group;
          }),
        );
        chunkVisuals.set(cfg.id, list);
      }),
    );

    return { chunkVisuals };
  }

  public registerTrain(train: ArticulatedTrain): void {
    this.registeredTrains.add(train);
  }

  public unregisterTrain(train: ArticulatedTrain): void {
    this.registeredTrains.delete(train);
  }

  public addEventListener(listener: DestructionEventListener): void {
    this.listeners.add(listener);
  }

  public get totalFracturedBuildingCount(): number {
    let count = 0;
    for (const b of this.buildings) {
      if (b.fractured) count += 1;
    }
    return count;
  }

  public get totalFracturedChunkCount(): number {
    let count = 0;
    for (const b of this.buildings) {
      count += b.fracturedChunkCount;
    }
    return count;
  }

  /**
   * Fractures a specific building chunk and cascades structural collapse to supported
   * upper floors (or neighboring facade panels) as columns/tiers fail.
   */
  public fractureChunk(
    chunk: BuildingChunkState,
    impulseVec?: { x: number; y: number; z: number },
  ): void {
    const bldg = this.buildingById.get(chunk.buildingId);
    if (!bldg) return;

    const newlyFractured = this.unlockChunk(bldg, chunk, impulseVec);
    if (!newlyFractured && chunk.fractured) {
      if (impulseVec && chunk.body.isValid()) {
        chunk.body.applyImpulse(impulseVec, true);
      }
      return;
    }

    const wasIntact = !bldg.fractured;
    bldg.fractured = true;

    const story = chunk.storyIndex;
    const hitMag = impulseVec ? Math.hypot(impulseVec.x, impulseVec.y, impulseVec.z) : 0;

    if (bldg.config.archetype === 'brick_tower') {
      // Unlock all brick tiers above the struck tier so upper stories tilt & crash down
      for (const other of bldg.chunks) {
        if (!other.fractured && other.storyIndex >= story) {
          this.unlockChunk(
            bldg,
            other,
            impulseVec
              ? {
                  x: impulseVec.x * 0.35,
                  y: impulseVec.y * 0.2,
                  z: impulseVec.z * 0.35,
                }
              : undefined,
          );
        }
      }
    } else {
      // Glass tower progressive structural cascade:
      // Count fractured columns on this story; losing >= 2 columns (or a floor slab, or a massive hit)
      // compromises the floor slab and collapses all stories above!
      let fracturedColsOnStory = 0;
      for (const other of bldg.chunks) {
        if (other.storyIndex === story && other.role === 'column' && other.fractured) {
          fracturedColsOnStory += 1;
        }
      }

      // If a column or wall was hit hard, also shatter adjacent curtain walls on the same side/story
      for (const other of bldg.chunks) {
        if (other.fractured || other.storyIndex !== story) continue;
        if (
          other.role === 'curtain_wall' &&
          (chunk.role === 'floor_slab' ||
            hitMag >= bldg.threshold * 1.4 ||
            Math.hypot(other.localGridX - chunk.localGridX, other.localGridZ - chunk.localGridZ) <
              8.0)
        ) {
          this.unlockChunk(
            bldg,
            other,
            impulseVec
              ? { x: impulseVec.x * 0.45, y: impulseVec.y * 0.3, z: impulseVec.z * 0.45 }
              : undefined,
          );
        }
      }

      const loseFloorSupport =
        chunk.role === 'floor_slab' ||
        fracturedColsOnStory >= 2 ||
        (chunk.role === 'column' && hitMag >= bldg.threshold * 2.2);

      if (loseFloorSupport) {
        for (const other of bldg.chunks) {
          if (other.fractured) continue;
          if (other.storyIndex > story || (other.storyIndex === story && other.role === 'floor_slab')) {
            this.unlockChunk(
              bldg,
              other,
              impulseVec
                ? { x: impulseVec.x * 0.25, y: -other.body.mass() * 0.4, z: impulseVec.z * 0.25 }
                : undefined,
            );
          }
        }
      }
    }

    if (wasIntact) {
      this.emit({
        kind: 'building_fractured',
        buildingId: bldg.config.id,
        position: [...bldg.config.position],
        fracturedChunkCount: bldg.fracturedChunkCount,
      });
    }
  }

  /**
   * Fractures an entire building at once (e.g. direct catastrophic blast or test helper).
   */
  public collapseBuilding(
    buildingId: string,
    impulseVec?: { x: number; y: number; z: number },
  ): boolean {
    const bldg = this.buildingById.get(buildingId);
    if (!bldg) return false;
    const baseChunk = bldg.chunks[0];
    if (!baseChunk) return false;

    const wasIntact = !bldg.fractured;
    bldg.fractured = true;
    for (const chunk of bldg.chunks) {
      this.unlockChunk(bldg, chunk, impulseVec);
    }
    if (wasIntact) {
      this.emit({
        kind: 'building_fractured',
        buildingId: bldg.config.id,
        position: [...bldg.config.position],
        fracturedChunkCount: bldg.fracturedChunkCount,
      });
    }
    return true;
  }

  /**
   * Applies radial explosion blast forces to building chunks within `blastRadiusM`.
   */
  public applyBlast(
    origin: { x: number; y: number; z: number },
    blastRadiusM: number,
    peakImpulse: number,
  ): void {
    const effectiveRadius = blastRadiusM + 4.5;
    for (const bldg of this.buildings) {
      // Snapshot chunks so cascade unlocks inside loop don't interfere
      for (const chunk of bldg.chunks) {
        if (!chunk.body.isValid()) continue;
        const pos = chunk.body.translation();
        const dx = pos.x - origin.x;
        const dy = pos.y + 1.5 - origin.y;
        const dz = pos.z - origin.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist > effectiveRadius) continue;

        const falloff = Math.max(0.12, 1 - dist / effectiveRadius);
        const blastImp = peakImpulse * falloff;
        const inv = 1 / Math.max(0.5, dist);
        const impVec = {
          x: dx * inv * blastImp,
          y: Math.max(0.25, dy * inv + 0.35) * blastImp,
          z: dz * inv * blastImp,
        };

        if (!chunk.fractured && blastImp >= bldg.threshold * 0.45) {
          this.fractureChunk(chunk, impVec);
        } else if (chunk.fractured) {
          chunk.body.applyImpulse(impVec, true);
        }
      }
    }
  }

  public syncVisuals(): void {
    for (const bldg of this.buildings) {
      for (const chunk of bldg.chunks) {
        if (!chunk.visualRoot || !chunk.body.isValid()) continue;
        if (!chunk.body.isEnabled()) {
          chunk.visualRoot.visible = false;
          continue;
        }
        const p = chunk.body.translation();
        const r = chunk.body.rotation();
        chunk.visualRoot.visible = true;
        chunk.visualRoot.position.set(p.x, p.y, p.z);
        chunk.visualRoot.quaternion.set(r.x, r.y, r.z, r.w);
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.physicsWorld.removeStepListener(this.stepListener);

    for (const bldg of this.buildings) {
      for (const chunk of bldg.chunks) {
        if (chunk.body.isValid()) {
          this.physicsWorld.removeTrackedBody(chunk.body.handle);
        }
      }
    }
    this.chunkByBodyHandle.clear();
    this.registeredTrains.clear();
    this.listeners.clear();
    this.visualGroup.clear();
  }

  private unlockChunk(
    bldg: DestructibleBuildingInstance,
    chunk: BuildingChunkState,
    impulseVec?: { x: number; y: number; z: number },
  ): boolean {
    if (chunk.fractured || !chunk.body.isValid()) {
      return false;
    }
    chunk.fractured = true;
    bldg.fracturedChunkCount += 1;

    chunk.body.lockTranslations(false, true);
    chunk.body.lockRotations(false, true);
    chunk.body.setGravityScale(1.0, true);
    chunk.body.wakeUp();

    const modeCfg = this.physicsWorld.config;
    const mass = chunk.body.mass();
    if (impulseVec) {
      const mult = modeCfg.id === 'cartoon_chaos' ? 1.55 : 0.75;
      const capImp = mass * 16.0;
      const clampedX = THREE.MathUtils.clamp(impulseVec.x * mult, -capImp, capImp);
      const clampedY = THREE.MathUtils.clamp(impulseVec.y * mult, -capImp * 0.5, capImp);
      const clampedZ = THREE.MathUtils.clamp(impulseVec.z * mult, -capImp, capImp);
      chunk.body.applyImpulse(
        {
          x: clampedX,
          y: clampedY + (modeCfg.id === 'cartoon_chaos' ? mass * 3.8 : 0),
          z: clampedZ,
        },
        true,
      );
    } else if (modeCfg.id === 'cartoon_chaos') {
      const sign = (chunk.storyIndex + (chunk.localGridX >= 0 ? 1 : 0)) % 2 === 0 ? 1 : -1;
      chunk.body.applyImpulse({ x: sign * mass * 1.4, y: mass * 3.2, z: -sign * mass * 1.2 }, true);
    }

    if (modeCfg.id === 'cartoon_chaos') {
      const wobbleSign = chunk.storyIndex % 2 === 0 ? 1 : -1;
      chunk.body.setAngvel(
        { x: wobbleSign * 1.6, y: wobbleSign * 2.1, z: -wobbleSign * 1.5 },
        true,
      );
    }

    return true;
  }

  private onAfterPhysicsStep(): void {
    if (this.disposed) return;
    const rawWorld = this.physicsWorld.rawWorld;

    for (const bldg of this.buildings) {
      for (const chunk of bldg.chunks) {
        if (chunk.fractured || !chunk.body.isValid()) continue;

        let maxImpulse = 0;
        let bestVec = { x: 0, y: 0, z: 0 };
        const cPos = chunk.body.translation();

        rawWorld.contactPairsWith(chunk.collider, (otherCol) => {
          if (!hasActiveContact(rawWorld, chunk.collider, otherCol)) return;
          const otherBody = otherCol.parent();
          if (!otherBody || !otherBody.isDynamic()) return;

          // Ignore intact sleeping/locked sibling chunks from the same building
          const otherChunk = this.chunkByBodyHandle.get(otherBody.handle);
          if (otherChunk && otherChunk.buildingId === chunk.buildingId && !otherChunk.fractured) {
            return;
          }

          const v = otherBody.linvel();
          let vx = v.x;
          let vy = v.y;
          let vz = v.z;
          let speed = Math.hypot(vx, vy, vz);

          for (const train of this.registeredTrains) {
            const car = train.cars.find((c) => c.body.handle === otherBody.handle);
            if (car) {
              if (Math.abs(car.speedMps) > speed) {
                speed = Math.abs(car.speedMps);
                vx = car.lastForwardDir.x * speed;
                vy = car.lastForwardDir.y * speed;
                vz = car.lastForwardDir.z * speed;
              }
              break;
            }
          }

          const w = otherBody.angvel();
          const angTipSpeed = Math.hypot(w.x, w.y, w.z) * 5.0;
          const effSpeed = Math.max(speed, angTipSpeed);
          const impulse = otherBody.mass() * effSpeed;

          if (impulse > maxImpulse) {
            maxImpulse = impulse;
            const oPos = otherBody.translation();
            let dx = cPos.x - oPos.x;
            let dz = cPos.z - oPos.z;
            if (speed > 1.0) {
              dx = vx;
              dz = vz;
            }
            const len = Math.hypot(dx, vy, dz) || 1;
            bestVec = {
              x: (dx / len) * impulse,
              y: (vy / len) * impulse * 0.35,
              z: (dz / len) * impulse,
            };
          }
        });

        const activeThreshold =
          this.physicsWorld.mode === 'cartoon_chaos' ? bldg.threshold * 0.65 : bldg.threshold;
        if (maxImpulse >= activeThreshold) {
          this.fractureChunk(chunk, bestVec);
        }
      }
    }
  }

  private emit(event: Parameters<DestructionEventListener>[0]): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
