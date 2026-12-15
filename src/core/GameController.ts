import type { SoundEngine, SoundEngineStats } from '../audio/SoundEngine';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { CameraDirector, CameraModeId } from '../renderer/CameraDirector';
import type { RenderRig } from '../renderer/RenderRig';
import {
  ALL_STAGE_IDS,
  type StageDestructionStats,
  StageManager,
} from '../stages/StageManager';
import { ALL_TRAIN_CONSIST_IDS } from '../trains/TrainConsists';
import type { CrashVfxManager } from '../vfx/CrashVfxManager';
import type {
  HotspotObstacleKind,
  PhysicsModeId,
  StageId,
  ThrottleLevel,
  TrainConsistId,
} from './types';

export interface TrainGameStateSnapshot {
  stageId: StageId;
  stageName: string;
  physicsMode: PhysicsModeId;
  /** Alias preserved for diagnostic compatibility */
  mode: PhysicsModeId;
  consistId: TrainConsistId;
  throttle: ThrottleLevel;
  launched: boolean;
  cameraMode: CameraModeId;
  cameraPosition: [number, number, number];
  slowMo: boolean;
  bulletTime: boolean;
  timeScale: number;
  tiltShift: boolean;
  muted: boolean;
  score: number;
  chaosStars: 0 | 1 | 2 | 3 | 4 | 5;
  speedMps: number;
  derailedCarCount: number;
  vfxAllocated: number;
  vfxActive: number;
  soundStats: Readonly<SoundEngineStats>;
  switches: Array<{ id: string; activeBranchIndex: 0 | 1 }>;
  hotspots: Array<{
    id: string;
    label: string;
    kind: HotspotObstacleKind;
    allowedKinds: readonly HotspotObstacleKind[];
  }>;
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
}

export interface TrainGameDiagnosticApi {
  getState: () => TrainGameStateSnapshot;
  launch: () => void;
  stop: () => void;
  reset: () => Promise<void>;
  setStage: (stageId: StageId) => Promise<void>;
  setConsist: (consistId: TrainConsistId) => Promise<void>;
  setPhysicsMode: (mode: PhysicsModeId) => void;
  setThrottle: (level: ThrottleLevel) => void;
  setCameraMode: (mode: CameraModeId) => void;
  cycleCameraMode: () => CameraModeId;
  toggleSlowMo: (enabled?: boolean) => boolean;
  toggleTiltShift: (enabled?: boolean) => boolean;
  toggleMute: (muted?: boolean) => boolean;
  cycleHotspot: (slotId?: string) => Promise<HotspotObstacleKind>;
  setHotspotKind: (slotId: string, kind: HotspotObstacleKind) => Promise<void>;
  toggleSwitch: (switchId?: string) => 0 | 1;
  triggerHorn: () => boolean;
}

export type GameStateListener = (state: TrainGameStateSnapshot) => void;

export interface GameControllerOptions {
  physicsWorld: PhysicsWorld;
  stageManager: StageManager;
  cameraDirector: CameraDirector;
  soundEngine: SoundEngine;
  renderRig?: RenderRig | null;
  vfxManager?: CrashVfxManager | null;
}

/**
 * Central coordinator connecting PhysicsWorld, StageManager, CameraDirector,
 * SoundEngine, RenderRig, KidHud, WorldHotspots, and `window.__TRAIN_GAME__`.
 */
export class GameController {
  public readonly physicsWorld: PhysicsWorld;
  public readonly stageManager: StageManager;
  public readonly cameraDirector: CameraDirector;
  public readonly soundEngine: SoundEngine;
  public readonly renderRig: RenderRig | null;
  public readonly vfxManager: CrashVfxManager | null;

  private readonly listeners = new Set<GameStateListener>();
  private readonly stageChangeListeners = new Set<() => void>();
  private tiltShiftFallback = true;
  private disposed = false;

  public constructor(options: GameControllerOptions) {
    this.physicsWorld = options.physicsWorld;
    this.stageManager = options.stageManager;
    this.cameraDirector = options.cameraDirector;
    this.soundEngine = options.soundEngine;
    this.renderRig = options.renderRig ?? null;
    this.vfxManager = options.vfxManager ?? null;
    this.tiltShiftFallback = this.renderRig?.isTiltShiftEnabled ?? true;
  }

  public get isTiltShiftEnabled(): boolean {
    return this.renderRig ? this.renderRig.isTiltShiftEnabled : this.tiltShiftFallback;
  }

