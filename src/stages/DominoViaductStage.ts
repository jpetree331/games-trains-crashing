import * as THREE from 'three';
import {
  buildEasedTurnControlPoints,
  buildSmoothTurnoutControlPoints,
  buildStraightControlPoints,
} from '../tracks/TrackCurveBuilders';
import type { TrackGraphDefinition } from '../tracks/TrackSplineGraph';
import type { StageBlueprint, StageSceneryCollider } from './StageTypes';

export const VIADUCT_UPPER_RAIL_Y = 11.92;
export const VIADUCT_LOWER_RAIL_Y = 0.76;
export const DOMINO_PIER_HEIGHT_M = 14.0;
export const DOMINO_PIER_SPACING_M = Number((DOMINO_PIER_HEIGHT_M * 0.62).toFixed(2)); // 8.68 m (0.62 x height)

function buildDominoViaductTrackGraph(): {
  trackGraphDef: TrackGraphDefinition;
  dominoRowX: number;
  dominoStartZ: number;
} {
  const upY = VIADUCT_UPPER_RAIL_Y;
  const lowY = VIADUCT_LOWER_RAIL_Y;
  const viaductZ = -48;

  // East curve descends smoothly from elevated viaduct (11.92 m) down to valley floor (0.76 m)
  // R = 60.5 -> Z spans from -48 to +73 (121 m), eastEnd[0] = 46
  const eastCurvePts = buildEasedTurnControlPoints({
    startX: 32,
    startZ: viaductZ,
    startY: upY,
    endY: lowY,
    startAngleRad: 0,
    totalTurnAngleRad: Math.PI,
    leadStraightM: 18,
    tailStraightM: 4,
    clothoidM: 12,
    nominalRadiusM: 60.5,
    sampleStepM: 5.0,
  });
  const eastEnd = eastCurvePts[eastCurvePts.length - 1];

  // West curve climbs smoothly from valley floor (0.76 m) back onto elevated viaduct (11.92 m)
  const westCurvePts = buildEasedTurnControlPoints({
    startX: -32,
    startZ: eastEnd[2],
    startY: lowY,
    endY: upY,
    startAngleRad: Math.PI,
    totalTurnAngleRad: Math.PI,
    leadStraightM: 12,
    tailStraightM: 12,
    clothoidM: 12,
    nominalRadiusM: 60.5,
    sampleStepM: 5.0,
  });
  westCurvePts[westCurvePts.length - 1] = [-32, upY, viaductZ];

  // Lower industrial spur branching off South valley straight [-2, 0.76, +73] -> smooth R=43.0 m
  // banked 90-deg curve (-Z) directly through domino_pier_0 so T1-T3 never curve_overspeed or scrape floor!
  const dominoRamPts = buildEasedTurnControlPoints({
    startX: -2,
    startZ: eastEnd[2],
    startY: lowY,
    endY: lowY,
    startAngleRad: Math.PI,
    totalTurnAngleRad: Math.PI * 0.5,
    leadStraightM: 0.25,
    tailStraightM: 1.0,
    clothoidM: 4.0,
    nominalRadiusM: 43.0,
    sampleStepM: 3.5,
  });
  const dominoRamEnd = dominoRamPts[dominoRamPts.length - 1];
  const dominoRowX = Number(dominoRamEnd[0].toFixed(3));
  const dominoStartZ = Number((dominoRamEnd[2] + 1.6).toFixed(3));

  // Upper viaduct jump ramp aiming South-East into the valley & domino cascade
  const upperRampPts = buildSmoothTurnoutControlPoints({
    startX: -32,
    startZ: viaductZ,
    startY: upY,
    endY: upY + 2.6,
    startAngleRad: 0,
    leadStraightM: 1.0,
    tailStraightM: 4.0,
    totalLengthM: 30,
    curvatureSegments: [{ lengthM: 25, peakKappa: 0.016 }],
    sampleStepM: 3.5,
    rampSlopeProfile: true,
  });
  const upperRampEnd = upperRampPts[upperRampPts.length - 1];

  const trackGraphDef: TrackGraphDefinition = {
    nodes: [
      { id: 'n_v_w', position: [-32, upY, viaductZ] },
      { id: 'n_v_a1', position: [-16, upY, viaductZ] },
      { id: 'n_v_a2', position: [0, upY, viaductZ] },
      { id: 'n_v_a3', position: [16, upY, viaductZ] },
      { id: 'n_v_e', position: [32, upY, viaductZ] },
      { id: 'n_v_se', position: [eastEnd[0], lowY, eastEnd[2]] },
      { id: 'n_v_south_sw', position: [-2, lowY, eastEnd[2]] },
      { id: 'n_v_sw', position: [-32, lowY, eastEnd[2]] },
      { id: 'n_v_domino_ram_tip', position: [...dominoRamEnd] },
      { id: 'n_v_upper_ramp_tip', position: [...upperRampEnd] },
    ],
    segments: [
      {
        id: 'seg_viaduct_arch_0',
        fromNodeId: 'n_v_w',
        toNodeId: 'n_v_a1',
        supportingStructureId: 'viaduct_arch_0',
        controlPoints: buildStraightControlPoints([-32, upY, viaductZ], [-16, upY, viaductZ], 3),
      },
      {
        id: 'seg_viaduct_arch_1',
        fromNodeId: 'n_v_a1',
        toNodeId: 'n_v_a2',
        supportingStructureId: 'viaduct_arch_1',
        controlPoints: buildStraightControlPoints([-16, upY, viaductZ], [0, upY, viaductZ], 3),
      },
      {
        id: 'seg_viaduct_arch_2',
        fromNodeId: 'n_v_a2',
        toNodeId: 'n_v_a3',
        supportingStructureId: 'viaduct_arch_2',
        controlPoints: buildStraightControlPoints([0, upY, viaductZ], [16, upY, viaductZ], 3),
      },
      {
        id: 'seg_viaduct_arch_3',
        fromNodeId: 'n_v_a3',
        toNodeId: 'n_v_e',
        supportingStructureId: 'viaduct_arch_3',
        controlPoints: buildStraightControlPoints([16, upY, viaductZ], [32, upY, viaductZ], 3),
      },
      {
        id: 'seg_viaduct_east_curve',
        fromNodeId: 'n_v_e',
        toNodeId: 'n_v_se',
        bankAngleRad: 0.45,
        controlPoints: eastCurvePts,
      },
      {
        id: 'seg_valley_south_e',
        fromNodeId: 'n_v_se',
        toNodeId: 'n_v_south_sw',
        controlPoints: buildStraightControlPoints(
          [eastEnd[0], lowY, eastEnd[2]],
          [-2, lowY, eastEnd[2]],
          4,
        ),
      },
      {
        id: 'seg_valley_south_w',
        fromNodeId: 'n_v_south_sw',
        toNodeId: 'n_v_sw',
        controlPoints: buildStraightControlPoints(
          [-2, lowY, eastEnd[2]],
          [-32, lowY, eastEnd[2]],
          3,
        ),
      },
      {
        id: 'seg_viaduct_west_curve',
        fromNodeId: 'n_v_sw',
        toNodeId: 'n_v_w',
        bankAngleRad: 0.45,
        controlPoints: westCurvePts,
      },
      {
        id: 'seg_domino_ram_spur',
        fromNodeId: 'n_v_south_sw',
        toNodeId: 'n_v_domino_ram_tip',
        bankAngleRad: 0.465,
        openEnds: 'end',
        controlPoints: dominoRamPts,
      },
      {
        id: 'seg_viaduct_upper_ramp',
        fromNodeId: 'n_v_w',
        toNodeId: 'n_v_upper_ramp_tip',
        isRampExit: true,
        controlPoints: upperRampPts,
      },
    ],
    switches: [
      {
        id: 'sw_domino_cascade',
        nodeId: 'n_v_south_sw',
        incomingSegmentId: 'seg_valley_south_e',
        branchSegmentIds: ['seg_valley_south_w', 'seg_domino_ram_spur'],
        activeBranchIndex: 0,
      },
      {
        id: 'sw_domino_upper_ramp',
        nodeId: 'n_v_w',
        incomingSegmentId: 'seg_viaduct_west_curve',
        branchSegmentIds: ['seg_viaduct_arch_0', 'seg_viaduct_upper_ramp'],
        activeBranchIndex: 0,
      },
    ],
  };

  return { trackGraphDef, dominoRowX, dominoStartZ };
}

