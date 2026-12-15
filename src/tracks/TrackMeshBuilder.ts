import * as THREE from 'three';
import { DIORAMA_BOUNDS } from '../core/types';
import type { CompiledTrackSegment, TrackSample, TrackSplineGraph } from './TrackSplineGraph';

export interface TrackMeshOptions {
  sleeperSpacingM?: number;
  gaugeM?: number;
  includeBallast?: boolean;
  includeSwitches?: boolean;
  includeBufferStops?: boolean;
  /** Optional base URL (e.g. './assets/textures/') to progressively attach lossless WebP PBR maps. */
  textureBaseUrl?: string;
}

export interface BufferStopPlacement {
  segmentId: string;
  end: 'start' | 'end';
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  halfExtents: [number, number, number];
}

export interface SwitchVisualState {
  switchId: string;
  root: THREE.Group;
  bladePivot: THREE.Group;
  lanternHead: THREE.Mesh;
  lanternMat: THREE.MeshStandardMaterial;
  currentBlend: number; // 0 = branch 0, 1 = branch 1
  branch0AngleRad: number;
  branch1AngleRad: number;
}

export interface TrackMeshBundle {
  root: THREE.Group;
  railsMesh: THREE.Mesh;
  ballastMesh: THREE.Mesh | null;
  sleepersMesh: THREE.InstancedMesh;
  tiePlatesMesh: THREE.InstancedMesh;
  switchVisuals: SwitchVisualState[];
  bufferStops: BufferStopPlacement[];
  syncWithGraph: (dt: number, immediate?: boolean) => void;
  dispose: () => void;
}

interface SweptProfilePoint {
  x: number;
  y: number;
  u: number;
}

// 12-point standard Vignoles I-rail cross section (top of railhead at y = 0.0, foot at y = -0.172)
const I_RAIL_PROFILE: readonly SweptProfilePoint[] = [
  { x: -0.075, y: -0.172, u: 0.0 },
  { x: 0.075, y: -0.172, u: 0.14 },
  { x: 0.075, y: -0.15, u: 0.17 },
  { x: 0.018, y: -0.137, u: 0.24 },
  { x: 0.018, y: -0.047, u: 0.36 },
  { x: 0.038, y: -0.037, u: 0.41 },
  { x: 0.038, y: 0.0, u: 0.48 },
  { x: -0.038, y: 0.0, u: 0.58 },
  { x: -0.038, y: -0.037, u: 0.65 },
  { x: -0.018, y: -0.047, u: 0.7 },
  { x: -0.018, y: -0.137, u: 0.82 },
  { x: -0.075, y: -0.15, u: 0.89 },
];

// Trapezoidal gravel ballast roadbed profile (base at y = -0.76, crown under sleepers at y = -0.34)
const BALLAST_PROFILE: readonly SweptProfilePoint[] = [
  { x: -2.6, y: -0.76, u: 0.0 },
  { x: -1.75, y: -0.34, u: 0.25 },
  { x: 1.75, y: -0.34, u: 0.75 },
  { x: 2.6, y: -0.76, u: 1.0 },
];

function createBevelledBoxGeometry(
  width: number,
  height: number,
  depth: number,
  bevel = 0.02,
): THREE.BufferGeometry {
  const b = Math.min(bevel, Math.min(width, height, depth) * 0.24);
  const hw = Math.max(0.005, width * 0.5 - b);
  const hh = Math.max(0.005, height * 0.5 - b);
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, depth - 2 * b),
    bevelEnabled: true,
    bevelSegments: 1,
    steps: 1,
    bevelSize: b,
    bevelThickness: b,
  });
  geo.center();
  geo.computeVertexNormals();
  return geo;
}

/**
 * Samples frames along a compiled track segment with adaptive density around curves.
 */
function sampleSegmentFrames(graph: TrackSplineGraph, seg: CompiledTrackSegment): TrackSample[] {
  const stepCount = Math.max(12, Math.min(180, Math.ceil(seg.lengthM / 1.1)));
  const frames: TrackSample[] = [];
  for (let i = 0; i <= stepCount; i += 1) {
    const s = (i / stepCount) * seg.lengthM;
    frames.push(graph.sampleSegment(seg.spec.id, s));
  }
  return frames;
}

/**
 * Appends a swept closed cross-section along `frames` into a merged vertex buffer,
 * duplicating ring edges cleanly for crisp hard-surface faceted/smooth shading.
 */
