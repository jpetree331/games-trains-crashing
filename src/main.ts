import { AssetLoader } from './assets/AssetLoader';
import { SoundEngine } from './audio/SoundEngine';
import {
  GameController,
  type TrainGameDiagnosticApi,
} from './core/GameController';
import type { ThrottleLevel } from './core/types';
import { PhysicsWorld } from './physics/PhysicsWorld';
import { CameraDirector } from './renderer/CameraDirector';
import { DioramaCamera } from './renderer/DioramaCamera';
import { DioramaPlinth } from './renderer/DioramaPlinth';
import { RenderRig } from './renderer/RenderRig';
import {
  STAGE_ASSET_PRELOAD_IDS,
  StageManager,
} from './stages/StageManager';
import { KidHud } from './ui/KidHud';
import { WorldHotspots } from './ui/WorldHotspots';
import { CrashVfxManager } from './vfx/CrashVfxManager';

declare global {
  interface Window {
    __TRAIN_GAME__?: TrainGameDiagnosticApi;
    __GAME_DEBUG__?: TrainGameDiagnosticApi;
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

  const controller = new GameController({
    physicsWorld,
    stageManager,
    cameraDirector,
    soundEngine,
    renderRig,
    vfxManager,
  });

  await controller.setStage('canyon_bridge');
  dioramaCamera.syncImmediate();
  cameraDirector.onStageReset(
    stageManager.activePrimaryTrain,
    stageManager.stageBlueprint.cameraPose,
  );

  const kidHud = new KidHud({
    container,
    controller,
  });

  const worldHotspots = new WorldHotspots({
    scene: renderRig.scene,
    container,
    domElement: renderRig.renderer.domElement,
    controller,
  });

  const diagnosticApi = controller.createDiagnosticApi();
  window.__TRAIN_GAME__ = diagnosticApi;
  window.__GAME_DEBUG__ = diagnosticApi;

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;

    if (e.code === 'Space') {
      e.preventDefault();
      if (stageManager.activePrimaryTrain?.launched) {
        controller.toggleSlowMo();
      } else {
        controller.launch();
      }
    } else if (e.key === 'h' || e.key === 'H') {
      if (controller.triggerHorn()) {
        kidHud.triggerHornPulse();
      }
    } else if (e.key === 'r' || e.key === 'R') {
      void controller.reset();
    } else if (e.key === 'p' || e.key === 'P') {
      controller.togglePhysicsMode();
    } else if (e.key === 'c' || e.key === 'C' || e.key === 'v' || e.key === 'V') {
      controller.cycleCameraMode();
    } else if (e.key === 'f' || e.key === 'F') {
      controller.toggleSlowMo();
    } else if (e.key === 'm' || e.key === 'M') {
      controller.toggleMute();
    } else if (e.key === 'l' || e.key === 'L') {
      controller.toggleTiltShift();
    } else if (e.key === 't' || e.key === 'T') {
      controller.toggleSwitch();
    } else if (e.key === 'x' || e.key === 'X') {
      void controller.cycleHotspot();
    } else if (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') {
      controller.setThrottle(Number(e.key) as ThrottleLevel);
    }
  });

  window.addEventListener('resize', () => {
    renderRig.resize(window.innerWidth, window.innerHeight);
  });

  let lastTimeMs = performance.now();
  let hudRefreshAccum = 0;

  const animate = (nowMs: number): void => {
    requestAnimationFrame(animate);
    const realDt = Math.min(0.1, Math.max(0, (nowMs - lastTimeMs) / 1000));
    lastTimeMs = nowMs;

    controller.step(realDt);
    kidHud.tickAnimation(realDt);
    worldHotspots.update(realDt, dioramaCamera.camera, cameraDirector.getMode());

    hudRefreshAccum += realDt;
    if (hudRefreshAccum >= 0.1) {
      hudRefreshAccum = 0;
      controller.emitChange();
    }

    renderRig.render(realDt);
  };

  requestAnimationFrame(animate);
}

void bootstrap();