function buildDominoViaductScenery(dominoRowX: number, dominoLastZ: number) {
  const group = new THREE.Group();
  group.name = 'DominoViaductScenery';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const hillsideMat = new THREE.MeshStandardMaterial({
    color: 0x4f6841,
    roughness: 0.88,
    metalness: 0.0,
  });
  const depotPadMat = new THREE.MeshStandardMaterial({
    color: 0x3b3f47,
    roughness: 0.84,
    metalness: 0.05,
  });
  const hazardTrimMat = new THREE.MeshStandardMaterial({
    color: 0xd99b26,
    roughness: 0.55,
    metalness: 0.1,
  });
  materials.push(hillsideMat, depotPadMat, hazardTrimMat);

  // Sloped hillside berms supporting the East/West elevated viaduct approaches
  const abutGeo = new THREE.BoxGeometry(10, 11.15, 10);
  const depotPadGeo = new THREE.BoxGeometry(34, 0.1, 28);
  const hazardStripeGeo = new THREE.BoxGeometry(1.2, 0.12, 24);
  geometries.push(abutGeo, depotPadGeo, hazardStripeGeo);

  for (const ax of [-37, 37]) {
    const abut = new THREE.Mesh(abutGeo, hillsideMat);
    abut.position.set(ax, 5.57, -48);
    abut.castShadow = true;
    abut.receiveShadow = true;
    group.add(abut);
  }

  const depotPad = new THREE.Mesh(depotPadGeo, depotPadMat);
  depotPad.position.set(dominoRowX, 0.05, dominoLastZ - 8.0);
  depotPad.receiveShadow = true;
  group.add(depotPad);

  for (const sx of [dominoRowX - 13, dominoRowX + 13]) {
    const stripe = new THREE.Mesh(hazardStripeGeo, hazardTrimMat);
    stripe.position.set(sx, 0.07, dominoLastZ - 8.0);
    group.add(stripe);
  }

  const colliders: StageSceneryCollider[] = [];

  return {
    group,
    colliders,
    dispose: () => {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      geometries.length = 0;
      materials.length = 0;
      group.clear();
    },
  };
}

