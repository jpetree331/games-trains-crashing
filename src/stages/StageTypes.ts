import type * as THREE from 'three';
import type {
  HotspotSlot,
  StageId,
  TrainConsistId,
} from '../core/types';
import type { CollapsibleBridgeConfig } from '../destruction/CollapsibleBridge';
import type { DestructibleBuildingConfig } from '../destruction/DestructibleBuilding';
import type { TrackGraphDefinition } from '../tracks/TrackSplineGraph';

export interface StageCameraPose {
  target: [number, number, number];
  azimuthDeg: number;
  elevationDeg: number;
  distance: number;
}

export interface StageStaticPropPlacement {
  assetId: string;
  position: [number, number, number];
  rotationYRad: number;
  withCollider?: boolean;
}

export interface StageExplosivePropPlacement {
  id: string;
  assetId: 'prop_fuel_barrel_cluster';
  position: [number, number, number];
  rotationYRad: number;
}

export interface StageSceneryCollider {
  halfExtents: [number, number, number];
  position: [number, number, number];
  rotationYRad?: number;
}

export interface StageSceneryBuild {
  group: THREE.Group;
  colliders: StageSceneryCollider[];
  dispose: () => void;
}

export interface StageBlueprint {
  readonly id: StageId;
  readonly name: string;
  readonly cameraPose: StageCameraPose;
  readonly trackGraphDef: TrackGraphDefinition;
  readonly primarySpawn: {
    segmentId: string;
    s: number;
    direction: 1 | -1;
  };
  readonly oncomingSpawn: {
    segmentId: string;
    s: number;
    direction: 1 | -1;
    consistId: TrainConsistId;
  };
  readonly bridgeConfig: CollapsibleBridgeConfig;
  readonly buildings: DestructibleBuildingConfig[];
  readonly explosiveProps: StageExplosivePropPlacement[];
  readonly staticProps: StageStaticPropPlacement[];
  readonly hotspots: HotspotSlot[];
  readonly buildScenery: (textureBaseUrl?: string) => StageSceneryBuild;
}
