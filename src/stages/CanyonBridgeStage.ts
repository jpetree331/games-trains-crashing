import * as THREE from 'three';
import {
  buildEasedTurnControlPoints,
  buildSmoothTurnoutControlPoints,
  buildStraightControlPoints,
} from '../tracks/TrackCurveBuilders';
import type { TrackGraphDefinition } from '../tracks/TrackSplineGraph';
import type { StageBlueprint, StageSceneryCollider } from './StageTypes';

export const CANYON_UPPER_RAIL_Y = 15.0;
export const CANYON_LOWER_RAIL_Y = 0.76;

function buildCanyonTrackGraph(): {
  trackGraphDef: TrackGraphDefinition;
  lowerTrackX: number;
} {
  const upY = CANYON_UPPER_RAIL_Y;
  const lowY = CANYON_LOWER_RAIL_Y;

  const eastCurvePts = buildEasedTurnControlPoints({
    startX: 46,
    startZ: -45,
    startY: upY,
    endY: upY,
    startAngleRad: 0,
    totalTurnAngleRad: Math.PI,
    leadStraightM: 8,
    tailStraightM: 8,
    clothoidM: 12,
    nominalRadiusM: 47.0,
    sampleStepM: 5.0,
  });
  const eastEnd = eastCurvePts[eastCurvePts.length - 1];

  const westCurvePts = buildEasedTurnControlPoints({
    startX: -62.5,
    startZ: eastEnd[2],
    startY: upY,
    endY: upY,
    startAngleRad: Math.PI,
    totalTurnAngleRad: Math.PI,
    leadStraightM: 5,
    tailStraightM: 5,
    clothoidM: 12,
    nominalRadiusM: 47.0,
    sampleStepM: 5.0,
  });
  westCurvePts[westCurvePts.length - 1] = [-62.5, upY, -45];

  // Upper cliff jump ramp curves smoothly outward (+Z) >= 4.5 m clear of canyon_span_w truss walls (z = -45 +/- 2.54)
  // with R=47.0m + bank=0.52 rad so T1-T3 never curve_overspeed and tailStraightM=22 keeps full train clear of span_w.
  const cliffRampPts = buildEasedTurnControlPoints({
    startX: -62.5,
    startZ: -45,
    startY: upY,
    endY: upY + 2.8,
    startAngleRad: 0,
    totalTurnAngleRad: 1.45,
    leadStraightM: 0.25,
    tailStraightM: 20.0,
    clothoidM: 2.5,
    nominalRadiusM: 47.0,
    sampleStepM: 2.0,
    elevationProfile: 'sag_cubic',
  });
  const cliffRampEnd = cliffRampPts[cliffRampPts.length - 1];

  // Lower riverside approach curve with wide R=48m + banking so T1-T3 cruise smoothly without curve_overspeed
  const lowerEntryPts = buildEasedTurnControlPoints({
    startX: -52.1411,
    startZ: 76.0,
    startY: lowY,
    endY: lowY,
    startAngleRad: 0,
    totalTurnAngleRad: -Math.PI * 0.5,
    leadStraightM: 4,
    tailStraightM: 4,
    clothoidM: 8,
    nominalRadiusM: 48.0,
    sampleStepM: 4.5,
  });
  const lowerEntryEnd = lowerEntryPts[lowerEntryPts.length - 1];
  const lowerTrackX = Number(lowerEntryEnd[0].toFixed(4));

  // Lower riverside spur aiming from lower switch [lowerTrackX, 0.76, 14] directly into pier_canyon_e at (12, 0, -45)
  const lowerPierRamPts = buildSmoothTurnoutControlPoints({
    startX: lowerEntryEnd[0],
    startZ: 14,
    startY: lowY,
    endY: lowY,
    startAngleRad: -Math.PI * 0.5,
    leadStraightM: 2.0,
    tailStraightM: 6.0,
    totalLengthM: 62,
    curvatureSegments: [
      { lengthM: 27, peakKappa: 0.018 },
      { lengthM: 27, peakKappa: -0.008 },
    ],
    sampleStepM: 4.0,
    rampSlopeProfile: false,
  });
  const lowerPierRamEnd = lowerPierRamPts[lowerPierRamPts.length - 1];

  const trackGraphDef: TrackGraphDefinition = {
    nodes: [
      { id: 'n_up_nw', position: [-62.5, upY, -45] },
      { id: 'n_up_bw', position: [-36, upY, -45] },
      { id: 'n_up_bcw', position: [-12, upY, -45] },
      { id: 'n_up_bce', position: [12, upY, -45] },
      { id: 'n_up_be', position: [36, upY, -45] },
      { id: 'n_up_ne', position: [46, upY, -45] },
      { id: 'n_up_se', position: [eastEnd[0], upY, eastEnd[2]] },
      { id: 'n_up_sw', position: [-62.5, upY, eastEnd[2]] },
      { id: 'n_up_cliff_ramp_tip', position: [...cliffRampEnd] },
      { id: 'n_low_tunnel_portal', position: [-106, lowY, 76.0] },
      { id: 'n_low_entry', position: [-52.1411, lowY, 76.0] },
      { id: 'n_low_s', position: [lowerEntryEnd[0], lowY, lowerEntryEnd[2]] },
      { id: 'n_low_sw', position: [lowerEntryEnd[0], lowY, 14] },
      { id: 'n_low_n', position: [lowerEntryEnd[0], lowY, -72] },
      { id: 'n_low_pier_ram_tip', position: [...lowerPierRamEnd] },
    ],
    segments: [
      {
        id: 'seg_up_west_approach',
        fromNodeId: 'n_up_nw',
        toNodeId: 'n_up_bw',
        controlPoints: buildStraightControlPoints([-62.5, upY, -45], [-36, upY, -45], 2),
      },
      {
        id: 'seg_up_bridge_w',
        fromNodeId: 'n_up_bw',
        toNodeId: 'n_up_bcw',
        supportingStructureId: 'canyon_span_w',
        controlPoints: buildStraightControlPoints([-36, upY, -45], [-12, upY, -45], 3),
      },
      {
        id: 'seg_up_bridge_c',
        fromNodeId: 'n_up_bcw',
        toNodeId: 'n_up_bce',
        supportingStructureId: 'canyon_span_c',
        controlPoints: buildStraightControlPoints([-12, upY, -45], [12, upY, -45], 3),
      },
      {
        id: 'seg_up_bridge_e',
        fromNodeId: 'n_up_bce',
        toNodeId: 'n_up_be',
        supportingStructureId: 'canyon_span_e',
        controlPoints: buildStraightControlPoints([12, upY, -45], [36, upY, -45], 3),
      },
      {
        id: 'seg_up_east_approach',
        fromNodeId: 'n_up_be',
        toNodeId: 'n_up_ne',
        controlPoints: buildStraightControlPoints([36, upY, -45], [46, upY, -45], 2),
      },
      {
        id: 'seg_up_east_curve',
        fromNodeId: 'n_up_ne',
        toNodeId: 'n_up_se',
        bankAngleRad: 0.52,
        controlPoints: eastCurvePts,
      },
      {
        id: 'seg_up_south_return',
        fromNodeId: 'n_up_se',
        toNodeId: 'n_up_sw',
        controlPoints: buildStraightControlPoints(
          [eastEnd[0], upY, eastEnd[2]],
          [-62.5, upY, eastEnd[2]],
          6,
        ),
      },
      {
        id: 'seg_up_west_curve',
        fromNodeId: 'n_up_sw',
        toNodeId: 'n_up_nw',
        bankAngleRad: 0.52,
        controlPoints: westCurvePts,
      },
      {
        id: 'seg_up_cliff_ramp',
        fromNodeId: 'n_up_nw',
        toNodeId: 'n_up_cliff_ramp_tip',
        bankAngleRad: 0.52,
        isRampExit: true,
        controlPoints: cliffRampPts,
      },
      {
        id: 'seg_low_tunnel_lead',
        fromNodeId: 'n_low_tunnel_portal',
        toNodeId: 'n_low_entry',
        openEnds: 'start',
        controlPoints: buildStraightControlPoints([-106, lowY, 76.0], [-52.1411, lowY, 76.0], 4),
      },
      {
        id: 'seg_low_entry',
        fromNodeId: 'n_low_entry',
        toNodeId: 'n_low_s',
        bankAngleRad: -0.48,
        controlPoints: lowerEntryPts,
      },
      {
        id: 'seg_low_south',
        fromNodeId: 'n_low_s',
        toNodeId: 'n_low_sw',
        controlPoints: buildStraightControlPoints(
          [lowerEntryEnd[0], lowY, lowerEntryEnd[2]],
          [lowerEntryEnd[0], lowY, 14],
          3,
        ),
      },
      {
        id: 'seg_low_gorge_center',
        fromNodeId: 'n_low_sw',
        toNodeId: 'n_low_n',
        openEnds: 'end',
        controlPoints: buildStraightControlPoints(
          [lowerEntryEnd[0], lowY, 14],
          [lowerEntryEnd[0], lowY, -72],
          6,
        ),
      },
      {
        id: 'seg_low_pier_ram',
        fromNodeId: 'n_low_sw',
        toNodeId: 'n_low_pier_ram_tip',
        openEnds: 'end',
        controlPoints: lowerPierRamPts,
      },
    ],
    switches: [
      {
        id: 'sw_canyon_upper_ramp',
        nodeId: 'n_up_nw',
        incomingSegmentId: 'seg_up_west_curve',
        branchSegmentIds: ['seg_up_west_approach', 'seg_up_cliff_ramp'],
        activeBranchIndex: 0,
      },
      {
        id: 'sw_canyon_lower_pier',
        nodeId: 'n_low_sw',
        incomingSegmentId: 'seg_low_south',
        branchSegmentIds: ['seg_low_gorge_center', 'seg_low_pier_ram'],
        activeBranchIndex: 0,
      },
    ],
  };

  return { trackGraphDef, lowerTrackX };
}

