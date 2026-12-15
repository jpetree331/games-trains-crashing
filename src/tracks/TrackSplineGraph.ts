import * as THREE from 'three';
import type { TrackNode, TrackSegment, TrackSwitch } from '../core/types';

export interface TrackGraphDefinition {
  nodes: TrackNode[];
  segments: TrackSegment[];
  switches?: TrackSwitch[];
}

export interface TrackSample {
  segmentId: string;
  s: number;
  t: number;
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  quaternion: THREE.Quaternion;
  curvature: number;
  slopeAngleRad: number;
  bankAngleRad: number;
  collapsed: boolean;
}

export type TrackEndReason = 'ramp_exit' | 'dead_end' | 'collapsed_structure';

export type TrackAdvanceResult =
  | {
      ok: true;
      segmentId: string;
      s: number;
      sample: TrackSample;
      crossedSwitches: string[];
    }
  | {
      ok: false;
      reason: TrackEndReason;
      segmentId: string;
      s: number;
      sample: TrackSample;
      crossedSwitches: string[];
    };

export interface CompiledTrackSegment {
  readonly spec: TrackSegment;
  readonly curve: THREE.CatmullRomCurve3;
  readonly lengthM: number;
  readonly maxCurvature: number;
  readonly sampleArcLengths: Float64Array;
  readonly samplePositions: Float64Array;
  readonly sampleTangents: Float64Array;
  readonly sampleCurvatures: Float64Array;
  readonly sampleCount: number;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const FALLBACK_RIGHT = new THREE.Vector3(1, 0, 0);

/**
 * Computes smooth bank easing. For curved segments (maxCurvature > 1e-3), bank angle tracks
 * the segment's clothoid curvature ramp so straight lead/exit sections return to 0 deg strictly
 * before entering bridges or switches; for straight segments, tapers gently over 14% ends.
 */
function evaluateSegmentBankAngle(
  spec: TrackSegment,
  t: number,
  curvature: number,
  maxCurvature: number,
): number {
  const maxBank = spec.bankAngleRad ?? 0;
  if (Math.abs(maxBank) < 1e-6) {
    return 0;
  }
  if (maxCurvature > 1e-3) {
    const ratio = THREE.MathUtils.clamp(curvature / maxCurvature, 0, 1);
    return maxBank * ratio;
  }
  const edge = 0.14;
  if (t < edge) {
    const u = THREE.MathUtils.clamp(t / edge, 0, 1);
    return maxBank * (u * u * (3 - 2 * u));
  }
  if (t > 1 - edge) {
    const u = THREE.MathUtils.clamp((1 - t) / edge, 0, 1);
    return maxBank * (u * u * (3 - 2 * u));
  }
  return maxBank;
}

/**
 * Arc-length parameterized 3D spline track network supporting elevation grades,
 * banking, diverging TrackSwitches, ramp exits, and collapsed-structure invalidation.
 */
export class TrackSplineGraph {
  private readonly nodes = new Map<string, TrackNode>();
  private readonly segments = new Map<string, CompiledTrackSegment>();
  private readonly segmentOrder: string[] = [];
  private readonly switches = new Map<string, TrackSwitch>();
  private readonly switchesByIncomingSegment = new Map<string, TrackSwitch>();
  private readonly switchesByBranchSegment = new Map<string, TrackSwitch>();
  private readonly segmentsFromNode = new Map<string, string[]>();
  private readonly segmentsToNode = new Map<string, string[]>();
  private readonly collapsedStructures = new Set<string>();

