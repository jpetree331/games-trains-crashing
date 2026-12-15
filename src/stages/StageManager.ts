import * as THREE from 'three';
import type { AssetInstance, AssetLoader } from '../assets/AssetLoader';
import type { SoundEngine } from '../audio/SoundEngine';
import type {
  HotspotObstacleKind,
  HotspotSlot,
  PhysicsModeId,
  StageId,
  ThrottleLevel,
  TrainConsistId,
} from '../core/types';
import { CollapsibleBridgeSystem } from '../destruction/CollapsibleBridge';
import { DestructibleBuildingSystem } from '../destruction/DestructibleBuilding';
import {
  type DestructionEvent,
  type DestructionEventListener,
  STRUCTURE_CATALOG_SPECS,
} from '../destruction/DestructionTypes';
import { ExplosionAndCargoSystem } from '../destruction/ExplosionAndCargoSystem';
import { MAX_ACTIVE_DYNAMIC_BODIES, PhysicsWorld, RAPIER } from '../physics/PhysicsWorld';
import type { CameraDirector } from '../renderer/CameraDirector';
import type { DioramaCamera } from '../renderer/DioramaCamera';
import {
  buildTrackMeshes,
  computeTrackBufferStops,
  type TrackMeshBundle,
} from '../tracks/TrackMeshBuilder';
import { TrackSplineGraph } from '../tracks/TrackSplineGraph';
import { ArticulatedTrain, type TrainEvent } from '../trains/ArticulatedTrain';
import type { CrashVfxManager } from '../vfx/CrashVfxManager';
import { createCanyonBridgeStageBlueprint } from './CanyonBridgeStage';
import { createDominoViaductStageBlueprint } from './DominoViaductStage';
import { createDowntownCrossingStageBlueprint } from './DowntownCrossingStage';
import type { StageBlueprint, StageSceneryBuild } from './StageTypes';

const _vfxPosVec = new THREE.Vector3();
const _vfxQuat = new THREE.Quaternion();
const _vfxFwdVec = new THREE.Vector3();
const _vfxPosTuple: [number, number, number] = [0, 0, 0];
const _vfxVelTuple: [number, number, number] = [0, 0, 0];

export const ALL_STAGE_IDS: readonly StageId[] = [
  'canyon_bridge',
  'downtown_crossing',
  'domino_viaduct',
];

export function getStageBlueprint(stageId: StageId): StageBlueprint {
  switch (stageId) {
    case 'canyon_bridge':
      return createCanyonBridgeStageBlueprint();
    case 'downtown_crossing':
      return createDowntownCrossingStageBlueprint();
    case 'domino_viaduct':
      return createDominoViaductStageBlueprint();
  }
}

export interface StageManagerOptions {
  assetLoader?: AssetLoader | null;
  textureBaseUrl?: string;
  camera?: DioramaCamera | null;
  cameraDirector?: CameraDirector | null;
  vfxManager?: CrashVfxManager | null;
  soundEngine?: SoundEngine | null;
  useVisualMeshes?: boolean;
}

export interface DynamicPropRecord {
  id: string;
  assetId: string;
  body: RAPIER.RigidBody;
  visual: AssetInstance | null;
}

export const CHAOS_STAR_THRESHOLDS = [300, 900, 1_800, 3_200, 5_000] as const;

export function computeChaosStars(score: number): 0 | 1 | 2 | 3 | 4 | 5 {
  let stars: 0 | 1 | 2 | 3 | 4 | 5 = 0;
  for (let i = 0; i < CHAOS_STAR_THRESHOLDS.length; i += 1) {
    if (score >= CHAOS_STAR_THRESHOLDS[i]) {
      stars = (i + 1) as 0 | 1 | 2 | 3 | 4 | 5;
    }
  }
  return stars;
}

export interface StageDestructionStats {
  score: number;
  chaosStars: 0 | 1 | 2 | 3 | 4 | 5;
  collapsedBridges: number;
  fracturedPiers: number;
  fracturedBuildings: number;
  explosions: number;
  cargoBursts: number;
  derailedCars: number;
}

export const STAGE_ASSET_PRELOAD_IDS: readonly string[] = [
  'loco_diesel_heavy',
  'loco_bullet_hsr',
  'loco_steam_express',
  'car_steam_tender',
  'car_bullet_coach',
  'car_boxcar_freight',
  'car_tanker_fuel',
  'car_flatbed_containers',
  'car_hopper_coal',
  'bridge_truss_span',
  'bridge_girder_deck',
  'bridge_arch_segment',
  'bridge_pier_tall',
  'bridge_pier_chunk_base',
  'bridge_pier_chunk_mid',
  'bridge_pier_chunk_cap',
  'bldg_glass_column',
  'bldg_glass_floor_slab',
  'bldg_curtain_panel',
  'bldg_brick_tier',
  'bldg_roof_mechanical',
  'prop_shipping_container',
  'prop_launch_ramp',
  'prop_fuel_barrel_cluster',
  'prop_concrete_barrier',
  'prop_pine_tree',
  'prop_signal_gantry',
  'prop_bowling_pin_giant',
  'prop_watermelon_giant',
];

/**
 * Orchestrates loading, switching, hotspot placement, live destruction scoring,
 * and 100% leak-free resetStage() across all 3 Miniature City Diorama Stages.
 */
export class StageManager {
  public readonly root = new THREE.Group();

  private readonly physicsWorld: PhysicsWorld;
  private readonly assetLoader: AssetLoader | null;
  private readonly textureBaseUrl: string;
  private readonly camera: DioramaCamera | null;
  private readonly cameraDirector: CameraDirector | null;
  private readonly vfxManager: CrashVfxManager | null;
  private readonly soundEngine: SoundEngine | null;
  private readonly useVisualMeshes: boolean;