function appendSweptStrip(
  positions: number[],
  uvs: number[],
  indices: number[],
  frames: readonly TrackSample[],
  profile: readonly SweptProfilePoint[],
  offsetX: number,
  uvScaleV = 0.25,
): void {
  if (frames.length < 2 || profile.length < 3) {
    return;
  }

  const pCount = profile.length;
  const fCount = frames.length;
  const ptWorld = new THREE.Vector3();

  // Build separate faces per profile edge so side facets have crisp hard-surface normals
  for (let e = 0; e < pCount; e += 1) {
    const pA = profile[e];
    const pB = profile[(e + 1) % pCount];
    const baseVertex = positions.length / 3;

    for (let fi = 0; fi < fCount; fi += 1) {
      const f = frames[fi];
      const vCoord = f.s * uvScaleV;

      ptWorld
        .copy(f.position)
        .addScaledVector(f.right, offsetX + pA.x)
        .addScaledVector(f.up, pA.y);
      positions.push(ptWorld.x, ptWorld.y, ptWorld.z);
      uvs.push(pA.u, vCoord);

      ptWorld
        .copy(f.position)
        .addScaledVector(f.right, offsetX + pB.x)
        .addScaledVector(f.up, pB.y);
      positions.push(ptWorld.x, ptWorld.y, ptWorld.z);
      uvs.push(pB.u, vCoord);
    }

    for (let fi = 0; fi < fCount - 1; fi += 1) {
      const i0 = baseVertex + fi * 2;
      const i1 = i0 + 1;
      const i2 = i0 + 2;
      const i3 = i0 + 3;
      indices.push(i0, i2, i1);
      indices.push(i1, i2, i3);
    }
  }
}

