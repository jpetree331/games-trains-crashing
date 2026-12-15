import type { ThrottleLevel, TrainConsistId } from '../core/types';

export type CarRole = 'locomotive' | 'tender' | 'coach' | 'freight' | 'tanker';

export interface CarAssetSpec {
  assetId: string;
  role: CarRole;
  massKg: number;
  halfExtents: [number, number, number];
  colliderCenter: [number, number, number];
  frontCouplerZ: number;
  rearCouplerZ: number;
  couplerY: number;
  bogieFrontZ: number;
  bogieRearZ: number;
  wheelRadiusM: number;
  /** Optional per-wheelset radii overrides (used by 4-8-4 steam drivers vs pilot/trailing trucks). */
  wheelsetRadii?: Readonly<Record<string, number>>;
  headlightOffset?: [number, number, number];
  exhaustOffset?: [number, number, number];
  cargoAssetId?: string;
  explosive?: {
    blastRadiusM: number;
    peakImpulse: number;
  };
}

export interface TrainConsistSpec {
  id: TrainConsistId;
  label: string;
  assetIds: readonly string[];
  cars: readonly CarAssetSpec[];
  throttleSpeedsMps: Readonly<Record<ThrottleLevel, number>>;
  accelerationMps2: number;
  rocketOverdriveAccelMultiplier: number;
}

export const CAR_ASSET_SPECS: Readonly<Record<string, CarAssetSpec>> = {
  loco_diesel_heavy: {
    assetId: 'loco_diesel_heavy',
    role: 'locomotive',
    massKg: 188_000,
    halfExtents: [1.55, 2.34, 10.65],
    colliderCenter: [0, 2.34, 0],
    frontCouplerZ: 10.75,
    rearCouplerZ: -10.75,
    couplerY: 1.02,
    bogieFrontZ: 6.25,
    bogieRearZ: -6.25,
    wheelRadiusM: 0.53,
    headlightOffset: [0, 4.36, 7.52],
    exhaustOffset: [0, 4.68, -0.95],
  },
  loco_bullet_hsr: {
    assetId: 'loco_bullet_hsr',
    role: 'locomotive',
    massKg: 74_000,
    halfExtents: [1.58, 2.15, 10.85],
    colliderCenter: [0, 2.15, 0],
    frontCouplerZ: 10.92,
    rearCouplerZ: -10.82,
    couplerY: 1.02,
    bogieFrontZ: 5.65,
    bogieRearZ: -6.45,
    wheelRadiusM: 0.46,
    headlightOffset: [0, 1.68, 9.15],
    exhaustOffset: [0, 4.02, -2.4],
  },
  loco_steam_express: {
    assetId: 'loco_steam_express',
    role: 'locomotive',
    massKg: 215_000,
    halfExtents: [1.56, 2.36, 9.85],
    colliderCenter: [0, 2.36, 0],
    frontCouplerZ: 10.12,
    rearCouplerZ: -9.58,
    couplerY: 1.02,
    bogieFrontZ: 7.3,
    bogieRearZ: -6.45,
    wheelRadiusM: 0.96,
    headlightOffset: [0, 3.36, 8.5],
    exhaustOffset: [0, 4.72, 6.55],
    wheelsetRadii: {
      wheelset_0: 0.43,
      wheelset_1: 0.43,
      wheelset_2: 0.96,
      wheelset_3: 0.96,
      wheelset_4: 0.96,
      wheelset_5: 0.96,
      wheelset_6: 0.5,
      wheelset_7: 0.5,
    },
  },
  car_steam_tender: {
    assetId: 'car_steam_tender',
    role: 'tender',
    massKg: 96_000,
    halfExtents: [1.54, 2.15, 6.7],
    colliderCenter: [0, 2.15, 0],
    frontCouplerZ: 6.78,
    rearCouplerZ: -6.78,
    couplerY: 1.02,
    bogieFrontZ: 3.65,
    bogieRearZ: -3.65,
    wheelRadiusM: 0.48,
  },
  car_bullet_coach: {
    assetId: 'car_bullet_coach',
    role: 'coach',
    massKg: 52_000,
    halfExtents: [1.58, 2.05, 9.9],
    colliderCenter: [0, 2.05, 0],
    frontCouplerZ: 9.96,
    rearCouplerZ: -9.96,
    couplerY: 1.02,
    bogieFrontZ: 6.1,
    bogieRearZ: -6.1,
    wheelRadiusM: 0.46,
  },
  car_boxcar_freight: {
    assetId: 'car_boxcar_freight',
    role: 'freight',
    massKg: 82_000,
    halfExtents: [1.56, 2.26, 8.3],
    colliderCenter: [0, 2.26, 0],
    frontCouplerZ: 8.38,
    rearCouplerZ: -8.38,
    couplerY: 1.02,
    bogieFrontZ: 5.45,
    bogieRearZ: -5.45,
    wheelRadiusM: 0.46,
  },
  car_tanker_fuel: {
    assetId: 'car_tanker_fuel',
    role: 'tanker',
    massKg: 94_000,
    halfExtents: [1.5, 2.3, 8.1],
    colliderCenter: [0, 2.3, 0],
    frontCouplerZ: 8.18,
    rearCouplerZ: -8.18,
    couplerY: 1.02,
    bogieFrontZ: 5.2,
    bogieRearZ: -5.2,
    wheelRadiusM: 0.46,
    explosive: {
      blastRadiusM: 22.0,
      peakImpulse: 950_000,
    },
  },
  car_flatbed_containers: {
    assetId: 'car_flatbed_containers',
    role: 'freight',
    massKg: 36_000,
    halfExtents: [1.46, 0.76, 9.05],
    colliderCenter: [0, 0.76, 0],
    frontCouplerZ: 9.12,
    rearCouplerZ: -9.12,
    couplerY: 1.02,
    bogieFrontZ: 6.15,
    bogieRearZ: -6.15,
    wheelRadiusM: 0.46,
    cargoAssetId: 'prop_shipping_container',
  },
  car_hopper_coal: {
    assetId: 'car_hopper_coal',
    role: 'freight',
    massKg: 108_000,
    halfExtents: [1.55, 2.15, 7.95],
    colliderCenter: [0, 2.15, 0],
    frontCouplerZ: 8.02,
    rearCouplerZ: -8.02,
    couplerY: 1.02,
    bogieFrontZ: 5.25,
    bogieRearZ: -5.25,
    wheelRadiusM: 0.46,
  },
};