  private readonly staticGroup = new THREE.Group();
  private readonly dynamicGroup = new THREE.Group();
  private readonly destructionListeners = new Set<DestructionEventListener>();
  private readonly splashedBodyHandles = new Set<number>();
  private readonly prevBodyVertVel = new Map<number, number>();
  private exhaustAccumS = 0;
  private grindSparkAccumS = 0;
  private lastSteamChuffQuarter = 0;
  private activeHotspotPop: { slotId: string; elapsedS: number; durationS: number } | null = null;

  private currentStageId: StageId = 'canyon_bridge';
  private selectedConsistId: TrainConsistId = 'heavy_freight';
  private selectedThrottle: ThrottleLevel = 2;

  private readonly switchStates = new Map<string, 0 | 1>();
  private readonly hotspotSelections = new Map<string, HotspotObstacleKind>();

  private blueprint: StageBlueprint = getStageBlueprint('canyon_bridge');
  private trackGraph: TrackSplineGraph | null = null;
  private trackBundle: TrackMeshBundle | null = null;
  private sceneryBuild: StageSceneryBuild | null = null;
  private bridgeSystem: CollapsibleBridgeSystem | null = null;
  private buildingSystem: DestructibleBuildingSystem | null = null;
  private explosionSystem: ExplosionAndCargoSystem | null = null;
  private primaryTrain: ArticulatedTrain | null = null;
  private oncomingTrain: ArticulatedTrain | null = null;
  private readonly hotspotTrains: ArticulatedTrain[] = [];
  private readonly dynamicProps: DynamicPropRecord[] = [];
  private readonly fallbackGeometries: THREE.BufferGeometry[] = [];
  private readonly fallbackMaterials: THREE.Material[] = [];

  private stats: StageDestructionStats = {
    score: 0,
    chaosStars: 0,
    collapsedBridges: 0,
    fracturedPiers: 0,
    fracturedBuildings: 0,
    explosions: 0,
    cargoBursts: 0,
    derailedCars: 0,
  };
  private readonly recentEvents: DestructionEvent[] = [];
  private disposed = false;

  public constructor(physicsWorld: PhysicsWorld, options: StageManagerOptions = {}) {
    this.physicsWorld = physicsWorld;
    this.assetLoader = options.assetLoader ?? null;
    this.textureBaseUrl = options.textureBaseUrl ?? './assets/textures/';
    this.camera = options.camera ?? null;
    this.cameraDirector = options.cameraDirector ?? null;
    this.vfxManager = options.vfxManager ?? null;
    this.soundEngine = options.soundEngine ?? null;
    this.useVisualMeshes = options.useVisualMeshes ?? true;

    this.root.name = 'StageManagerRoot';
    this.staticGroup.name = 'StageStaticProps';
    this.dynamicGroup.name = 'StageDynamicProps';
    this.root.add(this.staticGroup, this.dynamicGroup);
  }

  public get stageId(): StageId {
    return this.currentStageId;
  }

  public get stageBlueprint(): StageBlueprint {
    return this.blueprint;
  }

  public get consistId(): TrainConsistId {
    return this.selectedConsistId;
  }

  public get throttle(): ThrottleLevel {
    return this.selectedThrottle;
  }

  public get activeTrackGraph(): TrackSplineGraph | null {
    return this.trackGraph;
  }

  public get activeBridgeSystem(): CollapsibleBridgeSystem | null {
    return this.bridgeSystem;
  }

  public get activeBuildingSystem(): DestructibleBuildingSystem | null {
    return this.buildingSystem;
  }

  public get activeExplosionSystem(): ExplosionAndCargoSystem | null {
    return this.explosionSystem;
  }

  public get activePrimaryTrain(): ArticulatedTrain | null {
    return this.primaryTrain;
  }

  public get activeOncomingTrain(): ArticulatedTrain | null {
    return this.oncomingTrain;
  }

  public get destructionStats(): Readonly<StageDestructionStats> {
    return this.stats;
  }

  public get lastEvents(): readonly DestructionEvent[] {
    return this.recentEvents;
  }

  public addDestructionListener(listener: DestructionEventListener): void {
    this.destructionListeners.add(listener);
  }

  public removeDestructionListener(listener: DestructionEventListener): void {
    this.destructionListeners.delete(listener);
  }

  public getHotspotKind(slotId: string): HotspotObstacleKind {
    return this.hotspotSelections.get(slotId) ?? 'none';
  }

  public getHotspotSlots(): readonly HotspotSlot[] {
    return this.blueprint.hotspots;
  }

  public getSwitchState(switchId: string): 0 | 1 {
    return this.trackGraph?.getSwitch(switchId)?.activeBranchIndex ?? this.switchStates.get(switchId) ?? 0;
  }

  public setPhysicsMode(mode: PhysicsModeId): void {
    this.physicsWorld.setPhysicsMode(mode);
  }

  public setThrottle(throttle: ThrottleLevel): void {
    this.selectedThrottle = throttle;
    this.primaryTrain?.setThrottle(throttle);
  }

  public async setConsist(consistId: TrainConsistId, autoLaunch = false): Promise<void> {
    this.selectedConsistId = consistId;
    await this.resetStage(autoLaunch);
  }

  public toggleSwitch(switchId: string): 0 | 1 {
    if (!this.trackGraph) {
      throw new Error('No active track graph loaded');
    }
    const next = this.trackGraph.toggleSwitch(switchId);
    this.switchStates.set(switchId, next);
    this.soundEngine?.playSwitchClank();
    return next;
  }

  public setSwitchBranch(switchId: string, branchIndex: 0 | 1): void {
    this.switchStates.set(switchId, branchIndex);
    this.trackGraph?.setSwitchBranch(switchId, branchIndex);
  }

  public async setHotspotKind(slotId: string, kind: HotspotObstacleKind): Promise<void> {
    const slot = this.blueprint.hotspots.find((h) => h.id === slotId);
    if (!slot) {
      throw new Error(`Unknown HotspotSlot '${slotId}' on stage '${this.currentStageId}'`);
    }
    if (!slot.allowedKinds.includes(kind)) {
      throw new Error(`HotspotObstacleKind '${kind}' not allowed in slot '${slotId}'`);
    }
    this.hotspotSelections.set(slotId, kind);
    if (this.trackGraph) {
      this.soundEngine?.playHotspotPop();
    }
    await this.resetStage(false);
    if (kind !== 'none') {
      this.activeHotspotPop = { slotId, elapsedS: 0, durationS: 0.32 };
      this.applyHotspotPopScale(0.15);
    } else {
      this.activeHotspotPop = null;
    }
  }

