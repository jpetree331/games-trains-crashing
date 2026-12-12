import type { TrackGraphDefinition } from './TrackSplineGraph';

export const RAIL_TOP_Y = 0.76;

/**
 * Creates the Sprint 2 playable test oval + facing-point crossover jump ramp +
 * dead-end siding + collapsible East bridge span on the 220m x 160m tabletop plinth.
 */
export function createSprint2TestTrackDefinition(): TrackGraphDefinition {
  const y = RAIL_TOP_Y;

  return {
    nodes: [
      { id: 'n_nw', position: [-36, y, -42] },
      { id: 'n_sw_cross', position: [-14, y, -42] },
      { id: 'n_ne', position: [36, y, -42] },
      { id: 'n_se', position: [36, y, 42] },
      { id: 'n_sw_siding', position: [14, y, 42] },
      { id: 'n_sw', position: [-36, y, 42] },
      { id: 'n_ramp_tip', position: [22, 6.8, 10] },
      { id: 'n_dead_end', position: [-22, y, 60] },
    ],
    segments: [
      {
        id: 'seg_north_entry',
        fromNodeId: 'n_nw',
        toNodeId: 'n_sw_cross',
        controlPoints: [
          [-36, y, -42],
          [-25, y, -42],
          [-14, y, -42],
        ],
      },
      {
        id: 'seg_north_main',
        fromNodeId: 'n_sw_cross',
        toNodeId: 'n_ne',
        controlPoints: [
          [-14, y, -42],
          [11, y, -42],
          [36, y, -42],
        ],
      },
      {
        id: 'seg_east_bridge_curve',
        fromNodeId: 'n_ne',
        toNodeId: 'n_se',
        bankAngleRad: 0.24,
        supportingStructureId: 'test_bridge_span',
        controlPoints: Array.from({ length: 17 }, (_, i) => {
          const theta = (i / 16) * Math.PI;
          return [36 + Math.sin(theta) * 42, y, -Math.cos(theta) * 42] as [number, number, number];
        }),
      },
      {
        id: 'seg_south_east',
        fromNodeId: 'n_se',
        toNodeId: 'n_sw_siding',
        controlPoints: [
          [36, y, 42],
          [25, y, 42],
          [14, y, 42],
        ],
      },
      {
        id: 'seg_south_west',
        fromNodeId: 'n_sw_siding',
        toNodeId: 'n_sw',
        controlPoints: [
          [14, y, 42],
          [-11, y, 42],
          [-36, y, 42],
        ],
      },
      {
        id: 'seg_west_curve',
        fromNodeId: 'n_sw',
        toNodeId: 'n_nw',
        bankAngleRad: 0.24,
        controlPoints: Array.from({ length: 17 }, (_, i) => {
          const theta = (i / 16) * Math.PI;
          return [-36 - Math.sin(theta) * 42, y, Math.cos(theta) * 42] as [number, number, number];
        }),
      },
      {
        id: 'seg_crossover_ramp',
        fromNodeId: 'n_sw_cross',
        toNodeId: 'n_ramp_tip',
        isRampExit: true,
        controlPoints: [
          [-14, y, -42],
          [-2, y, -36],
          [8, 1.85, -18],
          [16, 4.3, -2],
          [22, 6.8, 10],
        ],
      },
      {
        id: 'seg_dead_end_siding',
        fromNodeId: 'n_sw_siding',
        toNodeId: 'n_dead_end',
        controlPoints: [
          [14, y, 42],
          [-2, y, 46],
          [-12, y, 53],
          [-22, y, 60],
        ],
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
