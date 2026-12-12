import * as THREE from 'three';
import { AssetLoader, type AssetInstance } from './assets/AssetLoader';
import type { PhysicsModeId, ThrottleLevel, TrainConsistId } from './core/types';
import { PhysicsWorld, RAPIER } from './physics/PhysicsWorld';
import { DioramaCamera } from './renderer/DioramaCamera';
import { DioramaPlinth } from './renderer/DioramaPlinth';
import { RenderRig } from './renderer/RenderRig';
import { createSprint2TestTrackDefinition } from './tracks/Sprint2TestTrack';
import { buildTrackMeshes } from './tracks/TrackMeshBuilder';
import { TrackSplineGraph } from './tracks/TrackSplineGraph';
import { ArticulatedTrain } from './trains/ArticulatedTrain';
import { ALL_TRAIN_CONSIST_IDS } from './trains/TrainConsists';

interface DynamicPropRecord {
  body: RAPIER.RigidBody;
  visual: AssetInstance;
}

interface GameDebugApi {
  getState: () => {
    mode: PhysicsModeId;
    consistId: TrainConsistId;
    throttle: ThrottleLevel;
    launched: boolean;
    spanCollapsed: boolean;
    switches: Array<{ id: string; activeBranchIndex: 0 | 1 }>;
    cars: Array<{
      index: number;
      assetId: string;
      state: string;
      derailReason: string;
      segmentId: string;
      s: number;
      speedMps: number;
      wheelAngleRad: number;
      position: [number, number, number];
    }>;
    couplers: Array<{
      index: number;
      kind: string;
      broken: boolean;
      stretchM: number;
      jackknifeAngleRad: number;
    }>;
    oncomingActive: boolean;
    nanDetected: boolean;
    totalBodies: number;
    activeDynamicBodies: number;
  };
  launch: () => void;
  stop: () => void;
  reset: () => Promise<void>;
  setMode: (mode: PhysicsModeId) => void;
  setThrottle: (level: ThrottleLevel) => void;
  setConsist: (consistId: TrainConsistId) => Promise<void>;
  toggleSwitch: (switchId?: string) => 0 | 1;
  spawnOncoming: () => Promise<void>;
  collapseSpan: () => void;
}