  public async cycleHotspot(slotId: string): Promise<HotspotObstacleKind> {
    const slot = this.blueprint.hotspots.find((h) => h.id === slotId);
    if (!slot) {
      throw new Error(`Unknown HotspotSlot '${slotId}'`);
    }
    const current = this.getHotspotKind(slotId);
    const idx = slot.allowedKinds.indexOf(current);
    const next = slot.allowedKinds[(idx + 1) % slot.allowedKinds.length];
    await this.setHotspotKind(slotId, next);
    return next;
  }

  public launchPrimaryTrain(throttle?: ThrottleLevel): void {
    if (throttle !== undefined) {
      this.selectedThrottle = throttle;
    }
    this.primaryTrain?.launch(this.selectedThrottle);
    for (const ht of this.hotspotTrains) {
      ht.launch(2);
    }
  }

  public stopPrimaryTrain(): void {
    this.primaryTrain?.stop();
  }

  public async spawnOncomingTrain(): Promise<void> {
    if (!this.trackGraph) return;
    if (this.oncomingTrain) {
      this.bridgeSystem?.unregisterTrain(this.oncomingTrain);
      this.buildingSystem?.unregisterTrain(this.oncomingTrain);
      this.explosionSystem?.unregisterTrain(this.oncomingTrain);
      this.oncomingTrain.visualGroup.removeFromParent();
      this.oncomingTrain.dispose();
      this.oncomingTrain = null;
    }

    const sp = this.blueprint.oncomingSpawn;
    const visuals =
      this.useVisualMeshes && this.assetLoader
        ? await ArticulatedTrain.loadConsistVisuals(this.assetLoader, sp.consistId)
        : undefined;

    this.oncomingTrain = new ArticulatedTrain(this.physicsWorld, this.trackGraph, {
      consistId: sp.consistId,
      startSegmentId: sp.segmentId,
      startS: sp.s,
      throttle: 2,
      direction: sp.direction,
      launched: true,
      carVisuals: visuals?.carVisuals,
      cargoVisuals: visuals?.cargoVisuals,
    });
    this.oncomingTrain.addEventListener((ev) => this.handleTrainEvent(ev));
    this.bridgeSystem?.registerTrain(this.oncomingTrain);
    this.buildingSystem?.registerTrain(this.oncomingTrain);
    this.explosionSystem?.registerTrain(this.oncomingTrain);
    this.dynamicGroup.add(this.oncomingTrain.visualGroup);
  }

  /**
   * Loads a new stage blueprint, resets switch & hotspot selections to stage defaults
   * (unless preserveSelections = true), and performs a clean build via resetStage().
   */
  public async loadStage(
    stageId: StageId,
    options: { resetSelections?: boolean; applyCameraPose?: boolean } = {},
  ): Promise<void> {
    this.currentStageId = stageId;
    this.blueprint = getStageBlueprint(stageId);

    if (options.resetSelections ?? true) {
      this.switchStates.clear();
      for (const sw of this.blueprint.trackGraphDef.switches ?? []) {
        this.switchStates.set(sw.id, sw.activeBranchIndex);
      }
      this.hotspotSelections.clear();
      for (const slot of this.blueprint.hotspots) {
        this.hotspotSelections.set(slot.id, slot.defaultKind);
      }
    }

    if (options.applyCameraPose ?? true) {
      if (this.cameraDirector) {
        this.cameraDirector.setStagePose(this.blueprint.cameraPose, false);
      } else if (this.camera) {
        this.camera.setPose({
          ...this.blueprint.cameraPose,
          immediate: false,
        });
      }
    }

    await this.resetStage(false);
  }

