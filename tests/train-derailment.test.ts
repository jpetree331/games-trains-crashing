import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { AssetInstance } from '../src/assets/AssetLoader';
import type { AssetCatalog, AssetCatalogEntry } from '../src/core/types';
import { PhysicsWorld, RAPIER } from '../src/physics/PhysicsWorld';
import {
  createSprint2TestTrackDefinition,
  getSprint2TargetPropPlacements,
} from '../src/tracks/Sprint2TestTrack';
import { TrackSplineGraph } from '../src/tracks/TrackSplineGraph';
import { ArticulatedTrain } from '../src/trains/ArticulatedTrain';
import { ALL_TRAIN_CONSIST_IDS, getTrainConsistSpec } from '../src/trains/TrainConsists';

const CATALOG_BY_ID: ReadonlyMap<string, AssetCatalogEntry> = (() => {
  const catalog = JSON.parse(
    readFileSync(resolve(__dirname, '../public/assets/catalog.json'), 'utf-8'),
  ) as AssetCatalog;
  return new Map(catalog.assets.map((entry) => [entry.id, entry]));
})();

function spawnSprint2TargetPropColliders(
  pw: PhysicsWorld,
  graph: TrackSplineGraph,
): Array<{ id: string; body: RAPIER.RigidBody; collider: RAPIER.Collider; x: number; z: number }> {
  return getSprint2TargetPropPlacements(graph).map((item) => {
    const entry = CATALOG_BY_ID.get(item.id);
    if (!entry) {
      throw new Error(`Missing catalog entry for '${item.id}'`);
    }
    const rot = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      item.rotY ?? 0,
    );
    const colSpec = entry.collision;
    const colliderDescs: RAPIER.ColliderDesc[] = [];
    if (colSpec.kind === 'cylinder' && colSpec.radius && colSpec.halfHeight) {
      const c = colSpec.center ?? [0, colSpec.halfHeight, 0];
      colliderDescs.push(
        RAPIER.ColliderDesc.cylinder(colSpec.halfHeight, colSpec.radius)
          .setTranslation(c[0], c[1], c[2])
          .setMass(entry.massKg),
      );
    } else {
      const he = colSpec.halfExtents ?? [1, 1, 1];
      const c = colSpec.center ?? [0, he[1], 0];
      colliderDescs.push(
        RAPIER.ColliderDesc.cuboid(he[0], he[1], he[2])
          .setTranslation(c[0], c[1], c[2])
          .setMass(entry.massKg),
      );
    }
    const { body, colliders } = pw.createTrackedBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(item.x, item.y, item.z)
        .setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w }),
      colliderDescs,
      'debris',
    );
    return { id: item.id, body, collider: colliders[0], x: item.x, z: item.z };
  });
}

function createMockTrainVisual(assetId: string): AssetInstance {
  const specEntry = {
    id: assetId,
    lane: assetId.startsWith('loco_') ? 'locomotives' : 'rolling_stock',
    path: '',
    tris: 100,
    triBudget: 9000,
    massKg: 80000,
    collision: { kind: 'box', halfExtents: [1.5, 2, 8] },
    parts: ['bogie_front', 'bogie_rear', 'wheelset_0', 'wheelset_1', 'wheelset_2', 'wheelset_3'],
    sockets: ['socket_coupler_front', 'socket_coupler_rear'],
    sha256: '0'.repeat(64),
  } as AssetCatalogEntry;

  const root = new THREE.Group();
  root.name = assetId;
  const bogieFront = new THREE.Group();
  bogieFront.name = 'bogie_front';
  bogieFront.position.set(0, 0.5, 5.5);
  const bogieRear = new THREE.Group();
  bogieRear.name = 'bogie_rear';
  bogieRear.position.set(0, 0.5, -5.5);
  root.add(bogieFront, bogieRear);

  const parts = new Map<string, THREE.Object3D>([
    ['bogie_front', bogieFront],
    ['bogie_rear', bogieRear],
  ]);

  for (let i = 0; i < 4; i += 1) {
    const ws = new THREE.Group();
    ws.name = `wheelset_${i}`;
    (i < 2 ? bogieFront : bogieRear).add(ws);
    parts.set(ws.name, ws);
  }

  const sockets = new Map<string, THREE.Object3D>();
  return {
    entry: specEntry,
    root,
    parts,
    sockets,
    getPart: (name) => parts.get(name),
    getSocket: (name) => sockets.get(name),
  };
}