  public constructor(definition: TrackGraphDefinition) {
    for (const node of definition.nodes) {
      if (this.nodes.has(node.id)) {
        throw new Error(`Duplicate TrackNode id '${node.id}'`);
      }
      this.nodes.set(node.id, {
        id: node.id,
        position: [...node.position],
        tangent: node.tangent ? [...node.tangent] : undefined,
      });
    }

    for (const segSpec of definition.segments) {
      if (this.segments.has(segSpec.id)) {
        throw new Error(`Duplicate TrackSegment id '${segSpec.id}'`);
      }
      if (!this.nodes.has(segSpec.fromNodeId)) {
        throw new Error(`TrackSegment '${segSpec.id}' references missing fromNodeId '${segSpec.fromNodeId}'`);
      }
      if (!this.nodes.has(segSpec.toNodeId)) {
        throw new Error(`TrackSegment '${segSpec.id}' references missing toNodeId '${segSpec.toNodeId}'`);
      }

      const compiled = this.compileSegment(segSpec);
      this.segments.set(segSpec.id, compiled);
      this.segmentOrder.push(segSpec.id);

      const fromList = this.segmentsFromNode.get(segSpec.fromNodeId) ?? [];
      fromList.push(segSpec.id);
      this.segmentsFromNode.set(segSpec.fromNodeId, fromList);

      const toList = this.segmentsToNode.get(segSpec.toNodeId) ?? [];
      toList.push(segSpec.id);
      this.segmentsToNode.set(segSpec.toNodeId, toList);
    }

    for (const swSpec of definition.switches ?? []) {
      if (this.switches.has(swSpec.id)) {
        throw new Error(`Duplicate TrackSwitch id '${swSpec.id}'`);
      }
      if (!this.nodes.has(swSpec.nodeId)) {
        throw new Error(`TrackSwitch '${swSpec.id}' references missing node '${swSpec.nodeId}'`);
      }
      if (!this.segments.has(swSpec.incomingSegmentId)) {
        throw new Error(
          `TrackSwitch '${swSpec.id}' references missing incomingSegmentId '${swSpec.incomingSegmentId}'`,
        );
      }
      for (const bId of swSpec.branchSegmentIds) {
        if (!this.segments.has(bId)) {
          throw new Error(`TrackSwitch '${swSpec.id}' references missing branch segment '${bId}'`);
        }
      }

      const copy: TrackSwitch = {
        id: swSpec.id,
        nodeId: swSpec.nodeId,
        incomingSegmentId: swSpec.incomingSegmentId,
        branchSegmentIds: [swSpec.branchSegmentIds[0], swSpec.branchSegmentIds[1]],
        activeBranchIndex: swSpec.activeBranchIndex,
      };
      this.switches.set(copy.id, copy);
      this.switchesByIncomingSegment.set(copy.incomingSegmentId, copy);
      this.switchesByBranchSegment.set(copy.branchSegmentIds[0], copy);
      this.switchesByBranchSegment.set(copy.branchSegmentIds[1], copy);
    }
  }

  public getNode(nodeId: string): TrackNode | undefined {
    return this.nodes.get(nodeId);
  }

  public getAllNodes(): TrackNode[] {
    return Array.from(this.nodes.values());
  }

  public getSegment(segmentId: string): CompiledTrackSegment | undefined {
    return this.segments.get(segmentId);
  }

  public getAllSegments(): CompiledTrackSegment[] {
    return this.segmentOrder.map((id) => this.segments.get(id)!);
  }

  public getSwitch(switchId: string): TrackSwitch | undefined {
    return this.switches.get(switchId);
  }

  public getSwitches(): TrackSwitch[] {
    return Array.from(this.switches.values());
  }

  public getOutgoingSegmentsFromNode(nodeId: string): string[] {
    return this.segmentsFromNode.get(nodeId) ?? [];
  }

  public getIncomingSegmentsToNode(nodeId: string): string[] {
    return this.segmentsToNode.get(nodeId) ?? [];
  }

  public setSwitchBranch(switchId: string, branchIndex: 0 | 1): void {
    const sw = this.switches.get(switchId);
    if (!sw) {
      throw new Error(`Unknown TrackSwitch '${switchId}'`);
    }
    sw.activeBranchIndex = branchIndex;
  }

  public toggleSwitch(switchId: string): 0 | 1 {
    const sw = this.switches.get(switchId);
    if (!sw) {
      throw new Error(`Unknown TrackSwitch '${switchId}'`);
    }
    sw.activeBranchIndex = sw.activeBranchIndex === 0 ? 1 : 0;
    return sw.activeBranchIndex;
  }

