import * as THREE from 'three';
import {
  buildEasedTurnControlPoints,
  buildStraightControlPoints,
} from '../tracks/TrackCurveBuilders';
import type { TrackGraphDefinition } from '../tracks/TrackSplineGraph';
import type { StageBlueprint, StageSceneryCollider } from './StageTypes';

export const DOWNTOWN_GROUND_RAIL_Y = 0.76;
export const DOWNTOWN_ELEVATED_RAIL_Y = 3.55;

function buildDowntownTrackGraph(): TrackGraphDefinition {
  const gY = DOWNTOWN_GROUND_RAIL_Y;
  const eY = DOWNTOWN_ELEVATED_RAIL_Y;

  // Main Line B: East U-turn from [16, gY, -24] -> [16, gY, +66] (R = 44.8669m)
  const eastCurvePts = buildEasedTurnControlPoints({
    startX: 16,
    startZ: -24,
    startY: gY,
    endY: gY,
    startAngleRad: 0,
    totalTurnAngleRad: Math.PI,
    leadStraightM: 8,
    tailStraightM: 8,
    clothoidM: 12,
    nominalRadiusM: 44.8669,
    sampleStepM: 5.0,
  });
  const eastEnd = eastCurvePts[eastCurvePts.length - 1];

  // West U-turn climbs gently from [-56, gY, +66] -> [-56, eY, -24] onto elevated viaduct approach
  const westCurvePts = buildEasedTurnControlPoints({
    startX: -56,
    startZ: eastEnd[2],
    startY: gY,
    endY: eY,
    startAngleRad: Math.PI,
    totalTurnAngleRad: Math.PI,
    leadStraightM: 12,
    tailStraightM: 12,
    clothoidM: 12,
    nominalRadiusM: 44.8669,
    sampleStepM: 5.0,
  });
  const westEnd = westCurvePts[westCurvePts.length - 1];
  westCurvePts[westCurvePts.length - 1] = [westEnd[0], eY, -24];

  // Line A (T-bone cross-avenue track): starts NW [-94, gY, -72], curves smoothly onto x ~= -4 at z ~= -34,
  // crosses diamond at (-4, gY, -24), terminates at [x, gY, +48] (18 m clear of south return!)
  const crossApproachPts = buildEasedTurnControlPoints({
    startX: -94,
    startZ: -72,
    startY: gY,
    endY: gY,
    startAngleRad: 0,
    totalTurnAngleRad: Math.PI * 0.5,
    leadStraightM: 56,
    tailStraightM: 4,
    clothoidM: 8,
    nominalRadiusM: 34.0,
    sampleStepM: 4.5,
  });
  const crossCornerEnd = crossApproachPts[crossApproachPts.length - 1];

  return {
    nodes: [
      { id: 'n_b_nw', position: [westEnd[0], eY, -24] },
      { id: 'n_b_elev_end', position: [-36, eY, -24] },
      { id: 'n_b_ramp_foot', position: [-6, gY, -24] },
      { id: 'n_b_city_sw', position: [16, gY, -24] },
      { id: 'n_b_se', position: [eastEnd[0], gY, eastEnd[2]] },
      { id: 'n_b_sw', position: [-56, gY, eastEnd[2]] },
      { id: 'n_b_demo_end', position: [60, gY, -24] },
      { id: 'n_a_nw', position: [-94, gY, -72] },
      { id: 'n_a_north_join', position: [crossCornerEnd[0], gY, crossCornerEnd[2]] },
      { id: 'n_a_south_end', position: [crossCornerEnd[0], gY, 48] },
    ],
    segments: [
      {
        id: 'seg_b_elevated_approach',
        fromNodeId: 'n_b_nw',
        toNodeId: 'n_b_elev_end',
        supportingStructureId: 'downtown_elevated_span',
        controlPoints: buildStraightControlPoints([westEnd[0], eY, -24], [-36, eY, -24], 3),
      },
      {
        id: 'seg_b_descent',
        fromNodeId: 'n_b_elev_end',
        toNodeId: 'n_b_ramp_foot',
        controlPoints: buildStraightControlPoints([-36, eY, -24], [-6, gY, -24], 6),
      },
      {
        id: 'seg_b_diamond_ew',
        fromNodeId: 'n_b_ramp_foot',
        toNodeId: 'n_b_city_sw',
        controlPoints: buildStraightControlPoints([-6, gY, -24], [16, gY, -24], 3),
      },
      {
        id: 'seg_b_east_curve',
        fromNodeId: 'n_b_city_sw',
        toNodeId: 'n_b_se',
        bankAngleRad: 0.45,
        controlPoints: eastCurvePts,
      },
      {
        id: 'seg_b_south_return',
        fromNodeId: 'n_b_se',
        toNodeId: 'n_b_sw',
        controlPoints: buildStraightControlPoints(
          [eastEnd[0], gY, eastEnd[2]],
          [-56, gY, eastEnd[2]],
          6,
        ),
      },
      {
        id: 'seg_b_west_curve',
        fromNodeId: 'n_b_sw',
        toNodeId: 'n_b_nw',
        bankAngleRad: 0.45,
        controlPoints: westCurvePts,
      },
      {
        id: 'seg_b_skyscraper_spur',
        fromNodeId: 'n_b_city_sw',
        toNodeId: 'n_b_demo_end',
        openEnds: 'end',
        controlPoints: buildStraightControlPoints([16, gY, -24], [60, gY, -24], 4),
      },
      {
        id: 'seg_a_nw_curve',
        fromNodeId: 'n_a_nw',
        toNodeId: 'n_a_north_join',
        bankAngleRad: 0.42,
        openEnds: 'start',
        controlPoints: crossApproachPts,
      },
      {
        id: 'seg_a_diamond_ns',
        fromNodeId: 'n_a_north_join',
        toNodeId: 'n_a_south_end',
        controlPoints: buildStraightControlPoints(
          [crossCornerEnd[0], gY, crossCornerEnd[2]],
          [crossCornerEnd[0], gY, 48],
          6,
        ),
      },
    ],
    switches: [
      {
        id: 'sw_downtown_city',
        nodeId: 'n_b_city_sw',
        incomingSegmentId: 'seg_b_diamond_ew',
        branchSegmentIds: ['seg_b_east_curve', 'seg_b_skyscraper_spur'],
        activeBranchIndex: 0,
      },
    ],
  };
}