function createStraightWithRampOrCurveGraph(options: {
  curveRadiusM?: number;
  isRampExit?: boolean;
  supportingStructureId?: string;
}): TrackSplineGraph {
  const y = 0.76;
  if (options.curveRadiusM) {
    const r = options.curveRadiusM;
    return new TrackSplineGraph({
      nodes: [
        { id: 'n0', position: [-120, y, -r] },
        { id: 'n1', position: [0, y, -r] },
        { id: 'n2', position: [0, y, r] },
      ],
      segments: [
        {
          id: 'seg_approach',
          fromNodeId: 'n0',
          toNodeId: 'n1',
          controlPoints: [
            [-120, y, -r],
            [-60, y, -r],
            [0, y, -r],
          ],
        },
        {
          id: 'seg_turn',
          fromNodeId: 'n1',
          toNodeId: 'n2',
          controlPoints: Array.from({ length: 9 }, (_, i) => {
            const theta = (i / 8) * Math.PI;
            return [Math.sin(theta) * r, y, -Math.cos(theta) * r] as [number, number, number];
          }),
        },
      ],
    });
  }

  return new TrackSplineGraph({
    nodes: [
      { id: 'n0', position: [-120, y, 0] },
      { id: 'n1', position: [0, y, 0] },
      { id: 'n2', position: [40, options.isRampExit ? 7.5 : y, 0] },
    ],
    segments: [
      {
        id: 'seg_approach',
        fromNodeId: 'n0',
        toNodeId: 'n1',
        controlPoints: [
          [-120, y, 0],
          [-60, y, 0],
          [0, y, 0],
        ],
      },
      {
        id: 'seg_target',
        fromNodeId: 'n1',
        toNodeId: 'n2',
        isRampExit: options.isRampExit,
        supportingStructureId: options.supportingStructureId,
        controlPoints: options.isRampExit
          ? [
              [0, y, 0],
              [14, 2.0, 0],
              [28, 4.6, 0],
              [40, 7.5, 0],
            ]
          : [
              [0, y, 0],
              [20, y, 0],
              [40, y, 0],
            ],
      },
    ],
  });
}

