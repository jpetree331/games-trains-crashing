import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SoundEngine } from '../src/audio/SoundEngine';
import { GameController } from '../src/core/GameController';
import type {
  HotspotObstacleKind,
  StageId,
  ThrottleLevel,
  TrainConsistId,
} from '../src/core/types';
import { PhysicsWorld } from '../src/physics/PhysicsWorld';
import { ALL_CAMERA_MODE_IDS, CameraDirector } from '../src/renderer/CameraDirector';
import { DioramaCamera } from '../src/renderer/DioramaCamera';
import {
  ALL_STAGE_IDS,
  CHAOS_STAR_THRESHOLDS,
  computeChaosStars,
  StageManager,
} from '../src/stages/StageManager';
import { ALL_TRAIN_CONSIST_IDS } from '../src/trains/TrainConsists';
import {
  getAudioSvg,
  getCameraSvg,
  getConsistSvg,
  getHornSvg,
  getHotspotKindSvg,
  getLaunchSvg,
  getPhysicsModeSvg,
  getResetSvg,
  getSlowMoSvg,
  getStageSvg,
  getStarSvg,
  getThrottleSvg,
  getTiltShiftSvg,
  getTrackSwitchSvg,
} from '../src/ui/icons';
import {
  clampPickerScreenCoords,
  getHotspotRingColor,
  isShortTap,
  MAX_TAP_DRAG_PX,
} from '../src/ui/WorldHotspots';
import { CrashVfxManager } from '../src/vfx/CrashVfxManager';

async function createHeadlessController(): Promise<{
  controller: GameController;
  physicsWorld: PhysicsWorld;
  stageManager: StageManager;
  soundEngine: SoundEngine;
  vfxManager: CrashVfxManager;
}> {
  const physicsWorld = await PhysicsWorld.create({
    initialMode: 'heavy_iron',
    createTabletopFloor: true,
  });
  const dioramaCamera = new DioramaCamera(16 / 9);
  const cameraDirector = new CameraDirector(dioramaCamera);
  const vfxManager = new CrashVfxManager();
  const soundEngine = new SoundEngine();
  const stageManager = new StageManager(physicsWorld, {
    camera: dioramaCamera,
    cameraDirector,
    vfxManager,
    soundEngine,
    useVisualMeshes: false,
  });
  const controller = new GameController({
    physicsWorld,
    stageManager,
    cameraDirector,
    soundEngine,
    vfxManager,
  });
  await controller.setStage('canyon_bridge');
  return { controller, physicsWorld, stageManager, soundEngine, vfxManager };
}

