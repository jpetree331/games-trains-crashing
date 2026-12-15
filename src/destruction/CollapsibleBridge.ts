import * as THREE from 'three';
import type { AssetInstance, AssetLoader } from '../assets/AssetLoader';
import { type PhysicsStepListener, PhysicsWorld, RAPIER } from '../physics/PhysicsWorld';
import type { TrackSplineGraph } from '../tracks/TrackSplineGraph';
import type { ArticulatedTrain } from '../trains/ArticulatedTrain';
import {
  type DestructionEventListener,
  hasActiveContact,
  STRUCTURE_CATALOG_SPECS,
} from './DestructionTypes';

export type BridgePierMode = 'chunked' | 'monolith_domino';
export type BridgeSpanAssetId =
  | 'bridge_truss_span'
  | 'bridge_girder_deck'
  | 'bridge_arch_segment';

export interface BridgePierConfig {
  id: string;
  position: [number, number, number];
  rotationYRad: number;
  mode: BridgePierMode;
  fractureImpulseThreshold?: number;
  /** Preferred horizontal topple axis in world space (used for domino piers). */
  dominoForwardDir?: [number, number, number];
}

export interface BridgeSpanConfig {
  structureId: string;
  assetId: BridgeSpanAssetId;
  position: [number, number, number];
  rotationYRad: number;
  supportedByPierIds: string[];
  fractureImpulseThreshold?: number;
}

export interface CollapsibleBridgeConfig {
  piers: BridgePierConfig[];
  spans: BridgeSpanConfig[];
}

export interface PierChunkInstance {
  readonly assetId: string;
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly visual: AssetInstance | null;
  locked: boolean;
}

export interface BridgePierState {
  readonly config: BridgePierConfig;
  readonly chunks: PierChunkInstance[];
  readonly joints: RAPIER.ImpulseJoint[];
  readonly threshold: number;
  fractured: boolean;
}

export interface BridgeSpanState {
  readonly config: BridgeSpanConfig;
  readonly body: RAPIER.RigidBody;
  readonly colliders: RAPIER.Collider[];
  readonly visual: AssetInstance | null;
  readonly joints: RAPIER.ImpulseJoint[];
  readonly threshold: number;
  collapsed: boolean;
}

const DEFAULT_PIER_FRACTURE_IMPULSE = 120_000;
const DEFAULT_SPAN_FRACTURE_IMPULSE = 180_000;

function makeSpanColliderDescs(assetId: BridgeSpanAssetId): RAPIER.ColliderDesc[] {
  const spec = STRUCTURE_CATALOG_SPECS[assetId];
  const totalMass = spec?.massKg ?? 160_000;

  if (assetId === 'bridge_truss_span') {
    // Open-top through-truss U-trough hull (0.35 m end expansion clearance so adjacent spans
    // do not wedge during collapse, and open top so launch_ramp jumps clear overhead trusses).
    return [
      // Bottom deck floor (top at y = 0.84, below rail top y = 1.15)
      RAPIER.ColliderDesc.cuboid(2.75, 0.42, 11.65)
        .setTranslation(0, 0.42, 0)
        .setMass(totalMass * 0.6),
      // Left truss chord wall (inner face at x = -2.32, train halfWidth = 1.58 -> 0.74m side clearance)
      RAPIER.ColliderDesc.cuboid(0.22, 2.75, 11.65)
        .setTranslation(-2.54, 3.45, 0)
        .setMass(totalMass * 0.2),
      // Right truss chord wall (inner face at x = +2.32)
      RAPIER.ColliderDesc.cuboid(0.22, 2.75, 11.65)
        .setTranslation(2.54, 3.45, 0)
        .setMass(totalMass * 0.2),
    ];
  }

  if (assetId === 'bridge_girder_deck') {
    // Deck rail top is at 3.55 m (base y = 0.76 m); keep collider top at 2.56 m (>= 0.23 m below RAIL_TOP_Y - 0.76 m)
    return [
      RAPIER.ColliderDesc.cuboid(2.25, 0.9, 10.0)
        .setTranslation(0, 0.9, 0)
        .setMass(totalMass),
    ];
  }

  // bridge_arch_segment (deck rail top is at 11.92 m; keep collider top at 10.80 m, >= 0.36 m below RAIL_TOP_Y - 0.76 m)
  return [
    RAPIER.ColliderDesc.cuboid(2.4, 5.4, 8.0)
      .setTranslation(0, 5.4, 0)
      .setMass(totalMass),
  ];
}

