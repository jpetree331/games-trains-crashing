import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MAX_ACTIVE_DYNAMIC_BODIES, PhysicsWorld } from '../src/physics/PhysicsWorld';
import { ALL_STAGE_IDS, getStageBlueprint, StageManager } from '../src/stages/StageManager';
import { verifyTrackGraphJunctions } from '../src/tracks/TrackCurveBuilders';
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
    }
  });

  it('cruises cleanly at Throttles 1-2 across all 4 consists and derails at Throttle 4 on tight bends', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron', createTabletopFloor: true });
    try {
      const mgr = new StageManager(pw, { useVisualMeshes: false });

      for (const stageId of ALL_STAGE_IDS) {
        await mgr.loadStage(stageId, { resetSelections: true, applyCameraPose: false });
        // Disable default off-track/track hotspots if any interfere with pure track cruise test
        for (const slot of mgr.getHotspotSlots()) {
          if (slot.trackSegmentId) {
            await mgr.setHotspotKind(slot.id, 'none');
          }
        }

        for (const consistId of ALL_TRAIN_CONSIST_IDS) {
          await mgr.setConsist(consistId, false);
          mgr.setThrottle(2);
          mgr.launchPrimaryTrain(2);
          pw.stepFixed(200);

          const train = mgr.activePrimaryTrain!;
          expect(train.derailedCarCount, `${stageId}/${consistId} at T2`).toBe(0);
          assertNoTrainNaN(train);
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
      // Place/derail tanker car 2 right beside twin_tower_north (56, 0, 1) to simulate tanker crash
      tankerTrain.cars[2].body.setTranslation({ x: 48, y: 1.5, z: 2 }, true);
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
});