describe('TrainConsists & ArticulatedTrain (Derailment, Couplers & Dual Modes)', () => {
  it('spawns all 4 consists with exact socket coupler spacing, bogie curve yaw, and velocity-driven wheel rotation', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
    const graph = new TrackSplineGraph(createSprint2TestTrackDefinition());

    for (const consistId of ALL_TRAIN_CONSIST_IDS) {
      const spec = getTrainConsistSpec(consistId);
      const visuals = spec.cars.map((c) => createMockTrainVisual(c.assetId));
      const train = new ArticulatedTrain(pw, graph, {
        consistId,
        startSegmentId: 'seg_north_main',
        startS: 40,
        throttle: 2,
        carVisuals: visuals,
      });

      expect(train.cars.length).toBe(spec.cars.length);
      expect(train.couplers.length).toBe(spec.cars.length - 1);

      // Verify exact coupler spacing between car 0 and car 1
      const p0 = train.cars[0].body.translation();
      const p1 = train.cars[1].body.translation();
      const dist = Math.hypot(p0.x - p1.x, p0.y - p1.y, p0.z - p1.z);
      const expectedSpacing =
        Math.abs(spec.cars[0].rearCouplerZ) + Math.abs(spec.cars[1].frontCouplerZ) + 0.26;
      expect(dist).toBeCloseTo(expectedSpacing, 1);

      train.dispose();
    }

    // Verify bogie yaw on curve and wheel rotation proportional to velocity
    const curveTrain = new ArticulatedTrain(pw, graph, {
      consistId: 'bullet_express',
      startSegmentId: 'seg_east_bridge_curve',
      startS: 48,
      throttle: 1,
      launched: true,
      initialSpeedMps: 12,
      carVisuals: getTrainConsistSpec('bullet_express').cars.map((c) =>
        createMockTrainVisual(c.assetId),
      ),
    });

    pw.stepFixed(30);
    curveTrain.syncVisuals(30 / 60);

    const lead = curveTrain.leadCar;
    if (lead.state !== 'on_rail') {
      throw new Error(
        `Unexpected derailment: ${JSON.stringify(
          curveTrain.cars.map((c) => ({
            i: c.index,
            r: c.derailReason,
            seg: c.segmentId,
            s: c.s.toFixed(1),
            v: c.speedMps.toFixed(1),
          })),
        )}`,
      );
    }
    expect(lead.state).toBe('on_rail');
    expect(lead.wheelAngleRad).toBeGreaterThan(5.0);
    const bogieFront = lead.visual!.getPart('bogie_front')!;
    const wheel0 = lead.visual!.getPart('wheelset_0')!;
    expect(Math.abs(bogieFront.rotation.y)).toBeGreaterThan(0.02);
    expect(wheel0.rotation.x).toBeGreaterThan(5.0);

    curveTrain.dispose();
    pw.dispose();
  });

  it('Trigger (a): external collision impulse derails train & propagates via couplers', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
    const graph = createStraightWithRampOrCurveGraph({});

    // Heavy immovable concrete wall across the track at x = 10
    pw.createTrackedBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(10, 2.5, 0),
      [RAPIER.ColliderDesc.cuboid(1.5, 3.0, 4.0)],
      'static',
    );

    const train = new ArticulatedTrain(pw, graph, {
      consistId: 'heavy_freight',
      startSegmentId: 'seg_approach',
      startS: 105,
      throttle: 3,
      initialSpeedMps: 24,
      launched: true,
    });

    pw.stepFixed(90);

    expect(train.leadCar.state).toBe('derailed');
    expect(train.leadCar.derailReason).toBe('collision_impulse');
    expect(train.derailedCarCount).toBeGreaterThanOrEqual(2);
    expect(train.hasAnyNaN()).toBe(false);

    train.dispose();
    pw.dispose();
  });

  it('Trigger (b): curve overspeed centrifugal threshold derails Rocket Overdrive on tight turn while safe at Cruise', async () => {
    const graph = createStraightWithRampOrCurveGraph({ curveRadiusM: 28 });

    // 1. Slow Cruise speed (11 m/s -> 0.44g < 0.85g) stays safely on rail around R=28m curve
    const pwSlow = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
    const slowTrain = new ArticulatedTrain(pwSlow, graph, {
      consistId: 'heavy_freight',
      startSegmentId: 'seg_approach',
      startS: 105,
      throttle: 1,
      initialSpeedMps: 11,
      launched: true,
    });
    pwSlow.stepFixed(200);
    expect(slowTrain.leadCar.state).toBe('on_rail');
    slowTrain.dispose();
    pwSlow.dispose();

    // 2. Rocket Overdrive (throttle 4 -> 52 m/s on R=28m -> >6g) triggers curve_overspeed!
    const pwFast = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
    const fastTrain = new ArticulatedTrain(pwFast, graph, {
      consistId: 'bullet_express',
      startSegmentId: 'seg_approach',
      startS: 105,
      throttle: 4,
      initialSpeedMps: 42,
      launched: true,
    });
    pwFast.stepFixed(60);
    expect(fastTrain.leadCar.state).toBe('derailed');
    expect(fastTrain.leadCar.derailReason).toBe('curve_overspeed');
    fastTrain.dispose();
    pwFast.dispose();
  });

  it('Trigger (c): collapsed support structure immediately derails crossing train', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
    const graph = createStraightWithRampOrCurveGraph({ supportingStructureId: 'canyon_span_1' });

    const train = new ArticulatedTrain(pw, graph, {
      consistId: 'steam_northern',
      startSegmentId: 'seg_approach',
      startS: 112,
      throttle: 2,
      initialSpeedMps: 18,
      launched: true,
    });

    pw.stepFixed(45);
    expect(train.leadCar.segmentId).toBe('seg_target');
    expect(train.leadCar.state).toBe('on_rail');

    // Bridge span collapses underneath the train!
    graph.markStructureCollapsed('canyon_span_1');
    pw.stepFixed(45);

    expect(train.leadCar.state).toBe('derailed');
    expect(train.leadCar.derailReason).toBe('collapsed_structure');
    expect(train.leadCar.body.translation().y).toBeLessThan(0.76);

    train.dispose();
    pw.dispose();
  });

  it('Trigger (d): ramp exit launches train airborne and dead-end triggers exit derailment', async () => {
    const pwRamp = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
    const rampGraph = createStraightWithRampOrCurveGraph({ isRampExit: true });
    const rampTrain = new ArticulatedTrain(pwRamp, rampGraph, {
      consistId: 'tanker_boom',
      startSegmentId: 'seg_target',
      startS: 34,
      throttle: 4,
      initialSpeedMps: 36,
      launched: true,
    });

    pwRamp.stepFixed(25);
    expect(rampTrain.leadCar.state).toBe('derailed');
    expect(rampTrain.leadCar.derailReason).toBe('ramp_exit');
    expect(rampTrain.leadCar.body.translation().y).toBeGreaterThan(7.5);
    rampTrain.dispose();
    pwRamp.dispose();

    // Dead-end track exit
    const pwDead = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
    const deadGraph = createStraightWithRampOrCurveGraph({ isRampExit: false });
    const deadTrain = new ArticulatedTrain(pwDead, deadGraph, {
      consistId: 'heavy_freight',
      startSegmentId: 'seg_target',
      startS: 34,
      throttle: 2,
      initialSpeedMps: 16,
      launched: true,
    });

    pwDead.stepFixed(30);
    expect(deadTrain.leadCar.state).toBe('derailed');
    expect(deadTrain.leadCar.derailReason).toBe('dead_end');
    deadTrain.dispose();
    pwDead.dispose();
  });

  it('snaps Heavy Iron couplers under severe jackknife while preserving Cartoon Chaos slinkies & live mid-crash switching without NaNs', async () => {
    // 1. Heavy Iron: angled deflector barrier forces severe sideways jackknife and snaps couplers
    const pwHeavy = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
    const graphHeavy = createStraightWithRampOrCurveGraph({});
    const wedgeQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.85);
    pwHeavy.createTrackedBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(12, 2.5, 0.2)
        .setRotation({ x: wedgeQuat.x, y: wedgeQuat.y, z: wedgeQuat.z, w: wedgeQuat.w }),
      [RAPIER.ColliderDesc.cuboid(8.0, 3.0, 1.0)],
      'static',
    );
    const heavyTrain = new ArticulatedTrain(pwHeavy, graphHeavy, {
      consistId: 'heavy_freight',
      startSegmentId: 'seg_approach',
      startS: 105,
      throttle: 4,
      initialSpeedMps: 38,
      launched: true,
    });
    pwHeavy.stepFixed(180);
    expect(heavyTrain.derailedCarCount).toBeGreaterThanOrEqual(2);
    expect(heavyTrain.brokenCouplerCount).toBeGreaterThanOrEqual(1);
    expect(heavyTrain.hasAnyNaN()).toBe(false);
    heavyTrain.dispose();
    pwHeavy.dispose();

    // 2. Cartoon Chaos: unbreakable elastic slinky springs + live mid-crash Heavy Iron <-> Cartoon Chaos switching
    const pwLive = await PhysicsWorld.create({ initialMode: 'cartoon_chaos' });
    const graphLive = createStraightWithRampOrCurveGraph({});
    pwLive.createTrackedBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(12, 2.5, 0.2)
        .setRotation({ x: wedgeQuat.x, y: wedgeQuat.y, z: wedgeQuat.z, w: wedgeQuat.w }),
      [RAPIER.ColliderDesc.cuboid(8.0, 3.0, 1.0)],
      'static',
    );

    const liveTrain = new ArticulatedTrain(pwLive, graphLive, {
      consistId: 'tanker_boom',
      startSegmentId: 'seg_approach',
      startS: 105,
      throttle: 4,
      initialSpeedMps: 36,
      launched: true,
    });

    pwLive.stepFixed(45);
    expect(liveTrain.brokenCouplerCount).toBe(0);
    expect(liveTrain.couplers.every((c) => c.kind === 'elastic_slinky')).toBe(true);
    expect(liveTrain.couplers.some((c) => c.currentStretchM > 0.5)).toBe(true);
    expect(liveTrain.hasAnyNaN()).toBe(false);

    // Live mid-crash switch to Heavy Iron and back to Cartoon Chaos
    pwLive.setPhysicsMode('heavy_iron');
    expect(pwLive.rawWorld.gravity.y).toBeCloseTo(-9.81, 4);
    expect(liveTrain.couplers.some((c) => c.kind === 'stiff_breakable')).toBe(true);

    pwLive.stepFixed(20);
    expect(liveTrain.hasAnyNaN()).toBe(false);

    pwLive.setPhysicsMode('cartoon_chaos');
    expect(pwLive.rawWorld.gravity.y).toBeCloseTo(-6.2, 4);
    pwLive.stepFixed(60);
    expect(liveTrain.hasAnyNaN()).toBe(false);

    liveTrain.dispose();
    pwLive.dispose();
  });

  it('derails both trains cleanly on a head-on two-train collision (direction +1 vs -1)', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
    const graph = new TrackSplineGraph(createSprint2TestTrackDefinition());
    const northEntryLen = graph.getSegment('seg_north_entry')!.lengthM;
    const northMainLen = graph.getSegment('seg_north_main')!.lengthM;

    const trainA = new ArticulatedTrain(pw, graph, {
      consistId: 'heavy_freight',
      startSegmentId: 'seg_north_entry',
      startS: Math.max(0, northEntryLen - 6),
      throttle: 2,
      direction: 1,
      initialSpeedMps: 17,
      launched: true,
    });
    const trainB = new ArticulatedTrain(pw, graph, {
      consistId: 'steam_northern',
      startSegmentId: 'seg_north_main',
      startS: Math.max(0, northMainLen - 2),
      throttle: 2,
      direction: -1,
      initialSpeedMps: 17,
      launched: true,
    });

    expect(trainB.leadCar.s).toBeLessThanOrEqual(northMainLen);
    expect(trainB.leadCar.s).toBeCloseTo(northMainLen - 2, 4);

    pw.stepFixed(120);

    expect(trainA.leadCar.state).toBe('derailed');
    expect(trainB.leadCar.state).toBe('derailed');
    expect(trainA.leadCar.derailReason).toBe('collision_impulse');
    expect(trainB.leadCar.derailReason).toBe('collision_impulse');
    expect(trainA.hasAnyNaN()).toBe(false);
    expect(trainB.hasAnyNaN()).toBe(false);

    trainA.dispose();
    trainB.dispose();
    pw.dispose();
  });

  it('completes continuous Sprint 2 oval laps in heavy_iron at Throttles 1-2 with real target prop colliders and 0 collisions/derailments', async () => {
    const graph = new TrackSplineGraph(createSprint2TestTrackDefinition());
    const northEntryLen = graph.getSegment('seg_north_entry')!.lengthM;

    for (const throttle of [1, 2] as const) {
      for (const consistId of ALL_TRAIN_CONSIST_IDS) {
        const pw = await PhysicsWorld.create({
          initialMode: 'heavy_iron',
          createTabletopFloor: true,
        });
        const spawnedProps = spawnSprint2TargetPropColliders(pw, graph);
        expect(spawnedProps).toHaveLength(8);

        const speed = getTrainConsistSpec(consistId).throttleSpeedsMps[throttle];
        const train = new ArticulatedTrain(pw, graph, {
          consistId,
          startSegmentId: 'seg_north_entry',
          startS: Math.max(0, northEntryLen - 4),
          throttle,
          initialSpeedMps: speed,
          launched: true,
        });

        const carColliderHandles = new Set(train.cars.map((c) => c.collider.handle));
        let propTrainCollisionCount = 0;

        // Step enough ticks to traverse full ~450 m oval loop and verify zero train-prop contacts
        const lapTicks = Math.ceil((480 / speed) * 60);
        for (let tick = 0; tick < lapTicks; tick += 1) {
          pw.stepFixed(1);
          for (const prop of spawnedProps) {
            pw.rawWorld.contactPairsWith(prop.collider, (other) => {
              if (carColliderHandles.has(other.handle)) {
                propTrainCollisionCount += 1;
              }
            });
          }
        }

        expect(propTrainCollisionCount).toBe(0);
        expect(train.derailedCarCount).toBe(0);
        expect(train.cars.every((c) => c.state === 'on_rail')).toBe(true);
        expect(train.hasAnyNaN()).toBe(false);

        train.dispose();
        pw.dispose();
      }
    }
  });

  it('routes all 4 consists across sw_crossover=1 onto seg_crossover_ramp across Throttles 1-4 and launches at y >= 6.8 m', async () => {
    for (const consistId of ALL_TRAIN_CONSIST_IDS) {
      for (const throttle of [1, 2, 3, 4] as const) {
        const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
        const graph = new TrackSplineGraph(createSprint2TestTrackDefinition());
        graph.setSwitchBranch('sw_crossover', 1);

        const northEntryLen = graph.getSegment('seg_north_entry')!.lengthM;
        const train = new ArticulatedTrain(pw, graph, {
          consistId,
          startSegmentId: 'seg_north_entry',
          startS: Math.max(0, northEntryLen - 4),
          throttle,
          launched: true,
        });

        let launchedTick = -1;
        for (let tick = 0; tick < 60 * 12; tick += 1) {
          pw.stepFixed(1);
          if (train.leadCar.state === 'derailed') {
            launchedTick = tick;
            break;
          }
        }

        expect(launchedTick).toBeGreaterThanOrEqual(0);
        expect(train.leadCar.segmentId).toBe('seg_crossover_ramp');
        expect(train.leadCar.derailReason).toBe('ramp_exit');
        expect(train.leadCar.body.translation().y).toBeGreaterThanOrEqual(6.8);
        // Trailing cars must not derail on curve_overspeed on approach or ramp
        for (const car of train.cars) {
          expect(car.derailReason).not.toBe('curve_overspeed');
        }
        expect(train.hasAnyNaN()).toBe(false);

        train.dispose();
        pw.dispose();
      }
    }
  });

  it('routes sw_siding=1 at Throttle 2 cleanly to seg_dead_end_siding buffer stop (dead_end)', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
    const graph = new TrackSplineGraph(createSprint2TestTrackDefinition());
    graph.setSwitchBranch('sw_siding', 1);

    const southEastLen = graph.getSegment('seg_south_east')!.lengthM;
    const train = new ArticulatedTrain(pw, graph, {
      consistId: 'heavy_freight',
      startSegmentId: 'seg_south_east',
      startS: Math.max(0, southEastLen - 6),
      throttle: 2,
      initialSpeedMps: 17,
      launched: true,
    });

    for (let tick = 0; tick < 60 * 8; tick += 1) {
      pw.stepFixed(1);
      if (train.leadCar.state === 'derailed') {
        break;
      }
    }

    expect(train.leadCar.state).toBe('derailed');
    expect(train.leadCar.segmentId).toBe('seg_dead_end_siding');
    expect(train.leadCar.derailReason).toBe('dead_end');
    for (const car of train.cars) {
      expect(car.derailReason).not.toBe('curve_overspeed');
    }
    expect(train.hasAnyNaN()).toBe(false);

    train.dispose();
    pw.dispose();
  });

  it('clamps out-of-bounds spawn s and runs solo direction=-1 oncomingTrain at throttle 2 on seg_north_main for >= 360 ticks with 0 derailments', async () => {
    const pw = await PhysicsWorld.create({ initialMode: 'heavy_iron' });
    const graph = new TrackSplineGraph(createSprint2TestTrackDefinition());
    const northMain = graph.getSegment('seg_north_main')!;

    // 1. Out-of-bounds startS is clamped to sample.s in constructor
    const clampedTrain = new ArticulatedTrain(pw, graph, {
      consistId: 'heavy_freight',
      startSegmentId: 'seg_north_main',
      startS: northMain.lengthM + 25,
      throttle: 2,
      direction: -1,
      launched: false,
    });
    expect(clampedTrain.leadCar.s).toBeCloseTo(northMain.lengthM, 6);
    clampedTrain.dispose();

    // 2. Cleanly spawned oncoming train on seg_north_main at throttle 2 runs >= 360 ticks cleanly
    const oncoming = new ArticulatedTrain(pw, graph, {
      consistId: 'steam_northern',
      startSegmentId: 'seg_north_main',
      startS: Math.max(0, northMain.lengthM - 2),
      throttle: 2,
      direction: -1,
      launched: true,
    });
    expect(oncoming.leadCar.s).toBeLessThanOrEqual(northMain.lengthM);
    expect(oncoming.leadCar.s).toBeGreaterThanOrEqual(0);

    pw.stepFixed(1);
    const v1 = oncoming.leadCar.body.linvel();
    const speed1 = Math.hypot(v1.x, v1.y, v1.z);
    // Single 1/60 s step from rest at 8 m/s^2 should be ~0.13 m/s (no teleport velocity spike)
    expect(speed1).toBeLessThan(1.0);
    expect(oncoming.leadCar.state).toBe('on_rail');

    pw.stepFixed(360);
    expect(oncoming.derailedCarCount).toBe(0);
    expect(oncoming.cars.every((c) => c.state === 'on_rail')).toBe(true);
    expect(oncoming.hasAnyNaN()).toBe(false);

    oncoming.dispose();
    pw.dispose();
  });
});