  public markStructureCollapsed(structureId: string): void {
    this.collapsedStructures.add(structureId);
  }

  public restoreStructure(structureId: string): void {
    this.collapsedStructures.delete(structureId);
  }

  public resetCollapsedStructures(): void {
    this.collapsedStructures.clear();
  }

  public isStructureCollapsed(structureId: string): boolean {
    return this.collapsedStructures.has(structureId);
  }

  public isSegmentCollapsed(segmentId: string): boolean {
    const seg = this.segments.get(segmentId);
    if (!seg?.spec.supportingStructureId) {
      return false;
    }
    return this.collapsedStructures.has(seg.spec.supportingStructureId);
  }

  /**
   * Resolves the active outgoing segment connected to the end (toNodeId) of `segmentId`.
   */
  public getNextSegmentId(segmentId: string): {
    nextSegmentId: string | null;
    crossedSwitch?: TrackSwitch;
    endReason?: 'ramp_exit' | 'dead_end';
  } {
    const seg = this.segments.get(segmentId);
    if (!seg) {
      throw new Error(`Unknown TrackSegment '${segmentId}'`);
    }
    if (seg.spec.isRampExit) {
      return { nextSegmentId: null, endReason: 'ramp_exit' };
    }

    const facingSwitch = this.switchesByIncomingSegment.get(segmentId);
    if (facingSwitch && facingSwitch.nodeId === seg.spec.toNodeId) {
      return {
        nextSegmentId: facingSwitch.branchSegmentIds[facingSwitch.activeBranchIndex],
        crossedSwitch: facingSwitch,
      };
    }

    const candidates = (this.segmentsFromNode.get(seg.spec.toNodeId) ?? []).filter(
      (id) => id !== segmentId,
    );
    if (candidates.length === 0) {
      return { nextSegmentId: null, endReason: 'dead_end' };
    }
    if (candidates.length === 1) {
      return { nextSegmentId: candidates[0] };
    }

    // Pick outgoing segment with closest tangent alignment to current segment's exit tangent
    const endSample = this.sampleSegment(segmentId, seg.lengthM);
    let bestId = candidates[0];
    let bestDot = -Infinity;
    for (const candidateId of candidates) {
      const candidateStart = this.sampleSegment(candidateId, 0);
      const dot = endSample.tangent.dot(candidateStart.tangent);
      if (dot > bestDot) {
        bestDot = dot;
        bestId = candidateId;
      }
    }
    return { nextSegmentId: bestId };
  }

  /**
   * Resolves the incoming segment connected to the start (fromNodeId) of `segmentId`.
   */
  public getPreviousSegmentId(segmentId: string): string | null {
    const seg = this.segments.get(segmentId);
    if (!seg) {
      throw new Error(`Unknown TrackSegment '${segmentId}'`);
    }

    const sw = this.switchesByBranchSegment.get(segmentId);
    if (sw && sw.nodeId === seg.spec.fromNodeId) {
      return sw.incomingSegmentId;
    }

    const candidates = (this.segmentsToNode.get(seg.spec.fromNodeId) ?? []).filter(
      (id) => id !== segmentId,
    );
    if (candidates.length === 0) {
      return null;
    }
    if (candidates.length === 1) {
      return candidates[0];
    }

    const startSample = this.sampleSegment(segmentId, 0);
    let bestId = candidates[0];
    let bestDot = -Infinity;
    for (const candidateId of candidates) {
      const candidateSeg = this.segments.get(candidateId)!;
      const candidateEnd = this.sampleSegment(candidateId, candidateSeg.lengthM);
      const dot = startSample.tangent.dot(candidateEnd.tangent);
      if (dot > bestDot) {
        bestDot = dot;
        bestId = candidateId;
      }
    }
    return bestId;
  }

