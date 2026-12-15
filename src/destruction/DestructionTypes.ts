import type * as THREE from 'three';
import type { CollisionHullSpec, PhysicsModeId } from '../core/types';
import type { RAPIER } from '../physics/PhysicsWorld';

/**
 * Verifies an actual narrow-phase contact between two Rapier colliders,
 * filtering out broad-phase AABB/CCD overlap pairs that have zero contact points.
 */
export function hasActiveContact(
  rawWorld: RAPIER.World,
  colA: RAPIER.Collider,
  colB: RAPIER.Collider,
): boolean {
  let active = false;
  rawWorld.contactPair(colA, colB, (manifold) => {
    if (manifold.numSolverContacts() > 0) {
      active = true;
      return;
    }
    for (let k = 0; k < manifold.numContacts(); k += 1) {
      if (manifold.contactDist(k) <= 0.02) {
        active = true;
        return;
      }
    }
  });
  return active;
}

export type DestructionEvent =
  | {
      kind: 'bridge_collapsed';
      structureId: string;
      position: [number, number, number];
      impactSpeedMps: number;
    }
  | {
      kind: 'pier_fractured';
      pierId: string;
      position: [number, number, number];
    }
  | {
      kind: 'building_fractured';
      buildingId: string;
      position: [number, number, number];
      fracturedChunkCount: number;
    }
  | {
      kind: 'explosion';
      sourceId: string;
      position: [number, number, number];
      blastRadiusM: number;
      peakImpulse: number;
    }
  | {
      kind: 'cargo_burst';
      carIndex: number;
      mode: PhysicsModeId;
      position: [number, number, number];
      spawnedCount: number;
    };

export type DestructionEventListener = (event: DestructionEvent) => void;

export interface StaticCatalogSpec {
  id: string;
  massKg: number;
  collision: CollisionHullSpec;
  explosive?: {
    blastRadiusM: number;
    peakImpulse: number;
  };
}

/**
 * Exact synchronous collider/mass mirror of public/assets/catalog.json for bridges,
 * buildings, and props so headless Vitest Rapier tests and runtime stage builders
 * share identical collision dimensions without requiring fetch().
 */
export const STRUCTURE_CATALOG_SPECS: Readonly<Record<string, StaticCatalogSpec>> = {
  bridge_truss_span: {
    id: 'bridge_truss_span',
    massKg: 185_000,
    collision: { kind: 'box', halfExtents: [2.75, 3.25, 12.0], center: [0, 3.25, 0] },
  },
  bridge_girder_deck: {
    id: 'bridge_girder_deck',
    massKg: 142_000,
    collision: { kind: 'box', halfExtents: [2.25, 1.45, 10.0], center: [0, 1.45, 0] },
  },
  bridge_arch_segment: {
    id: 'bridge_arch_segment',
    massKg: 240_000,
    collision: { kind: 'box', halfExtents: [2.4, 6.0, 8.0], center: [0, 6.0, 0] },
  },
  bridge_pier_tall: {
    id: 'bridge_pier_tall',
    massKg: 320_000,
    collision: { kind: 'box', halfExtents: [3.2, 7.0, 1.6], center: [0, 7.0, 0] },
  },
  bridge_pier_chunk_base: {
    id: 'bridge_pier_chunk_base',
    massKg: 120_000,
    collision: { kind: 'box', halfExtents: [3.2, 2.35, 1.6], center: [0, 2.35, 0] },
  },
  bridge_pier_chunk_mid: {
    id: 'bridge_pier_chunk_mid',
    massKg: 95_000,
    collision: { kind: 'box', halfExtents: [2.25, 2.35, 1.15], center: [0, 2.35, 0] },
  },
  bridge_pier_chunk_cap: {
    id: 'bridge_pier_chunk_cap',
    massKg: 105_000,
    collision: { kind: 'box', halfExtents: [3.2, 2.2, 1.5], center: [0, 2.2, 0] },
  },
  bldg_glass_column: {
    id: 'bldg_glass_column',
    massKg: 18_000,
    collision: { kind: 'box', halfExtents: [0.52, 2.25, 0.52], center: [0, 2.25, 0] },
  },
  bldg_glass_floor_slab: {
    id: 'bldg_glass_floor_slab',
    massKg: 165_000,
    collision: { kind: 'box', halfExtents: [7.0, 0.29, 7.0], center: [0, 0.29, 0] },
  },
  bldg_curtain_panel: {
    id: 'bldg_curtain_panel',
    massKg: 6_500,
    collision: { kind: 'box', halfExtents: [2.2, 2.25, 0.18], center: [0, 2.25, 0] },
  },
  bldg_brick_tier: {
    id: 'bldg_brick_tier',
    massKg: 195_000,
    collision: { kind: 'box', halfExtents: [5.1, 2.1, 5.1], center: [0, 2.1, 0] },
  },
  bldg_roof_mechanical: {
    id: 'bldg_roof_mechanical',
    massKg: 88_000,
    collision: { kind: 'box', halfExtents: [7.0, 1.9, 7.0], center: [0, 1.9, 0] },
  },
  prop_shipping_container: {
    id: 'prop_shipping_container',
    massKg: 28_000,
    collision: { kind: 'box', halfExtents: [1.22, 1.3, 6.1], center: [0, 1.3, 0] },
  },
  prop_launch_ramp: {
    id: 'prop_launch_ramp',
    massKg: 14_000,
    collision: { kind: 'box', halfExtents: [1.55, 0.93, 3.7], center: [0, 0.93, 0] },
  },
  prop_fuel_barrel_cluster: {
    id: 'prop_fuel_barrel_cluster',
    massKg: 1_600,
    collision: { kind: 'box', halfExtents: [0.98, 0.55, 0.66], center: [0, 0.55, 0] },
    explosive: { blastRadiusM: 12.0, peakImpulse: 420_000 },
  },
  prop_concrete_barrier: {
    id: 'prop_concrete_barrier',
    massKg: 3_800,
    collision: { kind: 'box', halfExtents: [0.4, 0.55, 2.0], center: [0, 0.55, 0] },
  },
  prop_pine_tree: {
    id: 'prop_pine_tree',
    massKg: 1_200,
    collision: { kind: 'cylinder', radius: 1.5, halfHeight: 3.8, center: [0, 3.8, 0] },
  },
  prop_bowling_pin_giant: {
    id: 'prop_bowling_pin_giant',
    massKg: 2_400,
    collision: { kind: 'cylinder', radius: 0.74, halfHeight: 2.4, center: [0, 2.4, 0] },
  },
  prop_watermelon_giant: {
    id: 'prop_watermelon_giant',
    massKg: 3_200,
    collision: { kind: 'cylinder', radius: 1.38, halfHeight: 1.38, center: [0, 1.38, 0] },
  },
};

export interface SyncableVisualBody {
  visualRoot: THREE.Object3D | null;
}