export function createDominoViaductStageBlueprint(): StageBlueprint {
  const { trackGraphDef, dominoRowX, dominoStartZ } = buildDominoViaductTrackGraph();
  const viaductZ = -48;
  const dominoLastZ = Number((dominoStartZ - 6 * DOMINO_PIER_SPACING_M).toFixed(3));

  // 7 sequential domino piers spaced at 0.62 x 14.0 m = 8.68 m heading North (-Z) into fuel depot & twin towers
  const dominoPiers = Array.from({ length: 7 }, (_, i) => ({
    id: `domino_pier_${i}`,
    position: [dominoRowX, 0, Number((dominoStartZ - i * DOMINO_PIER_SPACING_M).toFixed(3))] as [
      number,
      number,
      number,
    ],
    rotationYRad: 0,
    mode: 'monolith_domino' as const,
    fractureImpulseThreshold: 80_000,
    dominoForwardDir: [0, 0, -1] as [number, number, number],
  }));

  return {
    id: 'domino_viaduct',
    name: 'Domino Viaduct Valley',
    cameraPose: {
      target: [0, 7.0, -4],
      azimuthDeg: 32,
      elevationDeg: 28,
      distance: 122,
    },
    trackGraphDef,
    primarySpawn: {
      segmentId: 'seg_viaduct_west_curve',
      s: 120,
      direction: 1,
    },
    oncomingSpawn: {
      segmentId: 'seg_viaduct_east_curve',
      s: 40,
      direction: -1,
      consistId: 'tanker_boom',
    },
    bridgeConfig: {
      piers: dominoPiers,
      spans: [
        {
          structureId: 'viaduct_arch_0',
          assetId: 'bridge_arch_segment',
          position: [-24, 0, viaductZ],
          rotationYRad: Math.PI * 0.5,
          supportedByPierIds: [],
          fractureImpulseThreshold: 190_000,
        },
        {
          structureId: 'viaduct_arch_1',
          assetId: 'bridge_arch_segment',
          position: [-8, 0, viaductZ],
          rotationYRad: Math.PI * 0.5,
          supportedByPierIds: [],
          fractureImpulseThreshold: 190_000,
        },
        {
          structureId: 'viaduct_arch_2',
          assetId: 'bridge_arch_segment',
          position: [8, 0, viaductZ],
          rotationYRad: Math.PI * 0.5,
          supportedByPierIds: [],
          fractureImpulseThreshold: 190_000,
        },
        {
          structureId: 'viaduct_arch_3',
          assetId: 'bridge_arch_segment',
          position: [24, 0, viaductZ],
          rotationYRad: Math.PI * 0.5,
          supportedByPierIds: [],
          fractureImpulseThreshold: 190_000,
        },
      ],
    },
    buildings: [
      {
        id: 'twin_tower_north',
        archetype: 'glass_tower',
        position: [Number((dominoRowX - 9.6).toFixed(3)), 0, Number((dominoLastZ - 7.5).toFixed(3))],
        stories: 4,
        fractureImpulseThreshold: 30_000,
      },
      {
        id: 'twin_tower_south',
        archetype: 'brick_tower',
        position: [Number((dominoRowX + 9.6).toFixed(3)), 0, Number((dominoLastZ - 7.5).toFixed(3))],
        stories: 4,
        fractureImpulseThreshold: 30_000,
      },
    ],
    explosiveProps: [
      {
        id: 'depot_barrels_1',
        assetId: 'prop_fuel_barrel_cluster',
        position: [Number((dominoRowX - 1.8).toFixed(3)), 0, Number((dominoLastZ - 5.5).toFixed(3))],
        rotationYRad: 0.3,
      },
      {
        id: 'depot_barrels_2',
        assetId: 'prop_fuel_barrel_cluster',
        position: [Number((dominoRowX + 1.8).toFixed(3)), 0, Number((dominoLastZ - 5.5).toFixed(3))],
        rotationYRad: 1.2,
      },
      {
        id: 'depot_barrels_3',
        assetId: 'prop_fuel_barrel_cluster',
        position: [dominoRowX, 0, Number((dominoLastZ - 9.0).toFixed(3))],
        rotationYRad: 0.7,
      },
      {
        id: 'depot_barrels_4',
        assetId: 'prop_fuel_barrel_cluster',
        position: [dominoRowX, 0, Number((dominoLastZ - 12.0).toFixed(3))],
        rotationYRad: 2.0,
      },
    ],
    staticProps: [
      { assetId: 'prop_signal_gantry', position: [-32, 11.16, viaductZ], rotationYRad: Math.PI * 0.5 },
      {
        assetId: 'prop_shipping_container',
        position: [Number((dominoRowX - 14).toFixed(3)), 0, Number((dominoLastZ - 7.5).toFixed(3))],
        rotationYRad: 0,
        withCollider: true,
      },
      { assetId: 'prop_pine_tree', position: [-84, 0, -18], rotationYRad: 0.5 },
      { assetId: 'prop_pine_tree', position: [-82, 0, 26], rotationYRad: 1.4 },
      { assetId: 'prop_pine_tree', position: [14, 0, -24], rotationYRad: 2.1 },
      { assetId: 'prop_pine_tree', position: [-12, 0, 26], rotationYRad: 0.9 },
    ],
    hotspots: [
      {
        id: 'slot_domino_lead_pier',
        label: 'Lead Domino Pier',
        position: [dominoRowX, 0, Number((dominoStartZ + 2.8).toFixed(3))],
        rotationYRad: 0,
        allowedKinds: ['none', 'fuel_barrels', 'bowling_pins', 'domino_tower'],
        defaultKind: 'fuel_barrels',
      },
      {
        id: 'slot_domino_viaduct_top',
        label: 'Viaduct Crown',
        position: [0, VIADUCT_UPPER_RAIL_Y - 0.15, viaductZ],
        rotationYRad: -Math.PI * 0.5,
        trackSegmentId: 'seg_viaduct_arch_1',
        allowedKinds: ['none', 'fuel_barrels', 'launch_ramp', 'bowling_pins', 'oncoming_train'],
        defaultKind: 'none',
      },
      {
        id: 'slot_domino_valley_track',
        label: 'Valley Straight',
        position: [
          14,
          VIADUCT_LOWER_RAIL_Y - 0.15,
          trackGraphDef.nodes.find((n) => n.id === 'n_v_south_sw')?.position[2] ?? 66,
        ],
        rotationYRad: Math.PI * 0.5,
        trackSegmentId: 'seg_valley_south_e',
        allowedKinds: ['none', 'launch_ramp', 'bowling_pins', 'fuel_barrels', 'oncoming_train'],
        defaultKind: 'none',
      },
    ],
    buildScenery: () => buildDominoViaductScenery(dominoRowX, dominoLastZ),
  };
}
