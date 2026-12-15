import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MAX_ACTIVE_DYNAMIC_BODIES, PhysicsWorld } from '../src/physics/PhysicsWorld';
import { ALL_STAGE_IDS, getStageBlueprint, StageManager } from '../src/stages/StageManager';
import { verifyTrackGraphJunctions } from '../src/tracks/TrackCurveBuilders';
import { computeTrackBufferStops } from '../src/tracks/TrackMeshBuilder';
import { TrackSplineGraph } from '../src/tracks/TrackSplineGraph';
import { ArticulatedTrain } from '../src/trains/ArticulatedTrain';
import { ALL_TRAIN_CONSIST_IDS } from '../src/trains/TrainConsists';

function assertNoTrainNaN(train: ArticulatedTrain): void {
  expect(train.hasAnyNaN()).toBe(false);
}

describe('Sprint 3: Destruction Systems & 3 Miniature City Stages', () => {
  it('verifies < 0.005 m junction continuity and >= 3.0 m intact obstacle clearance across all 3 stages', () => {
    for (const stageId of ALL_STAGE_IDS) {
      const bp = getStageBlueprint(stageId);
      const continuity = verifyTrackGraphJunctions(bp.trackGraphDef, 0.005);
      expect(continuity.ok, `${stageId}: ${continuity.errors.join('; ')}`).toBe(true);
      expect(continuity.maxGapM).toBeLessThan(0.005);

      // Verify intact buildings & domino piers clear default cruising loop tracks by >= 3.0 m
      const graph = new TrackSplineGraph(bp.trackGraphDef);

      // Verify <= 1.0 deg horizontal tangent continuity across every 1-in/1-out non-switch junction
      const switchNodeIds = new Set((bp.trackGraphDef.switches ?? []).map((sw) => sw.nodeId));
      for (const node of bp.trackGraphDef.nodes) {
        if (switchNodeIds.has(node.id)) continue;
        const incoming = graph.getIncomingSegmentsToNode(node.id);
        const outgoing = graph.getOutgoingSegmentsFromNode(node.id);
        if (incoming.length === 1 && outgoing.length === 1) {
          const inSeg = graph.getSegment(incoming[0])!;
          const inTan = graph.sampleSegment(incoming[0], inSeg.lengthM).tangent;
          const outTan = graph.sampleSegment(outgoing[0], 0).tangent;
          const inH = new THREE.Vector2(inTan.x, inTan.z).normalize();
          const outH = new THREE.Vector2(outTan.x, outTan.z).normalize();
          const deltaDeg = THREE.MathUtils.radToDeg(
            Math.acos(THREE.MathUtils.clamp(inH.dot(outH), -1, 1)),
          );
          expect(
            deltaDeg,
            `${stageId} junction ${node.id} (${incoming[0]} -> ${outgoing[0]}) horizontal tangent delta`,
          ).toBeLessThanOrEqual(1.0);
        }
      }
      const cruiseSegs = graph
        .getAllSegments()
        .filter(
          (seg) =>
            !seg.spec.isRampExit &&
            !seg.spec.id.includes('ram') &&
            !seg.spec.id.includes('spur'),
        );

      const checkClearanceXZ = (label: string, cx: number, cz: number, radiusM: number): void => {
        let minDist = Infinity;
        for (const seg of cruiseSegs) {
          for (let i = 0; i <= 40; i += 1) {
            const p = graph.sampleSegment(seg.spec.id, (i / 40) * seg.lengthM).position;
            const d = Math.hypot(cx - p.x, cz - p.z);
            if (d < minDist) minDist = d;
          }
        }
        expect(minDist - radiusM, `${stageId} ${label} track clearance`).toBeGreaterThanOrEqual(3.0);
      };

      for (const b of bp.buildings) {
        const radius = b.archetype === 'glass_tower' ? 7.0 : 5.1;
        checkClearanceXZ(b.id, b.position[0], b.position[2], radius);
      }
      for (const p of bp.bridgeConfig.piers) {
        if (p.mode === 'monolith_domino') {
          checkClearanceXZ(p.id, p.position[0], p.position[2], 3.2);
        }
      }

      // Verify computeTrackBufferStops respects openEnds across all 3 stages
      const stops = computeTrackBufferStops(graph);
      if (stageId === 'domino_viaduct') {
        expect(stops.some((s) => s.segmentId === 'seg_domino_ram_spur' && s.end === 'end')).toBe(
          false,
        );
      } else if (stageId === 'downtown_crossing') {
        expect(stops.some((s) => s.segmentId === 'seg_b_skyscraper_spur' && s.end === 'end')).toBe(
          false,
        );
        expect(stops.some((s) => s.segmentId === 'seg_a_nw_curve' && s.end === 'start')).toBe(
          false,
        );
      } else if (stageId === 'canyon_bridge') {
        expect(stops.some((s) => s.segmentId === 'seg_low_tunnel_lead' && s.end === 'start')).toBe(
          false,
        );
        expect(stops.some((s) => s.segmentId === 'seg_low_pier_ram' && s.end === 'end')).toBe(
          false,
        );
        expect(stops.some((s) => s.segmentId === 'seg_low_gorge_center' && s.end === 'end')).toBe(
          false,
        );
        expect(stops.some((s) => s.segmentId === 'seg_up_cliff_ramp' && s.end === 'end')).toBe(
          false,
        );

        // Verify 0.000 m continuity at n_low_entry and 134+ m lower track behind n_low_sw
        const leadSeg = graph.getSegment('seg_low_tunnel_lead')!;
        const entrySeg = graph.getSegment('seg_low_entry')!;
        const southSeg = graph.getSegment('seg_low_south')!;
        const leadEndPos = graph.sampleSegment('seg_low_tunnel_lead', leadSeg.lengthM).position;
        const entryStartPos = graph.sampleSegment('seg_low_entry', 0).position;
        expect(leadEndPos.distanceTo(entryStartPos)).toBeLessThan(0.0005);
        expect(leadSeg.lengthM + entrySeg.lengthM + southSeg.lengthM).toBeGreaterThanOrEqual(134);
      }
    }
  });

  it('drives a full 5-car train starting inside the West Mesa tunnel (rear cars on seg_low_tunnel_lead, lead car on seg_low_entry s=20) across n_low_entry into seg_low_gorge_center at T1-T3 with 0 derailments', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    try {
      const mgr = new StageManager(pw, { useVisualMeshes: false });
      for (const throttle of [1, 2, 3] as const) {
        await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });
        await mgr.setHotspotKind('slot_canyon_river_crossing', 'none');
        mgr.setSwitchBranch('sw_canyon_lower_pier', 0);

        const tunnelTrain = new ArticulatedTrain(pw, mgr.activeTrackGraph!, {
          consistId: 'heavy_freight',
          startSegmentId: 'seg_low_entry',
          startS: 20,
          throttle,
          direction: 1,
          launched: true,
        });
        expect(tunnelTrain.cars[4].segmentId).toBe('seg_low_tunnel_lead');
        expect(tunnelTrain.leadCar.body.translation().x).toBeLessThan(-30.75);

        let reachedGorgeCenter = false;
        for (let tick = 0; tick < 780; tick += 1) {
          pw.stepFixed(1);
          if (tunnelTrain.leadCar.segmentId === 'seg_low_gorge_center') {
            reachedGorgeCenter = true;
          }
          if (
            tunnelTrain.leadCar.segmentId === 'seg_low_gorge_center' &&
            tunnelTrain.leadCar.s >= 40
          ) {
            break;
          }
        }

        expect(
          reachedGorgeCenter,
          `T${throttle} reached seg_low_gorge_center; cars: ${tunnelTrain.cars.map((c) => `${c.index}:${c.state}:${c.derailReason}@${c.segmentId}:${c.s.toFixed(1)}`).join(', ')}`,
        ).toBe(true);
        expect(
          tunnelTrain.derailedCarCount,
          `T${throttle} derail reasons: ${tunnelTrain.cars.map((c) => c.derailReason).join(',')}`,
        ).toBe(0);
        assertNoTrainNaN(tunnelTrain);
        tunnelTrain.dispose();
      }
      mgr.dispose();
    } finally {
      pw.dispose();
    }
  });

  it('cruises cleanly for >= 700 ticks (full oval loop + bridge crossings) at Throttles 1-2 across all 3 stages and 4 consists, and derails at Throttle 4', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    try {
      const mgr = new StageManager(pw, { useVisualMeshes: false });

      for (const stageId of ALL_STAGE_IDS) {
        await mgr.loadStage(stageId, { resetSelections: true, applyCameraPose: false });
        // Disable default track hotspots if any interfere with pure track cruise test
        for (const slot of mgr.getHotspotSlots()) {
          if (slot.trackSegmentId) {
            await mgr.setHotspotKind(slot.id, 'none');
          }
        }

        for (const throttle of [1, 2] as const) {
          for (const consistId of ALL_TRAIN_CONSIST_IDS) {
            await mgr.setConsist(consistId, false);
            mgr.setThrottle(throttle);
            mgr.launchPrimaryTrain(throttle);
            pw.stepFixed(750);

            const train = mgr.activePrimaryTrain!;
            expect(
              train.derailedCarCount,
              `${stageId}/${consistId} at T${throttle} derail reasons: ${train.cars.map((c) => c.derailReason).join(',')}`,
            ).toBe(0);
            expect(
              mgr.activeBridgeSystem!.collapsedSpanCount,
              `${stageId}/${consistId} at T${throttle} premature bridge collapse`,
            ).toBe(0);
            assertNoTrainNaN(train);
          }
        }
      }

      // Verify Throttle 4 Rocket Overdrive triggers dramatic curve_overspeed derailment
      await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });
      await mgr.setConsist('bullet_express', false);
      mgr.launchPrimaryTrain(4);
      pw.stepFixed(240);
      expect(mgr.activePrimaryTrain!.derailedCarCount).toBeGreaterThanOrEqual(1);
      expect(
        mgr.activePrimaryTrain!.cars.some((c) => c.derailReason === 'curve_overspeed'),
      ).toBe(true);
      mgr.dispose();
    } finally {
      pw.dispose();
    }
  });

  it('pier impact collapses bridge spans, drops spans under gravity, and derails crossing upper train', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    try {
      const mgr = new StageManager(pw, { useVisualMeshes: false });
      await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });

      const bridge = mgr.activeBridgeSystem!;
      const graph = mgr.activeTrackGraph!;
      expect(bridge.collapsedSpanCount).toBe(0);
      expect(graph.isSegmentCollapsed('seg_up_bridge_c')).toBe(false);

      // Position upper train approaching center span, and launch lower oncoming train into pier_canyon_e via switch
      mgr.setSwitchBranch('sw_canyon_lower_pier', 1);
      await mgr.spawnOncomingTrain();
      const lowerTrain = mgr.activeOncomingTrain!;
      lowerTrain.launch(1);

      // Step until lower train smashes into pier_canyon_e (up to 480 ticks)
      for (let tick = 0; tick < 480; tick += 1) {
        pw.stepFixed(1);
        if (bridge.fracturedPierCount > 0) break;
      }

      expect(bridge.fracturedPierCount).toBeGreaterThanOrEqual(1);
      expect(bridge.collapsedSpanCount).toBeGreaterThanOrEqual(2);
      expect(graph.isSegmentCollapsed('seg_up_bridge_c')).toBe(true);
      expect(graph.isSegmentCollapsed('seg_up_bridge_e')).toBe(true);

      // Step gravity so collapsed span actually falls downward toward canyon floor
      const spanC = bridge.spans.find((s) => s.config.structureId === 'canyon_span_c')!;
      const initialSpanY = spanC.config.position[1];
      pw.stepFixed(90);
      expect(spanC.body.translation().y).toBeLessThan(initialSpanY - 2.0);

      // Launch upper train onto collapsed bridge -> immediate collapsed_structure derailment!
      mgr.launchPrimaryTrain(2);
      pw.stepFixed(480);
      const upperTrain = mgr.activePrimaryTrain!;
      expect(upperTrain.derailedCarCount).toBeGreaterThanOrEqual(1);
      expect(
        upperTrain.cars.some((c) => c.derailReason === 'collapsed_structure'),
      ).toBe(true);
      assertNoTrainNaN(upperTrain);
      assertNoTrainNaN(lowerTrain);

      mgr.dispose();
    } finally {
      pw.dispose();
    }
  });

  it('domino pier spacing (0.62 x height) topples >= 4 sequential piers in headless Rapier', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    try {
      const mgr = new StageManager(pw, { useVisualMeshes: false });
      await mgr.loadStage('domino_viaduct', { resetSelections: true, applyCameraPose: false });

      // Clear hotspot barrels so domino cascade is proved purely by train ramming pier 0 -> 1 -> 2 -> 3 -> ...
      await mgr.setHotspotKind('slot_domino_lead_pier', 'none');

      const bridge = mgr.activeBridgeSystem!;
      const graph = mgr.activeTrackGraph!;

      // Spawn a heavy freight train on seg_valley_south_e heading into sw_domino_cascade = 1 -> domino_pier_0
      mgr.setSwitchBranch('sw_domino_cascade', 1);
      const ramTrain = new ArticulatedTrain(pw, graph, {
        consistId: 'heavy_freight',
        startSegmentId: 'seg_valley_south_e',
        startS: 44,
        throttle: 1,
        direction: 1,
        launched: true,
      });
      bridge.registerTrain(ramTrain);

      // Step up to 680 ticks (~11 seconds) for train impact + domino cascade across sequential piers
      pw.stepFixed(680);

      expect(bridge.fracturedPierCount).toBeGreaterThanOrEqual(4);

      // Verify sequential piers tilted strongly (> 25 deg from upright)
      let tiltedCount = 0;
      const up = new THREE.Vector3(0, 1, 0);
      for (const pier of bridge.piers) {
        const r = pier.chunks[0].body.rotation();
        const pierUp = up.clone().applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w));
        if (pierUp.y < 0.85) {
          tiltedCount += 1;
        }
      }
      expect(tiltedCount).toBeGreaterThanOrEqual(4);
      assertNoTrainNaN(ramTrain);

      ramTrain.dispose();
      mgr.dispose();
    } finally {
      pw.dispose();
    }
  });

  it('keeps intact skyscrapers asleep/stable at t=0, fractures on impact, and bounces in Cartoon Chaos', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    try {
      const mgr = new StageManager(pw, { useVisualMeshes: false });
      await mgr.loadStage('downtown_crossing', { resetSelections: true, applyCameraPose: false });

      const buildings = mgr.activeBuildingSystem!;
      const initialPositions = buildings.buildings[0].chunks.map((c) => c.body.translation().y);

      // 1. Step 120 idle frames before launch: intact skyscrapers must stay rock-solid asleep
      pw.stepFixed(120);
      expect(buildings.totalFracturedBuildingCount).toBe(0);
      expect(buildings.totalFracturedChunkCount).toBe(0);
      buildings.buildings[0].chunks.forEach((c, idx) => {
        expect(c.body.translation().y).toBeCloseTo(initialPositions[idx], 4);
      });

      // 2. Route train down Skyscraper Demolition Spur (sw_downtown_city = 1) into sky_glass_hero
      mgr.setSwitchBranch('sw_downtown_city', 1);
      mgr.launchPrimaryTrain(3);
      pw.stepFixed(600);

      expect(buildings.totalFracturedBuildingCount).toBeGreaterThanOrEqual(1);
      expect(buildings.totalFracturedChunkCount).toBeGreaterThanOrEqual(8);
      assertNoTrainNaN(mgr.activePrimaryTrain!);

      // 3. Toggle Cartoon Chaos mid-crash without NaNs and verify bouncy debris restitution
      mgr.setPhysicsMode('cartoon_chaos');
      pw.stepFixed(90);
      expect(pw.config.debrisRestitution).toBeCloseTo(0.88, 2);
      assertNoTrainNaN(mgr.activePrimaryTrain!);

      mgr.dispose();
    } finally {
      pw.dispose();
    }
  });

  it('triggers 80-150 ms staggered explosive chain detonations, fractures twin towers, and switches cargo pools', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    try {
      const mgr = new StageManager(pw, { useVisualMeshes: false });
      await mgr.loadStage('domino_viaduct', { resetSelections: true, applyCameraPose: false });

      const explosions = mgr.activeExplosionSystem!;
      const buildings = mgr.activeBuildingSystem!;

      // Trigger first fuel depot barrel cluster
      expect(explosions.triggerExplosiveById('depot_barrels_1')).toBe(true);
      expect(explosions.detonatedCount).toBe(1);

      // Immediately after 1 tick (16.7 ms < 80 ms), staggered neighbors must NOT all have detonated yet
      pw.stepFixed(1);
      expect(explosions.detonatedCount).toBe(1);

      // After 20 ticks (~333 ms > 150 ms), staggered chain detonation must have fired across depot barrels
      pw.stepFixed(20);
      expect(explosions.detonatedCount).toBeGreaterThanOrEqual(3);

      // Step 60 more ticks for blast & falling twin towers
      pw.stepFixed(60);
      expect(buildings.totalFracturedBuildingCount).toBeGreaterThanOrEqual(1);
      expect(mgr.destructionStats.explosions).toBeGreaterThanOrEqual(3);

      // Verify freight cargo burst in Heavy Iron vs Cartoon Chaos while respecting <= 600 body cap
      const graph = mgr.activeTrackGraph!;
      const freightHeavy = new ArticulatedTrain(pw, graph, {
        consistId: 'heavy_freight',
        startSegmentId: 'seg_valley_south_e',
        startS: 30,
        throttle: 2,
        launched: true,
      });
      explosions.registerTrain(freightHeavy);
      freightHeavy.derailCar(freightHeavy.cars[2], 'collision_impulse'); // car_flatbed_containers
      freightHeavy.derailCar(freightHeavy.cars[3], 'collision_impulse'); // car_hopper_coal
      pw.stepFixed(5);
      const heavyBurstEvent = mgr.lastEvents.find((e) => e.kind === 'cargo_burst');
      expect(heavyBurstEvent).toBeDefined();
      if (heavyBurstEvent?.kind === 'cargo_burst') {
        expect(heavyBurstEvent.mode).toBe('heavy_iron');
      }

      // Switch live to Cartoon Chaos and burst remaining boxcar
      mgr.setPhysicsMode('cartoon_chaos');
      freightHeavy.derailCar(freightHeavy.cars[1], 'collision_impulse'); // car_boxcar_freight
      pw.stepFixed(5);
      const cartoonBurstEvent = [...mgr.lastEvents]
        .reverse()
        .find((e) => e.kind === 'cargo_burst');
      expect(cartoonBurstEvent).toBeDefined();
      if (cartoonBurstEvent?.kind === 'cargo_burst') {
        expect(cartoonBurstEvent.mode).toBe('cartoon_chaos');
      }

      expect(pw.activeDynamicBodyCount).toBeLessThanOrEqual(MAX_ACTIVE_DYNAMIC_BODIES);
      freightHeavy.dispose();

      // Verify car_tanker_fuel impact triggers tanker chain-detonation (80-150 ms) & fractures adjacent twin tower
      await mgr.loadStage('domino_viaduct', { resetSelections: true, applyCameraPose: false });
      await mgr.setConsist('tanker_boom', false);
      const tankerTrain = mgr.activePrimaryTrain!;
      const explSys = mgr.activeExplosionSystem!;
      const bldgSys = mgr.activeBuildingSystem!;
      const twinNorth = bldgSys.buildings.find((b) => b.config.id === 'twin_tower_north')!;
      // Place/derail tanker car 2 right beside twin_tower_north to simulate tanker crash
      tankerTrain.cars[2].body.setTranslation(
        {
          x: twinNorth.config.position[0] - 8,
          y: 1.5,
          z: twinNorth.config.position[2] + 1,
        },
        true,
      );
      tankerTrain.derailCar(tankerTrain.cars[2], 'collision_impulse');
      expect(explSys.triggerExplosiveByBodyHandle(tankerTrain.cars[2].body.handle)).toBe(true);
      pw.stepFixed(20);
      expect(twinNorth.fractured).toBe(true);

      mgr.dispose();
    } finally {
      pw.dispose();
    }
  });

  it('loads all 3 stages cleanly for 180 physics frames and passes a 25-cycle resetStage() leak check', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    try {
      const mgr = new StageManager(pw, { useVisualMeshes: true });

      // 1. All 3 stages run 180 frames cleanly without NaNs or exceeding 600 dynamic body cap
      for (const stageId of ALL_STAGE_IDS) {
        await mgr.loadStage(stageId, { resetSelections: true, applyCameraPose: false });
        mgr.launchPrimaryTrain(3);
        pw.stepFixed(180);
        expect(mgr.activePrimaryTrain!.hasAnyNaN()).toBe(false);
        expect(pw.activeDynamicBodyCount).toBeLessThanOrEqual(MAX_ACTIVE_DYNAMIC_BODIES);
      }

      // 2. 25 consecutive Launch -> Step -> resetStage() cycles with zero Rapier or Three.js leaks
      await mgr.loadStage('downtown_crossing', { resetSelections: true, applyCameraPose: false });
      mgr.setSwitchBranch('sw_downtown_city', 1);
      await mgr.setHotspotKind('slot_downtown_plaza', 'bowling_pins');

      const baselineBodies = pw.totalRigidBodyCount;
      const baselineColliders = pw.totalColliderCount;
      const baselineJoints = pw.totalImpulseJointCount;
      const baselineDynamic = pw.activeDynamicBodyCount;
      const baselineRootChildren = mgr.root.children.length;
      expect(baselineDynamic).toBeLessThanOrEqual(MAX_ACTIVE_DYNAMIC_BODIES);

      // Exercise all 5 HotspotObstacleKinds cleanly
      for (const kind of ['launch_ramp', 'fuel_barrels', 'bowling_pins', 'oncoming_train'] as const) {
        await mgr.setHotspotKind('slot_downtown_crossing', kind);
        expect(mgr.getHotspotKind('slot_downtown_crossing')).toBe(kind);
        expect(pw.activeDynamicBodyCount).toBeLessThanOrEqual(MAX_ACTIVE_DYNAMIC_BODIES);
      }
      await mgr.setHotspotKind('slot_downtown_crossing', 'none');
      await mgr.setHotspotKind('slot_downtown_plaza', 'domino_tower');
      expect(mgr.getHotspotKind('slot_downtown_plaza')).toBe('domino_tower');
      await mgr.setHotspotKind('slot_downtown_plaza', 'bowling_pins');

      for (let cycle = 0; cycle < 25; cycle += 1) {
        mgr.launchPrimaryTrain(4);
        pw.stepFixed(30);
        await mgr.resetStage(false);

        // Player selections must be preserved across resetStage()
        expect(mgr.getSwitchState('sw_downtown_city')).toBe(1);
        expect(mgr.getHotspotKind('slot_downtown_plaza')).toBe('bowling_pins');

        expect(pw.totalRigidBodyCount).toBe(baselineBodies);
        expect(pw.totalColliderCount).toBe(baselineColliders);
        expect(pw.totalImpulseJointCount).toBe(baselineJoints);
        expect(pw.activeDynamicBodyCount).toBe(baselineDynamic);
        expect(mgr.root.children.length).toBe(baselineRootChildren);
        expect(mgr.destructionStats.score).toBe(0);
      }

      mgr.dispose();
    } finally {
      pw.dispose();
    }
  });

  it('negotiates sw_domino_cascade=1 at Throttles 1, 2, and 3 without curve_overspeed, toppling >= 4 piers and detonating fuel depot', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    try {
      const mgr = new StageManager(pw, { useVisualMeshes: false });

      for (const throttle of [1, 2, 3] as const) {
        await mgr.loadStage('domino_viaduct', { resetSelections: true, applyCameraPose: false });
        await mgr.setHotspotKind('slot_domino_lead_pier', 'none');
        mgr.setSwitchBranch('sw_domino_cascade', 1);

        const bridge = mgr.activeBridgeSystem!;
        const graph = mgr.activeTrackGraph!;
        const explosions = mgr.activeExplosionSystem!;

        const ramTrain = new ArticulatedTrain(pw, graph, {
          consistId: 'heavy_freight',
          startSegmentId: 'seg_valley_south_e',
          startS: 44,
          throttle,
          direction: 1,
          launched: true,
        });
        bridge.registerTrain(ramTrain);
        explosions.registerTrain(ramTrain);

        pw.stepFixed(780);

        expect(
          ramTrain.cars.some((c) => c.derailReason === 'curve_overspeed'),
          `T${throttle} should not curve_overspeed on seg_domino_ram_spur`,
        ).toBe(false);
        expect(bridge.fracturedPierCount, `T${throttle} fractured piers`).toBeGreaterThanOrEqual(4);
        expect(explosions.detonatedCount, `T${throttle} depot explosions`).toBeGreaterThanOrEqual(1);
        assertNoTrainNaN(ramTrain);
        ramTrain.dispose();
      }

      mgr.dispose();
    } finally {
      pw.dispose();
    }
  });

  it('clears canyon_span_w by >= 4.5 m on sw_canyon_upper_ramp=1 (T1-T3 airborne launch) and cruises lower canyon track cleanly at T2-T3', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    try {
      const mgr = new StageManager(pw, { useVisualMeshes: false });
      await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });

      // 1. Verify slot_canyon_river_crossing sits on exact centerline of seg_low_gorge_center
      const graph = mgr.activeTrackGraph!;
      const riverSlot = mgr.getHotspotSlots().find((h) => h.id === 'slot_canyon_river_crossing')!;
      const gorgeMid = graph.sampleSegment('seg_low_gorge_center', 28).position;
      expect(Math.abs(riverSlot.position[0] - gorgeMid.x)).toBeLessThan(0.05);

      // 2. Verify seg_up_cliff_ramp clears canyon_span_w truss walls (z = -45 +/- 2.54) by >= 4.5 m where x >= -36
      const cliffSeg = graph.getSegment('seg_up_cliff_ramp')!;
      for (let i = 0; i <= 40; i += 1) {
        const p = graph.sampleSegment('seg_up_cliff_ramp', (i / 40) * cliffSeg.lengthM).position;
        if (p.x >= -36.0) {
          const distFromTrussWall = Math.abs(p.z - -45) - 2.54;
          expect(distFromTrussWall).toBeGreaterThanOrEqual(4.5);
        }
      }

      // 3. Verify sw_canyon_upper_ramp=1 launches cleanly airborne off cliff ramp at T1-T3 without hitting canyon_span_w
      for (const [consistId, throttle] of [
        ['heavy_freight', 1],
        ['bullet_express', 2],
        ['tanker_boom', 3],
      ] as const) {
        await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });
        await mgr.setConsist(consistId, false);
        mgr.setSwitchBranch('sw_canyon_upper_ramp', 1);
        mgr.launchPrimaryTrain(throttle);
        let peakAirborneY = 0;
        for (let tick = 0; tick < 720; tick += 1) {
          pw.stepFixed(1);
          const curY = mgr.activePrimaryTrain!.leadCar.body.translation().y;
          if (curY > peakAirborneY) {
            peakAirborneY = curY;
          }
        }

        const train = mgr.activePrimaryTrain!;
        expect(train.leadCar.derailReason, `${consistId}/T${throttle}`).toBe('ramp_exit');
        expect(mgr.activeBridgeSystem!.collapsedSpanCount).toBe(0);
        expect(peakAirborneY).toBeGreaterThan(15.5);
        assertNoTrainNaN(train);
      }

      // 4. Verify lower canyon track with sw_canyon_lower_pier=0 lets steam_northern cruise T2 & T3 cleanly without curve_overspeed
      for (const throttle of [2, 3] as const) {
        await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });
        mgr.setSwitchBranch('sw_canyon_lower_pier', 0);
        const lowTrain = new ArticulatedTrain(pw, mgr.activeTrackGraph!, {
          consistId: 'steam_northern',
          startSegmentId: 'seg_low_entry',
          startS: 6,
          throttle,
          direction: 1,
          launched: true,
        });
        pw.stepFixed(240);
        expect(
          lowTrain.cars.some((c) => c.derailReason === 'curve_overspeed'),
          `steam_northern T${throttle} lower canyon`,
        ).toBe(false);
        assertNoTrainNaN(lowTrain);
        lowTrain.dispose();
      }

      mgr.dispose();
    } finally {
      pw.dispose();
    }
  });

  it('produces oncoming_train collisions on canyon_bridge and downtown_crossing hotspots and launches trains upward off launch_ramp hotspots', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    try {
      const mgr = new StageManager(pw, { useVisualMeshes: false });

      // 1. Canyon Bridge upper oncoming_train hotspot produces head-on collision
      await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });
      await mgr.setHotspotKind('slot_canyon_bridge_deck', 'oncoming_train');
      mgr.launchPrimaryTrain(2);
      pw.stepFixed(360);
      expect(mgr.activePrimaryTrain!.derailedCarCount).toBeGreaterThanOrEqual(1);
      expect(
        mgr.activePrimaryTrain!.cars.some((c) => c.derailReason === 'collision_impulse'),
      ).toBe(true);
      assertNoTrainNaN(mgr.activePrimaryTrain!);

      // 2. Downtown Crossing diamond oncoming_train hotspot produces T-bone collision
      await mgr.loadStage('downtown_crossing', { resetSelections: true, applyCameraPose: false });
      await mgr.setHotspotKind('slot_downtown_crossing', 'oncoming_train');
      mgr.launchPrimaryTrain(2);
      pw.stepFixed(480);
      expect(mgr.activePrimaryTrain!.derailedCarCount).toBeGreaterThanOrEqual(1);
      expect(
        mgr.activePrimaryTrain!.cars.some((c) => c.derailReason === 'collision_impulse'),
      ).toBe(true);
      assertNoTrainNaN(mgr.activePrimaryTrain!);

      // 3. Launch ramp hotspot climbs upward (y > 1.5 m above rail) rather than slamming flat into back wall
      await mgr.loadStage('downtown_crossing', { resetSelections: true, applyCameraPose: false });
      await mgr.setHotspotKind('slot_downtown_crossing', 'launch_ramp');
      mgr.launchPrimaryTrain(3);
      let peakLeadY = 0;
      for (let tick = 0; tick < 360; tick += 1) {
        pw.stepFixed(1);
        const y = mgr.activePrimaryTrain!.leadCar.body.translation().y;
        if (y > peakLeadY) peakLeadY = y;
      }
      expect(mgr.activePrimaryTrain!.leadCar.state).toBe('derailed');
      expect(peakLeadY).toBeGreaterThan(1.5 + 0.76);
      assertNoTrainNaN(mgr.activePrimaryTrain!);

      // Verify Canyon upper bridge launch_ramp also climbs > 1.5 m above rail
      await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });
      await mgr.setHotspotKind('slot_canyon_bridge_deck', 'launch_ramp');
      mgr.launchPrimaryTrain(3);
      let peakUpperY = 0;
      for (let tick = 0; tick < 600; tick += 1) {
        pw.stepFixed(1);
        const y = mgr.activePrimaryTrain!.leadCar.body.translation().y;
        if (y > peakUpperY) peakUpperY = y;
      }
      expect(mgr.activePrimaryTrain!.leadCar.state).toBe('derailed');
      expect(peakUpperY).toBeGreaterThan(15.0 + 1.5);
      assertNoTrainNaN(mgr.activePrimaryTrain!);

      // Verify remaining 4 launch_ramp hotspots across all 3 stages also launch upward > 1.5 m above rail
      // 3c. canyon_bridge: slot_canyon_river_crossing
      await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });
      await mgr.setHotspotKind('slot_canyon_river_crossing', 'launch_ramp');
      const gorgeRampTrain = new ArticulatedTrain(pw, mgr.activeTrackGraph!, {
        consistId: 'heavy_freight',
        startSegmentId: 'seg_low_entry',
        startS: 20,
        throttle: 3,
        direction: 1,
        launched: true,
      });
      let peakGorgeY = 0;
      for (let tick = 0; tick < 420; tick += 1) {
        pw.stepFixed(1);
        const y = gorgeRampTrain.leadCar.body.translation().y;
        if (y > peakGorgeY) peakGorgeY = y;
      }
      expect(gorgeRampTrain.leadCar.state).toBe('derailed');
      expect(
        gorgeRampTrain.leadCar.derailReason,
        `gorgeRampTrain cars: ${gorgeRampTrain.cars.map((c) => `${c.index}:${c.derailReason}@${c.segmentId}:${c.s.toFixed(1)}`).join(', ')}`,
      ).toBe('collision_impulse');
      expect(
        peakGorgeY,
        `gorgeRampTrain cars: ${gorgeRampTrain.cars.map((c) => `${c.index}:${c.derailReason}@${c.segmentId}:${c.s.toFixed(1)}`).join(', ')}`,
      ).toBeGreaterThan(0.76 + 1.5);
      assertNoTrainNaN(gorgeRampTrain);
      gorgeRampTrain.dispose();

      // 3d. downtown_crossing: slot_downtown_avenue
      await mgr.loadStage('downtown_crossing', { resetSelections: true, applyCameraPose: false });
      mgr.setSwitchBranch('sw_downtown_city', 1);
      await mgr.setHotspotKind('slot_downtown_avenue', 'launch_ramp');
      mgr.launchPrimaryTrain(3);
      let peakAveY = 0;
      for (let tick = 0; tick < 480; tick += 1) {
        pw.stepFixed(1);
        const y = mgr.activePrimaryTrain!.leadCar.body.translation().y;
        if (y > peakAveY) peakAveY = y;
      }
      expect(mgr.activePrimaryTrain!.leadCar.state).toBe('derailed');
      expect(peakAveY).toBeGreaterThan(0.76 + 1.5);
      assertNoTrainNaN(mgr.activePrimaryTrain!);

      // 3e. domino_viaduct: slot_domino_viaduct_top
      await mgr.loadStage('domino_viaduct', { resetSelections: true, applyCameraPose: false });
      await mgr.setHotspotKind('slot_domino_viaduct_top', 'launch_ramp');
      mgr.launchPrimaryTrain(3);
      let peakViaductY = 0;
      for (let tick = 0; tick < 480; tick += 1) {
        pw.stepFixed(1);
        const y = mgr.activePrimaryTrain!.leadCar.body.translation().y;
        if (y > peakViaductY) peakViaductY = y;
      }
      expect(mgr.activePrimaryTrain!.leadCar.state).toBe('derailed');
      expect(peakViaductY).toBeGreaterThan(11.92 + 1.5);
      assertNoTrainNaN(mgr.activePrimaryTrain!);

      // 3f. domino_viaduct: slot_domino_valley_track
      await mgr.loadStage('domino_viaduct', { resetSelections: true, applyCameraPose: false });
      await mgr.setHotspotKind('slot_domino_valley_track', 'launch_ramp');
      const valleyRampTrain = new ArticulatedTrain(pw, mgr.activeTrackGraph!, {
        consistId: 'heavy_freight',
        startSegmentId: 'seg_valley_south_e',
        startS: 4,
        throttle: 3,
        direction: 1,
        launched: true,
      });
      let peakValleyY = 0;
      for (let tick = 0; tick < 300; tick += 1) {
        pw.stepFixed(1);
        const y = valleyRampTrain.leadCar.body.translation().y;
        if (y > peakValleyY) peakValleyY = y;
      }
      expect(valleyRampTrain.leadCar.state).toBe('derailed');
      expect(peakValleyY).toBeGreaterThan(0.76 + 1.5);
      assertNoTrainNaN(valleyRampTrain);
      valleyRampTrain.dispose();

      // 4. Canyon Bridge slot_canyon_river_crossing oncoming_train (both pier-ram and gorge run)
      await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });
      await mgr.setHotspotKind('slot_canyon_river_crossing', 'oncoming_train');
      mgr.setSwitchBranch('sw_canyon_lower_pier', 1);
      mgr.launchPrimaryTrain(2);
      pw.stepFixed(360);
      expect(mgr.activeBridgeSystem!.fracturedPierCount).toBeGreaterThanOrEqual(1);
      expect(mgr.activeBridgeSystem!.collapsedSpanCount).toBeGreaterThanOrEqual(2);
      expect(
        mgr.activePrimaryTrain!.cars.some((c) => c.derailReason === 'collapsed_structure'),
      ).toBe(true);
      assertNoTrainNaN(mgr.activePrimaryTrain!);

      mgr.dispose();
    } finally {
      pw.dispose();
    }
  });

  it('guarantees exact Rapier body/collider parity between useVisualMeshes true & false and passes key gameplay checks with useVisualMeshes=true', async () => {
    const countsHeadless: Record<string, { bodies: number; colliders: number; joints: number; dynamic: number }> = {};
    const countsVisual: Record<string, { bodies: number; colliders: number; joints: number; dynamic: number }> = {};

    const pwHeadless = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    try {
      const mgr = new StageManager(pwHeadless, { useVisualMeshes: false });
      for (const stageId of ALL_STAGE_IDS) {
        await mgr.loadStage(stageId, { resetSelections: true, applyCameraPose: false });
        countsHeadless[stageId] = {
          bodies: pwHeadless.totalRigidBodyCount,
          colliders: pwHeadless.totalColliderCount,
          joints: pwHeadless.totalImpulseJointCount,
          dynamic: pwHeadless.activeDynamicBodyCount,
        };
      }
      mgr.dispose();
    } finally {
      pwHeadless.dispose();
    }

    const pwVisual = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    try {
      const mgr = new StageManager(pwVisual, { useVisualMeshes: true });
      for (const stageId of ALL_STAGE_IDS) {
        await mgr.loadStage(stageId, { resetSelections: true, applyCameraPose: false });
        countsVisual[stageId] = {
          bodies: pwVisual.totalRigidBodyCount,
          colliders: pwVisual.totalColliderCount,
          joints: pwVisual.totalImpulseJointCount,
          dynamic: pwVisual.activeDynamicBodyCount,
        };
        expect(countsVisual[stageId]).toEqual(countsHeadless[stageId]);
      }

      // End-to-end checks with useVisualMeshes: true matching src/main.ts
      // 1. domino_viaduct sw_domino_cascade = 1 smashes open spur end -> topples >= 4 piers & detonates depot
      await mgr.loadStage('domino_viaduct', { resetSelections: true, applyCameraPose: false });
      await mgr.setHotspotKind('slot_domino_lead_pier', 'none');
      mgr.setSwitchBranch('sw_domino_cascade', 1);
      const dominoRam = new ArticulatedTrain(pwVisual, mgr.activeTrackGraph!, {
        consistId: 'heavy_freight',
        startSegmentId: 'seg_valley_south_e',
        startS: 44,
        throttle: 2,
        direction: 1,
        launched: true,
      });
      mgr.activeBridgeSystem!.registerTrain(dominoRam);
      mgr.activeExplosionSystem!.registerTrain(dominoRam);
      pwVisual.stepFixed(680);
      expect(mgr.activeBridgeSystem!.fracturedPierCount).toBeGreaterThanOrEqual(4);
      expect(mgr.activeExplosionSystem!.detonatedCount).toBeGreaterThanOrEqual(1);
      assertNoTrainNaN(dominoRam);
      dominoRam.dispose();

      // 2. downtown_crossing sw_downtown_city = 1 Heavy Iron skyscraper fracture past open spur end
      await mgr.loadStage('downtown_crossing', { resetSelections: true, applyCameraPose: false });
      mgr.setSwitchBranch('sw_downtown_city', 1);
      mgr.launchPrimaryTrain(3);
      pwVisual.stepFixed(600);
      expect(mgr.activeBuildingSystem!.totalFracturedBuildingCount).toBeGreaterThanOrEqual(1);
      expect(mgr.activeBuildingSystem!.totalFracturedChunkCount).toBeGreaterThanOrEqual(8);
      assertNoTrainNaN(mgr.activePrimaryTrain!);

      // 3. canyon_bridge slot_canyon_river_crossing oncoming_train (gorge run sw_canyon_lower_pier=0 & pier-ram sw_canyon_lower_pier=1)
      await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });
      await mgr.setHotspotKind('slot_canyon_river_crossing', 'oncoming_train');
      mgr.setSwitchBranch('sw_canyon_lower_pier', 0);
      mgr.launchPrimaryTrain(2);
      pwVisual.stepFixed(360);
      expect(mgr.activeBridgeSystem!.collapsedSpanCount).toBe(0);
      expect(mgr.activeBridgeSystem!.fracturedPierCount).toBe(0);
      assertNoTrainNaN(mgr.activePrimaryTrain!);

      await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });
      await mgr.setHotspotKind('slot_canyon_river_crossing', 'oncoming_train');
      mgr.setSwitchBranch('sw_canyon_lower_pier', 1);
      mgr.launchPrimaryTrain(2);
      pwVisual.stepFixed(360);
      expect(mgr.activeBridgeSystem!.fracturedPierCount).toBeGreaterThanOrEqual(1);
      expect(mgr.activeBridgeSystem!.collapsedSpanCount).toBeGreaterThanOrEqual(2);
      expect(
        mgr.activePrimaryTrain!.cars.some((c) => c.derailReason === 'collapsed_structure'),
      ).toBe(true);
      assertNoTrainNaN(mgr.activePrimaryTrain!);

      // 4. canyon_bridge lower launch_ramp climbs > 1.5 m above rail with useVisualMeshes=true
      await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });
      await mgr.setHotspotKind('slot_canyon_river_crossing', 'launch_ramp');
      const visualGorgeRamp = new ArticulatedTrain(pwVisual, mgr.activeTrackGraph!, {
        consistId: 'heavy_freight',
        startSegmentId: 'seg_low_entry',
        startS: 20,
        throttle: 3,
        direction: 1,
        launched: true,
      });
      let peakVisualGorgeY = 0;
      for (let tick = 0; tick < 420; tick += 1) {
        pwVisual.stepFixed(1);
        const y = visualGorgeRamp.leadCar.body.translation().y;
        if (y > peakVisualGorgeY) peakVisualGorgeY = y;
      }
      expect(visualGorgeRamp.leadCar.state).toBe('derailed');
      expect(visualGorgeRamp.leadCar.derailReason).toBe('collision_impulse');
      expect(peakVisualGorgeY).toBeGreaterThan(0.76 + 1.5);
      assertNoTrainNaN(visualGorgeRamp);
      visualGorgeRamp.dispose();

      // 5. canyon_bridge slot_canyon_bridge_deck oncoming_train head-on collision
      await mgr.loadStage('canyon_bridge', { resetSelections: true, applyCameraPose: false });
      await mgr.setHotspotKind('slot_canyon_bridge_deck', 'oncoming_train');
      mgr.launchPrimaryTrain(2);
      pwVisual.stepFixed(360);
      expect(
        mgr.activePrimaryTrain!.cars.some((c) => c.derailReason === 'collision_impulse'),
      ).toBe(true);
      assertNoTrainNaN(mgr.activePrimaryTrain!);

      mgr.dispose();
    } finally {
      pwVisual.dispose();
    }
  });
});