function getPierChunkOffsets(mode: BridgePierMode): Array<{ assetId: string; offsetY: number }> {
  if (mode === 'monolith_domino') {
    return [{ assetId: 'bridge_pier_tall', offsetY: 0 }];
  }
  return [
    { assetId: 'bridge_pier_chunk_base', offsetY: 0 },
    { assetId: 'bridge_pier_chunk_mid', offsetY: 4.7 },
    { assetId: 'bridge_pier_chunk_cap', offsetY: 9.4 },
  ];
}

/**
 * Load-bearing collapsible bridges & domino concrete viaduct piers.
 * Intact piers & spans start locked/sleeping at t = 0 for rock-solid 60 FPS idle stability,
 * sever joints and fall under gravity upon impact/blast, and call trackGraph.markStructureCollapsed()
 * so trains crossing above immediately derail.
 */
export class CollapsibleBridgeSystem {
  public readonly visualGroup = new THREE.Group();
  public readonly piers: BridgePierState[] = [];
  public readonly spans: BridgeSpanState[] = [];

  private readonly physicsWorld: PhysicsWorld;
  private readonly trackGraph: TrackSplineGraph;
  private readonly pierById = new Map<string, BridgePierState>();
  private readonly spanById = new Map<string, BridgeSpanState>();
  private readonly pierByBodyHandle = new Map<number, BridgePierState>();
  private readonly spanByBodyHandle = new Map<number, BridgeSpanState>();
  private readonly registeredTrains = new Set<ArticulatedTrain>();
  private readonly listeners = new Set<DestructionEventListener>();
  private readonly stepListener: PhysicsStepListener;
  private disposed = false;

  public constructor(
    physicsWorld: PhysicsWorld,
    trackGraph: TrackSplineGraph,
    config: CollapsibleBridgeConfig,
    visuals?: {
      pierChunkVisuals?: Map<string, AssetInstance[]>;
      spanVisuals?: Map<string, AssetInstance>;
    },
  ) {
    this.physicsWorld = physicsWorld;
    this.trackGraph = trackGraph;
    this.visualGroup.name = 'CollapsibleBridgeSystem';

    // 1. Spawn piers
    for (const pierCfg of config.piers) {
      const chunkDefs = getPierChunkOffsets(pierCfg.mode);
      const rot = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        pierCfg.rotationYRad,
      );
      const chunks: PierChunkInstance[] = [];
      const joints: RAPIER.ImpulseJoint[] = [];
      const pierVisuals = visuals?.pierChunkVisuals?.get(pierCfg.id) ?? [];

      for (let i = 0; i < chunkDefs.length; i += 1) {
        const chunkDef = chunkDefs[i];
        const spec = STRUCTURE_CATALOG_SPECS[chunkDef.assetId];
        const he = spec.collision.halfExtents ?? [2.5, 2.35, 1.3];
        const c = spec.collision.center ?? [0, he[1], 0];
        const worldY = pierCfg.position[1] + chunkDef.offsetY;

        const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(pierCfg.position[0], worldY, pierCfg.position[2])
          .setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w })
          .setGravityScale(0.0)
          .lockTranslations()
          .lockRotations()
          .setLinearDamping(0.08)
          .setAngularDamping(0.12);

        const colDesc = RAPIER.ColliderDesc.cuboid(he[0], he[1], he[2])
          .setTranslation(c[0], c[1], c[2])
          .setMass(spec.massKg);

