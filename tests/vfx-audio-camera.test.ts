import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SoundEngine } from '../src/audio/SoundEngine';
import { DIORAMA_BOUNDS, SIMULATION_BUDGETS } from '../src/core/types';
import { PhysicsWorld } from '../src/physics/PhysicsWorld';
import {
  ALL_CAMERA_MODE_IDS,
  BULLET_TIME_SCALE,
  CAMERA_DIORAMA_ENVELOPE,
  CameraDirector,
} from '../src/renderer/CameraDirector';
import { DioramaCamera } from '../src/renderer/DioramaCamera';
import { StageManager } from '../src/stages/StageManager';
import { CrashVfxManager, VFX_POOL_CAPACITIES } from '../src/vfx/CrashVfxManager';

function assertCameraInvariant5(cam: THREE.PerspectiveCamera, label: string): void {
  expect(Number.isFinite(cam.position.x), `${label} x finite`).toBe(true);
  expect(Number.isFinite(cam.position.y), `${label} y finite`).toBe(true);
  expect(Number.isFinite(cam.position.z), `${label} z finite`).toBe(true);
  expect(cam.position.y, `${label} y >= 2.0m`).toBeGreaterThanOrEqual(
    CAMERA_DIORAMA_ENVELOPE.minY,
  );
  expect(cam.position.x, `${label} x >= -135`).toBeGreaterThanOrEqual(
    CAMERA_DIORAMA_ENVELOPE.minX,
  );
  expect(cam.position.x, `${label} x <= 135`).toBeLessThanOrEqual(CAMERA_DIORAMA_ENVELOPE.maxX);
  expect(cam.position.z, `${label} z >= -105`).toBeGreaterThanOrEqual(
    CAMERA_DIORAMA_ENVELOPE.minZ,
  );
  expect(cam.position.z, `${label} z <= 105`).toBeLessThanOrEqual(CAMERA_DIORAMA_ENVELOPE.maxZ);
}

