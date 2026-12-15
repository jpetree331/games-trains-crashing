import * as THREE from 'three';
import type { AssetInstance, AssetLoader } from '../assets/AssetLoader';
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
import type { DioramaCamera } from '../renderer/DioramaCamera';
import {
  buildTrackMeshes,
  computeTrackBufferStops,
  type TrackMeshBundle,
} from '../tracks/TrackMeshBuilder';
import { TrackSplineGraph } from '../tracks/TrackSplineGraph';
import { ArticulatedTrain } from '../trains/ArticulatedTrain';
import { createCanyonBridgeStageBlueprint } from './CanyonBridgeStage';
import { createDominoViaductStageBlueprint } from './DominoViaductStage';
import { createDowntownCrossingStageBlueprint } from './DowntownCrossingStage';
import type { StageBlueprint, StageSceneryBuild } from './StageTypes';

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
  useVisualMeshes?: boolean;
}

export interface DynamicPropRecord {
  id: string;
  assetId: string;
  body: RAPIER.RigidBody;
  visual: AssetInstance | null;
}

export interface StageDestructionStats {
  score: number;
  collapsedBridges: number;
  fracturedPiers: number;
  fracturedBuildings: number;
  explosions: number;
  cargoBursts: number;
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
  private readonly useVisualMeshes: boolean;

  private readonly staticGroup = new THREE.Group();
  private readonly dynamicGroup = new THREE.Group();
  private readonly destructionListeners = new Set<DestructionEventListener>();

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
    collapsedBridges: 0,
    fracturedPiers: 0,
    fracturedBuildings: 0,
    explosions: 0,
    cargoBursts: 0,
  };
  private readonly recentEvents: DestructionEvent[] = [];
  private disposed = false;

  public constructor(physicsWorld: PhysicsWorld, options: StageManagerOptions = {}) {
    this.physicsWorld = physicsWorld;
    this.assetLoader = options.assetLoader ?? null;
    this.textureBaseUrl = options.textureBaseUrl ?? './assets/textures/';
    this.camera = options.camera ?? null;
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
    await this.resetStage(false);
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

    if ((options.applyCameraPose ?? true) && this.camera) {
      this.camera.setPose({
        ...this.blueprint.cameraPose,
        immediate: false,
      });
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

    this.stats = {
      score: 0,
      collapsedBridges: 0,
      fracturedPiers: 0,
      fracturedBuildings: 0,
      explosions: 0,
      cargoBursts: 0,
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
    bridgeSystem.registerTrain(primary);
    buildingSystem.registerTrain(primary);
    explosionSystem.registerTrain(primary);
    if (this.useVisualMeshes) {
      this.dynamicGroup.add(primary.visualGroup);
    }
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

    switch (ev.kind) {
      case 'bridge_collapsed':
        this.stats.collapsedBridges += 1;
        this.stats.score += 500;
        break;
      case 'pier_fractured':
        this.stats.fracturedPiers += 1;
        this.stats.score += 250;
        break;
      case 'building_fractured':
        this.stats.fracturedBuildings += 1;
        this.stats.score += 400;
        break;
      case 'explosion':
        this.stats.explosions += 1;
        this.stats.score += 300;
        break;
      case 'cargo_burst':
        this.stats.cargoBursts += 1;
        this.stats.score += 150 * ev.spawnedCount;
        break;
    }

    for (const listener of this.destructionListeners) {
      listener(ev);
    }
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

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new Error('StageManager has already been disposed.');
    }
  }
}