describe('Sprint 5: GameController, Chaos Stars, Kid Icons & 25-Cycle Reset Preservation', () => {
  it('switches stages, consists, throttles, cameras, toggles switches & hotspots cleanly', async () => {
    const { controller, physicsWorld, stageManager, soundEngine, vfxManager } =
      await createHeadlessController();
    const api = controller.createDiagnosticApi();

    // 1. Cycle through all 3 stages
    for (const stageId of ALL_STAGE_IDS) {
      await api.setStage(stageId);
      const st = api.getState();
      expect(st.stageId).toBe(stageId);
      expect(st.switches.length).toBeGreaterThanOrEqual(1);
      expect(st.hotspots.length).toBe(3);
    }

    // 2. Switch through all 4 train consists
    for (const consistId of ALL_TRAIN_CONSIST_IDS) {
      await api.setConsist(consistId);
      expect(api.getState().consistId).toBe(consistId);
    }

    // 3. Toggle switch & cycle/set hotspot obstacle
    await api.setStage('canyon_bridge');
    const swId = api.getState().switches[0].id;
    const beforeSw = api.getState().switches[0].activeBranchIndex;
    const flipped = api.toggleSwitch(swId);
    expect(flipped).toBe(beforeSw === 0 ? 1 : 0);
    expect(api.getState().switches[0].activeBranchIndex).toBe(flipped);
    expect(api.getState().soundStats.switchClankCount).toBeGreaterThanOrEqual(1);

    const slotId = api.getState().hotspots[0].id;
    const initialKind = api.getState().hotspots[0].kind;
    const cycledKind = await api.cycleHotspot(slotId);
    expect(cycledKind).not.toBe(initialKind);
    await api.setHotspotKind(slotId, 'fuel_barrels');
    expect(api.getState().hotspots[0].kind).toBe('fuel_barrels');

    // 4. Throttle, camera, slow-mo, tilt-shift, mute, horn
    api.setThrottle(4);
    expect(api.getState().throttle).toBe(4);
    for (const camMode of ALL_CAMERA_MODE_IDS) {
      api.setCameraMode(camMode);
      expect(api.getState().cameraMode).toBe(camMode);
    }
    expect(api.toggleSlowMo(true)).toBe(true);
    expect(api.getState().slowMo).toBe(true);
    expect(api.toggleTiltShift(false)).toBe(false);
    expect(api.getState().tiltShift).toBe(false);

    expect(api.triggerHorn()).toBe(true);
    expect(api.getState().soundStats.hornCount).toBe(1);
    expect(api.toggleMute(true)).toBe(true);
    expect(api.triggerHorn()).toBe(false);
    expect(api.toggleMute(false)).toBe(false);

    controller.dispose();
    stageManager.dispose();
    vfxManager.dispose();
    soundEngine.dispose();
    physicsWorld.dispose();
  });

  it('awards 1..5 Golden Crash Stars during destruction and survives live mid-crash physics mode toggle', async () => {
    const { controller, physicsWorld, stageManager, soundEngine, vfxManager } =
      await createHeadlessController();
    const api = controller.createDiagnosticApi();

    expect(computeChaosStars(0)).toBe(0);
    for (let i = 0; i < CHAOS_STAR_THRESHOLDS.length; i += 1) {
      expect(computeChaosStars(CHAOS_STAR_THRESHOLDS[i])).toBe(i + 1);
    }

    // Downtown Crossing skyscraper + explosive tanker spur triggers multi-star chaos
    await api.setStage('downtown_crossing');
    await api.setConsist('tanker_boom');
    api.toggleSwitch('sw_downtown_city');
    api.setThrottle(3);
    api.launch();

    let sawMidCrashToggle = false;
    for (let tick = 0; tick < 600; tick += 1) {
      controller.step(1 / 60);
      const st = api.getState();
      expect(st.nanDetected).toBe(false);

      // Flip heavy_iron -> cartoon_chaos -> heavy_iron live mid-crash!
      if (tick === 240) {
        api.setPhysicsMode('cartoon_chaos');
        expect(api.getState().physicsMode).toBe('cartoon_chaos');
        sawMidCrashToggle = true;
      } else if (tick === 360) {
        api.setPhysicsMode('heavy_iron');
        expect(api.getState().physicsMode).toBe('heavy_iron');
      }
    }

    const finalState = api.getState();
    expect(sawMidCrashToggle).toBe(true);
    expect(finalState.score).toBeGreaterThanOrEqual(CHAOS_STAR_THRESHOLDS[2]);
    expect(finalState.chaosStars).toBeGreaterThanOrEqual(3);
    expect(finalState.chaosStars).toBeLessThanOrEqual(5);
    expect(finalState.soundStats.starChimeCount).toBeGreaterThanOrEqual(3);
    expect(finalState.nanDetected).toBe(false);

    controller.dispose();
    stageManager.dispose();
    vfxManager.dispose();
    soundEngine.dispose();
    physicsWorld.dispose();
  });

  it('runs 25 consecutive Launch -> Crash -> Reset cycles with zero body leaks and preserves player setup', async () => {
    const { controller, physicsWorld, stageManager, soundEngine, vfxManager } =
      await createHeadlessController();
    const api = controller.createDiagnosticApi();

    // Configure custom player choices on downtown_crossing
    await api.setStage('downtown_crossing');
    await api.setConsist('bullet_express');
    api.setThrottle(4);
    api.setPhysicsMode('cartoon_chaos');
    api.toggleSwitch('sw_downtown_city');
    await api.setHotspotKind('slot_downtown_avenue', 'launch_ramp');
    await api.setHotspotKind('slot_downtown_plaza', 'domino_tower');

    const baselineBodies = physicsWorld.totalRigidBodyCount;
    const baselineActive = physicsWorld.activeDynamicBodyCount;

    for (let cycle = 0; cycle < 25; cycle += 1) {
      api.launch();
      for (let step = 0; step < 30; step += 1) {
        controller.step(1 / 60);
      }

      await api.reset();

      const st = api.getState();
      expect(st.stageId).toBe('downtown_crossing');
      expect(st.consistId).toBe('bullet_express');
      expect(st.throttle).toBe(4);
      expect(st.physicsMode).toBe('cartoon_chaos');
      expect(st.switches[0].activeBranchIndex).toBe(1);
      expect(st.hotspots.find((h) => h.id === 'slot_downtown_avenue')?.kind).toBe('launch_ramp');
      expect(st.hotspots.find((h) => h.id === 'slot_downtown_plaza')?.kind).toBe('domino_tower');
      expect(st.score).toBe(0);
      expect(st.chaosStars).toBe(0);
      expect(st.launched).toBe(false);
      expect(st.nanDetected).toBe(false);
      expect(physicsWorld.totalRigidBodyCount).toBe(baselineBodies);
      expect(physicsWorld.activeDynamicBodyCount).toBe(baselineActive);
    }

    controller.dispose();
    stageManager.dispose();
    vfxManager.dispose();
    soundEngine.dispose();
    physicsWorld.dispose();
  });

  it('provides zero-external-network inline SVGs, >=56px HUD rules, and accurate WorldHotspots tap math', () => {
    const stageIds: StageId[] = ['canyon_bridge', 'downtown_crossing', 'domino_viaduct'];
    const consistIds: TrainConsistId[] = [
      'heavy_freight',
      'bullet_express',
      'tanker_boom',
      'steam_northern',
    ];
    const throttles: ThrottleLevel[] = [1, 2, 3, 4];
    const hotspotKinds: HotspotObstacleKind[] = [
      'none',
      'launch_ramp',
      'domino_tower',
      'fuel_barrels',
      'bowling_pins',
      'oncoming_train',
    ];

    const svgs: string[] = [
      ...stageIds.map((id) => getStageSvg(id)),
      ...consistIds.map((id) => getConsistSvg(id)),
      ...throttles.map((t) => getThrottleSvg(t)),
      ...hotspotKinds.map((k) => getHotspotKindSvg(k)),
      ...ALL_CAMERA_MODE_IDS.map((c) => getCameraSvg(c)),
      getHornSvg(),
      getPhysicsModeSvg('heavy_iron'),
      getPhysicsModeSvg('cartoon_chaos'),
      getLaunchSvg(false),
      getLaunchSvg(true),
      getSlowMoSvg(),
      getResetSvg(),
      getTiltShiftSvg(),
      getAudioSvg(false),
      getAudioSvg(true),
      getStarSvg(false),
      getStarSvg(true),
      getTrackSwitchSvg(0),
      getTrackSwitchSvg(1),
    ];

    for (const svg of svgs) {
      expect(svg).toContain('<svg');
      expect(svg).toContain('</svg>');
      const withoutXmlns = svg.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '');
      expect(withoutXmlns).not.toMatch(/https?:\/\//i);
    }

    // Tap vs drag threshold (< 8 px)
    expect(MAX_TAP_DRAG_PX).toBe(8);
    expect(isShortTap(100, 100, 103, 104)).toBe(true); // 5 px
    expect(isShortTap(100, 100, 108, 100)).toBe(false); // 8 px = drag
    expect(isShortTap(100, 100, 120, 115)).toBe(false);

    // Picker clamping inside viewport
    const clamped = clampPickerScreenCoords(10, 10, 320, 74, 1280, 720);
    expect(clamped.left).toBeGreaterThanOrEqual(16);
    expect(clamped.top).toBeGreaterThanOrEqual(84);

    for (const k of hotspotKinds) {
      expect(getHotspotRingColor(k)).toBeGreaterThan(0);
    }

    // Verify hud.css enforces >= 56 px hit targets and zero external network URLs
    const hudCss = fs.readFileSync(path.resolve('src/ui/hud.css'), 'utf8');
    expect(hudCss).toContain('min-width: 56px');
    expect(hudCss).toContain('min-height: 56px');
    expect(hudCss).not.toMatch(/https?:\/\//i);
  });
});