function buildCanyonScenery(textureBaseUrl?: string) {
  const group = new THREE.Group();
  group.name = 'CanyonBridgeScenery';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  let disposed = false;

  const mesaMat = new THREE.MeshStandardMaterial({
    color: 0xa45e40,
    roughness: 0.9,
    metalness: 0.0,
  });
  const mesaCapMat = new THREE.MeshStandardMaterial({
    color: 0x6b7749,
    roughness: 0.88,
    metalness: 0.0,
  });
  const riverMat = new THREE.MeshStandardMaterial({
    color: 0x2a7b8e,
    roughness: 0.14,
    metalness: 0.15,
    transparent: true,
    opacity: 0.86,
  });
  const abutmentMat = new THREE.MeshStandardMaterial({
    color: 0x7c7a74,
    roughness: 0.84,
    metalness: 0.0,
  });
  const southDeckMat = new THREE.MeshStandardMaterial({
    color: 0x4b535e,
    roughness: 0.56,
    metalness: 0.72,
  });
  materials.push(mesaMat, mesaCapMat, riverMat, abutmentMat, southDeckMat);

  if (textureBaseUrl && typeof window !== 'undefined') {
    const texBase = textureBaseUrl.endsWith('/') ? textureBaseUrl : `${textureBaseUrl}/`;
    const loader = new THREE.TextureLoader();
    const attach = (stem: string, mat: THREE.MeshStandardMaterial, rx: number, ry: number): void => {
      const prep = (t: THREE.Texture, color: boolean): THREE.Texture => {
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(rx, ry);
        t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        textures.push(t);
        return t;
      };
      loader.load(`${texBase}${stem}_albedo.webp`, (t) => {
        if (disposed) {
          t.dispose();
          return;
        }
        mat.map = prep(t, true);
        mat.needsUpdate = true;
      });
      loader.load(`${texBase}${stem}_normal.webp`, (t) => {
        if (disposed) {
          t.dispose();
          return;
        }
        mat.normalMap = prep(t, false);
        mat.needsUpdate = true;
      });
    };
    attach('rock_canyon', mesaMat, 4, 2);
    attach('concrete_pier', abutmentMat, 2, 2);
  }

  // East & West Canyon Mesas (stepped strata rising to y = 14.24 m, leaving gorge open x in [-36, +36])
  // East Mesa spans full z in [-78, +78]; West Mesa main body stops at z = +69 (z in [-78, +69]) with an
  // overhang roof (y in [6.5, 14.24], z in [69, 80]) so the south lower tunnel bore is visually & physically open.
  const eastMesaGeo = new THREE.BoxGeometry(72, 13.6, 156);
  const eastMesaCapGeo = new THREE.BoxGeometry(72, 0.64, 156);
  const eastSlopeCliffGeo = new THREE.BoxGeometry(7.5, 9.2, 156);
  const westMesaGeo = new THREE.BoxGeometry(72, 13.6, 147);
  const westMesaCapGeo = new THREE.BoxGeometry(72, 0.64, 147);
  const westSlopeCliffGeo = new THREE.BoxGeometry(7.5, 9.2, 147);
  const westOverhangMesaGeo = new THREE.BoxGeometry(72, 7.1, 11);
  const westOverhangCapGeo = new THREE.BoxGeometry(72, 0.64, 11);
  const westOverhangLedgeGeo = new THREE.BoxGeometry(7.5, 2.7, 11);
  geometries.push(
    eastMesaGeo,
    eastMesaCapGeo,
    eastSlopeCliffGeo,
    westMesaGeo,
    westMesaCapGeo,
    westSlopeCliffGeo,
    westOverhangMesaGeo,
    westOverhangCapGeo,
    westOverhangLedgeGeo,
  );

  // East Mesa (sign === +1, z in [-78, +78])
  const eastMesa = new THREE.Mesh(eastMesaGeo, mesaMat);
  eastMesa.position.set(72.5, 6.8, 0);
  eastMesa.castShadow = true;
  eastMesa.receiveShadow = true;

  const eastCap = new THREE.Mesh(eastMesaCapGeo, mesaCapMat);
  eastCap.position.set(72.5, 13.92, 0);
  eastCap.receiveShadow = true;

  const eastLedge = new THREE.Mesh(eastSlopeCliffGeo, mesaMat);
  eastLedge.position.set(34.5, 4.6, 0);
  eastLedge.castShadow = true;
  eastLedge.receiveShadow = true;

  // West Mesa main section (sign === -1, z in [-78, +69], lengthZ = 147, centerZ = -4.5)
  const westMesa = new THREE.Mesh(westMesaGeo, mesaMat);
  westMesa.position.set(-72.5, 6.8, -4.5);
  westMesa.castShadow = true;
  westMesa.receiveShadow = true;

  const westCap = new THREE.Mesh(westMesaCapGeo, mesaCapMat);
  westCap.position.set(-72.5, 13.92, -4.5);
  westCap.receiveShadow = true;

  const westLedge = new THREE.Mesh(westSlopeCliffGeo, mesaMat);
  westLedge.position.set(-34.5, 4.6, -4.5);
  westLedge.castShadow = true;
  westLedge.receiveShadow = true;

  // West Mesa south tunnel overhang roof (y in [6.5, 14.24], z in [69, 80], lengthZ = 11, centerZ = 74.5)
  const westOverhangMesa = new THREE.Mesh(westOverhangMesaGeo, mesaMat);
  westOverhangMesa.position.set(-72.5, 10.05, 74.5);
  westOverhangMesa.castShadow = true;
  westOverhangMesa.receiveShadow = true;

  const westOverhangCap = new THREE.Mesh(westOverhangCapGeo, mesaCapMat);
  westOverhangCap.position.set(-72.5, 13.92, 74.5);
  westOverhangCap.receiveShadow = true;

  const westOverhangLedge = new THREE.Mesh(westOverhangLedgeGeo, mesaMat);
  westOverhangLedge.position.set(-34.5, 7.85, 74.5);
  westOverhangLedge.castShadow = true;
  westOverhangLedge.receiveShadow = true;

  group.add(
    eastMesa,
    eastCap,
    eastLedge,
    westMesa,
    westCap,
    westLedge,
    westOverhangMesa,
    westOverhangCap,
    westOverhangLedge,
  );

  // Canyon River water sheets flanking the central lower causeway
  const riverGeo = new THREE.PlaneGeometry(24, 156);
  riverGeo.rotateX(-Math.PI * 0.5);
  geometries.push(riverGeo);
  for (const rx of [-16, 16]) {
    const river = new THREE.Mesh(riverGeo, riverMat);
    river.position.set(rx, 0.08, 0);
    river.receiveShadow = true;
    group.add(river);
  }

  // South gorge steel-and-concrete viaduct crossing at z = +49 (aligned with seg_up_south_return)
  const southDeckGeo = new THREE.BoxGeometry(73, 1.35, 4.6);
  const southPierGeo = new THREE.BoxGeometry(3.2, 13.5, 4.2);
  geometries.push(southDeckGeo, southPierGeo);

  const southDeck = new THREE.Mesh(southDeckGeo, southDeckMat);
  southDeck.position.set(0, 13.55, 49);
  southDeck.castShadow = true;
  southDeck.receiveShadow = true;
  group.add(southDeck);

  for (const px of [-22, 22]) {
    const sPier = new THREE.Mesh(southPierGeo, abutmentMat);
    sPier.position.set(px, 6.75, 49);
    sPier.castShadow = true;
    sPier.receiveShadow = true;
    group.add(sPier);
  }

  // Cliff tunnel portals at the mesa edges (x = +/-38, z = -45 and z = +49)
  const portalPillarGeo = new THREE.BoxGeometry(2.6, 6.8, 1.4);
  const portalLintGeo = new THREE.BoxGeometry(2.8, 1.6, 8.2);
  const lowPortalPillarGeo = new THREE.BoxGeometry(2.6, 6.5, 1.4);
  const lowPortalLintGeo = new THREE.BoxGeometry(2.8, 1.6, 11.2);
  geometries.push(portalPillarGeo, portalLintGeo, lowPortalPillarGeo, lowPortalLintGeo);
  for (const pz of [-45, 49]) {
    for (const px of [-38.5, 38.5]) {
      const lintel = new THREE.Mesh(portalLintGeo, abutmentMat);
      lintel.position.set(px, 21.0, pz);
      lintel.castShadow = true;
      group.add(lintel);

      for (const sz of [-3.4, 3.4]) {
        const pil = new THREE.Mesh(portalPillarGeo, abutmentMat);
        pil.position.set(px, 17.6, pz + sz);
        pil.castShadow = true;
        group.add(pil);
      }
    }
  }

  // Lower West Mesa concrete tunnel portal frame around (x = -30.75, z = 76)
  const lowPortalLintel = new THREE.Mesh(lowPortalLintGeo, abutmentMat);
  lowPortalLintel.position.set(-30.75, 7.3, 76);
  lowPortalLintel.castShadow = true;
  lowPortalLintel.receiveShadow = true;
  group.add(lowPortalLintel);

  for (const sz of [-4.8, 4.8]) {
    const lowPil = new THREE.Mesh(lowPortalPillarGeo, abutmentMat);
    lowPil.position.set(-30.75, 3.25, 76 + sz);
    lowPil.castShadow = true;
    lowPil.receiveShadow = true;
    group.add(lowPil);
  }

  const colliders: StageSceneryCollider[] = [
    // West & East mesas (West mesa leaves open south tunnel bore z in [69, 80], y < 6.5 m for seg_low_tunnel_lead)
    { halfExtents: [35.75, 7.1, 73.5], position: [-72.25, 7.1, -4.5] },
    { halfExtents: [35.75, 3.87, 5.5], position: [-72.25, 10.37, 74.5] },
    { halfExtents: [35.75, 7.1, 78], position: [72.25, 7.1, 0] },
    // South mesa viaduct deck & flanking piers (44 m apart, x = 0 & lower entry curve clear)
    { halfExtents: [36.5, 0.68, 2.3], position: [0, 13.55, 49] },
    { halfExtents: [1.6, 6.75, 2.1], position: [-22, 6.75, 49] },
    { halfExtents: [1.6, 6.75, 2.1], position: [22, 6.75, 49] },
  ];

  return {
    group,
    colliders,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      geometries.length = 0;
      materials.length = 0;
      textures.length = 0;
      group.clear();
    },
  };
}