  /**
   * Samples exact position, frame basis, curvature, slope, and banking at arc length `s` along `segmentId`.
   * Note: Train glTF local +Z = tangent (forward), +Y = up, +X = left.
   */
  public sampleSegment(segmentId: string, s: number): TrackSample {
    const seg = this.segments.get(segmentId);
    if (!seg) {
      throw new Error(`Unknown TrackSegment '${segmentId}'`);
    }

    const clampedS = THREE.MathUtils.clamp(s, 0, seg.lengthM);
    const arcs = seg.sampleArcLengths;
    const count = seg.sampleCount;

    // Binary search interval [lo, hi]
    let lo = 0;
    let hi = count - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (arcs[mid] <= clampedS) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const s0 = arcs[lo];
    const s1 = arcs[hi];
    const alpha = s1 > s0 ? THREE.MathUtils.clamp((clampedS - s0) / (s1 - s0), 0, 1) : 0;

    const pIdx0 = lo * 3;
    const pIdx1 = hi * 3;
    const position = new THREE.Vector3(
      THREE.MathUtils.lerp(seg.samplePositions[pIdx0], seg.samplePositions[pIdx1], alpha),
      THREE.MathUtils.lerp(seg.samplePositions[pIdx0 + 1], seg.samplePositions[pIdx1 + 1], alpha),
      THREE.MathUtils.lerp(seg.samplePositions[pIdx0 + 2], seg.samplePositions[pIdx1 + 2], alpha),
    );

    const tangent = new THREE.Vector3(
      THREE.MathUtils.lerp(seg.sampleTangents[pIdx0], seg.sampleTangents[pIdx1], alpha),
      THREE.MathUtils.lerp(seg.sampleTangents[pIdx0 + 1], seg.sampleTangents[pIdx1 + 1], alpha),
      THREE.MathUtils.lerp(seg.sampleTangents[pIdx0 + 2], seg.sampleTangents[pIdx1 + 2], alpha),
    );
    if (tangent.lengthSq() < 1e-10) {
      tangent.set(0, 0, 1);
    } else {
      tangent.normalize();
    }

    const curvature = THREE.MathUtils.lerp(
      seg.sampleCurvatures[lo],
      seg.sampleCurvatures[hi],
      alpha,
    );
    const tNorm = seg.lengthM > 0 ? clampedS / seg.lengthM : 0;
    const bankAngleRad = evaluateSegmentBankAngle(
      seg.spec,
      tNorm,
      curvature,
      seg.maxCurvature,
    );
    const slopeAngleRad = Math.asin(THREE.MathUtils.clamp(tangent.y, -1, 1));

    const flatRight = new THREE.Vector3().crossVectors(tangent, WORLD_UP);
    if (flatRight.lengthSq() < 1e-8) {
      flatRight.copy(FALLBACK_RIGHT);
    } else {
      flatRight.normalize();
    }
    const baseUp = new THREE.Vector3().crossVectors(flatRight, tangent).normalize();

    let right = flatRight;
    let up = baseUp;
    if (Math.abs(bankAngleRad) > 1e-6) {
      const bankQuat = new THREE.Quaternion().setFromAxisAngle(tangent, bankAngleRad);
      up = baseUp.clone().applyQuaternion(bankQuat).normalize();
      right = new THREE.Vector3().crossVectors(tangent, up).normalize();
    }

    const left = right.clone().negate();
    const rotMat = new THREE.Matrix4().makeBasis(left, up, tangent);
    const quaternion = new THREE.Quaternion().setFromRotationMatrix(rotMat);

    return {
      segmentId,
      s: clampedS,
      t: tNorm,
      position,
      tangent,
      right,
      up,
      quaternion,
      curvature,
      slopeAngleRad,
      bankAngleRad,
      collapsed: this.isSegmentCollapsed(segmentId),
    };
  }