function makeConsist(
  id: TrainConsistId,
  label: string,
  assetIds: readonly string[],
  throttleSpeedsMps: Readonly<Record<ThrottleLevel, number>>,
  accelerationMps2: number,
  rocketOverdriveAccelMultiplier: number,
): TrainConsistSpec {
  return {
    id,
    label,
    assetIds,
    cars: assetIds.map((assetId) => {
      const spec = CAR_ASSET_SPECS[assetId];
      if (!spec) {
        throw new Error(`Unknown car asset ID '${assetId}' in consist '${id}'`);
      }
      return spec;
    }),
    throttleSpeedsMps,
    accelerationMps2,
    rocketOverdriveAccelMultiplier,
  };
}

/**
 * Locked V1 Train Consists per BUILD_BRIEF.md Section 5.9 & Sprint 2 specification.
 */
export const TRAIN_CONSISTS: Readonly<Record<TrainConsistId, TrainConsistSpec>> = {
  heavy_freight: makeConsist(
    'heavy_freight',
    'Heavy Iron Diesel Freight',
    [
      'loco_diesel_heavy',
      'car_boxcar_freight',
      'car_flatbed_containers',
      'car_hopper_coal',
      'car_boxcar_freight',
    ],
    { 1: 11, 2: 17, 3: 24, 4: 40 },
    8.5,
    2.5,
  ),
  bullet_express: makeConsist(
    'bullet_express',
    'Bullet High-Speed Express',
    ['loco_bullet_hsr', 'car_bullet_coach', 'car_bullet_coach', 'car_bullet_coach'],
    { 1: 15, 2: 24, 3: 33, 4: 52 },
    12.5,
    2.7,
  ),
  tanker_boom: makeConsist(
    'tanker_boom',
    'Twin Diesel Explosive Tanker',
    [
      'loco_diesel_heavy',
      'loco_diesel_heavy',
      'car_tanker_fuel',
      'car_tanker_fuel',
      'car_tanker_fuel',
    ],
    { 1: 12, 2: 18, 3: 26, 4: 42 },
    9.5,
    2.6,
  ),
  steam_northern: makeConsist(
    'steam_northern',
    '4-8-4 Northern Steam Express',
    [
      'loco_steam_express',
      'car_steam_tender',
      'car_boxcar_freight',
      'car_hopper_coal',
      'car_tanker_fuel',
    ],
    { 1: 11, 2: 17, 3: 25, 4: 41 },
    8.0,
    2.5,
  ),
};

export const ALL_TRAIN_CONSIST_IDS: readonly TrainConsistId[] = [
  'heavy_freight',
  'bullet_express',
  'tanker_boom',
  'steam_northern',
];

export function getTrainConsistSpec(id: TrainConsistId): TrainConsistSpec {
  return TRAIN_CONSISTS[id];
}