declare global {
  interface Window {
    __GAME_DEBUG__?: GameDebugApi;
  }
}

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) {
    throw new Error('Missing #app root container');
  }

  const aspect = Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight);
  const dioramaCamera = new DioramaCamera(aspect);
  dioramaCamera.setPose({
    target: [0, 3.5, 0],
    azimuthDeg: 38,
    elevationDeg: 28,
    distance: 108,
    immediate: true,
  });

  const renderRig = new RenderRig({
    container,
    camera: dioramaCamera.camera,
    tiltShiftEnabled: true,
  });
  dioramaCamera.attachDomEvents(renderRig.renderer.domElement);

  const plinth = new DioramaPlinth({ includeCalibrationShowcase: false });
  renderRig.scene.add(plinth.root);

  const assetLoader = new AssetLoader({
    baseUrl: './assets/',
    anisotropy: Math.min(8, renderRig.renderer.capabilities.getMaxAnisotropy()),
  });

  const physicsWorld = await PhysicsWorld.create({
    initialMode: 'heavy_iron',
    createTabletopFloor: true,
  });

  const trackGraph = new TrackSplineGraph(createSprint2TestTrackDefinition());
  const trackBundle = buildTrackMeshes(trackGraph, {
    textureBaseUrl: './assets/textures/',
  });
  renderRig.scene.add(trackBundle.root);

  // Decorative bridge girder visuals beneath the collapsible East curve span
  const scenicGroup = new THREE.Group();
  scenicGroup.name = 'Sprint2ScenicGroup';
  renderRig.scene.add(scenicGroup);

  const dynamicGroup = new THREE.Group();
  dynamicGroup.name = 'Sprint2DynamicEntities';
  renderRig.scene.add(dynamicGroup);

  // Preload catalog & core assets so train/prop spawning is snappy
  let assetsReady = false;
  try {
    await assetLoader.preloadAll([
      'loco_diesel_heavy',
      'loco_bullet_hsr',
      'loco_steam_express',
      'car_steam_tender',
      'car_bullet_coach',
      'car_boxcar_freight',
      'car_tanker_fuel',
      'car_flatbed_containers',
      'car_hopper_coal',
      'prop_shipping_container',
      'prop_concrete_barrier',
      'prop_fuel_barrel_cluster',
      'prop_bowling_pin_giant',
      'prop_watermelon_giant',
      'prop_pine_tree',
      'prop_signal_gantry',
    ]);
    assetsReady = true;
  } catch (err) {
    console.error('Failed to preload assets:', err);
  }

  if (assetsReady) {
    const gantry = await assetLoader.instantiateAsset('prop_signal_gantry');
    gantry.root.position.set(-22, 0, -34);
    gantry.root.rotation.y = Math.PI * 0.5;
    scenicGroup.add(gantry.root);

    for (const [tx, tz] of [
      [-60, -45],
      [-55, 45],
      [62, -48],
      [60, 48],
      [-8, -18],
      [48, -12],
    ]) {
      const tree = await assetLoader.instantiateAsset('prop_pine_tree');
      tree.root.position.set(tx, 0, tz);
      scenicGroup.add(tree.root);
    }
  }

  let selectedConsist: TrainConsistId = 'heavy_freight';
  let selectedThrottle: ThrottleLevel = 2;
  let primaryTrain: ArticulatedTrain | null = null;
  let oncomingTrain: ArticulatedTrain | null = null;
  const dynamicProps: DynamicPropRecord[] = [];
  let spanCollapsed = false;

  const spawnStaticBufferStopColliders = (): void => {
    for (const stop of trackBundle.bufferStops) {
      const [hx, hy, hz] = stop.halfExtents;
      const bodyDesc = RAPIER.RigidBodyDesc.fixed()
        .setTranslation(stop.position.x, stop.position.y + hy, stop.position.z)
        .setRotation({
          x: stop.quaternion.x,
          y: stop.quaternion.y,
          z: stop.quaternion.z,
          w: stop.quaternion.w,
        });
      physicsWorld.createTrackedBody(
        bodyDesc,
        [RAPIER.ColliderDesc.cuboid(hx, hy, hz)],
        'static',
      );
    }
  };

  const spawnTargetProps = async (): Promise<void> => {
    if (!assetsReady) return;

    // Target cluster in jump-ramp landing zone (clear of East curve) & siding
    const rampTipPos = trackGraph.getNode('n_ramp_tip')?.position ?? [71.8, 6.8, -41.1];
    const deadEndPos = trackGraph.getNode('n_dead_end')?.position ?? [-48, 0.76, 56];
    const placements: Array<{ id: string; x: number; y: number; z: number; rotY?: number }> = [
      { id: 'prop_bowling_pin_giant', x: rampTipPos[0] + 22, y: 0, z: rampTipPos[2] + 3 },
      { id: 'prop_bowling_pin_giant', x: rampTipPos[0] + 25, y: 0, z: rampTipPos[2] + 1.5 },
      { id: 'prop_bowling_pin_giant', x: rampTipPos[0] + 25, y: 0, z: rampTipPos[2] + 4.5 },
      { id: 'prop_fuel_barrel_cluster', x: rampTipPos[0] + 21, y: 0, z: rampTipPos[2] + 1 },
      { id: 'prop_fuel_barrel_cluster', x: rampTipPos[0] + 28, y: 0, z: rampTipPos[2] + 3 },
      { id: 'prop_shipping_container', x: rampTipPos[0] + 29, y: 0, z: rampTipPos[2] + 6, rotY: 0.4 },
      { id: 'prop_watermelon_giant', x: rampTipPos[0] + 26, y: 0, z: rampTipPos[2] + 6 },
      { id: 'prop_concrete_barrier', x: deadEndPos[0] - 4, y: 0, z: deadEndPos[2], rotY: 1.57 },
    ];

    for (const item of placements) {
      const visual = await assetLoader.instantiateAsset(item.id);
      const entry = assetLoader.getEntry(item.id);
      const rot = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        item.rotY ?? 0,
      );
      const colSpec = entry?.collision;
      const colliderDescs: RAPIER.ColliderDesc[] = [];
      if (colSpec?.kind === 'cylinder' && colSpec.radius && colSpec.halfHeight) {
        const c = colSpec.center ?? [0, colSpec.halfHeight, 0];
        colliderDescs.push(
          RAPIER.ColliderDesc.cylinder(colSpec.halfHeight, colSpec.radius)
            .setTranslation(c[0], c[1], c[2])
            .setMass(entry?.massKg ?? 1000),
        );
      } else {
        const he = colSpec?.halfExtents ?? [1, 1, 1];
        const c = colSpec?.center ?? [0, he[1], 0];
        colliderDescs.push(
          RAPIER.ColliderDesc.cuboid(he[0], he[1], he[2])
            .setTranslation(c[0], c[1], c[2])
            .setMass(entry?.massKg ?? 2000),
        );
      }

      const { body } = physicsWorld.createTrackedBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(item.x, item.y, item.z)
          .setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w }),
        colliderDescs,
        'debris',
      );
      visual.root.position.set(item.x, item.y, item.z);
      visual.root.quaternion.copy(rot);
      dynamicGroup.add(visual.root);
      dynamicProps.push({ body, visual });
    }
  };

  const resetScene = async (autoLaunch = false): Promise<void> => {
    primaryTrain?.dispose();
    primaryTrain = null;
    oncomingTrain?.dispose();
    oncomingTrain = null;
    dynamicProps.length = 0;
    dynamicGroup.clear();

    trackGraph.resetCollapsedStructures();
    spanCollapsed = false;
    physicsWorld.reset();

    spawnStaticBufferStopColliders();
    await spawnTargetProps();

    const visuals = assetsReady
      ? await ArticulatedTrain.loadConsistVisuals(assetLoader, selectedConsist)
      : undefined;

    const northEntrySeg = trackGraph.getSegment('seg_north_entry');
    const primaryStartS = Math.max(0, (northEntrySeg?.lengthM ?? 62) - 4);

    primaryTrain = new ArticulatedTrain(physicsWorld, trackGraph, {
      consistId: selectedConsist,
      startSegmentId: 'seg_north_entry',
      startS: primaryStartS,
      throttle: selectedThrottle,
      direction: 1,
      launched: autoLaunch,
      carVisuals: visuals?.carVisuals,
      cargoVisuals: visuals?.cargoVisuals,
    });
    dynamicGroup.add(primaryTrain.visualGroup);
    updateBadge();
  };

  const spawnOncomingTrain = async (): Promise<void> => {
    if (oncomingTrain) {
      oncomingTrain.dispose();
      dynamicGroup.remove(oncomingTrain.visualGroup);
      oncomingTrain = null;
    }
    const consistId: TrainConsistId = 'steam_northern';
    const visuals = assetsReady
      ? await ArticulatedTrain.loadConsistVisuals(assetLoader, consistId)
      : undefined;
    const northMainSeg = trackGraph.getSegment('seg_north_main');
    const oncomingStartS = Math.max(0, (northMainSeg?.lengthM ?? 46) - 2);
    oncomingTrain = new ArticulatedTrain(physicsWorld, trackGraph, {
      consistId,
      startSegmentId: 'seg_north_main',
      startS: oncomingStartS,
      throttle: 3,
      direction: -1,
      launched: true,
      carVisuals: visuals?.carVisuals,
      cargoVisuals: visuals?.cargoVisuals,
    });
    dynamicGroup.add(oncomingTrain.visualGroup);
    updateBadge();
  };

  // Sprint 2 temporary developer controls HUD
  const badge = document.createElement('div');
  badge.className = 'rig-badge';
  badge.style.flexWrap = 'wrap';
  badge.style.maxWidth = 'calc(100vw - 32px)';

  const statusLabel = document.createElement('span');
  const launchBtn = document.createElement('button');
  const resetBtn = document.createElement('button');
  const consistBtn = document.createElement('button');
  const throttleBtn = document.createElement('button');
  const switchCrossBtn = document.createElement('button');
  const switchSidingBtn = document.createElement('button');
  const modeBtn = document.createElement('button');
  const oncomingBtn = document.createElement('button');
  const collapseBtn = document.createElement('button');
  const lensBtn = document.createElement('button');

  const updateBadge = (): void => {
    const modeLabel = physicsWorld.mode === 'heavy_iron' ? 'Heavy Iron' : 'Cartoon Chaos';
    const crossSw = trackGraph.getSwitch('sw_crossover')?.activeBranchIndex ?? 0;
    const sidingSw = trackGraph.getSwitch('sw_siding')?.activeBranchIndex ?? 0;
    const derailed = primaryTrain?.derailedCarCount ?? 0;
    const snapped = primaryTrain?.brokenCouplerCount ?? 0;
    const speed = primaryTrain?.leadCar.speedMps ?? 0;

    statusLabel.textContent =
      `Consist: ${selectedConsist} | v=${speed.toFixed(1)}m/s | Derailed=${derailed} | Snapped=${snapped} | ${modeLabel}`;
    launchBtn.textContent = primaryTrain?.launched ? 'Stop (Space)' : 'Launch! (Space)';
    resetBtn.textContent = 'Reset (R)';
    consistBtn.textContent = `Train: ${selectedConsist} (C)`;
    throttleBtn.textContent = `Throttle: T${selectedThrottle}${selectedThrottle === 4 ? ' ROCKET' : ''} (1-4)`;
    switchCrossBtn.textContent = `Ramp Switch: ${crossSw === 0 ? 'OVAL' : 'JUMP RAMP'} (T)`;
    switchSidingBtn.textContent = `Siding: ${sidingSw === 0 ? 'OVAL' : 'BUFFER'} (Y)`;
    modeBtn.textContent = `Mode: ${modeLabel} (P)`;
    oncomingBtn.textContent = 'Oncoming Train (O)';
    collapseBtn.textContent = spanCollapsed ? 'Span: COLLAPSED (B)' : 'Collapse Bridge (B)';
    lensBtn.textContent = `Tilt-Shift: ${renderRig.isTiltShiftEnabled ? 'ON' : 'OFF'} (L)`;
  };

  const toggleLaunch = (): void => {
    if (!primaryTrain) return;
    if (primaryTrain.launched) {
      primaryTrain.stop();
    } else {
      primaryTrain.launch(selectedThrottle);
    }
    updateBadge();
  };

  const toggleMode = (): void => {
    const next: PhysicsModeId =
      physicsWorld.mode === 'heavy_iron' ? 'cartoon_chaos' : 'heavy_iron';
    physicsWorld.setPhysicsMode(next);
    updateBadge();
  };

  const cycleConsist = async (): Promise<void> => {
    const idx = ALL_TRAIN_CONSIST_IDS.indexOf(selectedConsist);
    selectedConsist = ALL_TRAIN_CONSIST_IDS[(idx + 1) % ALL_TRAIN_CONSIST_IDS.length];
    await resetScene(false);
  };

  const setThrottle = (level: ThrottleLevel): void => {
    selectedThrottle = level;
    primaryTrain?.setThrottle(level);
    updateBadge();
  };

  const toggleCrossSwitch = (): 0 | 1 => {
    const next = trackGraph.toggleSwitch('sw_crossover');
    updateBadge();
    return next;
  };

  const toggleSidingSwitch = (): 0 | 1 => {
    const next = trackGraph.toggleSwitch('sw_siding');
    updateBadge();
    return next;
  };

  const toggleCollapseSpan = (): void => {
    if (spanCollapsed) {
      trackGraph.restoreStructure('test_bridge_span');
      spanCollapsed = false;
    } else {
      trackGraph.markStructureCollapsed('test_bridge_span');
      spanCollapsed = true;
    }
    updateBadge();
  };

  launchBtn.addEventListener('click', toggleLaunch);
  resetBtn.addEventListener('click', () => {
    void resetScene(false);
  });
  consistBtn.addEventListener('click', () => {
    void cycleConsist();
  });
  throttleBtn.addEventListener('click', () => {
    const next = ((selectedThrottle % 4) + 1) as ThrottleLevel;
    setThrottle(next);
  });
  switchCrossBtn.addEventListener('click', () => {
    toggleCrossSwitch();
  });
  switchSidingBtn.addEventListener('click', () => {
    toggleSidingSwitch();
  });
  modeBtn.addEventListener('click', toggleMode);
  oncomingBtn.addEventListener('click', () => {
    void spawnOncomingTrain();
  });
  collapseBtn.addEventListener('click', toggleCollapseSpan);
  lensBtn.addEventListener('click', () => {
    renderRig.setTiltShiftEnabled(!renderRig.isTiltShiftEnabled);
    updateBadge();
  });

  badge.append(
    statusLabel,
    launchBtn,
    resetBtn,
    consistBtn,
    throttleBtn,
    switchCrossBtn,
    switchSidingBtn,
    modeBtn,
    oncomingBtn,
    collapseBtn,
    lensBtn,
  );
  container.appendChild(badge);

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      e.preventDefault();
      toggleLaunch();
    } else if (e.key === 'r' || e.key === 'R') {
      void resetScene(false);
    } else if (e.key === 'p' || e.key === 'P') {
      toggleMode();
    } else if (e.key === 't' || e.key === 'T') {
      toggleCrossSwitch();
    } else if (e.key === 'y' || e.key === 'Y') {
      toggleSidingSwitch();
    } else if (e.key === 'c' || e.key === 'C') {
      void cycleConsist();
    } else if (e.key === 'o' || e.key === 'O') {
      void spawnOncomingTrain();
    } else if (e.key === 'b' || e.key === 'B') {
      toggleCollapseSpan();
    } else if (e.key === 'l' || e.key === 'L') {
      renderRig.setTiltShiftEnabled(!renderRig.isTiltShiftEnabled);
      updateBadge();
    } else if (e.key === '1') {
      setThrottle(1);
    } else if (e.key === '2') {
      setThrottle(2);
    } else if (e.key === '3') {
      setThrottle(3);
    } else if (e.key === '4') {
      setThrottle(4);
    }
  });

  await resetScene(false);

  window.__GAME_DEBUG__ = {
    getState: () => ({
      mode: physicsWorld.mode,
      consistId: selectedConsist,
      throttle: selectedThrottle,
      launched: primaryTrain?.launched ?? false,
      spanCollapsed,
      switches: trackGraph.getSwitches().map((s) => ({
        id: s.id,
        activeBranchIndex: s.activeBranchIndex,
      })),
      cars: (primaryTrain?.cars ?? []).map((c) => {
        const p = c.body.translation();
        return {
          index: c.index,
          assetId: c.spec.assetId,
          state: c.state,
          derailReason: c.derailReason,
          segmentId: c.segmentId,
          s: c.s,
          speedMps: c.speedMps,
          wheelAngleRad: c.wheelAngleRad,
          position: [p.x, p.y, p.z],
        };
      }),
      couplers: (primaryTrain?.couplers ?? []).map((cp) => ({
        index: cp.index,
        kind: cp.kind,
        broken: cp.broken,
        stretchM: cp.currentStretchM,
        jackknifeAngleRad: cp.jackknifeAngleRad,
      })),
      oncomingActive: oncomingTrain !== null,
      nanDetected: (primaryTrain?.hasAnyNaN() ?? false) || (oncomingTrain?.hasAnyNaN() ?? false),
      totalBodies: physicsWorld.totalRigidBodyCount,
      activeDynamicBodies: physicsWorld.activeDynamicBodyCount,
    }),
    launch: () => primaryTrain?.launch(selectedThrottle),
    stop: () => primaryTrain?.stop(),
    reset: () => resetScene(false),
    setMode: (m) => {
      physicsWorld.setPhysicsMode(m);
      updateBadge();
    },
    setThrottle,
    setConsist: async (id) => {
      selectedConsist = id;
      await resetScene(false);
    },
    toggleSwitch: (id = 'sw_crossover') => {
      const next = trackGraph.toggleSwitch(id);
      updateBadge();
      return next;
    },
    spawnOncoming: () => spawnOncomingTrain(),
    collapseSpan: toggleCollapseSpan,
  };

  window.addEventListener('resize', () => {
    renderRig.resize(window.innerWidth, window.innerHeight);
  });

  let lastTimeMs = performance.now();
  let hudRefreshAccum = 0;

  const animate = (nowMs: number): void => {
    requestAnimationFrame(animate);
    const dt = Math.min(0.1, Math.max(0, (nowMs - lastTimeMs) / 1000));
    lastTimeMs = nowMs;

    physicsWorld.step(dt);
    primaryTrain?.syncVisuals(dt);
    oncomingTrain?.syncVisuals(dt);
    trackBundle.syncWithGraph(dt);

    for (const prop of dynamicProps) {
      if (!prop.body.isValid() || !prop.body.isEnabled()) {
        prop.visual.root.visible = false;
        continue;
      }
      const p = prop.body.translation();
      const r = prop.body.rotation();
      prop.visual.root.visible = true;
      prop.visual.root.position.set(p.x, p.y, p.z);
      prop.visual.root.quaternion.set(r.x, r.y, r.z, r.w);
    }

    hudRefreshAccum += dt;
    if (hudRefreshAccum >= 0.12) {
      hudRefreshAccum = 0;
      updateBadge();
    }

    dioramaCamera.update(dt);
    renderRig.render(dt);
  };

  requestAnimationFrame(animate);
}

void bootstrap();