  /**
   * Invariant #3: Destroys and cleanly recreates the active stage's Rapier rigid bodies,
   * joints, destructible bridges/buildings, and dynamic Three.js instances while preserving
   * the player's chosen stage, train consist, throttle, physics mode, switch states, and hotspots.
   */
  public async resetStage(autoLaunch = false): Promise<void> {
    this.assertNotDisposed();
    this.teardownActiveEntities();
    this.physicsWorld.reset();
    this.vfxManager?.reset();
    this.soundEngine?.resetTransient();
    this.splashedBodyHandles.clear();
    this.prevBodyVertVel.clear();
    this.exhaustAccumS = 0;
    this.grindSparkAccumS = 0;
    this.lastSteamChuffQuarter = 0;
    this.activeHotspotPop = null;

    this.stats = {
      score: 0,
      chaosStars: 0,
      collapsedBridges: 0,
      fracturedPiers: 0,
      fracturedBuildings: 0,
      explosions: 0,
      cargoBursts: 0,
      derailedCars: 0,
    };
    this.recentEvents.length = 0;

    // 1. Build fresh TrackSplineGraph & reapply saved switch states
    const graph = new TrackSplineGraph(this.blueprint.trackGraphDef);
    for (const [swId, branchIdx] of this.switchStates.entries()) {
      if (graph.getSwitch(swId)) {
        graph.setSwitchBranch(swId, branchIdx);
      }
    }
    this.trackGraph = graph;

    // 2. Build TrackMeshBundle & static buffer stop colliders (unconditional for headless/live parity)
    const bufferStops = computeTrackBufferStops(graph);
    if (this.useVisualMeshes) {
      const bundle = buildTrackMeshes(graph, {
        textureBaseUrl: this.textureBaseUrl,
      });
      this.trackBundle = bundle;
      this.root.add(bundle.root);
    }

    for (const stop of bufferStops) {
      const [hx, hy, hz] = stop.halfExtents;
      const bodyDesc = RAPIER.RigidBodyDesc.fixed()
        .setTranslation(stop.position.x, stop.position.y + hy, stop.position.z)
        .setRotation({
          x: stop.quaternion.x,
          y: stop.quaternion.y,
          z: stop.quaternion.z,
          w: stop.quaternion.w,
        });
      this.physicsWorld.createTrackedBody(
        bodyDesc,
        [RAPIER.ColliderDesc.cuboid(hx, hy, hz)],
        'static',
      );
    }

    // 3. Build stage scenery & static terrain colliders
    const scenery = this.blueprint.buildScenery(this.textureBaseUrl);
    this.sceneryBuild = scenery;
    if (this.useVisualMeshes) {
      this.root.add(scenery.group);
    }
    for (const col of scenery.colliders) {
      const rot = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        col.rotationYRad ?? 0,
      );
      this.physicsWorld.createTrackedBody(
        RAPIER.RigidBodyDesc.fixed()
          .setTranslation(col.position[0], col.position[1], col.position[2])
          .setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w }),
        [RAPIER.ColliderDesc.cuboid(col.halfExtents[0], col.halfExtents[1], col.halfExtents[2])],
        'static',
      );
    }

    // 4. Spawn static scenic props (trees, signal gantries, container stacks)
    for (const sp of this.blueprint.staticProps) {
      const rot = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        sp.rotationYRad,
      );
      if (this.useVisualMeshes && this.assetLoader) {
        const inst = await this.assetLoader.instantiateAsset(sp.assetId);
        inst.root.position.set(...sp.position);
        inst.root.quaternion.copy(rot);
        this.staticGroup.add(inst.root);
      }
      if (sp.withCollider) {
        const spec = STRUCTURE_CATALOG_SPECS[sp.assetId];
        const he = spec?.collision.halfExtents ?? [1.2, 1.3, 6.0];
        const c = spec?.collision.center ?? [0, he[1], 0];
        this.physicsWorld.createTrackedBody(
          RAPIER.RigidBodyDesc.fixed()
            .setTranslation(sp.position[0], sp.position[1], sp.position[2])
            .setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w }),
          [RAPIER.ColliderDesc.cuboid(he[0], he[1], he[2]).setTranslation(c[0], c[1], c[2])],
          'static',
        );
      }
    }

    // 5. Build CollapsibleBridgeSystem & DestructibleBuildingSystem
    const bridgeVisuals =
      this.useVisualMeshes && this.assetLoader
        ? await CollapsibleBridgeSystem.loadBridgeVisuals(
            this.assetLoader,
            this.blueprint.bridgeConfig,
          )
        : undefined;
    const bridgeSystem = new CollapsibleBridgeSystem(
      this.physicsWorld,
      graph,
      this.blueprint.bridgeConfig,
      bridgeVisuals,
    );
    this.bridgeSystem = bridgeSystem;
    bridgeSystem.addEventListener((ev) => this.handleDestructionEvent(ev));
    if (this.useVisualMeshes) {
      this.dynamicGroup.add(bridgeSystem.visualGroup);
    }

    const buildingVisuals =
      this.useVisualMeshes && this.assetLoader
        ? await DestructibleBuildingSystem.loadBuildingVisuals(
            this.assetLoader,
            this.blueprint.buildings,
          )
        : undefined;
    const buildingSystem = new DestructibleBuildingSystem(
      this.physicsWorld,
      this.blueprint.buildings,
      buildingVisuals,
    );
    this.buildingSystem = buildingSystem;
    buildingSystem.addEventListener((ev) => this.handleDestructionEvent(ev));
    if (this.useVisualMeshes) {
      this.dynamicGroup.add(buildingSystem.visualGroup);
    }

    // 6. Build ExplosionAndCargoSystem
    const explosionSystem = new ExplosionAndCargoSystem(this.physicsWorld, {
      assetLoader: this.useVisualMeshes ? this.assetLoader : null,
      bridgeSystem,
      buildingSystem,
    });
    this.explosionSystem = explosionSystem;
    explosionSystem.addEventListener((ev) => this.handleDestructionEvent(ev));
    if (this.useVisualMeshes) {
      this.dynamicGroup.add(explosionSystem.visualGroup);
    }

    for (const exProp of this.blueprint.explosiveProps) {
      await this.spawnDynamicProp({
        id: exProp.id,
        assetId: exProp.assetId,
        position: exProp.position,
        rotationYRad: exProp.rotationYRad,
        isExplosive: true,
      });
    }

    // 7. Apply player HotspotSlot obstacles
    for (const slot of this.blueprint.hotspots) {
      const kind = this.hotspotSelections.get(slot.id) ?? slot.defaultKind;
      if (kind !== 'none') {
        await this.spawnHotspotObstacle(slot, kind);
      }
    }

    // 8. Spawn primary train
    const trainVisuals =
      this.useVisualMeshes && this.assetLoader
        ? await ArticulatedTrain.loadConsistVisuals(this.assetLoader, this.selectedConsistId)
        : undefined;

    const sp = this.blueprint.primarySpawn;
    const primary = new ArticulatedTrain(this.physicsWorld, graph, {
      consistId: this.selectedConsistId,
      startSegmentId: sp.segmentId,
      startS: sp.s,
      throttle: this.selectedThrottle,
      direction: sp.direction,
      launched: autoLaunch,
      carVisuals: trainVisuals?.carVisuals,
      cargoVisuals: trainVisuals?.cargoVisuals,
    });
    this.primaryTrain = primary;
    primary.addEventListener((ev) => this.handleTrainEvent(ev));
    bridgeSystem.registerTrain(primary);
    buildingSystem.registerTrain(primary);
    explosionSystem.registerTrain(primary);
    if (this.useVisualMeshes) {
      this.dynamicGroup.add(primary.visualGroup);
    }

    this.cameraDirector?.onStageReset(primary);
  }

  public syncVisuals(dtSeconds: number): void {
    this.primaryTrain?.syncVisuals(dtSeconds);
    this.oncomingTrain?.syncVisuals(dtSeconds);
    for (const ht of this.hotspotTrains) {
      ht.syncVisuals(dtSeconds);
    }
    this.bridgeSystem?.syncVisuals();
    this.buildingSystem?.syncVisuals();
    this.explosionSystem?.syncVisuals();
    this.trackBundle?.syncWithGraph(dtSeconds);

    for (const prop of this.dynamicProps) {
      if (!prop.visual || !prop.body.isValid()) continue;
      if (!prop.body.isEnabled()) {
        prop.visual.root.visible = false;
        continue;
      }
      const p = prop.body.translation();
      const r = prop.body.rotation();
      prop.visual.root.visible = true;
      prop.visual.root.position.set(p.x, p.y, p.z);
      prop.visual.root.quaternion.set(r.x, r.y, r.z, r.w);
    }

    if (this.activeHotspotPop) {
      this.activeHotspotPop.elapsedS += Math.max(0, Math.min(0.1, dtSeconds));
      const t = Math.min(1, this.activeHotspotPop.elapsedS / this.activeHotspotPop.durationS);
      // Elastic overshoot curve: 0.15 -> 1.18 -> 1.0
      const scale =
        t >= 1
          ? 1
          : t < 0.65
            ? THREE.MathUtils.lerp(0.15, 1.18, t / 0.65)
            : THREE.MathUtils.lerp(1.18, 1.0, (t - 0.65) / 0.35);
      this.applyHotspotPopScale(scale);
      if (t >= 1) {
        this.activeHotspotPop = null;
      }
    }

    this.stepAmbientAndImpactVfx(dtSeconds);
    this.vfxManager?.update(dtSeconds, this.cameraDirector?.camera ?? this.camera?.camera ?? null);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.teardownActiveEntities();
    this.destructionListeners.clear();
    this.root.clear();
  }

  private async spawnHotspotObstacle(
    slot: HotspotSlot,
    kind: Exclude<HotspotObstacleKind, 'none'>,
  ): Promise<void> {
    if (kind === 'fuel_barrels') {
      await this.spawnDynamicProp({
        id: `hotspot_${slot.id}_barrels`,
        assetId: 'prop_fuel_barrel_cluster',
        position: slot.position,
        rotationYRad: slot.rotationYRad,
        isExplosive: true,
      });
      return;
    }

    if (kind === 'bowling_pins') {
      const fwd = new THREE.Vector3(Math.sin(slot.rotationYRad), 0, Math.cos(slot.rotationYRad));
      const right = new THREE.Vector3(fwd.z, 0, -fwd.x);
      const offsets: Array<[number, number]> = [
        [0, 0],
        [2.2, -1.3],
        [2.2, 1.3],
      ];
      for (let i = 0; i < offsets.length; i += 1) {
        const [f, r] = offsets[i];
        await this.spawnDynamicProp({
          id: `hotspot_${slot.id}_pin_${i}`,
          assetId: 'prop_bowling_pin_giant',
          position: [
            slot.position[0] + fwd.x * f + right.x * r,
            slot.position[1],
            slot.position[2] + fwd.z * f + right.z * r,
          ],
          rotationYRad: slot.rotationYRad,
        });
      }
      return;
    }

    if (kind === 'launch_ramp') {
      await this.spawnDynamicProp({
        id: `hotspot_${slot.id}_ramp`,
        assetId: 'prop_launch_ramp',
        position: slot.position,
        rotationYRad: slot.rotationYRad,
        isFixed: true,
        wedgeRampSlope: true,
      });
      return;
    }

    if (kind === 'domino_tower') {
      for (let tier = 0; tier < 3; tier += 1) {
        await this.spawnDynamicProp({
          id: `hotspot_${slot.id}_domino_${tier}`,
          assetId: 'prop_concrete_barrier',
          position: [slot.position[0], slot.position[1] + tier * 1.1, slot.position[2]],
          rotationYRad: slot.rotationYRad,
        });
      }
      return;
    }

    if (kind === 'oncoming_train' && this.trackGraph) {
      const sp = this.blueprint.oncomingSpawn;
      let startSegId = sp.segmentId;
      let startS = sp.s;
      let direction: 1 | -1 = sp.direction;

      if (slot.oncomingSpawnOverride) {
        startSegId = slot.oncomingSpawnOverride.segmentId;
        startS = slot.oncomingSpawnOverride.s;
        direction = slot.oncomingSpawnOverride.direction;
      } else if (slot.trackSegmentId) {
        const seg = this.trackGraph.getSegment(slot.trackSegmentId);
        if (seg) {
          startSegId = seg.spec.id;
          // Spawn heading in the opposite (-1) direction so it intercepts head-on rather than
          // chasing in the same direction or running straight off a dead-end.
          direction = -1;
          startS = seg.spec.id === 'seg_valley_south_e' ? Math.min(12, seg.lengthM * 0.3) : seg.lengthM - 2;
        }
      }

      const visuals =
        this.useVisualMeshes && this.assetLoader
          ? await ArticulatedTrain.loadConsistVisuals(this.assetLoader, sp.consistId)
          : undefined;
      const ht = new ArticulatedTrain(this.physicsWorld, this.trackGraph, {
        consistId: sp.consistId,
        startSegmentId: startSegId,
        startS,
        throttle: 2,
        direction,
        launched: false,
        carVisuals: visuals?.carVisuals,
        cargoVisuals: visuals?.cargoVisuals,
      });
      this.hotspotTrains.push(ht);
      ht.addEventListener((ev) => this.handleTrainEvent(ev));
      this.bridgeSystem?.registerTrain(ht);
      this.buildingSystem?.registerTrain(ht);
      this.explosionSystem?.registerTrain(ht);
      if (this.useVisualMeshes) {
        this.dynamicGroup.add(ht.visualGroup);
      }
    }
  }

  private async spawnDynamicProp(params: {
    id: string;
    assetId: string;
    position: [number, number, number];
    rotationYRad: number;
    isExplosive?: boolean;
    isFixed?: boolean;
    wedgeRampSlope?: boolean;
  }): Promise<void> {
    if (
      !params.isFixed &&
      this.physicsWorld.activeDynamicBodyCount >= MAX_ACTIVE_DYNAMIC_BODIES - 8
    ) {
      return;
    }

    const spec = STRUCTURE_CATALOG_SPECS[params.assetId];
    const visual =
      this.useVisualMeshes && this.assetLoader
        ? await this.assetLoader.instantiateAsset(params.assetId)
        : null;

    const rot = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      params.rotationYRad,
    );

    const colliderDescs: RAPIER.ColliderDesc[] = [];
    if (params.wedgeRampSlope) {
      // Tilted ramp deck collider matching prop_launch_ramp.gltf:
      // socket_entry (y = 0.08 m) at local +Z (+3.70) -> socket_exit (y = 1.85 m) at local -Z (-3.70).
      // +0.238 rad around +X tilts local +Z downward and local -Z upward.
      const slopeRot = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0),
        0.238,
      );
      colliderDescs.push(
        RAPIER.ColliderDesc.cuboid(1.55, 0.12, 3.7)
          .setTranslation(0, 0.88, 0)
          .setRotation({ x: slopeRot.x, y: slopeRot.y, z: slopeRot.z, w: slopeRot.w })
          .setFriction(0.02)
          .setRestitution(0.05),
      );
    } else if (spec?.collision.kind === 'cylinder' && spec.collision.radius && spec.collision.halfHeight) {
      const c = spec.collision.center ?? [0, spec.collision.halfHeight, 0];
      colliderDescs.push(
        RAPIER.ColliderDesc.cylinder(spec.collision.halfHeight, spec.collision.radius)
          .setTranslation(c[0], c[1], c[2])
          .setMass(spec.massKg),
      );
    } else {
      const he = spec?.collision.halfExtents ?? [1.0, 0.8, 1.0];
      const c = spec?.collision.center ?? [0, he[1], 0];
      colliderDescs.push(
        RAPIER.ColliderDesc.cuboid(he[0], he[1], he[2])
          .setTranslation(c[0], c[1], c[2])
          .setMass(spec?.massKg ?? 2_000),
      );
    }

    const bodyDesc = (
      params.isFixed ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic()
    )
      .setTranslation(params.position[0], params.position[1], params.position[2])
      .setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w });

    const { body, colliders } = this.physicsWorld.createTrackedBody(
      bodyDesc,
      colliderDescs,
      params.isFixed ? 'static' : 'debris',
    );

    if (visual) {
      visual.root.position.set(...params.position);
      visual.root.quaternion.copy(rot);
      this.dynamicGroup.add(visual.root);
    }

    this.dynamicProps.push({ id: params.id, assetId: params.assetId, body, visual });

    if (params.isExplosive && this.explosionSystem) {
      this.explosionSystem.registerExplosiveProp({
        id: params.id,
        assetId: params.assetId,
        body,
        collider: colliders[0],
        visualRoot: visual?.root ?? null,
      });
    }
  }

  private handleDestructionEvent(ev: DestructionEvent): void {
    this.recentEvents.push(ev);
    if (this.recentEvents.length > 40) {
      this.recentEvents.shift();
    }

    const mode = this.physicsWorld.mode;
    const isCartoon = mode === 'cartoon_chaos';

    switch (ev.kind) {
      case 'bridge_collapsed':
        this.stats.collapsedBridges += 1;
        this.addChaosScore(500);
        this.vfxManager?.emitDustPlume(ev.position, 5.5, 22);
        this.vfxManager?.emitSparks(ev.position, [0, 5, 0], 18, 1.15);
        this.soundEngine?.playCollapse(0.95, mode);
        this.cameraDirector?.addTrauma(0.55);
        this.cameraDirector?.notifyActionEvent(ev.position, 3, 2.8);
        break;
      case 'pier_fractured':
        this.stats.fracturedPiers += 1;
        this.addChaosScore(250);
        this.vfxManager?.emitDustPlume(ev.position, 3.8, 16);
        this.vfxManager?.emitSparks(ev.position, [0, 4, 0], 10, 0.9);
        this.soundEngine?.playCollapse(0.68, mode);
        this.cameraDirector?.addTrauma(0.35);
        this.cameraDirector?.notifyActionEvent(ev.position, 2, 2.0);
        break;
      case 'building_fractured': {
        this.stats.fracturedBuildings += 1;
        this.addChaosScore(400);
        this.vfxManager?.emitDustPlume(ev.position, 6.2, 24);
        const building = this.buildingSystem?.buildings.find(
          (b) => b.config.id === ev.buildingId,
        );
        const isGlassTower = building
          ? building.config.archetype === 'glass_tower'
          : ev.buildingId.includes('glass');
        if (isGlassTower) {
          this.vfxManager?.emitGlassShards(ev.position, 5.5, 26);
          this.soundEngine?.playGlassShatter(0.92);
        } else {
          this.soundEngine?.playCollapse(0.85, mode);
        }
        if (isCartoon) {
          this.vfxManager?.emitPopStars(ev.position, 10);
        }
        this.cameraDirector?.addTrauma(0.5);
        this.cameraDirector?.notifyActionEvent(ev.position, 3, 2.6);
        break;
      }
      case 'explosion':
        this.stats.explosions += 1;
        this.addChaosScore(300);
        this.vfxManager?.emitExplosion(ev.position, ev.blastRadiusM, isCartoon);
        this.soundEngine?.playExplosion(1.0, mode);
        this.cameraDirector?.addTrauma(0.9);
        this.cameraDirector?.notifyActionEvent(ev.position, 5, 3.2);
        if (ev.sourceId.includes('tanker')) {
          this.cameraDirector?.triggerSlowMoPulse(1.05, 0.25);
        }
        break;
      case 'cargo_burst':
        this.stats.cargoBursts += 1;
        this.addChaosScore(150 * ev.spawnedCount);
        if (isCartoon) {
          this.vfxManager?.emitPopStars(ev.position, 12);
        } else {
          this.vfxManager?.emitDustPlume(ev.position, 2.6, 10);
        }
        this.soundEngine?.playCargoBurst(mode);
        break;
    }

    for (const listener of this.destructionListeners) {
      listener(ev);
    }
  }

  private handleTrainEvent(ev: TrainEvent): void {
    const mode = this.physicsWorld.mode;
    const isCartoon = mode === 'cartoon_chaos';

    if (ev.kind === 'car_derailed') {
      this.stats.derailedCars += 1;
      this.addChaosScore(180);
      const intensity = THREE.MathUtils.clamp(Math.abs(ev.speedMps) / 26, 0.45, 1.4);
      this.vfxManager?.emitSparks(ev.position, [0, 5, 0], 18, intensity);
      if (isCartoon) {
        this.vfxManager?.emitPopStars(ev.position, 9);
      }
      if (ev.reason === 'ramp_exit') {
        this.soundEngine?.playAirborneLaunch(mode);
      } else {
        this.soundEngine?.playDerailScreech(Math.min(1, intensity), mode);
      }
      this.cameraDirector?.addTrauma(0.42);
      this.cameraDirector?.notifyActionEvent(ev.position, 2, 2.1);
      return;
    }

    if (ev.kind === 'coupler_snapped') {
      this.addChaosScore(120);
      this.vfxManager?.emitSparks(ev.position, [0, 6, 0], 20, 1.35);
      this.soundEngine?.playCouplerSnap(mode);
      this.cameraDirector?.addTrauma(0.24);
      return;
    }

    if (ev.kind === 'car_impact') {
      if (ev.deltaV > 4.0) {
        this.addChaosScore(Math.round(Math.min(120, ev.deltaV * 6)));
      }
      const intensity = THREE.MathUtils.clamp(ev.deltaV / 18, 0.35, 1.35);
      this.vfxManager?.emitSparks(ev.position, [0, 4.5, 0], 14, intensity);
      if (isCartoon && ev.deltaV > 7.5) {
        this.vfxManager?.emitPopStars(ev.position, 8);
      }
      this.soundEngine?.playImpact(Math.min(1, intensity), mode);
      this.cameraDirector?.addTrauma(Math.min(0.6, intensity * 0.4));
    }
  }

  private addChaosScore(points: number): void {
    if (!Number.isFinite(points) || points <= 0) return;
    this.stats.score += points;
    const prevStars = this.stats.chaosStars;
    const nextStars = computeChaosStars(this.stats.score);
    if (nextStars > prevStars) {
      this.stats.chaosStars = nextStars;
      this.soundEngine?.playStarChime(nextStars);
    }
  }

  private stepAmbientAndImpactVfx(dtSeconds: number): void {
    if ((!this.vfxManager && !this.soundEngine) || dtSeconds <= 0) {
      return;
    }
    const dt = Math.min(dtSeconds, 0.1);
    const mode = this.physicsWorld.mode;
    const isCartoon = mode === 'cartoon_chaos';

    this.exhaustAccumS += dt;
    this.grindSparkAccumS += dt;
    const emitExhaustTick = this.exhaustAccumS >= 0.045;
    if (emitExhaustTick) {
      this.exhaustAccumS = 0;
    }
    const emitGrindTick = this.grindSparkAccumS >= 0.055;
    if (emitGrindTick) {
      this.grindSparkAccumS = 0;
    }

    const trains = [this.primaryTrain, this.oncomingTrain, ...this.hotspotTrains];
    for (const train of trains) {
      if (!train) continue;
      for (const car of train.cars) {
        if (!car.body.isValid() || !car.body.isEnabled()) continue;
        const p = car.body.translation();
        const r = car.body.rotation();
        const v = car.body.linvel();

        // 1. Locomotive exhaust & Throttle 4 Rocket Overdrive plumes
        if (car.spec.role === 'locomotive' && this.vfxManager) {
          const isSteam = car.spec.assetId === 'loco_steam_express';
          const isBullet = car.spec.assetId === 'loco_bullet_hsr';
          _vfxQuat.set(r.x, r.y, r.z, r.w);

          let steamPulse = false;
          if (isSteam && train.launched && Math.abs(car.speedMps) > 0.8) {
            const quarter = Math.floor(Math.abs(car.wheelAngleRad) / (Math.PI * 0.5));
            if (quarter !== this.lastSteamChuffQuarter) {
              this.lastSteamChuffQuarter = quarter;
              steamPulse = true;
            }
          }

          if (
            (emitExhaustTick && (train.launched || !isBullet)) ||
            steamPulse
          ) {
            _vfxPosVec.copy(car.exhaustLocal).applyQuaternion(_vfxQuat);
            _vfxPosTuple[0] = p.x + _vfxPosVec.x;
            _vfxPosTuple[1] = p.y + _vfxPosVec.y;
            _vfxPosTuple[2] = p.z + _vfxPosVec.z;
            _vfxVelTuple[0] = v.x;
            _vfxVelTuple[1] = v.y;
            _vfxVelTuple[2] = v.z;
            if (!isBullet || train.throttle === 4) {
              this.vfxManager.emitExhaust(
                _vfxPosTuple,
                _vfxVelTuple,
                isSteam ? 'steam' : 'diesel',
                steamPulse ? 3 : train.launched ? 2 : 1,
              );
            }
          }

          if (emitExhaustTick && train.launched && train.throttle === 4) {
            _vfxFwdVec.set(0, 0, -1).applyQuaternion(_vfxQuat);
            _vfxPosVec.set(0, 2.2, car.rearCouplerLocal.z - 0.6).applyQuaternion(_vfxQuat);
            _vfxPosTuple[0] = p.x + _vfxPosVec.x;
            _vfxPosTuple[1] = p.y + _vfxPosVec.y;
            _vfxPosTuple[2] = p.z + _vfxPosVec.z;
            _vfxVelTuple[0] = _vfxFwdVec.x;
            _vfxVelTuple[1] = _vfxFwdVec.y;
            _vfxVelTuple[2] = _vfxFwdVec.z;
            this.vfxManager.emitRocketPlume(_vfxPosTuple, _vfxVelTuple, 3);
          }
        }

        // 2. Derailed rail/ground grinding sparks
        if (emitGrindTick && car.state === 'derailed' && p.y < 2.8) {
          const speedSq = v.x * v.x + v.z * v.z;
          if (speedSq > 14.0 && this.vfxManager) {
            _vfxPosTuple[0] = p.x;
            _vfxPosTuple[1] = Math.max(0.25, p.y + 0.35);
            _vfxPosTuple[2] = p.z;
            _vfxVelTuple[0] = -v.x * 0.25;
            _vfxVelTuple[1] = 4.2;
            _vfxVelTuple[2] = -v.z * 0.25;
            this.vfxManager.emitSparks(_vfxPosTuple, _vfxVelTuple, 4, 0.85);
          }
        }

        // 3. Canyon river splash & Cartoon Chaos bounce pop stars
        this.checkBodyWaterAndBounce(car.body.handle, p.x, p.y, p.z, v.y, 1.35, isCartoon);
      }
    }

    // Check dynamic bridge spans/piers and cargo props for canyon river splashes / cartoon bounces
    if (this.bridgeSystem) {
      for (const span of this.bridgeSystem.spans) {
        if (!span.collapsed || !span.body.isValid() || !span.body.isEnabled()) continue;
        const p = span.body.translation();
        const v = span.body.linvel();
        this.checkBodyWaterAndBounce(span.body.handle, p.x, p.y, p.z, v.y, 1.65, isCartoon);
      }
      for (const pier of this.bridgeSystem.piers) {
        if (!pier.fractured) continue;
        for (const chunk of pier.chunks) {
          if (!chunk.body.isValid() || !chunk.body.isEnabled()) continue;
          const p = chunk.body.translation();
          const v = chunk.body.linvel();
          this.checkBodyWaterAndBounce(chunk.body.handle, p.x, p.y, p.z, v.y, 1.15, isCartoon);
        }
      }
    }

    if (this.explosionSystem) {
      for (const cargo of this.explosionSystem.cargoPool) {
        if (!cargo.body.isValid() || !cargo.body.isEnabled()) continue;
        const p = cargo.body.translation();
        const v = cargo.body.linvel();
        this.checkBodyWaterAndBounce(cargo.body.handle, p.x, p.y, p.z, v.y, 0.85, isCartoon);
      }
    }
  }

  private checkBodyWaterAndBounce(
    handle: number,
    px: number,
    py: number,
    pz: number,
    vy: number,
    splashIntensity: number,
    isCartoon: boolean,
  ): void {
    // Canyon river sheets cover x in [-28, -4] and [4, 28], z in [-78, 78] at y = 0.08
    if (
      this.currentStageId === 'canyon_bridge' &&
      !this.splashedBodyHandles.has(handle) &&
      py <= 1.35 &&
      vy < -2.2 &&
      Math.abs(pz) <= 78 &&
      ((px >= -28 && px <= -4) || (px >= 4 && px <= 28))
    ) {
      this.splashedBodyHandles.add(handle);
      _vfxPosTuple[0] = px;
      _vfxPosTuple[1] = 0.35;
      _vfxPosTuple[2] = pz;
      this.vfxManager?.emitWaterSplash(_vfxPosTuple, splashIntensity, 18);
      this.soundEngine?.playSplash(Math.min(1, splashIntensity * 0.7));
    }

    // Cartoon Chaos rubbery bounce pop-stars & boing audio
    if (isCartoon) {
      const prevVy = this.prevBodyVertVel.get(handle);
      if (prevVy !== undefined && prevVy < -3.0 && vy > 2.4) {
        _vfxPosTuple[0] = px;
        _vfxPosTuple[1] = Math.max(0.5, py + 0.8);
        _vfxPosTuple[2] = pz;
        this.vfxManager?.emitPopStars(_vfxPosTuple, 7);
        this.soundEngine?.playImpact(Math.min(1, (vy - prevVy) / 18), 'cartoon_chaos');
      }
    }
    this.prevBodyVertVel.set(handle, vy);
  }

  private teardownActiveEntities(): void {
    this.primaryTrain?.dispose();
    this.primaryTrain = null;

    this.oncomingTrain?.dispose();
    this.oncomingTrain = null;

    for (const ht of this.hotspotTrains) {
      ht.dispose();
    }
    this.hotspotTrains.length = 0;

    this.explosionSystem?.dispose();
    this.explosionSystem = null;

    this.buildingSystem?.dispose();
    this.buildingSystem = null;

    this.bridgeSystem?.dispose();
    this.bridgeSystem = null;

    this.trackBundle?.dispose();
    this.trackBundle?.root.removeFromParent();
    this.trackBundle = null;
    this.trackGraph = null;

    this.sceneryBuild?.dispose();
    this.sceneryBuild?.group.removeFromParent();
    this.sceneryBuild = null;

    for (const prop of this.dynamicProps) {
      if (prop.body.isValid()) {
        this.physicsWorld.removeTrackedBody(prop.body.handle);
      }
      prop.visual?.root.removeFromParent();
    }
    this.dynamicProps.length = 0;

    for (const geo of this.fallbackGeometries) geo.dispose();
    for (const mat of this.fallbackMaterials) mat.dispose();
    this.fallbackGeometries.length = 0;
    this.fallbackMaterials.length = 0;

    this.staticGroup.clear();
    this.dynamicGroup.clear();
  }

  private applyHotspotPopScale(scale: number): void {
    if (!this.activeHotspotPop) return;
    const prefix = `hotspot_${this.activeHotspotPop.slotId}_`;
    for (const prop of this.dynamicProps) {
      if (prop.visual && prop.id.startsWith(prefix)) {
        prop.visual.root.scale.setScalar(scale);
      }
    }
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new Error('StageManager has already been disposed.');
    }
  }
}
