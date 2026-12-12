import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DIORAMA_BOUNDS } from '../src/core/types';
import {
  createSprint2TestTrackDefinition,
  getSprint2TargetPropPlacements,
} from '../src/tracks/Sprint2TestTrack';
import { buildTrackMeshes } from '../src/tracks/TrackMeshBuilder';
import { TrackSplineGraph } from '../src/tracks/TrackSplineGraph';

function buildBranchingSwitchGraph(): TrackSplineGraph {
  return new TrackSplineGraph({
    nodes: [
      { id: 'n0', position: [0, 0.76, 0] },
      { id: 'n1', position: [30, 0.76, 0] },
      { id: 'n2', position: [70, 0.76, 0] },
      { id: 'n3', position: [60, 4.76, 22] },
    ],
    segments: [
      {
        id: 'seg_in',
        fromNodeId: 'n0',
        toNodeId: 'n1',
        controlPoints: [
          [0, 0.76, 0],
          [15, 0.76, 0],
          [30, 0.76, 0],
        ],
      },
      {
        id: 'seg_main',
        fromNodeId: 'n1',
        toNodeId: 'n2',
        supportingStructureId: 'bridge_span_0',
        bankAngleRad: 0.12,
        controlPoints: [
          [30, 0.76, 0],
          [50, 0.76, 0],
          [70, 0.76, 0],
        ],
      },
      {
        id: 'seg_ramp',
        fromNodeId: 'n1',
        toNodeId: 'n3',
        isRampExit: true,
        controlPoints: [
          [30, 0.76, 0],
          [42, 1.5, 6],
          [52, 3.0, 14],
          [60, 4.76, 22],
        ],
      },
    ],
    switches: [
      {
        id: 'sw_0',
        nodeId: 'n1',
        incomingSegmentId: 'seg_in',
        branchSegmentIds: ['seg_main', 'seg_ramp'],
        activeBranchIndex: 0,
      },
    ],
  });
}

