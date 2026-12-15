import { AssetLoader } from './assets/AssetLoader';
import { SoundEngine, type SoundEngineStats } from './audio/SoundEngine';
import type {
  HotspotObstacleKind,
  PhysicsModeId,
  StageId,
  ThrottleLevel,
  TrainConsistId,
} from './core/types';
import { PhysicsWorld } from './physics/PhysicsWorld';
import { CameraDirector, type CameraModeId } from './renderer/CameraDirector';
import { DioramaCamera } from './renderer/DioramaCamera';
import { DioramaPlinth } from './renderer/DioramaPlinth';
import { RenderRig } from './renderer/RenderRig';
import {
  ALL_STAGE_IDS,
  STAGE_ASSET_PRELOAD_IDS,
  type StageDestructionStats,
  StageManager,
} from './stages/StageManager';
import { ALL_TRAIN_CONSIST_IDS } from './trains/TrainConsists';
import { CrashVfxManager } from './vfx/CrashVfxManager';

interface GameDebugApi {
  getState: () => {
    stageId: StageId;
    mode: PhysicsModeId;
    consistId: TrainConsistId;
    throttle: ThrottleLevel;
    launched: boolean;
    cameraMode: CameraModeId;
    cameraPosition: [number, number, number];
    bulletTime: boolean;
    timeScale: number;
    muted: boolean;
    vfxAllocated: number;
    vfxActive: number;
    soundStats: Readonly<SoundEngineStats>;
    switches: Array<{ id: string; activeBranchIndex: 0 | 1 }>;
    hotspots: Array<{ id: string; label: string; kind: HotspotObstacleKind }>;
    stats: StageDestructionStats;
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
  setStage: (stageId: StageId) => Promise<void>;
  setMode: (mode: PhysicsModeId) => void;
  setThrottle: (level: ThrottleLevel) => void;
  setConsist: (consistId: TrainConsistId) => Promise<void>;
  toggleSwitch: (switchId?: string) => 0 | 1;
  cycleHotspot: (slotId?: string) => Promise<HotspotObstacleKind>;
  setHotspot: (slotId: string, kind: HotspotObstacleKind) => Promise<void>;
  spawnOncoming: () => Promise<void>;
  collapseSpan: (structureId?: string) => void;
  triggerHorn: () => boolean;
  setMuted: (muted: boolean) => void;
  setCameraMode: (mode: CameraModeId) => void;
  setBulletTime: (enabled: boolean) => void;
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
    target: [0, 9.0, -14],
    azimuthDeg: 34,
    elevationDeg: 27,
    distance: 118,
    immediate: true,
  });

  const cameraDirector = new CameraDirector(dioramaCamera, {
    initialMode: 'helicopter_orbit',
    autoImpactSlowMoEnabled: true,
  });

  const renderRig = new RenderRig({
    container,
    camera: dioramaCamera.camera,
    tiltShiftEnabled: true,
  });
  dioramaCamera.attachDomEvents(renderRig.renderer.domElement);

  const plinth = new DioramaPlinth({ includeCalibrationShowcase: false });
  renderRig.scene.add(plinth.root);

  const vfxManager = new CrashVfxManager();
  renderRig.scene.add(vfxManager.root);

  const soundEngine = new SoundEngine();
  soundEngine.attachGestureUnlock(window);

  const assetLoader = new AssetLoader({
    baseUrl: './assets/',
    anisotropy: Math.min(8, renderRig.renderer.capabilities.getMaxAnisotropy()),
  });

  const physicsWorld = await PhysicsWorld.create({
    initialMode: 'heavy_iron',
    createTabletopFloor: true,
  });

  let assetsReady = false;
  try {
    await assetLoader.preloadAll(STAGE_ASSET_PRELOAD_IDS);
    assetsReady = true;
  } catch (err) {
    console.error('Failed to preload assets:', err);
  }

  const stageManager = new StageManager(physicsWorld, {
    assetLoader: assetsReady ? assetLoader : null,
    textureBaseUrl: './assets/textures/',
    camera: dioramaCamera,
    cameraDirector,
    vfxManager,
    soundEngine,
    useVisualMeshes: true,
  });
  renderRig.scene.add(stageManager.root);

  // Sprint 4 temporary developer controls HUD (replaced by Sprint 5 KidHud)
  const badge = document.createElement('div');
  badge.className = 'rig-badge';
  badge.style.flexWrap = 'wrap';
  badge.style.maxWidth = 'calc(100vw - 32px)';

  const statusLabel = document.createElement('span');
  const stageBtn = document.createElement('button');
  const launchBtn = document.createElement('button');
  const resetBtn = document.createElement('button');
  const consistBtn = document.createElement('button');
  const throttleBtn = document.createElement('button');
  const hornBtn = document.createElement('button');
  const switchPrimaryBtn = document.createElement('button');
  const hotspotBtn = document.createElement('button');
  const modeBtn = document.createElement('button');
  const cameraBtn = document.createElement('button');
  const slowMoBtn = document.createElement('button');
  const muteBtn = document.createElement('button');
  const oncomingBtn = document.createElement('button');
  const collapseBtn = document.createElement('button');
  const lensBtn = document.createElement('button');

  const updateBadge = (): void => {
    const modeLabel = physicsWorld.mode === 'heavy_iron' ? 'Heavy Iron' : 'Cartoon Chaos';
    const primary = stageManager.activePrimaryTrain;
    const derailed = primary?.derailedCarCount ?? 0;
    const speed = primary?.leadCar.speedMps ?? 0;
    const stats = stageManager.destructionStats;
    const switches = stageManager.activeTrackGraph?.getSwitches() ?? [];
    const firstSwitch = switches[0];
    const firstSlot = stageManager.getHotspotSlots()[0];
    const firstSlotKind = firstSlot ? stageManager.getHotspotKind(firstSlot.id) : 'none';

    statusLabel.textContent =
      `[${stageManager.stageId}] ${stageManager.consistId} | v=${speed.toFixed(1)}m/s | Derailed=${derailed} | Score=${stats.score} | VFX=${vfxManager.getActiveParticleCount()}/${vfxManager.getTotalAllocatedInstances()} | ${modeLabel}`;
    stageBtn.textContent = `Stage: ${stageManager.stageBlueprint.name} (G)`;
    launchBtn.textContent = primary?.launched ? 'Stop (Space)' : 'Launch! (Space)';
    resetBtn.textContent = 'Reset (R)';
    consistBtn.textContent = `Train: ${stageManager.consistId} (C)`;
    throttleBtn.textContent = `Throttle: T${stageManager.throttle}${stageManager.throttle === 4 ? ' ROCKET' : ''} (1-4)`;
    hornBtn.textContent = 'Horn! (H)';
    switchPrimaryBtn.textContent = firstSwitch
      ? `Switch: ${firstSwitch.activeBranchIndex === 0 ? 'MAIN' : 'BRANCH'} (T)`
      : 'Switch (T)';
    hotspotBtn.textContent = firstSlot
      ? `Hotspot: ${firstSlotKind} (X)`
      : 'Hotspot (X)';
    modeBtn.textContent = `Mode: ${modeLabel} (P)`;
    cameraBtn.textContent = `Cam: ${cameraDirector.getMode()} (V)`;
    slowMoBtn.textContent = `Slow-Mo: ${cameraDirector.isBulletTimeEnabled() ? '0.25x' : '1.0x'} (F)`;
    muteBtn.textContent = `Audio: ${soundEngine.isMuted() ? 'MUTED' : 'ON'} (M)`;
    oncomingBtn.textContent = 'Oncoming Train (O)';
    collapseBtn.textContent = `Collapse Bridge (${stats.collapsedBridges}) (B)`;
    lensBtn.textContent = `Tilt-Shift: ${renderRig.isTiltShiftEnabled ? 'ON' : 'OFF'} (L)`;
  };

  const toggleLaunch = (): void => {
    const primary = stageManager.activePrimaryTrain;
    if (!primary) return;
    if (primary.launched) {
      stageManager.stopPrimaryTrain();
    } else {
      stageManager.launchPrimaryTrain();
    }
    updateBadge();
  };

  const toggleMode = (): void => {
    const next: PhysicsModeId =
      physicsWorld.mode === 'heavy_iron' ? 'cartoon_chaos' : 'heavy_iron';
    stageManager.setPhysicsMode(next);
    updateBadge();
  };

  const cycleStage = async (): Promise<void> => {
    const idx = ALL_STAGE_IDS.indexOf(stageManager.stageId);
    const nextId = ALL_STAGE_IDS[(idx + 1) % ALL_STAGE_IDS.length];
    await stageManager.loadStage(nextId);
    updateBadge();
  };

  const cycleConsist = async (): Promise<void> => {
    const idx = ALL_TRAIN_CONSIST_IDS.indexOf(stageManager.consistId);
    const nextConsist = ALL_TRAIN_CONSIST_IDS[(idx + 1) % ALL_TRAIN_CONSIST_IDS.length];
    await stageManager.setConsist(nextConsist, false);
    updateBadge();
  };

  const setThrottle = (level: ThrottleLevel): void => {
    stageManager.setThrottle(level);
    updateBadge();
  };

  const toggleSwitchByIndex = (index = 0): 0 | 1 => {
    const switches = stageManager.activeTrackGraph?.getSwitches() ?? [];
    const target = switches[index] ?? switches[0];
    if (!target) return 0;
    const next = stageManager.toggleSwitch(target.id);
    updateBadge();
    return next;
  };

  const cycleFirstHotspot = async (): Promise<HotspotObstacleKind> => {
    const first = stageManager.getHotspotSlots()[0];
    if (!first) return 'none';
    const next = await stageManager.cycleHotspot(first.id);
    updateBadge();
    return next;
  };

  const collapseFirstSpan = (structureId?: string): void => {
    const bridge = stageManager.activeBridgeSystem;
    if (!bridge) return;
    const targetId = structureId ?? bridge.spans[0]?.config.structureId;
    if (targetId) {
      bridge.collapseSpan(targetId);
      updateBadge();
    }
  };

  stageBtn.addEventListener('click', () => {
    void cycleStage();
  });
  launchBtn.addEventListener('click', toggleLaunch);
  resetBtn.addEventListener('click', () => {
    void stageManager.resetStage(false).then(updateBadge);
  });
  consistBtn.addEventListener('click', () => {
    void cycleConsist();
  });
  throttleBtn.addEventListener('click', () => {
    const next = ((stageManager.throttle % 4) + 1) as ThrottleLevel;
    setThrottle(next);
  });
  hornBtn.addEventListener('click', () => {
    soundEngine.triggerHorn(stageManager.consistId, physicsWorld.mode);
  });
  switchPrimaryBtn.addEventListener('click', () => {
    toggleSwitchByIndex(0);
  });
  hotspotBtn.addEventListener('click', () => {
    void cycleFirstHotspot();
  });
  modeBtn.addEventListener('click', toggleMode);
  cameraBtn.addEventListener('click', () => {
    cameraDirector.cycleMode();
    updateBadge();
  });
  slowMoBtn.addEventListener('click', () => {
    cameraDirector.toggleBulletTime();
    updateBadge();
  });
  muteBtn.addEventListener('click', () => {
    soundEngine.toggleMuted();
    updateBadge();
  });
  oncomingBtn.addEventListener('click', () => {
    void stageManager.spawnOncomingTrain().then(updateBadge);
  });
  collapseBtn.addEventListener('click', () => {
    collapseFirstSpan();
  });
  lensBtn.addEventListener('click', () => {
    renderRig.setTiltShiftEnabled(!renderRig.isTiltShiftEnabled);
    updateBadge();
  });

  badge.append(
    statusLabel,
    stageBtn,
    launchBtn,
    resetBtn,
    consistBtn,
    throttleBtn,
    hornBtn,
    switchPrimaryBtn,
    hotspotBtn,
    modeBtn,
    cameraBtn,
    slowMoBtn,
    muteBtn,
    oncomingBtn,
    collapseBtn,
    lensBtn,
  );
  container.appendChild(badge);

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      e.preventDefault();
      toggleLaunch();
    } else if (e.key === 'g' || e.key === 'G') {
      void cycleStage();
    } else if (e.key === 'r' || e.key === 'R') {
      void stageManager.resetStage(false).then(updateBadge);
    } else if (e.key === 'p' || e.key === 'P') {
      toggleMode();
    } else if (e.key === 'h' || e.key === 'H') {
      soundEngine.triggerHorn(stageManager.consistId, physicsWorld.mode);
    } else if (e.key === 'v' || e.key === 'V') {
      cameraDirector.cycleMode();
      updateBadge();
    } else if (e.key === 'f' || e.key === 'F') {
      cameraDirector.toggleBulletTime();
      updateBadge();
    } else if (e.key === 'm' || e.key === 'M') {
      soundEngine.toggleMuted();
      updateBadge();
    } else if (e.key === 't' || e.key === 'T') {
      toggleSwitchByIndex(0);
    } else if (e.key === 'y' || e.key === 'Y') {
      toggleSwitchByIndex(1);
    } else if (e.key === 'x' || e.key === 'X') {
      void cycleFirstHotspot();
    } else if (e.key === 'c' || e.key === 'C') {
      void cycleConsist();
    } else if (e.key === 'o' || e.key === 'O') {
      void stageManager.spawnOncomingTrain().then(updateBadge);
    } else if (e.key === 'b' || e.key === 'B') {
      collapseFirstSpan();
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

  await stageManager.loadStage('canyon_bridge', { applyCameraPose: true });
  dioramaCamera.syncImmediate();
  cameraDirector.onStageReset(stageManager.activePrimaryTrain, stageManager.stageBlueprint.cameraPose);
  updateBadge();

  window.__GAME_DEBUG__ = {
    getState: () => {
      const primary = stageManager.activePrimaryTrain;
      const oncoming = stageManager.activeOncomingTrain;
      const camPos = cameraDirector.camera.position;
      return {
        stageId: stageManager.stageId,
        mode: physicsWorld.mode,
        consistId: stageManager.consistId,
        throttle: stageManager.throttle,
        launched: primary?.launched ?? false,
        cameraMode: cameraDirector.getMode(),
        cameraPosition: [camPos.x, camPos.y, camPos.z],
        bulletTime: cameraDirector.isBulletTimeEnabled(),
        timeScale: cameraDirector.getTimeScale(),
        muted: soundEngine.isMuted(),
        vfxAllocated: vfxManager.getTotalAllocatedInstances(),
        vfxActive: vfxManager.getActiveParticleCount(),
        soundStats: soundEngine.getStats(),
        switches: (stageManager.activeTrackGraph?.getSwitches() ?? []).map((s) => ({
          id: s.id,
          activeBranchIndex: s.activeBranchIndex,
        })),
        hotspots: stageManager.getHotspotSlots().map((slot) => ({
          id: slot.id,
          label: slot.label,
          kind: stageManager.getHotspotKind(slot.id),
        })),
        stats: { ...stageManager.destructionStats },
        cars: (primary?.cars ?? []).map((c) => {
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
        couplers: (primary?.couplers ?? []).map((cp) => ({
          index: cp.index,
          kind: cp.kind,
          broken: cp.broken,
          stretchM: cp.currentStretchM,
          jackknifeAngleRad: cp.jackknifeAngleRad,
        })),
        oncomingActive: oncoming !== null,
        nanDetected: (primary?.hasAnyNaN() ?? false) || (oncoming?.hasAnyNaN() ?? false),
        totalBodies: physicsWorld.totalRigidBodyCount,
        activeDynamicBodies: physicsWorld.activeDynamicBodyCount,
      };
    },
    launch: () => {
      stageManager.launchPrimaryTrain();
      updateBadge();
    },
    stop: () => {
      stageManager.stopPrimaryTrain();
      updateBadge();
    },
    reset: async () => {
      await stageManager.resetStage(false);
      updateBadge();
    },
    setStage: async (stageId) => {
      await stageManager.loadStage(stageId);
      updateBadge();
    },
    setMode: (m) => {
      stageManager.setPhysicsMode(m);
      updateBadge();
    },
    setThrottle,
    setConsist: async (id) => {
      await stageManager.setConsist(id, false);
      updateBadge();
    },
    toggleSwitch: (id) => {
      const targetId = id ?? stageManager.activeTrackGraph?.getSwitches()[0]?.id;
      if (!targetId) return 0;
      const next = stageManager.toggleSwitch(targetId);
      updateBadge();
      return next;
    },
    cycleHotspot: async (slotId) => {
      const targetId = slotId ?? stageManager.getHotspotSlots()[0]?.id;
      if (!targetId) return 'none';
      const next = await stageManager.cycleHotspot(targetId);
      updateBadge();
      return next;
    },
    setHotspot: async (slotId, kind) => {
      await stageManager.setHotspotKind(slotId, kind);
      updateBadge();
    },
    spawnOncoming: async () => {
      await stageManager.spawnOncomingTrain();
      updateBadge();
    },
    collapseSpan: collapseFirstSpan,
    triggerHorn: () => soundEngine.triggerHorn(stageManager.consistId, physicsWorld.mode),
    setMuted: (muted) => {
      soundEngine.setMuted(muted);
      updateBadge();
    },
    setCameraMode: (mode) => {
      cameraDirector.setMode(mode);
      updateBadge();
    },
    setBulletTime: (enabled) => {
      cameraDirector.setBulletTimeEnabled(enabled);
      updateBadge();
    },
  };

  window.addEventListener('resize', () => {
    renderRig.resize(window.innerWidth, window.innerHeight);
  });

  let lastTimeMs = performance.now();
  let hudRefreshAccum = 0;

  const animate = (nowMs: number): void => {
    requestAnimationFrame(animate);
    const realDt = Math.min(0.1, Math.max(0, (nowMs - lastTimeMs) / 1000));
    lastTimeMs = nowMs;

    const timeScale = cameraDirector.updateTimeScale(realDt);
    const scaledDt = realDt * timeScale;

    physicsWorld.step(scaledDt);
    stageManager.syncVisuals(scaledDt);

    const primary = stageManager.activePrimaryTrain;
    const lead = primary?.leadCar;
    soundEngine.update(realDt, {
      launched: primary?.launched ?? false,
      speedMps: lead?.speedMps ?? 0,
      onRail: lead?.state === 'on_rail',
      throttle: stageManager.throttle,
      consistId: stageManager.consistId,
      mode: physicsWorld.mode,
      timeScale,
      wheelAngleRad: lead?.wheelAngleRad ?? 0,
    });

    cameraDirector.update(realDt, scaledDt, primary);

    hudRefreshAccum += realDt;
    if (hudRefreshAccum >= 0.12) {
      hudRefreshAccum = 0;
      updateBadge();
    }

    renderRig.render(realDt);
  };

  requestAnimationFrame(animate);
}

void bootstrap();
