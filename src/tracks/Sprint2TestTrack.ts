import * as THREE from 'three';
import type { TrackGraphDefinition, TrackSplineGraph } from './TrackSplineGraph';

export const RAIL_TOP_Y = 0.76;

export interface Sprint2TargetPropPlacement {
  id: string;
  x: number;
  y: number;
  z: number;
  rotY?: number;
}

/**
 * Integrates a smooth curvature-eased 180-degree horizontal U-turn from `start`
 * (moving in `startAngleRad`) to `z = endZ` (moving in `startAngleRad + turnSign * PI`)
 * using a smoothstep clothoid entry and exit so curvature ramps smoothly from 0 to 1/R
 * without Catmull-Rom endpoint spikes.
 */
function buildEasedUturnControlPoints(options: {
  startX: number;
  startZ: number;
  y: number;
  startAngleRad: number;
  turnSign: 1 | -1;
  leadStraightM: number;
  clothoidM: number;
  nominalRadiusM: number;
  sampleStepM?: number;
}): Array<[number, number, number]> {
  const {
    startX,
    startZ,
    y,
    startAngleRad,
    turnSign,
    leadStraightM,
    clothoidM,
    nominalRadiusM,
  } = options;
  const stepDs = 0.25;
  const sampleStepM = options.sampleStepM ?? 5.0;

  // Clothoid turns by half its arc * (1/R); calibrate circular arc length to total PI radians
  const smoothIntegralFactor = 0.5; // integral of smoothstep(u) on [0, 1] is 0.5
  const clothoidAngle = (clothoidM * smoothIntegralFactor) / nominalRadiusM;
  const circleAngle = Math.PI - 2 * clothoidAngle;
  const circleArcM = circleAngle * nominalRadiusM;
  const totalTurnM = 2 * clothoidM + circleArcM;
  const totalLenM = 2 * leadStraightM + totalTurnM;

  const smoothstep = (u: number): number => {
    const c = Math.max(0, Math.min(1, u));
    return c * c * (3 - 2 * c);
  };

  const kappaAt = (s: number): number => {
    if (s < leadStraightM || s > totalLenM - leadStraightM) {
      return 0;
    }
    const u = s - leadStraightM;
    if (u < clothoidM) {
      return (turnSign * smoothstep(u / clothoidM)) / nominalRadiusM;
    }
    if (u > totalTurnM - clothoidM) {
      return (turnSign * smoothstep((totalTurnM - u) / clothoidM)) / nominalRadiusM;
    }
    return turnSign / nominalRadiusM;
  };

  const pts: Array<[number, number, number]> = [[startX, y, startZ]];
  let x = startX;
  let z = startZ;
  let angle = startAngleRad;
  let accumSinceSample = 0;

  const steps = Math.round(totalLenM / stepDs);
  const actualDs = totalLenM / steps;

  for (let i = 0; i < steps; i += 1) {
    const sMid = (i + 0.5) * actualDs;
    const k = kappaAt(sMid);
    angle += k * actualDs;
    x += Math.cos(angle) * actualDs;
    z += Math.sin(angle) * actualDs;
    accumSinceSample += actualDs;

    if (i === steps - 1) {
      pts.push([Number(x.toFixed(4)), y, Number(z.toFixed(4))]);
    } else if (accumSinceSample >= sampleStepM) {
      pts.push([Number(x.toFixed(4)), y, Number(z.toFixed(4))]);
      accumSinceSample = 0;
    }
  }

  return pts;
}

/**
 * Generates an analytic smooth-curvature ramp or S-turnout segment starting at `start`
 * along `startAngleRad` with zero curvature at the switch point.
 */
