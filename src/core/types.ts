/**
 * Standing data shapes, locked budgets, and diorama bounds from BUILD_BRIEF.md.
 */

export type AssetLane = 'locomotives' | 'rolling_stock' | 'bridges' | 'buildings' | 'props';

export const LANE_TRI_CEILINGS: Readonly<Record<AssetLane, number>> = {
  locomotives: 16_000,
  rolling_stock: 9_000,
  bridges: 8_000,
  buildings: 6_000,
  props: 3_000,
};

export interface CollisionHullSpec {
  kind: 'box' | 'cylinder' | 'compound_boxes';
  /** Half-extents in metres: [halfWidthX, halfHeightY, halfLengthZ] around local collider center */
  halfExtents?: [number, number, number];
  center?: [number, number, number];
  radius?: number;
  halfHeight?: number;
  boxes?: Array<{
    center: [number, number, number];
    halfExtents: [number, number, number];
  }>;
}

export interface AssetCatalogEntry {
  id: string;
  lane: AssetLane;
  /** Relative to public/assets/, e.g. "models/locomotives/loco_diesel_heavy/loco_diesel_heavy.gltf" */
  path: string;
  tris: number;
  triBudget: number;
  floating?: boolean;
  massKg: number;
  collision: CollisionHullSpec;
  parts: string[];
  sockets: string[];
  fractureChunkIds?: string[];
  explosive?: {
    blastRadiusM: number;
    peakImpulse: number;
  };
  sha256: string;
}

export interface AssetCatalog {
  version: number;
  assets: AssetCatalogEntry[];
}

export type PhysicsModeId = 'heavy_iron' | 'cartoon_chaos';

export interface PhysicsModeConfig {
  id: PhysicsModeId;
  gravityY: number;
  solverIterations: number;
  carRestitution: number;
  debrisRestitution: number;
  friction: number;
  couplerKind: 'stiff_breakable' | 'elastic_slinky';
  couplerBreakImpulse: number;
  couplerSpringStiffness: number;
  impactImpulseMultiplier: number;
  impactUpwardPop: number;
  derailLateralGThreshold: number;
  cargoBurstPool: 'realistic_freight' | 'funny_props';
}

export type ThrottleLevel = 1 | 2 | 3 | 4;

export interface TrackNode {
  id: string;
  position: [number, number, number];
  tangent?: [number, number, number];
}

export interface TrackSegment {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  controlPoints: Array<[number, number, number]>;
  bankAngleRad?: number;
  supportingStructureId?: string;
  isRampExit?: boolean;
  openEnds?: 'start' | 'end' | 'both';
}

export interface TrackSwitch {
  id: string;
  nodeId: string;
  incomingSegmentId: string;
  branchSegmentIds: [string, string];
  activeBranchIndex: 0 | 1;
}

export type HotspotObstacleKind =
  | 'none'
  | 'launch_ramp'
  | 'domino_tower'
  | 'fuel_barrels'
  | 'bowling_pins'
  | 'oncoming_train';

export interface HotspotSlot {
  id: string;
  label: string;
  position: [number, number, number];
  rotationYRad: number;
  trackSegmentId?: string;
  oncomingSpawnOverride?: {
    segmentId: string;
    s: number;
    direction: 1 | -1;
  };
  allowedKinds: HotspotObstacleKind[];
  defaultKind: HotspotObstacleKind;
}

export type StageId = 'canyon_bridge' | 'downtown_crossing' | 'domino_viaduct';
export type TrainConsistId = 'heavy_freight' | 'bullet_express' | 'tanker_boom' | 'steam_northern';

/** Locked physical diorama scale constants (1 unit = 1.0 metre). */
export const DIORAMA_BOUNDS = {
  widthM: 220,
  depthM: 160,
  halfWidthM: 110,
  halfDepthM: 80,
  plinthThicknessM: 8.5,
  borderRimWidthM: 3.4,
  minCameraY: 2.0,
  maxTargetY: 42.0,
  outOfBoundsYM: -40.0,
  standardTrackGaugeM: 1.435,
} as const;

/** Guardrail budgets from BUILD_BRIEF.md Section 8.5. */
export const SIMULATION_BUDGETS = {
  fixedTimestepS: 1 / 60,
  maxActiveDynamicBodies: 600,
  maxInstancedParticles: 2_000,
} as const;