describe('Sprint 4: Crash VFX, Procedural WebAudio Synth, Cinematic Cameras & Bullet Time', () => {
  it('enforces <= 2,000 ring-buffer VFX instances across 5,000 emissions and clears cleanly on reset()', () => {
    const vfx = new CrashVfxManager();
    const totalAllocated = vfx.getTotalAllocatedInstances();
    expect(totalAllocated).toBeLessThanOrEqual(SIMULATION_BUDGETS.maxInstancedParticles);
    expect(totalAllocated).toBe(2000);

    // Hammer every emitter with 5,000+ emission calls before updating
    for (let i = 0; i < 5_000; i += 1) {
      const x = ((i * 7) % 160) - 80;
      const z = ((i * 11) % 120) - 60;
      switch (i % 8) {
        case 0:
          vfx.emitSparks([x, 2, z], [12, 4, -8], 5, 1.2);
          break;
        case 1:
          vfx.emitExhaust([x, 5, z], [10, 0, 0], i % 2 === 0 ? 'diesel' : 'steam', 2);
          break;
        case 2:
          vfx.emitRocketPlume([x, 3, z], [0, 0, -1], 2);
          break;
        case 3:
          vfx.emitExplosion([x, 1.5, z], 14, true);
          break;
        case 4:
          vfx.emitDustPlume([x, 2, z], 4.0, 4);
          break;
        case 5:
          vfx.emitGlassShards([x, 6, z], 4.5, 4);
          break;
        case 6:
          vfx.emitWaterSplash([x, 0.4, z], 1.2, 4);
          break;
        case 7:
          vfx.emitPopStars([x, 3, z], 3);
          break;
      }
    }

    expect(vfx.getTotalAllocatedInstances()).toBeLessThanOrEqual(2000);
    expect(vfx.getActiveParticleCount()).toBeLessThanOrEqual(2000);
    expect(vfx.getActiveParticleCount()).toBeGreaterThan(500);

    const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 500);
    vfx.update(1 / 60, cam);

    const counts = vfx.getPoolCounts();
    for (const [poolId, stats] of Object.entries(counts)) {
      const cap = VFX_POOL_CAPACITIES[poolId as keyof typeof VFX_POOL_CAPACITIES];
      expect(stats.capacity).toBe(cap);
      expect(stats.active).toBeLessThanOrEqual(cap);
    }
    expect(vfx.getActiveParticleCount()).toBeLessThanOrEqual(2000);

    // Reset must immediately zero all live particles and InstancedMesh counts
    vfx.reset();
    expect(vfx.getActiveParticleCount()).toBe(0);
    for (const child of vfx.root.children) {
      if (child instanceof THREE.InstancedMesh) {
        expect(child.count).toBe(0);
      }
    }

    // Aging out particles returns active count to 0
    vfx.emitSparks([0, 2, 0], [0, 5, 0], 10, 1.0);
    expect(vfx.getActiveParticleCount()).toBeGreaterThan(0);
    for (let step = 0; step < 90; step += 1) {
      vfx.update(1 / 60, cam);
    }
    expect(vfx.getActiveParticleCount()).toBe(0);

    vfx.dispose();
  });

  it('runs SoundEngine headlessly with consist horns, mute gating, dual-mode banks, and polyphony cap', () => {
    const sound = new SoundEngine({ maxVoices: 16 });
    expect(sound.isHeadless).toBe(true);
    expect(sound.isMuted()).toBe(false);

    // Distinct horn signatures across consists and Heavy Iron vs Cartoon Chaos
    expect(sound.triggerHorn('heavy_freight', 'heavy_iron')).toBe(true);
    expect(sound.getStats().lastHornSignature).toBe('diesel_chorded_air_horn');

    // Advance past 120 ms horn cooldown
    sound.update(0.25, {
      launched: true,
      speedMps: 20,
      onRail: true,
      throttle: 2,
      consistId: 'steam_northern',
      mode: 'heavy_iron',
      timeScale: 1.0,
      wheelAngleRad: 2.0,
    });
    expect(sound.triggerHorn('steam_northern', 'heavy_iron')).toBe(true);
    expect(sound.getStats().lastHornSignature).toBe('steam_northern_whistle');

    sound.update(0.25, {
      launched: true,
      speedMps: 28,
      onRail: true,
      throttle: 3,
      consistId: 'bullet_express',
      mode: 'heavy_iron',
      timeScale: 1.0,
      wheelAngleRad: 5.0,
    });
    expect(sound.triggerHorn('bullet_express', 'heavy_iron')).toBe(true);
    expect(sound.getStats().lastHornSignature).toBe('bullet_dual_tone_horn');

    sound.update(0.25, {
      launched: true,
      speedMps: 28,
      onRail: true,
      throttle: 4,
      consistId: 'heavy_freight',
      mode: 'cartoon_chaos',
      timeScale: 1.0,
      wheelAngleRad: 8.0,
    });
    expect(sound.triggerHorn('heavy_freight', 'cartoon_chaos')).toBe(true);
    expect(sound.getStats().lastHornSignature).toBe('cartoon_squeeze_slide_honk');
    expect(sound.getStats().hornCount).toBe(4);

    // Advance 1.0 s (10 x 0.1 s) at 28 m/s = 28 m -> >= 2 rail joint clacks (every 12 m)
    for (let i = 0; i < 10; i += 1) {
      sound.update(0.1, {
        launched: true,
        speedMps: 28,
        onRail: true,
        throttle: 3,
        consistId: 'heavy_freight',
        mode: 'heavy_iron',
        timeScale: 1.0,
        wheelAngleRad: 8.0 + i * 0.5,
      });
    }
    expect(sound.getStats().railClackCount).toBeGreaterThanOrEqual(2);

    // Steam chuffs sync to wheel rotation
    sound.update(0.1, {
      launched: true,
      speedMps: 18,
      onRail: true,
      throttle: 2,
      consistId: 'steam_northern',
      mode: 'heavy_iron',
      timeScale: 1.0,
      wheelAngleRad: Math.PI * 1.2,
    });
    expect(sound.getStats().steamChuffCount).toBeGreaterThanOrEqual(1);

    // Mute blocks new audio triggers cleanly
    sound.setMuted(true);
    expect(sound.isMuted()).toBe(true);
    expect(sound.triggerHorn('heavy_freight', 'heavy_iron')).toBe(false);
    expect(sound.playExplosion(1.0, 'heavy_iron')).toBe(false);
    expect(sound.getStats().mutedSkippedCount).toBeGreaterThanOrEqual(2);
    sound.setMuted(false);

    // Polyphony saturation test (maxVoices = 16)
    sound.resetTransient();
    for (let i = 0; i < 40; i += 1) {
      sound.playImpact(0.9, i % 2 === 0 ? 'heavy_iron' : 'cartoon_chaos');
      sound.playExplosion(0.9, i % 2 === 0 ? 'heavy_iron' : 'cartoon_chaos');
      sound.playCollapse(0.8, 'heavy_iron');
      sound.playGlassShatter(0.9);
      sound.playCargoBurst('cartoon_chaos');
      sound.playDerailScreech(0.8, 'heavy_iron');
      sound.playAirborneLaunch('cartoon_chaos');
      sound.playSplash(0.8);
      sound.playSwitchClank();
      sound.playCouplerSnap('cartoon_chaos');
      // Advance logical clock slightly past category cooldown so polyphony cap is what triggers
      sound.update(0.05, {
        launched: true,
        speedMps: 0,
        onRail: false,
        throttle: 2,
        consistId: 'heavy_freight',
        mode: 'cartoon_chaos',
        timeScale: 1.0,
        wheelAngleRad: 0,
      });
    }
    const polyStats = sound.getStats();
    expect(polyStats.activeVoices).toBeLessThanOrEqual(16);
    expect(polyStats.droppedByPolyphonyCount).toBeGreaterThan(0);

    sound.dispose();
  });

  it('enforces Invariant #5 across all 3 camera modes, nose_cam roll stabilization, and Bullet-Time scaling', async () => {
    const physicsWorld = await PhysicsWorld.create({
      initialMode: 'heavy_iron',
      createTabletopFloor: true,
    });
    const dioramaCam = new DioramaCamera(16 / 9);
    const director = new CameraDirector(dioramaCam);
    const vfx = new CrashVfxManager();
    const sound = new SoundEngine();

    const stageMgr = new StageManager(physicsWorld, {
      camera: dioramaCam,
      cameraDirector: director,
      vfxManager: vfx,
      soundEngine: sound,
      useVisualMeshes: false,
    });

    await stageMgr.loadStage('canyon_bridge');
    const lead = stageMgr.activePrimaryTrain!.leadCar;

    // 1. Helicopter orbit mode survives wild pan/orbit/zoom attempts within [-135,135] x [-105,105], y >= 2.0
    director.setMode('helicopter_orbit');
    dioramaCam.setTarget(999, -200, -999);
    dioramaCam.zoom(100);
    dioramaCam.orbit(2.5, -Math.PI);
    director.update(1.0, 1.0, stageMgr.activePrimaryTrain);
    assertCameraInvariant5(director.camera, 'helicopter_orbit_extreme');

    // 2. Nose cam mounts forward of socket_headlight and stabilizes horizon roll even when upside-down
    director.setMode('nose_cam');
    director.update(0.05, 0.05, stageMgr.activePrimaryTrain);
    assertCameraInvariant5(director.camera, 'nose_cam_on_rail');

    // Simulate upside-down derailment near diorama edge & below y = 0
    stageMgr.activePrimaryTrain!.derailCar(lead, 'collision_impulse');
    const upsideDownQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      Math.PI,
    );
    lead.body.setTranslation({ x: 200, y: -15, z: -180 }, true);
    lead.body.setRotation(
      { x: upsideDownQuat.x, y: upsideDownQuat.y, z: upsideDownQuat.z, w: upsideDownQuat.w },
      true,
    );
    for (let i = 0; i < 20; i += 1) {
      director.update(0.05, 0.05, stageMgr.activePrimaryTrain);
      assertCameraInvariant5(director.camera, `nose_cam_upside_down_${i}`);
    }
    // Stabilized horizon roll keeps camera.up.y strongly positive (> 0.9) instead of inverting (-1)
    expect(director.camera.up.y).toBeGreaterThan(0.9);

    // 3. Action cam tracks crash events with decaying trauma and obeys Invariant #5
    director.setMode('action_cam');
    director.addTrauma(0.95);
    director.notifyActionEvent([12, 14, -45], 4, 2.0);
    for (let i = 0; i < 30; i += 1) {
      director.update(0.05, 0.05, stageMgr.activePrimaryTrain);
      assertCameraInvariant5(director.camera, `action_cam_${i}`);
    }
    expect(director.getTrauma()).toBeLessThan(0.4);

    // Mode cycling cycles through all 3 modes cleanly
    director.setMode('helicopter_orbit');
    const visited = [director.getMode()];
    visited.push(director.cycleMode());
    visited.push(director.cycleMode());
    expect(visited).toEqual([...ALL_CAMERA_MODE_IDS]);

    // 4. Slow-Mo Bullet Time (0.25x manual toggle + auto tanker explosion pulse)
    director.setBulletTimeEnabled(true);
    for (let i = 0; i < 40; i += 1) {
      director.updateTimeScale(1 / 60);
    }
    expect(director.getTimeScale()).toBeCloseTo(BULLET_TIME_SCALE, 2);

    director.setBulletTimeEnabled(false);
    for (let i = 0; i < 60; i += 1) {
      director.updateTimeScale(1 / 60);
    }
    expect(director.getTimeScale()).toBeCloseTo(1.0, 2);

    // Auto impact slow-mo pulse on catastrophic explosion
    director.triggerSlowMoPulse(0.6, 0.25);
    for (let i = 0; i < 15; i += 1) {
      director.updateTimeScale(1 / 60);
    }
    expect(director.getTimeScale()).toBeLessThan(0.45);
    for (let i = 0; i < 80; i += 1) {
      director.updateTimeScale(1 / 60);
    }
    expect(director.getTimeScale()).toBeCloseTo(1.0, 2);

    // 5. Reset stage preserves active camera mode & clears transient VFX/trauma
    director.setMode('action_cam');
    await stageMgr.resetStage(false);
    expect(director.getMode()).toBe('action_cam');
    assertCameraInvariant5(director.camera, 'post_reset_action_cam');
    expect(vfx.getActiveParticleCount()).toBe(0);

    stageMgr.dispose();
    vfx.dispose();
    sound.dispose();
    physicsWorld.dispose();
  });

  it('wires StageManager destruction, canyon splashes, rocket overdrive, and Cartoon Chaos pop-stars end-to-end', async () => {
    const physicsWorld = await PhysicsWorld.create({
      initialMode: 'heavy_iron',
      createTabletopFloor: true,
    });
    const dioramaCam = new DioramaCamera(16 / 9);
    const director = new CameraDirector(dioramaCam);
    const vfx = new CrashVfxManager();
    const sound = new SoundEngine();

    const stageMgr = new StageManager(physicsWorld, {
      camera: dioramaCam,
      cameraDirector: director,
      vfxManager: vfx,
      soundEngine: sound,
      useVisualMeshes: false,
    });

    // Load canyon_bridge with tanker_boom at Throttle 4 (Rocket Overdrive) + fuel_barrels on bridge
    await stageMgr.loadStage('canyon_bridge');
    await stageMgr.setConsist('tanker_boom', false);
    await stageMgr.setHotspotKind('slot_canyon_bridge_deck', 'fuel_barrels');
    stageMgr.setThrottle(4);
    stageMgr.launchPrimaryTrain(4);
    director.setMode('action_cam');

    let peakVfx = 0;
    for (let tick = 0; tick < 240; tick += 1) {
      const timeScale = director.updateTimeScale(1 / 60);
      const scaledDt = (1 / 60) * timeScale;
      physicsWorld.step(scaledDt);
      stageMgr.syncVisuals(scaledDt);
      director.update(1 / 60, scaledDt, stageMgr.activePrimaryTrain);
      const lead = stageMgr.activePrimaryTrain!.leadCar;
      sound.update(1 / 60, {
        launched: stageMgr.activePrimaryTrain!.launched,
        speedMps: lead.speedMps,
        onRail: lead.state === 'on_rail',
        throttle: stageMgr.throttle,
        consistId: stageMgr.consistId,
        mode: physicsWorld.mode,
        timeScale,
        wheelAngleRad: lead.wheelAngleRad,
      });
      peakVfx = Math.max(peakVfx, vfx.getActiveParticleCount());
      assertCameraInvariant5(director.camera, `canyon_tick_${tick}`);
    }

    expect(peakVfx).toBeGreaterThan(25);
    expect(peakVfx).toBeLessThanOrEqual(SIMULATION_BUDGETS.maxInstancedParticles);
    expect(vfx.getPoolCounts().rocket.active + peakVfx).toBeGreaterThan(25);
    expect(stageMgr.destructionStats.explosions).toBeGreaterThanOrEqual(1);
    expect(sound.getStats().explosionCount).toBeGreaterThanOrEqual(1);

    // Switch live to Cartoon Chaos & test glass skyscraper fracture on downtown_crossing
    stageMgr.setPhysicsMode('cartoon_chaos');
    await stageMgr.loadStage('downtown_crossing');
    await stageMgr.setConsist('heavy_freight', false);
    stageMgr.setSwitchBranch('sw_downtown_city', 1);
    stageMgr.setThrottle(3);
    stageMgr.launchPrimaryTrain(3);

    for (let tick = 0; tick < 620; tick += 1) {
      physicsWorld.step(1 / 60);
      stageMgr.syncVisuals(1 / 60);
      director.update(1 / 60, 1 / 60, stageMgr.activePrimaryTrain);
      assertCameraInvariant5(director.camera, `downtown_tick_${tick}`);
    }

    expect(stageMgr.destructionStats.fracturedBuildings).toBeGreaterThanOrEqual(1);
    expect(sound.getStats().glassShatterCount).toBeGreaterThanOrEqual(1);
    expect(DIORAMA_BOUNDS.minCameraY).toBe(2.0);

    // Clean reset clears all active VFX
    await stageMgr.resetStage(false);
    expect(vfx.getActiveParticleCount()).toBe(0);

    stageMgr.dispose();
    vfx.dispose();
    sound.dispose();
    physicsWorld.dispose();
  });

  it('places scorchMarks instance matrices at y >= 0.13 above downtown/depot ground pads', () => {
    const vfx = new CrashVfxManager();
    const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 500);

    vfx.emitExplosion([12, 1.2, -24], 14, false);
    vfx.update(1 / 60, cam);

    expect(vfx.getPoolCounts().scorchMarks.active).toBe(1);
    const scorchMesh = vfx.root.getObjectByName('VfxPool_scorchMarks') as THREE.InstancedMesh;
    expect(scorchMesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(scorchMesh.count).toBe(1);

    const mat = new THREE.Matrix4();
    scorchMesh.getMatrixAt(0, mat);
    const pos = new THREE.Vector3().setFromMatrixPosition(mat);
    expect(pos.y).toBeGreaterThanOrEqual(0.13);

    vfx.dispose();
  });

  it('emits glassShards and glass shatter audio when fracturing twin_tower_north (glass_tower) on domino_viaduct', async () => {
    const physicsWorld = await PhysicsWorld.create({
      initialMode: 'heavy_iron',
      createTabletopFloor: true,
    });
    const dioramaCam = new DioramaCamera(16 / 9);
    const director = new CameraDirector(dioramaCam);
    const vfx = new CrashVfxManager();
    const sound = new SoundEngine();

    const stageMgr = new StageManager(physicsWorld, {
      camera: dioramaCam,
      cameraDirector: director,
      vfxManager: vfx,
      soundEngine: sound,
      useVisualMeshes: false,
    });

    await stageMgr.loadStage('domino_viaduct');

    // Brick twin_tower_south must not emit glassShards
    expect(stageMgr.activeBuildingSystem!.collapseBuilding('twin_tower_south')).toBe(true);
    vfx.update(1 / 60, dioramaCam.camera);
    expect(vfx.getPoolCounts().glassShards.active).toBe(0);
    expect(sound.getStats().glassShatterCount).toBe(0);

    // Glass twin_tower_north (no 'glass' substring in id) must emit glassShards & glassShatter audio
    expect(stageMgr.activeBuildingSystem!.collapseBuilding('twin_tower_north')).toBe(true);
    vfx.update(1 / 60, dioramaCam.camera);
    expect(vfx.getPoolCounts().glassShards.active).toBeGreaterThan(0);
    expect(sound.getStats().glassShatterCount).toBe(1);

    stageMgr.dispose();
    vfx.dispose();
    sound.dispose();
    physicsWorld.dispose();
  });
});
