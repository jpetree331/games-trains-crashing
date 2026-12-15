import * as THREE from 'three';
import { type TrackGraphDefinition, TrackSplineGraph } from './TrackSplineGraph';

export interface EasedTurnOptions {
  startX: number;
  startZ: number;
  startY: number;
  endY?: number;
  startAngleRad: number;
  /** Signed total turn angle in radians (e.g. +Math.PI for 180 deg right, -Math.PI/2 for 90 deg left). */
  totalTurnAngleRad: number;
  leadStraightM: number;
  tailStraightM?: number;
  clothoidM: number;
  nominalRadiusM: number;
  sampleStepM?: number;
  elevationProfile?: 'smoothstep' | 'sag_cubic';
}

/**
 * Integrates a smooth curvature-eased horizontal turn (arbitrary turn angle)
 * using smoothstep clothoid entry/exit transitions so Catmull-Rom splines
 * never introduce endpoint curvature spikes.
 */
export function buildEasedTurnControlPoints(
  options: EasedTurnOptions,
): Array<[number, number, number]> {
  const {
    startX,
    startZ,
    startY,
    endY = startY,
    startAngleRad,
    totalTurnAngleRad,
    leadStraightM,
    tailStraightM = leadStraightM,
    clothoidM,
    nominalRadiusM,
  } = options;

  const turnSign = totalTurnAngleRad >= 0 ? 1 : -1;
  const absAngle = Math.abs(totalTurnAngleRad);
  const clothoidAngle = (clothoidM * 0.5) / nominalRadiusM;
  if (absAngle < 2 * clothoidAngle - 1e-6) {
    throw new Error(
      `Turn angle (${absAngle.toFixed(3)} rad) too small for 2x clothoid (${(2 * clothoidAngle).toFixed(3)} rad)`,
    );
  }
  const circleAngle = Math.max(0, absAngle - 2 * clothoidAngle);
  const circleArcM = circleAngle * nominalRadiusM;
  const totalTurnM = 2 * clothoidM + circleArcM;
  const totalLenM = leadStraightM + totalTurnM + tailStraightM;

  const stepDs = 0.25;
  const sampleStepM = options.sampleStepM ?? 4.8;
  const steps = Math.max(8, Math.round(totalLenM / stepDs));
  const actualDs = totalLenM / steps;

  const smoothstep = (u: number): number => {
    const c = Math.max(0, Math.min(1, u));
    return c * c * (3 - 2 * c);
  };

  const kappaAt = (s: number): number => {
    if (s < leadStraightM || s > leadStraightM + totalTurnM) {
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

  const elevationProfile = options.elevationProfile ?? 'smoothstep';
  const elevationAt = (s: number): number => {
    if (Math.abs(endY - startY) < 1e-6) {
      return startY;
    }
    const u = Math.max(0, Math.min(1, s / totalLenM));
    if (elevationProfile === 'sag_cubic') {
      return startY + (endY - startY) * (u * u * u);
    }
    return startY + (endY - startY) * (u * u * (3 - 2 * u));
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

    const remainingM = (steps - 1 - i) * actualDs;
    if (i === steps - 1 || (accumSinceSample >= sampleStepM && remainingM >= sampleStepM * 0.45)) {
      pts.push([
        Number(x.toFixed(4)),
        Number(elevationAt(sEnd).toFixed(4)),
        Number(z.toFixed(4)),
      ]);
      accumSinceSample = 0;
    }
  }

  return pts;
}

export interface SmoothTurnoutOptions {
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
}

/**
 * Generates an analytic smooth-curvature ramp or S-turnout segment starting at `start`
 * along `startAngleRad` with zero curvature at the switch point.
 */
export function buildSmoothTurnoutControlPoints(
  options: SmoothTurnoutOptions,
): Array<[number, number, number]> {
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
  const steps = Math.max(8, Math.round(totalLengthM / stepDs));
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
    // Smooth C1 vertical sag curve (dy/ds = 0 at switch throat, upward launch lip at tip)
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

    const remainingM = (steps - 1 - i) * actualDs;
    if (i === steps - 1 || (accumSinceSample >= sampleStepM && remainingM >= sampleStepM * 0.45)) {
      pts.push([
        Number(x.toFixed(4)),
        Number(elevationAt(sEnd).toFixed(4)),
        Number(z.toFixed(4)),
      ]);
      accumSinceSample = 0;
    }
  }

  return pts;
}

/**
 * Generates straight or smoothly graded control points between two 3D endpoints.
 */
export function buildStraightControlPoints(
  from: [number, number, number],
  to: [number, number, number],
  subdivisions = 4,
): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  const count = Math.max(2, subdivisions);
  const flatY = Math.abs(to[1] - from[1]) < 1e-5;
  for (let i = 0; i <= count; i += 1) {
    const u = i / count;
    const y = flatY ? from[1] : from[1] + (to[1] - from[1]) * (u * u * (3 - 2 * u));
    pts.push([
      Number((from[0] + (to[0] - from[0]) * u).toFixed(4)),
      Number(y.toFixed(4)),
      Number((from[2] + (to[2] - from[2]) * u).toFixed(4)),
    ]);
  }
  return pts;
}

/**
 * Verifies < maxGapM junction continuity at every node and segment endpoint of a TrackGraphDefinition.
 */
export function verifyTrackGraphJunctions(
  definition: TrackGraphDefinition,
  maxGapM = 0.005,
): { ok: boolean; maxGapM: number; errors: string[] } {
  const graph = new TrackSplineGraph(definition);
  let worstGap = 0;
  const errors: string[] = [];

  for (const segSpec of definition.segments) {
    const fromNode = graph.getNode(segSpec.fromNodeId);
    const toNode = graph.getNode(segSpec.toNodeId);
    const compiled = graph.getSegment(segSpec.id);
    if (!fromNode || !toNode || !compiled) {
      errors.push(`Missing node/segment for ${segSpec.id}`);
      continue;
    }
    const startGap = graph
      .sampleSegment(segSpec.id, 0)
      .position.distanceTo(new THREE.Vector3(...fromNode.position));
    const endGap = graph
      .sampleSegment(segSpec.id, compiled.lengthM)
      .position.distanceTo(new THREE.Vector3(...toNode.position));
    worstGap = Math.max(worstGap, startGap, endGap);
    if (startGap >= maxGapM) {
      errors.push(`${segSpec.id} start gap ${startGap.toFixed(5)} m >= ${maxGapM}`);
    }
    if (endGap >= maxGapM) {
      errors.push(`${segSpec.id} end gap ${endGap.toFixed(5)} m >= ${maxGapM}`);
    }
  }

  for (const node of definition.nodes) {
    const endpoints: THREE.Vector3[] = [];
    for (const inId of graph.getIncomingSegmentsToNode(node.id)) {
      const seg = graph.getSegment(inId)!;
      endpoints.push(graph.sampleSegment(inId, seg.lengthM).position);
    }
    for (const outId of graph.getOutgoingSegmentsFromNode(node.id)) {
      endpoints.push(graph.sampleSegment(outId, 0).position);
    }
    for (let i = 0; i < endpoints.length; i += 1) {
      for (let j = i + 1; j < endpoints.length; j += 1) {
        const gap = endpoints[i].distanceTo(endpoints[j]);
        worstGap = Math.max(worstGap, gap);
        if (gap >= maxGapM) {
          errors.push(`Node ${node.id} pairwise gap ${gap.toFixed(5)} m >= ${maxGapM}`);
        }
      }
    }
  }

  return { ok: errors.length === 0, maxGapM: worstGap, errors };
}