describe('TrackSplineGraph & TrackMeshBuilder', () => {
  it('maintains continuous arc-length parameterization, orthogonal frames, slope, and banking', () => {
    const graph = buildBranchingSwitchGraph();
    const rampSeg = graph.getSegment('seg_ramp')!;
    expect(rampSeg.lengthM).toBeGreaterThan(34);

    let prevPos = graph.sampleSegment('seg_ramp', 0).position;
    let totalStepDist = 0;
    const steps = 40;
    for (let i = 1; i <= steps; i += 1) {
      const s = (i / steps) * rampSeg.lengthM;
      const sample = graph.sampleSegment('seg_ramp', s);
      expect(sample.tangent.length()).toBeCloseTo(1, 4);
      expect(sample.right.length()).toBeCloseTo(1, 4);
      expect(sample.up.length()).toBeCloseTo(1, 4);
      expect(Math.abs(sample.tangent.dot(sample.up))).toBeLessThan(1e-4);
      expect(Math.abs(sample.tangent.dot(sample.right))).toBeLessThan(1e-4);
      expect(sample.slopeAngleRad).toBeGreaterThan(0.04);

      const d = sample.position.distanceTo(prevPos);
      expect(d).toBeGreaterThan(0.5);
      expect(d).toBeLessThan(1.5);
      totalStepDist += d;
      prevPos = sample.position;
    }
    expect(totalStepDist).toBeCloseTo(rampSeg.lengthM, 0);

    // Check smooth banking along seg_main (0 at ends, full bankAngleRad at midpoint)
    const mainSeg = graph.getSegment('seg_main')!;
    expect(graph.sampleSegment('seg_main', 0).bankAngleRad).toBeCloseTo(0, 5);
    expect(graph.sampleSegment('seg_main', mainSeg.lengthM * 0.5).bankAngleRad).toBeCloseTo(0.12, 4);
    expect(graph.sampleSegment('seg_main', mainSeg.lengthM).bankAngleRad).toBeCloseTo(0, 5);
  });

  it('routes trains across TrackSwitches (branch 0 vs 1), collapsed structures, ramp exits, and dead ends', () => {
    const graph = buildBranchingSwitchGraph();
    const inSeg = graph.getSegment('seg_in')!;

    // Branch 0 -> seg_main
    const advMain = graph.advance('seg_in', inSeg.lengthM - 5, 12);
    expect(advMain.ok).toBe(true);
    expect(advMain.segmentId).toBe('seg_main');
    expect(advMain.s).toBeCloseTo(7, 4);
    expect(advMain.crossedSwitches).toEqual(['sw_0']);

    // Reaching dead end of seg_main -> dead_end
    const mainSeg = graph.getSegment('seg_main')!;
    const advDead = graph.advance('seg_main', mainSeg.lengthM - 2, 10);
    expect(advDead.ok).toBe(false);
    if (!advDead.ok) {
      expect(advDead.reason).toBe('dead_end');
    }

    // Collapsing bridge_span_0 invalidates seg_main immediately
    graph.markStructureCollapsed('bridge_span_0');
    expect(graph.isSegmentCollapsed('seg_main')).toBe(true);
    const advCollapsed = graph.advance('seg_in', inSeg.lengthM - 5, 12);
    expect(advCollapsed.ok).toBe(false);
    if (!advCollapsed.ok) {
      expect(advCollapsed.reason).toBe('collapsed_structure');
    }
    graph.restoreStructure('bridge_span_0');
    expect(graph.isSegmentCollapsed('seg_main')).toBe(false);

    // Toggle switch to Branch 1 -> seg_ramp -> ramp_exit
    expect(graph.toggleSwitch('sw_0')).toBe(1);
    const advRamp = graph.advance('seg_in', inSeg.lengthM - 5, 12);
    expect(advRamp.ok).toBe(true);
    expect(advRamp.segmentId).toBe('seg_ramp');

    const rampSeg = graph.getSegment('seg_ramp')!;
    const advRampExit = graph.advance('seg_ramp', rampSeg.lengthM - 3, 10);
    expect(advRampExit.ok).toBe(false);
    if (!advRampExit.ok) {
      expect(advRampExit.reason).toBe('ramp_exit');
      expect(advRampExit.sample.tangent.y).toBeGreaterThan(0.08);
    }
  });

  it('builds gleaming metalness=1.0 rails, instanced sleepers, ballast, animated switches, and buffer stops', () => {
    const graph = new TrackSplineGraph(createSprint2TestTrackDefinition());
    const bundle = buildTrackMeshes(graph);

    const railMat = bundle.railsMesh.material as THREE.MeshStandardMaterial;
    expect(railMat.metalness).toBe(1.0);
    expect(bundle.railsMesh.geometry.getAttribute('position').count).toBeGreaterThan(500);
    expect(bundle.sleepersMesh.count).toBeGreaterThan(200);
    expect(bundle.tiePlatesMesh.count).toBe(bundle.sleepersMesh.count * 2);
    expect(bundle.ballastMesh).not.toBeNull();
    expect(bundle.switchVisuals.length).toBe(2);
    expect(bundle.bufferStops.length).toBeGreaterThanOrEqual(1);

    // Verify 1.435 m standard gauge spacing on straight north segment
    const nSample = graph.sampleSegment('seg_north_main', 10);
    expect(DIORAMA_BOUNDS.standardTrackGaugeM).toBe(1.435);
    expect(nSample.position.y).toBeCloseTo(0.76, 4);

    // Toggle switch and verify animated blade rotation & lantern color shift
    const swVis = bundle.switchVisuals.find((s) => s.switchId === 'sw_crossover')!;
    const initialBladeYaw = swVis.bladePivot.rotation.y;
    expect(swVis.lanternMat.color.getHex()).toBe(0x22ee66);

    graph.toggleSwitch('sw_crossover');
    bundle.syncWithGraph(0.5, true);
    expect(swVis.bladePivot.rotation.y).not.toBeCloseTo(initialBladeYaw, 3);
    expect(swVis.lanternMat.color.getHex()).toBe(0xff5522);

    const sleepersDisposeSpy = vi.spyOn(bundle.sleepersMesh, 'dispose');
    const tiePlatesDisposeSpy = vi.spyOn(bundle.tiePlatesMesh, 'dispose');
    bundle.dispose();
    expect(sleepersDisposeSpy).toHaveBeenCalledTimes(1);
    expect(tiePlatesDisposeSpy).toHaveBeenCalledTimes(1);
  });

  it('maintains smooth curvature bounds and < 0.005 m node junction gaps across Sprint2TestTrack and guards late texture callbacks after dispose', () => {
    const def = createSprint2TestTrackDefinition();
    const graph = new TrackSplineGraph(def);

    // Every connected segment endpoint at every node must match node position within < 0.005 m
    for (const segSpec of def.segments) {
      const fromNode = graph.getNode(segSpec.fromNodeId)!;
      const toNode = graph.getNode(segSpec.toNodeId)!;
      const compiled = graph.getSegment(segSpec.id)!;
      const startSample = graph.sampleSegment(segSpec.id, 0);
      const endSample = graph.sampleSegment(segSpec.id, compiled.lengthM);
      const startGap = startSample.position.distanceTo(new THREE.Vector3(...fromNode.position));
      const endGap = endSample.position.distanceTo(new THREE.Vector3(...toNode.position));
      expect(startGap, `${segSpec.id} start posGap`).toBeLessThan(0.005);
      expect(endGap, `${segSpec.id} end posGap`).toBeLessThan(0.005);
    }

    for (const node of def.nodes) {
      const nodePos = new THREE.Vector3(...node.position);
      const connectedEndpoints: THREE.Vector3[] = [];
      for (const inId of graph.getIncomingSegmentsToNode(node.id)) {
        const inSeg = graph.getSegment(inId)!;
        connectedEndpoints.push(graph.sampleSegment(inId, inSeg.lengthM).position);
      }
      for (const outId of graph.getOutgoingSegmentsFromNode(node.id)) {
        connectedEndpoints.push(graph.sampleSegment(outId, 0).position);
      }
      for (const ep of connectedEndpoints) {
        expect(ep.distanceTo(nodePos), `node ${node.id} endpoint gap`).toBeLessThan(0.005);
      }
      for (let i = 0; i < connectedEndpoints.length; i += 1) {
        for (let j = i + 1; j < connectedEndpoints.length; j += 1) {
          expect(
            connectedEndpoints[i].distanceTo(connectedEndpoints[j]),
            `node ${node.id} pairwise posGap`,
          ).toBeLessThan(0.005);
        }
      }
    }

    const maxCurvature = (segId: string): number => {
      const seg = graph.getSegment(segId)!;
      let peak = 0;
      for (let i = 0; i <= 100; i += 1) {
        const k = graph.sampleSegment(segId, (i / 100) * seg.lengthM).curvature;
        if (k > peak) peak = k;
      }
      return peak;
    };

    expect(maxCurvature('seg_east_bridge_curve')).toBeLessThan(0.024);
    expect(maxCurvature('seg_west_curve')).toBeLessThan(0.024);
    expect(maxCurvature('seg_crossover_ramp')).toBeLessThan(0.004);
    expect(maxCurvature('seg_dead_end_siding')).toBeLessThan(0.012);

    // Verify ramp landing-zone props turn north (-Z) with >= 11.6 m clearance from oval & siding >= 6.8 m
    const placements = getSprint2TargetPropPlacements(graph);
    expect(placements).toHaveLength(8);
    const rampTip = graph.getNode('n_ramp_tip')!;
    expect(rampTip.position[2]).toBeLessThan(-48);
    const deadEnd = graph.getNode('n_dead_end')!;
    const swSiding = graph.getNode('n_sw_siding')!;
    expect(deadEnd.position[2] - swSiding.position[2]).toBeGreaterThanOrEqual(6.8);

    const ovalSegmentIds = [
      'seg_north_entry',
      'seg_north_main',
      'seg_east_bridge_curve',
      'seg_south_east',
      'seg_south_west',
      'seg_west_curve',
    ];
    for (const p of placements.slice(0, 7)) {
      let minOvalDist = Infinity;
      for (const segId of ovalSegmentIds) {
        const seg = graph.getSegment(segId)!;
        for (let i = 0; i <= 100; i += 1) {
          const sp = graph.sampleSegment(segId, (i / 100) * seg.lengthM).position;
          const d = Math.hypot(p.x - sp.x, p.z - sp.z);
          if (d < minOvalDist) minOvalDist = d;
        }
      }
      expect(minOvalDist, `${p.id} (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`).toBeGreaterThanOrEqual(
        11.6,
      );
    }

    const pendingCallbacks: Array<(tex: THREE.Texture) => void> = [];
    const loadSpy = vi
      .spyOn(THREE.TextureLoader.prototype, 'load')
      .mockImplementation((_url, onLoad) => {
        if (onLoad) {
          pendingCallbacks.push(onLoad as (tex: THREE.Texture) => void);
        }
        return new THREE.Texture();
      });
    vi.stubGlobal('window', {});

    try {
      const bundle = buildTrackMeshes(graph, { textureBaseUrl: './assets/textures/' });
      expect(pendingCallbacks.length).toBeGreaterThan(0);
      bundle.dispose();

      const lateTex = new THREE.Texture();
      const texDisposeSpy = vi.spyOn(lateTex, 'dispose');
      for (const cb of pendingCallbacks) {
        cb(lateTex);
      }
      expect(texDisposeSpy).toHaveBeenCalledTimes(pendingCallbacks.length);
      expect((bundle.railsMesh.material as THREE.MeshStandardMaterial).map).toBeNull();
    } finally {
      loadSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