  /**
   * Computes the outward unit vector on the horizontal/track plane for centrifugal force
   * at `(segmentId, s)` by differentiating the unit tangent.
   */
  public sampleOutwardNormal(segmentId: string, s: number): THREE.Vector3 {
    const seg = this.segments.get(segmentId);
    if (!seg) {
      return new THREE.Vector3(1, 0, 0);
    }
    const ds = Math.min(0.8, seg.lengthM * 0.1);
    const sBack = Math.max(0, s - ds);
    const sFwd = Math.min(seg.lengthM, s + ds);
    const t0 = this.sampleSegment(segmentId, sBack).tangent;
    const t1 = this.sampleSegment(segmentId, sFwd).tangent;
    const dT = t1.sub(t0);
    dT.y = 0;
    if (dT.lengthSq() < 1e-10) {
      return this.sampleSegment(segmentId, s).right.clone();
    }
    // dT points inward toward center of turn; outward centrifugal direction is -dT
    return dT.negate().normalize();
  }

  /**
   * Advances `deltaS` metres along the graph from `(segmentId, s)`, automatically crossing
   * segment junctions and active switch branches, and reporting ramp exits, dead ends,
   * or collapsed supporting structures.
   */
  public advance(segmentId: string, s: number, deltaS: number): TrackAdvanceResult {
    let currSegId = segmentId;
    let currS = s + deltaS;
    const crossedSwitches: string[] = [];
    const maxHops = this.segments.size + 4;

    for (let hop = 0; hop < maxHops; hop += 1) {
      const seg = this.segments.get(currSegId);
      if (!seg) {
        throw new Error(`Unknown TrackSegment '${currSegId}'`);
      }

      if (this.isSegmentCollapsed(currSegId)) {
        const clamped = THREE.MathUtils.clamp(currS, 0, seg.lengthM);
        return {
          ok: false,
          reason: 'collapsed_structure',
          segmentId: currSegId,
          s: clamped,
          sample: this.sampleSegment(currSegId, clamped),
          crossedSwitches,
        };
      }

      if (currS >= 0 && currS <= seg.lengthM) {
        return {
          ok: true,
          segmentId: currSegId,
          s: currS,
          sample: this.sampleSegment(currSegId, currS),
          crossedSwitches,
        };
      }

      if (currS > seg.lengthM) {
        const overshoot = currS - seg.lengthM;
        const nextInfo = this.getNextSegmentId(currSegId);
        if (!nextInfo.nextSegmentId) {
          return {
            ok: false,
            reason: nextInfo.endReason ?? 'dead_end',
            segmentId: currSegId,
            s: seg.lengthM,
            sample: this.sampleSegment(currSegId, seg.lengthM),
            crossedSwitches,
          };
        }
        if (nextInfo.crossedSwitch) {
          crossedSwitches.push(nextInfo.crossedSwitch.id);
        }
        currSegId = nextInfo.nextSegmentId;
        currS = overshoot;
      } else {
        // currS < 0: walking backward
        const undershoot = -currS;
        const prevId = this.getPreviousSegmentId(currSegId);
        if (!prevId) {
          return {
            ok: false,
            reason: 'dead_end',
            segmentId: currSegId,
            s: 0,
            sample: this.sampleSegment(currSegId, 0),
            crossedSwitches,
          };
        }
        const prevSeg = this.segments.get(prevId)!;
        currSegId = prevId;
        currS = prevSeg.lengthM - undershoot;
      }
    }

    const fallbackSeg = this.segments.get(currSegId)!;
    const clamped = THREE.MathUtils.clamp(currS, 0, fallbackSeg.lengthM);
    return {
      ok: true,
      segmentId: currSegId,
      s: clamped,
      sample: this.sampleSegment(currSegId, clamped),
      crossedSwitches,
    };
  }