export function createCanyonBridgeStageBlueprint(): StageBlueprint {
  const { trackGraphDef, lowerTrackX } = buildCanyonTrackGraph();

  return {
    id: 'canyon_bridge',
    name: 'Canyon Steel Truss Bridge',
    cameraPose: {
      target: [0, 9.0, -14],
      azimuthDeg: 34,
      elevationDeg: 27,
      distance: 118,
    },
    trackGraphDef,
    primarySpawn: {
      segmentId: 'seg_up_west_curve',
      s: 154,
      direction: 1,
    },
    oncomingSpawn: {
      segmentId: 'seg_low_south',
      s: 6,
      direction: 1,
      consistId: 'heavy_freight',
    },
    bridgeConfig: {
      piers: [
        {
          id: 'pier_canyon_w',
          position: [-12, 0, -45],
          rotationYRad: Math.PI * 0.5,
          mode: 'chunked',
          fractureImpulseThreshold: 115_000,
        },
        {
          id: 'pier_canyon_e',
          position: [12, 0, -45],
          rotationYRad: Math.PI * 0.5,
          mode: 'chunked',
          fractureImpulseThreshold: 115_000,
        },
      ],
      spans: [
        {
          structureId: 'canyon_span_w',
          assetId: 'bridge_truss_span',
          position: [-24, 13.85, -45],
          rotationYRad: Math.PI * 0.5,
          supportedByPierIds: ['pier_canyon_w'],
          fractureImpulseThreshold: 170_000,
        },
        {
          structureId: 'canyon_span_c',
          assetId: 'bridge_truss_span',
          position: [0, 13.85, -45],
          rotationYRad: Math.PI * 0.5,
          supportedByPierIds: ['pier_canyon_w', 'pier_canyon_e'],
          fractureImpulseThreshold: 170_000,
        },
        {
          structureId: 'canyon_span_e',
          assetId: 'bridge_truss_span',
          position: [24, 13.85, -45],
          rotationYRad: Math.PI * 0.5,
          supportedByPierIds: ['pier_canyon_e'],
          fractureImpulseThreshold: 170_000,
        },
      ],
    },
    buildings: [],
    explosiveProps: [
      {
        id: 'canyon_pier_barrels_w',
        assetId: 'prop_fuel_barrel_cluster',
        position: [-8.8, 0, -42.5],
        rotationYRad: 0.4,
      },
    ],
    staticProps: [
      { assetId: 'prop_signal_gantry', position: [-42, 14.24, -45], rotationYRad: Math.PI * 0.5 },
      { assetId: 'prop_pine_tree', position: [-54, 14.24, -56], rotationYRad: 0.2 },
      { assetId: 'prop_pine_tree', position: [-62, 14.24, -32], rotationYRad: 1.1 },
      { assetId: 'prop_pine_tree', position: [56, 14.24, -56], rotationYRad: 0.8 },
      { assetId: 'prop_pine_tree', position: [58, 14.24, 32], rotationYRad: 2.1 },
      { assetId: 'prop_pine_tree', position: [-58, 14.24, 32], rotationYRad: 1.5 },
      { assetId: 'prop_pine_tree', position: [-18, 0, 56], rotationYRad: 0.6 },
      { assetId: 'prop_pine_tree', position: [19, 0, -58], rotationYRad: 2.4 },
    ],
    hotspots: [
      {
        id: 'slot_canyon_bridge_deck',
        label: 'Upper Bridge Center',
        position: [0, CANYON_UPPER_RAIL_Y - 0.15, -45],
        rotationYRad: -Math.PI * 0.5,
        trackSegmentId: 'seg_up_bridge_c',
        allowedKinds: ['none', 'fuel_barrels', 'bowling_pins', 'launch_ramp', 'oncoming_train'],
        defaultKind: 'none',
      },
      {
        id: 'slot_canyon_pier_base',
        label: 'East Pier Base',
        position: [9.0, 0, -45],
        rotationYRad: 0,
        allowedKinds: ['none', 'fuel_barrels', 'domino_tower', 'bowling_pins'],
        defaultKind: 'fuel_barrels',
      },
      {
        id: 'slot_canyon_river_crossing',
        label: 'Lower Gorge Track',
        position: [lowerTrackX, CANYON_LOWER_RAIL_Y - 0.15, -14],
        rotationYRad: 0,
        trackSegmentId: 'seg_low_gorge_center',
        oncomingSpawnOverride: {
          segmentId: 'seg_low_south',
          s: 6,
          direction: 1,
        },
        allowedKinds: ['none', 'oncoming_train', 'fuel_barrels', 'bowling_pins', 'launch_ramp'],
        defaultKind: 'none',
      },
    ],
    buildScenery: buildCanyonScenery,
  };
}