function buildSmoothTurnoutControlPoints(options: {
  startX: number;
  startZ: number;
  startY: number;
  endY: number;
  startAngleRad: number;
  leadStraightM: number;
  tailStraightM: number;
  totalLengthM: number;
  curvatureSegments: Array<{ lengthM: number; peakKappa: number }>;
  sampleStepM?: number;
  rampSlopeProfile?: boolean;
}): Array<[number, number, number]> {
  const {
    startX,
    startZ,
    startY,
    endY,
    startAngleRad,
    leadStraightM,
    tailStraightM,
    totalLengthM,
    curvatureSegments,
    rampSlopeProfile = false,
  } = options;
  const sampleStepM = options.sampleStepM ?? 4.5;
  const stepDs = 0.25;
  const steps = Math.round(totalLengthM / stepDs);
  const actualDs = totalLengthM / steps;

  const kappaAt = (s: number): number => {
    if (s <= leadStraightM || s >= totalLengthM - tailStraightM) {
      return 0;
    }
    let cursor = leadStraightM;
    for (const seg of curvatureSegments) {
      if (s <= cursor + seg.lengthM) {
        const u = (s - cursor) / seg.lengthM;
        return seg.peakKappa * Math.sin(Math.PI * u);
      }
      cursor += seg.lengthM;
    }
    return 0;
  };

  const elevationAt = (s: number): number => {
    if (Math.abs(endY - startY) < 1e-6) {
      return startY;
    }
    const u = Math.max(0, Math.min(1, s / totalLengthM));
    if (!rampSlopeProfile) {
      return startY + (endY - startY) * (u * u * (3 - 2 * u));
    }
    // Smooth C1 vertical sag curve (dy/ds = 0 at switch throat, ~0.14 rad upward launch lip at tip)
    return startY + (endY - startY) * (u * u * (1.5 - 0.5 * u));
  };

  const pts: Array<[number, number, number]> = [[startX, startY, startZ]];
  let x = startX;
  let z = startZ;
  let angle = startAngleRad;
  let accumSinceSample = 0;

  for (let i = 0; i < steps; i += 1) {
    const sMid = (i + 0.5) * actualDs;
    const sEnd = (i + 1) * actualDs;
    angle += kappaAt(sMid) * actualDs;
    x += Math.cos(angle) * actualDs;
    z += Math.sin(angle) * actualDs;
    accumSinceSample += actualDs;

    if (i === steps - 1 || accumSinceSample >= sampleStepM) {
      pts.push([Number(x.toFixed(4)), Number(elevationAt(sEnd).toFixed(4)), Number(z.toFixed(4))]);
      accumSinceSample = 0;
    }
  }

  return pts;
}

/**
 * Creates the Sprint 2 playable test oval + facing-point crossover jump ramp +
 * dead-end siding + collapsible East bridge span on the 220m x 160m tabletop plinth.
 */
export function createSprint2TestTrackDefinition(): TrackGraphDefinition {
  const y = RAIL_TOP_Y;

  // Clothoid-eased 180-deg curves: leadStraight=4m, clothoid=12m, R=44.8669m -> exact Z span = 90.0m (-45 to +45)
  const eastCurvePts = buildEasedUturnControlPoints({
    startX: 54,
    startZ: -45,
    y,
    startAngleRad: 0,
    turnSign: 1,
    leadStraightM: 4,
    clothoidM: 12,
    nominalRadiusM: 44.8669,
    sampleStepM: 5.0,
  });
  const eastEnd = eastCurvePts[eastCurvePts.length - 1];

  const westCurvePts = buildEasedUturnControlPoints({
    startX: -54,
    startZ: eastEnd[2],
    y,
    startAngleRad: Math.PI,
    turnSign: 1,
    leadStraightM: 4,
    clothoidM: 12,
    nominalRadiusM: 44.8669,
    sampleStepM: 5.0,
  });

  const rampPts = buildSmoothTurnoutControlPoints({
    startX: 8,
    startZ: -45,
    startY: y,
    endY: 6.8,
    startAngleRad: 0,
    leadStraightM: 0.5,
    tailStraightM: 6,
    totalLengthM: 64,
    curvatureSegments: [{ lengthM: 57.5, peakKappa: -0.0034 }],
    sampleStepM: 4.5,
    rampSlopeProfile: true,
  });
  const rampEnd = rampPts[rampPts.length - 1];

  const sidingPts = buildSmoothTurnoutControlPoints({
    startX: 24,
    startZ: eastEnd[2],
    startY: y,
    endY: y,
    startAngleRad: Math.PI,
    leadStraightM: 0.5,
    tailStraightM: 9,
    totalLengthM: 72,
    curvatureSegments: [
      { lengthM: 31.25, peakKappa: -0.011 },
      { lengthM: 31.25, peakKappa: 0.011 },
    ],
    sampleStepM: 4.5,
    rampSlopeProfile: false,
  });
  const sidingEnd = sidingPts[sidingPts.length - 1];

  return {
    nodes: [
      { id: 'n_nw', position: [-54, y, -45] },
      { id: 'n_sw_cross', position: [8, y, -45] },
      { id: 'n_ne', position: [54, y, -45] },
      { id: 'n_se', position: [eastEnd[0], y, eastEnd[2]] },
      { id: 'n_sw_siding', position: [24, y, eastEnd[2]] },
      { id: 'n_sw', position: [-54, y, eastEnd[2]] },
      { id: 'n_ramp_tip', position: [rampEnd[0], rampEnd[1], rampEnd[2]] },
      { id: 'n_dead_end', position: [sidingEnd[0], sidingEnd[1], sidingEnd[2]] },
    ],
    segments: [
      {
        id: 'seg_north_entry',
        fromNodeId: 'n_nw',
        toNodeId: 'n_sw_cross',
        controlPoints: [
          [-54, y, -45],
          [-23, y, -45],
          [8, y, -45],
        ],
      },
      {
        id: 'seg_north_main',
        fromNodeId: 'n_sw_cross',
        toNodeId: 'n_ne',
        controlPoints: [
          [8, y, -45],
          [31, y, -45],
          [54, y, -45],
        ],
      },
      {
        id: 'seg_east_bridge_curve',
        fromNodeId: 'n_ne',
        toNodeId: 'n_se',
        bankAngleRad: 0.45,
        supportingStructureId: 'test_bridge_span',
        controlPoints: eastCurvePts,
      },
      {
        id: 'seg_south_east',
        fromNodeId: 'n_se',
        toNodeId: 'n_sw_siding',
        controlPoints: [
          [eastEnd[0], y, eastEnd[2]],
          [(eastEnd[0] + 24) * 0.5, y, eastEnd[2]],
          [24, y, eastEnd[2]],
        ],
      },
      {
        id: 'seg_south_west',
        fromNodeId: 'n_sw_siding',
        toNodeId: 'n_sw',
        controlPoints: [
          [24, y, eastEnd[2]],
          [-15, y, eastEnd[2]],
          [-54, y, eastEnd[2]],
        ],
      },
      {
        id: 'seg_west_curve',
        fromNodeId: 'n_sw',
        toNodeId: 'n_nw',
        bankAngleRad: 0.45,
        controlPoints: westCurvePts.map((pt, idx) =>
          idx === westCurvePts.length - 1 ? [-54, y, -45] : pt,
        ),
      },
      {
        id: 'seg_crossover_ramp',
        fromNodeId: 'n_sw_cross',
        toNodeId: 'n_ramp_tip',
        bankAngleRad: -0.18,
        isRampExit: true,
        controlPoints: rampPts,
      },
      {
        id: 'seg_dead_end_siding',
        fromNodeId: 'n_sw_siding',
        toNodeId: 'n_dead_end',
        controlPoints: sidingPts,
      },
    ],
    switches: [
      {
        id: 'sw_crossover',
        nodeId: 'n_sw_cross',
        incomingSegmentId: 'seg_north_entry',
        branchSegmentIds: ['seg_north_main', 'seg_crossover_ramp'],
        activeBranchIndex: 0,
      },
      {
        id: 'sw_siding',
        nodeId: 'n_sw_siding',
        incomingSegmentId: 'seg_south_east',
        branchSegmentIds: ['seg_south_west', 'seg_dead_end_siding'],
        activeBranchIndex: 0,
      },
    ],
  };
}