function buildDowntownScenery() {
  const group = new THREE.Group();
  group.name = 'DowntownCrossingScenery';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const asphaltMat = new THREE.MeshStandardMaterial({
    color: 0x33373f,
    roughness: 0.85,
    metalness: 0.05,
  });
  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: 0x8e9196,
    roughness: 0.8,
    metalness: 0.0,
  });
  const laneMarkMat = new THREE.MeshStandardMaterial({
    color: 0xe6be46,
    roughness: 0.6,
    metalness: 0.0,
  });
  const rampSlopeMat = new THREE.MeshStandardMaterial({
    color: 0x6f6e6a,
    roughness: 0.86,
    metalness: 0.0,
  });
  materials.push(asphaltMat, sidewalkMat, laneMarkMat, rampSlopeMat);

  // Downtown plaza asphalt pad & sidewalks
  const plazaGeo = new THREE.BoxGeometry(166, 0.08, 128);
  const avenueGeo = new THREE.BoxGeometry(176, 0.1, 14);
  const crossAveGeo = new THREE.BoxGeometry(14, 0.1, 126);
  const stripeGeo = new THREE.BoxGeometry(6.0, 0.11, 0.35);
  const yardPadGeo = new THREE.BoxGeometry(34, 0.12, 26);
  const rampEmbankGeo = new THREE.BoxGeometry(30, 1.4, 4.6);
  geometries.push(plazaGeo, avenueGeo, crossAveGeo, stripeGeo, yardPadGeo, rampEmbankGeo);

  const plaza = new THREE.Mesh(plazaGeo, sidewalkMat);
  plaza.position.set(4, 0.04, 4);
  plaza.receiveShadow = true;

  const eastWestAve = new THREE.Mesh(avenueGeo, asphaltMat);
  eastWestAve.position.set(10, 0.05, -24);
  eastWestAve.receiveShadow = true;

  const northSouthAve = new THREE.Mesh(crossAveGeo, asphaltMat);
  northSouthAve.position.set(0, 0.05, -6);
  northSouthAve.receiveShadow = true;

  const containerYard = new THREE.Mesh(yardPadGeo, asphaltMat);
  containerYard.position.set(-28, 0.06, 26);
  containerYard.receiveShadow = true;

  // Tapered concrete embankment & low bridge abutments beneath the elevated approach [-56..-6, z=-24]
  const emb = new THREE.Mesh(rampEmbankGeo, rampSlopeMat);
  emb.position.set(-21, 0.7, -24);
  emb.rotation.z = -Math.atan2(2.79, 30) * 0.5;
  emb.receiveShadow = true;
  emb.castShadow = true;

  const abutGeo = new THREE.BoxGeometry(2.4, 0.76, 4.6);
  geometries.push(abutGeo);
  for (const ax of [-56, -36]) {
    const abut = new THREE.Mesh(abutGeo, rampSlopeMat);
    abut.position.set(ax, 0.38, -24);
    abut.castShadow = true;
    abut.receiveShadow = true;
    group.add(abut);
  }

  group.add(plaza, eastWestAve, northSouthAve, containerYard, emb);

  for (let x = -12; x <= 96; x += 12) {
    const stripe = new THREE.Mesh(stripeGeo, laneMarkMat);
    stripe.position.set(x, 0.06, -18.5);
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

export function createDowntownCrossingStageBlueprint(): StageBlueprint {
  const trackGraphDef = buildDowntownTrackGraph();

  return {
    id: 'downtown_crossing',
    name: 'Downtown Skyscraper Crossing',
    cameraPose: {
      target: [14, 7.0, 2],
      azimuthDeg: 38,
      elevationDeg: 28,
      distance: 118,
    },
    trackGraphDef,
    primarySpawn: {
      segmentId: 'seg_b_west_curve',
      s: 148,
      direction: 1,
    },
    oncomingSpawn: {
      segmentId: 'seg_a_nw_curve',
      s: 82,
      direction: 1,
      consistId: 'heavy_freight',
    },
    bridgeConfig: {
      piers: [],
      spans: [
        {
          structureId: 'downtown_elevated_span',
          assetId: 'bridge_girder_deck',
          position: [-46, 0.76, -24],
          rotationYRad: Math.PI * 0.5,
          supportedByPierIds: [],
          fractureImpulseThreshold: 220_000,
        },
      ],
    },
    buildings: [
      {
        id: 'sky_glass_hero',
        archetype: 'glass_tower',
        position: [72, 0, -24],
        stories: 4,
        fractureImpulseThreshold: 32_000,
      },
      {
        id: 'sky_brick_east',
        archetype: 'brick_tower',
        position: [89, 0, -24],
        stories: 4,
        fractureImpulseThreshold: 34_000,
      },
      {
        id: 'sky_glass_north',
        archetype: 'glass_tower',
        position: [74, 0, -45],
        stories: 5,
        fractureImpulseThreshold: 34_000,
      },
      {
        id: 'sky_brick_plaza',
        archetype: 'brick_tower',
        position: [40, 0, 20],
        stories: 3,
        fractureImpulseThreshold: 32_000,
      },
      {
        id: 'sky_glass_plaza',
        archetype: 'glass_tower',
        position: [18, 0, 20],
        stories: 4,
        fractureImpulseThreshold: 32_000,
      },
    ],
    explosiveProps: [
      {
        id: 'downtown_plaza_barrels',
        assetId: 'prop_fuel_barrel_cluster',
        position: [63.5, 0, -24],
        rotationYRad: 0.2,
      },
      {
        id: 'downtown_plaza_barrels_2',
        assetId: 'prop_fuel_barrel_cluster',
        position: [80.5, 0, -24],
        rotationYRad: 1.1,
      },
    ],
    staticProps: [
      { assetId: 'prop_signal_gantry', position: [-10, 0, -24], rotationYRad: Math.PI * 0.5 },
      { assetId: 'prop_shipping_container', position: [-32, 0, 24], rotationYRad: 0, withCollider: true },
      { assetId: 'prop_shipping_container', position: [-28, 0, 24], rotationYRad: 0, withCollider: true },
      { assetId: 'prop_shipping_container', position: [-30, 2.6, 24], rotationYRad: 0, withCollider: true },
      { assetId: 'prop_pine_tree', position: [-18, 0, -44], rotationYRad: 0.4 },
      { assetId: 'prop_pine_tree', position: [34, 0, -44], rotationYRad: 1.8 },
    ],
    hotspots: [
      {
        id: 'slot_downtown_crossing',
        label: 'Diamond Crossing',
        position: [
          trackGraphDef.nodes.find((n) => n.id === 'n_a_north_join')?.position[0] ?? -4,
          DOWNTOWN_GROUND_RAIL_Y - 0.15,
          -24,
        ],
        rotationYRad: -Math.PI * 0.5,
        trackSegmentId: 'seg_a_diamond_ns',
        oncomingSpawnOverride: {
          segmentId: 'seg_a_nw_curve',
          s: 82,
          direction: 1,
        },
        allowedKinds: ['none', 'oncoming_train', 'fuel_barrels', 'bowling_pins', 'launch_ramp'],
        defaultKind: 'none',
      },
      {
        id: 'slot_downtown_avenue',
        label: 'Skyscraper Spur',
        position: [36, DOWNTOWN_GROUND_RAIL_Y - 0.15, -24],
        rotationYRad: -Math.PI * 0.5,
        trackSegmentId: 'seg_b_skyscraper_spur',
        allowedKinds: ['none', 'launch_ramp', 'fuel_barrels', 'bowling_pins'],
        defaultKind: 'none',
      },
      {
        id: 'slot_downtown_plaza',
        label: 'Downtown Plaza',
        position: [56, 0, 12],
        rotationYRad: 0.5,
        allowedKinds: ['none', 'domino_tower', 'fuel_barrels', 'bowling_pins'],
        defaultKind: 'bowling_pins',
      },
    ],
    buildScenery: buildDowntownScenery,
  };
}