  private compileSegment(spec: TrackSegment): CompiledTrackSegment {
    const pts = spec.controlPoints.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    if (pts.length < 2) {
      const fromPos = this.nodes.get(spec.fromNodeId)!.position;
      const toPos = this.nodes.get(spec.toNodeId)!.position;
      pts.length = 0;
      pts.push(
        new THREE.Vector3(fromPos[0], fromPos[1], fromPos[2]),
        new THREE.Vector3(toPos[0], toPos[1], toPos[2]),
      );
    }

    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
    // Estimate rough arc length first to pick dense adaptive sample count
    const coarsePts = curve.getPoints(32);
    let roughLen = 0;
    for (let i = 1; i < coarsePts.length; i += 1) {
      roughLen += coarsePts[i].distanceTo(coarsePts[i - 1]);
    }
    const sampleCount = Math.max(48, Math.min(512, Math.ceil(roughLen * 3.0) + 1));

    const sampleArcLengths = new Float64Array(sampleCount);
    const samplePositions = new Float64Array(sampleCount * 3);
    const sampleTangents = new Float64Array(sampleCount * 3);
    const sampleCurvatures = new Float64Array(sampleCount);

    const tmpPos = new THREE.Vector3();
    const prevPos = new THREE.Vector3();
    let accumLen = 0;

    for (let i = 0; i < sampleCount; i += 1) {
      const u = i / (sampleCount - 1);
      curve.getPoint(u, tmpPos);
      if (i > 0) {
        accumLen += tmpPos.distanceTo(prevPos);
      }
      prevPos.copy(tmpPos);
      sampleArcLengths[i] = accumLen;
      samplePositions[i * 3] = tmpPos.x;
      samplePositions[i * 3 + 1] = tmpPos.y;
      samplePositions[i * 3 + 2] = tmpPos.z;
    }

    const tmpTan = new THREE.Vector3();
    for (let i = 0; i < sampleCount; i += 1) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(sampleCount - 1, i + 1);
      tmpTan.set(
        samplePositions[i1 * 3] - samplePositions[i0 * 3],
        samplePositions[i1 * 3 + 1] - samplePositions[i0 * 3 + 1],
        samplePositions[i1 * 3 + 2] - samplePositions[i0 * 3 + 2],
      );
      if (tmpTan.lengthSq() < 1e-12) {
        curve.getTangent(i / (sampleCount - 1), tmpTan);
      }
      tmpTan.normalize();
      sampleTangents[i * 3] = tmpTan.x;
      sampleTangents[i * 3 + 1] = tmpTan.y;
      sampleTangents[i * 3 + 2] = tmpTan.z;
    }

    const dTan = new THREE.Vector3();
    const tanVec = new THREE.Vector3();
    const flatRightVec = new THREE.Vector3();
    const avgStep = sampleCount > 1 ? accumLen / (sampleCount - 1) : 1;
    const spanSteps = Math.max(1, Math.round(2.0 / Math.max(0.05, avgStep)));
    let maxCurvature = 0;
    for (let i = 0; i < sampleCount; i += 1) {
      const i0 = Math.max(0, i - spanSteps);
      const i1 = Math.min(sampleCount - 1, i + spanSteps);
      const ds = sampleArcLengths[i1] - sampleArcLengths[i0];
      if (ds > 1e-6) {
        dTan.set(
          sampleTangents[i1 * 3] - sampleTangents[i0 * 3],
          sampleTangents[i1 * 3 + 1] - sampleTangents[i0 * 3 + 1],
          sampleTangents[i1 * 3 + 2] - sampleTangents[i0 * 3 + 2],
        );
        tanVec.set(
          sampleTangents[i * 3],
          sampleTangents[i * 3 + 1],
          sampleTangents[i * 3 + 2],
        );
        flatRightVec.crossVectors(tanVec, WORLD_UP);
        if (flatRightVec.lengthSq() > 1e-8) {
          flatRightVec.normalize();
          // Pure lateral (horizontal) curvature over bogie-scale span so vertical grades & knot wiggles never false-trigger
          sampleCurvatures[i] = Math.abs(dTan.dot(flatRightVec)) / ds;
          if (sampleCurvatures[i] > maxCurvature) {
            maxCurvature = sampleCurvatures[i];
          }
        } else {
          sampleCurvatures[i] = 0;
        }
      } else {
        sampleCurvatures[i] = 0;
      }
    }

    return {
      spec,
      curve,
      lengthM: accumLen,
      maxCurvature,
      sampleArcLengths,
      samplePositions,
      sampleTangents,
      sampleCurvatures,
      sampleCount,
    };
  }
}