const RAMP_LANDING_ZONE_OFFSETS: ReadonlyArray<{
  id: string;
  fwd: number;
  lat: number;
  rotY?: number;
}> = [
  { id: 'prop_bowling_pin_giant', fwd: 18, lat: -1.5 },
  { id: 'prop_bowling_pin_giant', fwd: 21, lat: -0.5 },
  { id: 'prop_bowling_pin_giant', fwd: 21, lat: -3.0 },
  { id: 'prop_fuel_barrel_cluster', fwd: 16, lat: 0.0 },
  { id: 'prop_fuel_barrel_cluster', fwd: 24, lat: -1.5 },
  { id: 'prop_shipping_container', fwd: 25, lat: -4.0, rotY: 0.4 },
  { id: 'prop_watermelon_giant', fwd: 22, lat: -4.0 },
];

/**
 * Computes Sprint 2 target prop placements in the north-apron jump-ramp landing zone
 * (with >= 11.6 m clearance from the oval) plus the siding concrete barrier.
 */
export function getSprint2TargetPropPlacements(
  trackGraph: TrackSplineGraph,
): Sprint2TargetPropPlacement[] {
  const rampSeg = trackGraph.getSegment('seg_crossover_ramp');
  const rampEndSample = rampSeg
    ? trackGraph.sampleSegment('seg_crossover_ramp', rampSeg.lengthM)
    : null;
  const rampTipPos = rampEndSample?.position ?? new THREE.Vector3(71.79, 6.8, -49.33);
  const fwd = rampEndSample
    ? new THREE.Vector3(rampEndSample.tangent.x, 0, rampEndSample.tangent.z).normalize()
    : new THREE.Vector3(1, 0, 0);
  // 2D XZ normal (-fwd.z, 0, fwd.x) points +Z so negative `lat` steps North (-Z) onto the open apron
  const latNormal = new THREE.Vector3(-fwd.z, 0, fwd.x);

  const placements: Sprint2TargetPropPlacement[] = RAMP_LANDING_ZONE_OFFSETS.map((item) => ({
    id: item.id,
    x: rampTipPos.x + fwd.x * item.fwd + latNormal.x * item.lat,
    y: 0,
    z: rampTipPos.z + fwd.z * item.fwd + latNormal.z * item.lat,
    ...(item.rotY !== undefined ? { rotY: item.rotY } : {}),
  }));

  const deadEndPos = trackGraph.getNode('n_dead_end')?.position ?? [-47.44, RAIL_TOP_Y, 51.7];
  placements.push({
    id: 'prop_concrete_barrier',
    x: deadEndPos[0] - 4,
    y: 0,
    z: deadEndPos[2],
    rotY: 1.57,
  });

  return placements;
}