function buildBufferGeometryFromBuffers(
  positions: number[],
  uvs: number[],
  indices: number[],
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createBufferStopGroup(
  beamMat: THREE.Material,
  steelMat: THREE.Material,
  geometriesToTrack: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'BufferStop';

  const postGeo = createBevelledBoxGeometry(0.18, 1.25, 0.18, 0.015);
  const strutGeo = createBevelledBoxGeometry(0.14, 1.45, 0.14, 0.012);
  const beamGeo = createBevelledBoxGeometry(2.5, 0.38, 0.28, 0.025);
  geometriesToTrack.push(postGeo, strutGeo, beamGeo);

  for (const x of [-0.7175, 0.7175]) {
    const frontPost = new THREE.Mesh(postGeo, steelMat);
    frontPost.position.set(x, 0.56, 0);
    frontPost.rotation.x = 0.25;
    frontPost.castShadow = true;
    frontPost.receiveShadow = true;
    group.add(frontPost);

    const rearStrut = new THREE.Mesh(strutGeo, steelMat);
    rearStrut.position.set(x, 0.54, 0.55);
    rearStrut.rotation.x = -0.52;
    rearStrut.castShadow = true;
    rearStrut.receiveShadow = true;
    group.add(rearStrut);
  }

  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.set(0, 1.02, -0.14);
  beam.castShadow = true;
  beam.receiveShadow = true;
  group.add(beam);

  return group;
}

/**
 * Computes static buffer-stop placements for dead-end track terminals,
 * skipping ramp exits and any ends explicitly marked open via `TrackSegment.openEnds`.
 */
export function computeTrackBufferStops(graph: TrackSplineGraph): BufferStopPlacement[] {
  const bufferStops: BufferStopPlacement[] = [];
  for (const seg of graph.getAllSegments()) {
    const openEnds = seg.spec.openEnds;
    if (
      !seg.spec.isRampExit &&
      openEnds !== 'end' &&
      openEnds !== 'both' &&
      graph.getOutgoingSegmentsFromNode(seg.spec.toNodeId).length === 0
    ) {
      const endSample = graph.sampleSegment(seg.spec.id, seg.lengthM);
      bufferStops.push({
        segmentId: seg.spec.id,
        end: 'end',
        position: endSample.position.clone(),
        quaternion: endSample.quaternion.clone(),
        halfExtents: [1.3, 0.7, 0.55],
      });
    }

    if (
      openEnds !== 'start' &&
      openEnds !== 'both' &&
      graph.getIncomingSegmentsToNode(seg.spec.fromNodeId).length === 0
    ) {
      const startSample = graph.sampleSegment(seg.spec.id, 0);
      const flippedQuat = startSample.quaternion
        .clone()
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
      bufferStops.push({
        segmentId: seg.spec.id,
        end: 'start',
        position: startSample.position.clone(),
        quaternion: flippedQuat,
        halfExtents: [1.3, 0.7, 0.55],
      });
    }
  }
  return bufferStops;
}

/**
 * Generates realistic 3D spline track geometry for a TrackSplineGraph:
 * - Metalness 1.0 gleaming steel I-rails at 1.435 m standard gauge
 * - Instanced timber sleepers & steel tie plates
 * - Swept gravel ballast roadbed on ground segments
 * - Animated diverging switch blades + green/red switch lanterns
 * - Steel/timber buffer stops on dead-end stubs
 */
export function buildTrackMeshes(
  graph: TrackSplineGraph,
  options: TrackMeshOptions = {},
): TrackMeshBundle {
  const gaugeM = options.gaugeM ?? DIORAMA_BOUNDS.standardTrackGaugeM;
  const halfGauge = gaugeM * 0.5;
  const sleeperSpacingM = options.sleeperSpacingM ?? 0.6;
  const includeBallast = options.includeBallast ?? true;
  const includeSwitches = options.includeSwitches ?? true;
  const includeBufferStops = options.includeBufferStops ?? true;

  const root = new THREE.Group();
  root.name = 'TrackNetwork';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  let disposed = false;

  const steelRailMat = new THREE.MeshStandardMaterial({
    color: 0xc8ced8,
    metalness: 1.0,
    roughness: 0.24,
  });
  const sleeperMat = new THREE.MeshStandardMaterial({
    color: 0x4b3828,
    metalness: 0.0,
    roughness: 0.84,
  });
  const tiePlateMat = new THREE.MeshStandardMaterial({
    color: 0x616770,
    metalness: 1.0,
    roughness: 0.48,
  });
  const ballastMat = new THREE.MeshStandardMaterial({
    color: 0x6f6c67,
    metalness: 0.0,
    roughness: 0.92,
  });
  const bufferBeamMat = new THREE.MeshStandardMaterial({
    color: 0xd1362a,
    metalness: 0.15,
    roughness: 0.45,
  });
  const switchStandMat = new THREE.MeshStandardMaterial({
    color: 0x30363f,
    metalness: 0.8,
    roughness: 0.42,
  });
  materials.push(
    steelRailMat,
    sleeperMat,
    tiePlateMat,
    ballastMat,
    bufferBeamMat,
    switchStandMat,
  );

  // 1. Swept rails & ballast
  const railPos: number[] = [];
  const railUv: number[] = [];
  const railIdx: number[] = [];

  const ballastPos: number[] = [];
  const ballastUv: number[] = [];
  const ballastIdx: number[] = [];

  const sleeperSamples: TrackSample[] = [];
  const segments = graph.getAllSegments();

  for (const seg of segments) {
    const frames = sampleSegmentFrames(graph, seg);
    appendSweptStrip(railPos, railUv, railIdx, frames, I_RAIL_PROFILE, -halfGauge, 0.35);
    appendSweptStrip(railPos, railUv, railIdx, frames, I_RAIL_PROFILE, halfGauge, 0.35);

    if (includeBallast && !seg.spec.supportingStructureId) {
      appendSweptStrip(ballastPos, ballastUv, ballastIdx, frames, BALLAST_PROFILE, 0, 0.22);
    }

    const count = Math.max(1, Math.floor(seg.lengthM / sleeperSpacingM));
    for (let i = 0; i < count; i += 1) {
      const s = ((i + 0.5) / count) * seg.lengthM;
      sleeperSamples.push(graph.sampleSegment(seg.spec.id, s));
    }
  }

  const railsGeo = buildBufferGeometryFromBuffers(railPos, railUv, railIdx);
  geometries.push(railsGeo);
  const railsMesh = new THREE.Mesh(railsGeo, steelRailMat);
  railsMesh.name = 'SteelRails';
  railsMesh.castShadow = true;
  railsMesh.receiveShadow = true;
  root.add(railsMesh);

  let ballastMesh: THREE.Mesh | null = null;
  if (includeBallast && ballastPos.length > 0) {
    const ballastGeo = buildBufferGeometryFromBuffers(ballastPos, ballastUv, ballastIdx);
    geometries.push(ballastGeo);
    ballastMesh = new THREE.Mesh(ballastGeo, ballastMat);
    ballastMesh.name = 'GravelBallast';
    ballastMesh.castShadow = true;
    ballastMesh.receiveShadow = true;
    root.add(ballastMesh);
  }

  // 2. Instanced sleepers & steel tie plates
  const sleeperGeo = createBevelledBoxGeometry(2.6, 0.17, 0.26, 0.018);
  const tiePlateGeo = createBevelledBoxGeometry(0.34, 0.03, 0.22, 0.006);
  geometries.push(sleeperGeo, tiePlateGeo);

  const sleeperCount = Math.max(1, sleeperSamples.length);
  const sleepersMesh = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperCount);
  sleepersMesh.name = 'TimberSleepers';
  sleepersMesh.castShadow = true;
  sleepersMesh.receiveShadow = true;

  const tiePlatesMesh = new THREE.InstancedMesh(tiePlateGeo, tiePlateMat, sleeperCount * 2);
  tiePlatesMesh.name = 'SteelTiePlates';
  tiePlatesMesh.castShadow = true;
  tiePlatesMesh.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const platePos = new THREE.Vector3();
  sleeperSamples.forEach((sample, idx) => {
    dummy.quaternion.copy(sample.quaternion);
    dummy.position.copy(sample.position).addScaledVector(sample.up, -0.257);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    sleepersMesh.setMatrixAt(idx, dummy.matrix);

    for (let side = 0; side < 2; side += 1) {
      const sign = side === 0 ? -1 : 1;
      platePos
        .copy(sample.position)
        .addScaledVector(sample.right, sign * halfGauge)
        .addScaledVector(sample.up, -0.175);
      dummy.position.copy(platePos);
      dummy.updateMatrix();
      tiePlatesMesh.setMatrixAt(idx * 2 + side, dummy.matrix);
    }
  });
  sleepersMesh.instanceMatrix.needsUpdate = true;
  tiePlatesMesh.instanceMatrix.needsUpdate = true;
  root.add(sleepersMesh, tiePlatesMesh);

  // 3. Animated diverging switch blades + switch lanterns
  const switchVisuals: SwitchVisualState[] = [];
  if (includeSwitches) {
    const bladeGeo = createBevelledBoxGeometry(0.06, 0.14, 3.6, 0.008);
    const mastGeo = createBevelledBoxGeometry(0.18, 1.35, 0.18, 0.015);
    const lanternGeo = createBevelledBoxGeometry(0.42, 0.42, 0.42, 0.03);
    geometries.push(bladeGeo, mastGeo, lanternGeo);

    for (const sw of graph.getSwitches()) {
      const inSeg = graph.getSegment(sw.incomingSegmentId);
      if (!inSeg) {
        continue;
      }
      const junctionSample = graph.sampleSegment(sw.incomingSegmentId, inSeg.lengthM);
      const b0Sample = graph.sampleSegment(
        sw.branchSegmentIds[0],
        Math.min(10.0, graph.getSegment(sw.branchSegmentIds[0])!.lengthM * 0.5),
      );
      const b1Sample = graph.sampleSegment(
        sw.branchSegmentIds[1],
        Math.min(10.0, graph.getSegment(sw.branchSegmentIds[1])!.lengthM * 0.5),
      );

      const angle0 = Math.atan2(
        b0Sample.tangent.dot(junctionSample.right),
        b0Sample.tangent.dot(junctionSample.tangent),
      );
      const angle1 = Math.atan2(
        b1Sample.tangent.dot(junctionSample.right),
        b1Sample.tangent.dot(junctionSample.tangent),
      );

      const swRoot = new THREE.Group();
      swRoot.name = `Switch_${sw.id}`;
      swRoot.position.copy(junctionSample.position);
      swRoot.quaternion.copy(junctionSample.quaternion);

      const bladePivot = new THREE.Group();
      bladePivot.name = `SwitchBlades_${sw.id}`;

      const leftBlade = new THREE.Mesh(bladeGeo, steelRailMat);
      leftBlade.position.set(-halfGauge + 0.06, -0.075, 1.8);
      leftBlade.castShadow = true;

      const rightBlade = new THREE.Mesh(bladeGeo, steelRailMat);
      rightBlade.position.set(halfGauge - 0.06, -0.075, 1.8);
      rightBlade.castShadow = true;

      bladePivot.add(leftBlade, rightBlade);
      swRoot.add(bladePivot);

      // Trackside switch stand + green/red signal lantern
      const standGroup = new THREE.Group();
      standGroup.position.set(-2.35, -0.26, 0.5);
      const mast = new THREE.Mesh(mastGeo, switchStandMat);
      mast.position.y = 0.68;
      mast.castShadow = true;

      const lanternMat = new THREE.MeshStandardMaterial({
        color: sw.activeBranchIndex === 0 ? 0x22ee66 : 0xff5522,
        emissive: sw.activeBranchIndex === 0 ? 0x1ee65a : 0xff4411,
        emissiveIntensity: 2.3,
        roughness: 0.25,
        metalness: 0.1,
      });
      materials.push(lanternMat);

      const lanternHead = new THREE.Mesh(lanternGeo, lanternMat);
      lanternHead.position.y = 1.48;
      lanternHead.castShadow = true;

      standGroup.add(mast, lanternHead);
      swRoot.add(standGroup);
      root.add(swRoot);

      switchVisuals.push({
        switchId: sw.id,
        root: swRoot,
        bladePivot,
        lanternHead,
        lanternMat,
        currentBlend: sw.activeBranchIndex,
        branch0AngleRad: -angle0 * 0.65,
        branch1AngleRad: -angle1 * 0.65,
      });
    }
  }

  // 4. Buffer stops at dead-end track terminals
  const bufferStops: BufferStopPlacement[] = includeBufferStops
    ? computeTrackBufferStops(graph)
    : [];
  for (const stop of bufferStops) {
    const stopGroup = createBufferStopGroup(bufferBeamMat, steelRailMat, geometries);
    stopGroup.position.copy(stop.position);
    stopGroup.quaternion.copy(stop.quaternion);
    root.add(stopGroup);
  }

  // Optional non-blocking lossless WebP PBR texture enrichment in browser
  if (options.textureBaseUrl && typeof window !== 'undefined') {
    const texBase = options.textureBaseUrl.endsWith('/')
      ? options.textureBaseUrl
      : `${options.textureBaseUrl}/`;
    const texLoader = new THREE.TextureLoader();

    const applySet = (
      stem: string,
      mat: THREE.MeshStandardMaterial,
      repeatX: number,
      repeatY: number,
    ): void => {
      const configure = (tex: THREE.Texture, isColor: boolean): THREE.Texture => {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(repeatX, repeatY);
        tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.anisotropy = 8;
        textures.push(tex);
        return tex;
      };

      texLoader.load(`${texBase}${stem}_albedo.webp`, (t) => {
        if (disposed) {
          t.dispose();
          return;
        }
        mat.map = configure(t, true);
        mat.needsUpdate = true;
      });
      texLoader.load(`${texBase}${stem}_normal.webp`, (t) => {
        if (disposed) {
          t.dispose();
          return;
        }
        mat.normalMap = configure(t, false);
        mat.needsUpdate = true;
      });
      texLoader.load(`${texBase}${stem}_orm.webp`, (t) => {
        if (disposed) {
          t.dispose();
          return;
        }
        const orm = configure(t, false);
        mat.aoMap = orm;
        mat.roughnessMap = orm;
        mat.metalnessMap = orm;
        mat.needsUpdate = true;
      });
    };

    applySet('steel_brushed', steelRailMat, 1, 1);
    applySet('timber_sleeper', sleeperMat, 1, 1);
    applySet('gravel_ballast', ballastMat, 1, 1);
  }

  const syncWithGraph = (dt: number, immediate = false): void => {
    const blendRate = immediate ? 1 : 1 - Math.exp(-12 * Math.max(0, dt));
    for (const vis of switchVisuals) {
      const sw = graph.getSwitch(vis.switchId);
      if (!sw) {
        continue;
      }
      const targetBlend = sw.activeBranchIndex;
      vis.currentBlend = THREE.MathUtils.lerp(vis.currentBlend, targetBlend, blendRate);
      vis.bladePivot.rotation.y = THREE.MathUtils.lerp(
        vis.branch0AngleRad,
        vis.branch1AngleRad,
        vis.currentBlend,
      );
      vis.lanternHead.rotation.y = vis.currentBlend * Math.PI * 0.5;

      const isMain = sw.activeBranchIndex === 0;
      vis.lanternMat.color.setHex(isMain ? 0x22ee66 : 0xff5522);
      vis.lanternMat.emissive.setHex(isMain ? 0x1ee65a : 0xff4411);
      vis.lanternMat.emissiveIntensity = isMain ? 2.3 : 2.6;
    }
  };

  syncWithGraph(0, true);

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    sleepersMesh.dispose();
    tiePlatesMesh.dispose();
    for (const geo of geometries) {
      geo.dispose();
    }
    for (const mat of materials) {
      mat.dispose();
    }
    for (const tex of textures) {
      tex.dispose();
    }
    geometries.length = 0;
    materials.length = 0;
    textures.length = 0;
  };

  return {
    root,
    railsMesh,
    ballastMesh,
    sleepersMesh,
    tiePlatesMesh,
    switchVisuals,
    bufferStops,
    syncWithGraph,
    dispose,
  };
}