  public subscribe(listener: GameStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public onStageRebuilt(listener: () => void): () => void {
    this.stageChangeListeners.add(listener);
    return () => {
      this.stageChangeListeners.delete(listener);
    };
  }

  public emitChange(): void {
    if (this.disposed) return;
    const snap = this.getState();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private emitStageRebuilt(): void {
    if (this.disposed) return;
    for (const listener of this.stageChangeListeners) {
      listener();
    }
    this.emitChange();
  }

  public getState(): TrainGameStateSnapshot {
    const primary = this.stageManager.activePrimaryTrain;
    const oncoming = this.stageManager.activeOncomingTrain;
    const camPos = this.cameraDirector.camera.position;
    const stats = { ...this.stageManager.destructionStats };

    return {
      stageId: this.stageManager.stageId,
      stageName: this.stageManager.stageBlueprint.name,
      physicsMode: this.physicsWorld.mode,
      mode: this.physicsWorld.mode,
      consistId: this.stageManager.consistId,
      throttle: this.stageManager.throttle,
      launched: primary?.launched ?? false,
      cameraMode: this.cameraDirector.getMode(),
      cameraPosition: [camPos.x, camPos.y, camPos.z],
      slowMo: this.cameraDirector.isBulletTimeEnabled(),
      bulletTime: this.cameraDirector.isBulletTimeEnabled(),
      timeScale: this.cameraDirector.getTimeScale(),
      tiltShift: this.isTiltShiftEnabled,
      muted: this.soundEngine.isMuted(),
      score: stats.score,
      chaosStars: stats.chaosStars,
      speedMps: primary?.leadCar.speedMps ?? 0,
      derailedCarCount: primary?.derailedCarCount ?? 0,
      vfxAllocated: this.vfxManager?.getTotalAllocatedInstances() ?? 0,
      vfxActive: this.vfxManager?.getActiveParticleCount() ?? 0,
      soundStats: this.soundEngine.getStats(),
      switches: (this.stageManager.activeTrackGraph?.getSwitches() ?? []).map((s) => ({
        id: s.id,
        activeBranchIndex: s.activeBranchIndex,
      })),
      hotspots: this.stageManager.getHotspotSlots().map((slot) => ({
        id: slot.id,
        label: slot.label,
        kind: this.stageManager.getHotspotKind(slot.id),
        allowedKinds: slot.allowedKinds,
      })),
      stats,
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
      totalBodies: this.physicsWorld.totalRigidBodyCount,
      activeDynamicBodies: this.physicsWorld.activeDynamicBodyCount,
    };
  }

  public launch(): void {
    this.stageManager.launchPrimaryTrain();
    this.emitChange();
  }

  public stop(): void {
    this.stageManager.stopPrimaryTrain();
    this.emitChange();
  }

  public toggleLaunch(): void {
    if (this.stageManager.activePrimaryTrain?.launched) {
      this.stop();
    } else {
      this.launch();
    }
  }

  public async reset(): Promise<void> {
    await this.stageManager.resetStage(false);
    this.emitStageRebuilt();
  }

  public async setStage(stageId: StageId): Promise<void> {
    if (!ALL_STAGE_IDS.includes(stageId)) {
      throw new Error(`Unknown StageId '${String(stageId)}'`);
    }
    await this.stageManager.loadStage(stageId, { applyCameraPose: true });
    this.emitStageRebuilt();
  }

  public async setConsist(consistId: TrainConsistId): Promise<void> {
    if (!ALL_TRAIN_CONSIST_IDS.includes(consistId)) {
      throw new Error(`Unknown TrainConsistId '${String(consistId)}'`);
    }
    await this.stageManager.setConsist(consistId, false);
    this.emitStageRebuilt();
  }

  public setPhysicsMode(mode: PhysicsModeId): void {
    this.stageManager.setPhysicsMode(mode);
    this.emitChange();
  }

  public togglePhysicsMode(): PhysicsModeId {
    const next: PhysicsModeId =
      this.physicsWorld.mode === 'heavy_iron' ? 'cartoon_chaos' : 'heavy_iron';
    this.setPhysicsMode(next);
    return next;
  }

  public setThrottle(level: ThrottleLevel): void {
    if (level < 1 || level > 4) {
      throw new Error(`Invalid throttle level '${String(level)}'`);
    }
    this.stageManager.setThrottle(level);
    this.emitChange();
  }

  public setCameraMode(mode: CameraModeId): void {
    this.cameraDirector.setMode(mode);
    this.emitChange();
  }

  public cycleCameraMode(): CameraModeId {
    const next = this.cameraDirector.cycleMode();
    this.emitChange();
    return next;
  }

  public toggleSlowMo(enabled?: boolean): boolean {
    if (enabled === undefined) {
      this.cameraDirector.toggleBulletTime();
    } else {
      this.cameraDirector.setBulletTimeEnabled(enabled);
    }
    const active = this.cameraDirector.isBulletTimeEnabled();
    this.emitChange();
    return active;
  }

  public toggleTiltShift(enabled?: boolean): boolean {
    const next = enabled === undefined ? !this.isTiltShiftEnabled : enabled;
    if (this.renderRig) {
      this.renderRig.setTiltShiftEnabled(next);
    } else {
      this.tiltShiftFallback = next;
    }
    this.emitChange();
    return next;
  }

  public toggleMute(muted?: boolean): boolean {
    if (muted === undefined) {
      this.soundEngine.toggleMuted();
    } else {
      this.soundEngine.setMuted(muted);
    }
    const isMuted = this.soundEngine.isMuted();
    this.emitChange();
    return isMuted;
  }

  public async cycleHotspot(slotId?: string): Promise<HotspotObstacleKind> {
    const targetId = slotId ?? this.stageManager.getHotspotSlots()[0]?.id;
    if (!targetId) return 'none';
    const next = await this.stageManager.cycleHotspot(targetId);
    this.emitStageRebuilt();
    return next;
  }

  public async setHotspotKind(slotId: string, kind: HotspotObstacleKind): Promise<void> {
    await this.stageManager.setHotspotKind(slotId, kind);
    this.emitStageRebuilt();
  }

  public toggleSwitch(switchId?: string): 0 | 1 {
    const targetId = switchId ?? this.stageManager.activeTrackGraph?.getSwitches()[0]?.id;
    if (!targetId) return 0;
    const next = this.stageManager.toggleSwitch(targetId);
    this.emitChange();
    return next;
  }

  public triggerHorn(): boolean {
    return this.soundEngine.triggerHorn(this.stageManager.consistId, this.physicsWorld.mode);
  }

  /**
   * Advances Bullet-Time ramp, Rapier fixed-step physics, stage visuals/VFX,
   * WebAudio propulsion loop, and CameraDirector for one frame.
   */
  public step(realDtSeconds: number): { realDt: number; scaledDt: number; timeScale: number } {
    const realDt = Math.min(0.1, Math.max(0, realDtSeconds));
    const timeScale = this.cameraDirector.updateTimeScale(realDt);
    const scaledDt = realDt * timeScale;

    this.physicsWorld.step(scaledDt);
    this.stageManager.syncVisuals(scaledDt);

    const primary = this.stageManager.activePrimaryTrain;
    const lead = primary?.leadCar;
    this.soundEngine.update(realDt, {
      launched: primary?.launched ?? false,
      speedMps: lead?.speedMps ?? 0,
      onRail: lead?.state === 'on_rail',
      throttle: this.stageManager.throttle,
      consistId: this.stageManager.consistId,
      mode: this.physicsWorld.mode,
      timeScale,
      wheelAngleRad: lead?.wheelAngleRad ?? 0,
    });

    this.cameraDirector.update(realDt, scaledDt, primary);
    return { realDt, scaledDt, timeScale };
  }

  public createDiagnosticApi(): TrainGameDiagnosticApi {
    return {
      getState: () => this.getState(),
      launch: () => this.launch(),
      stop: () => this.stop(),
      reset: () => this.reset(),
      setStage: (stageId) => this.setStage(stageId),
      setConsist: (consistId) => this.setConsist(consistId),
      setPhysicsMode: (mode) => this.setPhysicsMode(mode),
      setThrottle: (level) => this.setThrottle(level),
      setCameraMode: (mode) => this.setCameraMode(mode),
      cycleCameraMode: () => this.cycleCameraMode(),
      toggleSlowMo: (enabled) => this.toggleSlowMo(enabled),
      toggleTiltShift: (enabled) => this.toggleTiltShift(enabled),
      toggleMute: (muted) => this.toggleMute(muted),
      cycleHotspot: (slotId) => this.cycleHotspot(slotId),
      setHotspotKind: (slotId, kind) => this.setHotspotKind(slotId, kind),
      toggleSwitch: (switchId) => this.toggleSwitch(switchId),
      triggerHorn: () => this.triggerHorn(),
    };
  }

  public dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    this.stageChangeListeners.clear();
  }
}