        const { body, colliders } = this.physicsWorld.createTrackedBody(
          bodyDesc,
          [colDesc],
          'structure',
        );
        if (pierCfg.mode === 'monolith_domino') {
          // High foot friction encourages clean rotational domino topple rather than floor skating
          colliders[0].setFriction(1.25);
        }
        body.sleep();

        const visual = pierVisuals[i] ?? null;
        if (visual) {
          visual.root.position.set(pierCfg.position[0], worldY, pierCfg.position[2]);
          visual.root.quaternion.copy(rot);
          this.visualGroup.add(visual.root);
        }

        chunks.push({
          assetId: chunkDef.assetId,
          body,
          collider: colliders[0],
          visual,
          locked: true,
        });
      }

      // Join stacked pier chunks with breakable fixed joints
      for (let i = 0; i < chunks.length - 1; i += 1) {
        const lower = chunks[i];
        const upper = chunks[i + 1];
        const lowerHeight =
          (STRUCTURE_CATALOG_SPECS[lower.assetId].collision.halfExtents?.[1] ?? 2.35) * 2;
        const joint = this.physicsWorld.createImpulseJoint(
          RAPIER.JointData.fixed(
            { x: 0, y: lowerHeight, z: 0 },
            { x: 0, y: 0, z: 0, w: 1 },
            { x: 0, y: 0, z: 0 },
            { x: 0, y: 0, z: 0, w: 1 },
          ),
          lower.body,
          upper.body,
          false,
        );
        joint.setContactsEnabled(true);
        joints.push(joint);
      }

      const pierState: BridgePierState = {
        config: pierCfg,
        chunks,
        joints,
        threshold: pierCfg.fractureImpulseThreshold ?? DEFAULT_PIER_FRACTURE_IMPULSE,
        fractured: false,
      };
      this.piers.push(pierState);
      this.pierById.set(pierCfg.id, pierState);
      for (const ch of chunks) {
        this.pierByBodyHandle.set(ch.body.handle, pierState);
      }
    }

    // 2. Spawn bridge spans
    for (const spanCfg of config.spans) {
      const rot = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        spanCfg.rotationYRad,
      );
      const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(spanCfg.position[0], spanCfg.position[1], spanCfg.position[2])
        .setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w })
        .setGravityScale(0.0)
        .lockTranslations()
        .lockRotations()
        .setLinearDamping(0.05)
        .setAngularDamping(0.1);

      const colliderDescs = makeSpanColliderDescs(spanCfg.assetId);
      const { body, colliders } = this.physicsWorld.createTrackedBody(
        bodyDesc,
        colliderDescs,
        'structure',
      );
      body.sleep();

      const visual = visuals?.spanVisuals?.get(spanCfg.structureId) ?? null;
      if (visual) {
        visual.root.position.set(spanCfg.position[0], spanCfg.position[1], spanCfg.position[2]);
        visual.root.quaternion.copy(rot);
        this.visualGroup.add(visual.root);
      }

      const joints: RAPIER.ImpulseJoint[] = [];
      for (const pierId of spanCfg.supportedByPierIds) {
        const pier = this.pierById.get(pierId);
        if (!pier || pier.chunks.length === 0) {
          continue;
        }
        const topChunk = pier.chunks[pier.chunks.length - 1];
        const spanLocalOffset = new THREE.Vector3(
          pier.config.position[0] - spanCfg.position[0],
          0,
          pier.config.position[2] - spanCfg.position[2],
        ).applyQuaternion(rot.clone().invert());

        const capHeight =
          (STRUCTURE_CATALOG_SPECS[topChunk.assetId].collision.halfExtents?.[1] ?? 2.2) * 2;
        const joint = this.physicsWorld.createImpulseJoint(
          RAPIER.JointData.fixed(
            { x: 0, y: capHeight, z: 0 },
            { x: 0, y: 0, z: 0, w: 1 },
            { x: spanLocalOffset.x, y: 0, z: spanLocalOffset.z },
            { x: 0, y: 0, z: 0, w: 1 },
          ),
          topChunk.body,
          body,
          false,
        );
        joint.setContactsEnabled(false);
        joints.push(joint);
      }

      const spanState: BridgeSpanState = {
        config: spanCfg,
        body,
        colliders,
        visual,
        joints,
        threshold: spanCfg.fractureImpulseThreshold ?? DEFAULT_SPAN_FRACTURE_IMPULSE,
        collapsed: false,
      };
      this.spans.push(spanState);
      this.spanById.set(spanCfg.structureId, spanState);
      this.spanByBodyHandle.set(body.handle, spanState);
    }

    this.stepListener = {
      onAfterStep: () => this.onAfterPhysicsStep(),
    };
    this.physicsWorld.addStepListener(this.stepListener);
  }

  public static async loadBridgeVisuals(
    assetLoader: AssetLoader,
    config: CollapsibleBridgeConfig,
  ): Promise<{
    pierChunkVisuals: Map<string, AssetInstance[]>;
    spanVisuals: Map<string, AssetInstance>;
  }> {
    const pierChunkVisuals = new Map<string, AssetInstance[]>();
    const spanVisuals = new Map<string, AssetInstance>();

    await Promise.all([
      ...config.piers.map(async (pier) => {
        const chunkDefs = getPierChunkOffsets(pier.mode);
        const list = await Promise.all(
          chunkDefs.map((c) => assetLoader.instantiateAsset(c.assetId)),
        );
        pierChunkVisuals.set(pier.id, list);
      }),
      ...config.spans.map(async (span) => {
        const inst = await assetLoader.instantiateAsset(span.assetId);
        spanVisuals.set(span.structureId, inst);
      }),
    ]);

    return { pierChunkVisuals, spanVisuals };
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

  public get fracturedPierCount(): number {
    let count = 0;
    for (const p of this.piers) {
      if (p.fractured) count += 1;
    }
    return count;
  }

  public get collapsedSpanCount(): number {
    let count = 0;
    for (const s of this.spans) {
      if (s.collapsed) count += 1;
    }
    return count;
  }

  /**
   * Fractures/topples a pier, severs its joints, unlocks dynamic chunk physics,
   * and immediately collapses any bridge spans supported by this pier.
   */
  public fracturePier(
    pierId: string,
    impulseVec?: { x: number; y: number; z: number },
    impactPointWorld?: { x: number; y: number; z: number },
  ): boolean {
    const pier = this.pierById.get(pierId);
    if (!pier || pier.fractured) {
      return false;
    }
    pier.fractured = true;

    const rawWorld = this.physicsWorld.rawWorld;
    const modeCfg = this.physicsWorld.config;

    for (const joint of pier.joints) {
      if (joint.isValid()) {
        rawWorld.removeImpulseJoint(joint, true);
      }
    }
    pier.joints.length = 0;

    if (pier.config.mode === 'monolith_domino') {
      const chunk = pier.chunks[0];
      if (chunk && chunk.body.isValid()) {
        this.unlockChunk(chunk);
        const p = chunk.body.translation();
        const dirX = pier.config.dominoForwardDir?.[0] ?? impulseVec?.x ?? 1;
        const dirZ = pier.config.dominoForwardDir?.[2] ?? impulseVec?.z ?? 0;
        const lenXZ = Math.hypot(dirX, dirZ) || 1;
        const nx = dirX / lenXZ;
        const nz = dirZ / lenXZ;

        const baseMass = chunk.body.mass();
        const pushMag = baseMass * (modeCfg.id === 'cartoon_chaos' ? 5.8 : 4.6);
        // Apply upper-third push so the tall pier pivots forward into the next pier rather than sliding
        chunk.body.applyImpulseAtPoint(
          { x: nx * pushMag, y: modeCfg.id === 'cartoon_chaos' ? baseMass * 1.4 : 0, z: nz * pushMag },
          { x: p.x, y: p.y + 10.5, z: p.z },
          true,
        );
      }
    } else {
      for (let i = 0; i < pier.chunks.length; i += 1) {
        const chunk = pier.chunks[i];
        if (!chunk.body.isValid()) continue;
        this.unlockChunk(chunk);

        if (impulseVec) {
          const scatterSign = i === 0 ? 1.0 : i === 1 ? -0.65 : 0.45;
          const mult = (modeCfg.id === 'cartoon_chaos' ? 1.8 : 1.0) * (1 - i * 0.18);
          const imp = {
            x: impulseVec.x * mult + scatterSign * chunk.body.mass() * 0.8,
            y: Math.max(0, impulseVec.y) * mult + (modeCfg.id === 'cartoon_chaos' ? chunk.body.mass() * 2.5 : 0),
            z: impulseVec.z * mult - scatterSign * chunk.body.mass() * 0.6,
          };
          if (impactPointWorld && i === 0) {
            chunk.body.applyImpulseAtPoint(imp, impactPointWorld, true);
          } else {
            chunk.body.applyImpulse(imp, true);
          }
        }
      }
    }

    this.emit({
      kind: 'pier_fractured',
      pierId: pier.config.id,
      position: [...pier.config.position],
    });

    // Cascade collapse to all bridge spans supported by this pier
    for (const span of this.spans) {
      if (!span.collapsed && span.config.supportedByPierIds.includes(pierId)) {
        this.collapseSpan(span.config.structureId, impulseVec);
      }
    }

    return true;
  }

  /**
   * Immediately severs support joints on `structureId`, turns the span fully dynamic,
   * marks the supported track segment collapsed in TrackSplineGraph, and emits an event.
   */
  public collapseSpan(
    structureId: string,
    impulseVec?: { x: number; y: number; z: number },
  ): boolean {
    const span = this.spanById.get(structureId);
    if (!span || span.collapsed) {
      return false;
    }
    span.collapsed = true;

    const rawWorld = this.physicsWorld.rawWorld;
    for (const joint of span.joints) {
      if (joint.isValid()) {
        rawWorld.removeImpulseJoint(joint, true);
      }
    }
    span.joints.length = 0;

    if (span.body.isValid()) {
      span.body.lockTranslations(false, true);
      span.body.lockRotations(false, true);
      span.body.setGravityScale(1.0, true);
      span.body.wakeUp();

      const mass = span.body.mass();
      const modeCfg = this.physicsWorld.config;
      const twistSign = span.config.position[0] >= 0 ? 1 : -1;
      span.body.setAngvel(
        {
          x: twistSign * (modeCfg.id === 'cartoon_chaos' ? 0.85 : 0.28),
          y: twistSign * 0.14,
          z: -twistSign * 0.22,
        },
        true,
      );
      if (impulseVec) {
        span.body.applyImpulse(
          {
            x: THREE.MathUtils.clamp(impulseVec.x * 0.08, -mass * 1.5, mass * 1.5),
            y: Math.min(0, impulseVec.y * 0.1) - mass * 2.2,
            z: THREE.MathUtils.clamp(impulseVec.z * 0.08, -mass * 1.5, mass * 1.5),
          },
          true,
        );
      } else {
        span.body.applyImpulse({ x: 0, y: -mass * 2.2, z: 0 }, true);
      }
    }

    this.trackGraph.markStructureCollapsed(structureId);
    this.emit({
      kind: 'bridge_collapsed',
      structureId,
      position: [...span.config.position],
      impactSpeedMps: impulseVec ? Math.hypot(impulseVec.x, impulseVec.y, impulseVec.z) * 1e-4 : 0,
    });
    return true;
  }

  /**
   * Applies radial explosion blast forces to piers and spans within `blastRadiusM`.
   */
  public applyBlast(
    origin: { x: number; y: number; z: number },
    blastRadiusM: number,
    peakImpulse: number,
  ): void {
    for (const pier of this.piers) {
      for (const chunk of pier.chunks) {
        if (!chunk.body.isValid()) continue;
        const pos = chunk.body.translation();
        const dx = pos.x - origin.x;
        const dy = pos.y + 2.0 - origin.y;
        const dz = pos.z - origin.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist > blastRadiusM) continue;

        const falloff = Math.max(0.1, 1 - dist / blastRadiusM);
        const blastImp = peakImpulse * falloff;
        const inv = 1 / Math.max(0.5, dist);
        const impVec = {
          x: dx * inv * blastImp,
          y: Math.max(0.25, dy * inv + 0.35) * blastImp,
          z: dz * inv * blastImp,
        };
        if (!pier.fractured && blastImp >= pier.threshold * 0.65) {
          this.fracturePier(pier.config.id, impVec, pos);
        } else if (pier.fractured) {
          chunk.body.applyImpulse(impVec, true);
        }
      }
    }

    for (const span of this.spans) {
      if (!span.body.isValid()) continue;
      const pos = span.body.translation();
      const dx = pos.x - origin.x;
      const dy = pos.y - origin.y;
      const dz = pos.z - origin.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > blastRadiusM + 8.0) continue;

      const falloff = Math.max(0.1, 1 - dist / (blastRadiusM + 8.0));
      const blastImp = peakImpulse * falloff;
      const inv = 1 / Math.max(0.5, dist);
      const impVec = {
        x: dx * inv * blastImp,
        y: Math.max(0.2, dy * inv + 0.3) * blastImp,
        z: dz * inv * blastImp,
      };
      if (!span.collapsed && blastImp >= span.threshold * 0.65) {
        this.collapseSpan(span.config.structureId, impVec);
      } else if (span.collapsed) {
        span.body.applyImpulse(impVec, true);
      }
    }
  }

  public syncVisuals(): void {
    for (const pier of this.piers) {
      for (const chunk of pier.chunks) {
        if (!chunk.visual || !chunk.body.isValid()) continue;
        if (!chunk.body.isEnabled()) {
          chunk.visual.root.visible = false;
          continue;
        }
        const p = chunk.body.translation();
        const r = chunk.body.rotation();
        chunk.visual.root.visible = true;
        chunk.visual.root.position.set(p.x, p.y, p.z);
        chunk.visual.root.quaternion.set(r.x, r.y, r.z, r.w);
      }
    }

    for (const span of this.spans) {
      if (!span.visual || !span.body.isValid()) continue;
      if (!span.body.isEnabled()) {
        span.visual.root.visible = false;
        continue;
      }
      const p = span.body.translation();
      const r = span.body.rotation();
      span.visual.root.visible = true;
      span.visual.root.position.set(p.x, p.y, p.z);
      span.visual.root.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.physicsWorld.removeStepListener(this.stepListener);
    const rawWorld = this.physicsWorld.rawWorld;

    for (const span of this.spans) {
      for (const j of span.joints) {
        if (j.isValid()) rawWorld.removeImpulseJoint(j, false);
      }
      span.joints.length = 0;
      if (span.body.isValid()) {
        this.physicsWorld.removeTrackedBody(span.body.handle);
      }
    }
    for (const pier of this.piers) {
      for (const j of pier.joints) {
        if (j.isValid()) rawWorld.removeImpulseJoint(j, false);
      }
      pier.joints.length = 0;
      for (const ch of pier.chunks) {
        if (ch.body.isValid()) {
          this.physicsWorld.removeTrackedBody(ch.body.handle);
        }
      }
    }

    this.registeredTrains.clear();
    this.listeners.clear();
    this.visualGroup.clear();
  }

  private unlockChunk(chunk: PierChunkInstance): void {
    if (!chunk.locked) return;
    chunk.locked = false;
    chunk.body.lockTranslations(false, true);
    chunk.body.lockRotations(false, true);
    chunk.body.setGravityScale(1.0, true);
    chunk.body.wakeUp();
  }

  private estimateIncomingImpulse(
    collider: RAPIER.Collider,
    targetBody: RAPIER.RigidBody,
    excludeHandles: Set<number>,
    isSpanTarget = false,
  ): {
    maxImpulse: number;
    impulseVec: { x: number; y: number; z: number };
    impactPoint: { x: number; y: number; z: number } | undefined;
  } {
    const rawWorld = this.physicsWorld.rawWorld;
    const tPos = targetBody.translation();
    let maxImpulse = 0;
    let bestVec = { x: 0, y: 0, z: 0 };
    let impactPoint: { x: number; y: number; z: number } | undefined;

    rawWorld.contactPairsWith(collider, (otherCol) => {
      if (!hasActiveContact(rawWorld, collider, otherCol)) {
        return;
      }
      const otherBody = otherCol.parent();
      if (!otherBody || !otherBody.isDynamic() || excludeHandles.has(otherBody.handle)) {
        return;
      }
      // Adjacent spans in a multi-span viaduct should not chain-collapse from mild contact;
      // only genuinely fast-moving falling spans (> 2.5 m/s) transmit impact impulse.
      const otherSpan = this.spanByBodyHandle.get(otherBody.handle);
      if (isSpanTarget && otherSpan) {
        const sv = otherBody.linvel();
        if (Math.hypot(sv.x, sv.y, sv.z) < 2.5) {
          return;
        }
      }

      const v = otherBody.linvel();
      let vx = v.x;
      let vy = v.y;
      let vz = v.z;
      let speed = Math.hypot(vx, vy, vz);

      // If otherBody belongs to an ArticulatedTrain car, include pre-collision speed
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

      const oPos = otherBody.translation();
      // For tall domino piers falling under gravity, angular velocity also contributes high tip speed
      const w = otherBody.angvel();
      const angTipSpeed = this.pierByBodyHandle.has(otherBody.handle)
        ? Math.hypot(w.x, w.y, w.z) * 7.0
        : 0;
      const effectiveSpeed = Math.max(speed, angTipSpeed);
      const impulse = otherBody.mass() * effectiveSpeed;

      if (impulse > maxImpulse) {
        maxImpulse = impulse;
        let dirX = tPos.x - oPos.x;
        let dirZ = tPos.z - oPos.z;
        const normXZ = Math.hypot(dirX, dirZ) || 1;
        if (speed > 1.0) {
          dirX = vx;
          dirZ = vz;
        } else {
          dirX /= normXZ;
          dirZ /= normXZ;
        }
        const scale = Math.max(1, impulse) / Math.max(1e-3, Math.hypot(dirX, vy, dirZ));
        bestVec = { x: dirX * scale, y: vy * scale * 0.25, z: dirZ * scale };
        impactPoint = { x: oPos.x, y: Math.max(tPos.y + 1.0, oPos.y), z: oPos.z };
      }
    });

    return { maxImpulse, impulseVec: bestVec, impactPoint };
  }

  private onAfterPhysicsStep(): void {
    if (this.disposed) return;

    // 1. Check impacts on intact piers (including domino pier-to-pier collisions)
    for (const pier of this.piers) {
      if (pier.fractured) continue;
      const selfHandles = new Set(pier.chunks.map((c) => c.body.handle));

      for (const chunk of pier.chunks) {
        if (!chunk.body.isValid()) continue;
        const hit = this.estimateIncomingImpulse(chunk.collider, chunk.body, selfHandles, false);
        if (hit.maxImpulse >= pier.threshold) {
          this.fracturePier(pier.config.id, hit.impulseVec, hit.impactPoint);
          break;
        }
      }
    }

    // 2. Check direct impacts on intact spans (evaluate all before mutating any so adjacent spans never self-trigger on same tick)
    const pendingSpanCollapses: Array<{
      structureId: string;
      impulseVec: { x: number; y: number; z: number };
    }> = [];
    for (const span of this.spans) {
      if (span.collapsed || !span.body.isValid()) continue;
      const selfHandles = new Set([span.body.handle]);
      for (const col of span.colliders) {
        const hit = this.estimateIncomingImpulse(col, span.body, selfHandles, true);
        if (hit.maxImpulse >= span.threshold) {
          pendingSpanCollapses.push({
            structureId: span.config.structureId,
            impulseVec: hit.impulseVec,
          });
          break;
        }
      }
    }
    for (const pending of pendingSpanCollapses) {
      this.collapseSpan(pending.structureId, pending.impulseVec);
    }
  }

  private emit(event: Parameters<DestructionEventListener>[0]): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
