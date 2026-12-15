import * as THREE from 'three';
import { DIORAMA_BOUNDS } from '../core/types';
import type { StageCameraPose } from '../stages/StageTypes';
import type { ArticulatedTrain } from '../trains/ArticulatedTrain';
import type { DioramaCamera } from './DioramaCamera';

export type CameraModeId = 'helicopter_orbit' | 'nose_cam' | 'action_cam';

export const ALL_CAMERA_MODE_IDS: readonly CameraModeId[] = [
  'helicopter_orbit',
  'nose_cam',
  'action_cam',
];

export const CAMERA_DIORAMA_ENVELOPE = {
  minY: DIORAMA_BOUNDS.minCameraY, // 2.0 m
  minX: -135,
  maxX: 135,
  minZ: -105,
  maxZ: 105,
} as const;

export const BULLET_TIME_SCALE = 0.25;

export interface CameraDirectorOptions {
  initialMode?: CameraModeId;
  autoImpactSlowMoEnabled?: boolean;
}

const _carPos = new THREE.Vector3();
const _carQuat = new THREE.Quaternion();
const _localNoseOffset = new THREE.Vector3();
const _desiredCamPos = new THREE.Vector3();
const _desiredLookTarget = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _carUp = new THREE.Vector3();
const _flatRight = new THREE.Vector3();
const _flatUp = new THREE.Vector3();
const _stabilizedUp = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);
const _shakeOffset = new THREE.Vector3();

/**
 * Enforces BUILD_BRIEF.md Invariant #5 across every camera mode:
 * camera position never clips below y = 2.0 m or escapes the [-135, 135] x [-105, 105] envelope.
 */
export function clampCameraPositionToDiorama(pos: THREE.Vector3): THREE.Vector3 {
  if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) {
    pos.set(0, 28, 72);
    return pos;
  }
  pos.x = THREE.MathUtils.clamp(pos.x, CAMERA_DIORAMA_ENVELOPE.minX, CAMERA_DIORAMA_ENVELOPE.maxX);
  pos.z = THREE.MathUtils.clamp(pos.z, CAMERA_DIORAMA_ENVELOPE.minZ, CAMERA_DIORAMA_ENVELOPE.maxZ);
  pos.y = Math.max(CAMERA_DIORAMA_ENVELOPE.minY, pos.y);
  return pos;
}

/**
 * Coordinates the 3 camera modes (helicopter_orbit, nose_cam, action_cam),
 * trauma screen-shake, action focus swinging, Invariant #5 bounds clamping,
 * and Slow-Mo Bullet Time (0.25x manual toggle + auto catastrophic explosion pulse).
 */
export class CameraDirector {
  public readonly dioramaCamera: DioramaCamera;
  public readonly camera: THREE.PerspectiveCamera;

  private mode: CameraModeId;
  private autoImpactSlowMoEnabled: boolean;
  private manualBulletTime = false;
  private slowMoPulseRemainingRealS = 0;
  private slowMoPulseScale = BULLET_TIME_SCALE;
  private currentTimeScale = 1.0;

  private trauma = 0;
  private shakePhase = 0;

  private actionFocusPos = new THREE.Vector3();
  private actionFocusTimerS = 0;
  private actionFocusDurationS = 0;
  private actionFocusPriority = 0;
  private actionOrbitAngleRad = 0.65;

  private readonly currentPos = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3();
  private readonly currentUp = new THREE.Vector3(0, 1, 0);
  private hasInitializedFollow = false;

  public constructor(dioramaCamera: DioramaCamera, options: CameraDirectorOptions = {}) {
    this.dioramaCamera = dioramaCamera;
    this.camera = dioramaCamera.camera;
    this.mode = options.initialMode ?? 'helicopter_orbit';
    this.autoImpactSlowMoEnabled = options.autoImpactSlowMoEnabled ?? true;
    this.currentPos.copy(this.camera.position);
    this.currentLook.copy(this.dioramaCamera.target);
    clampCameraPositionToDiorama(this.camera.position);
  }

  public getMode(): CameraModeId {
    return this.mode;
  }

  public setMode(mode: CameraModeId): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.hasInitializedFollow = false;
    if (mode === 'helicopter_orbit') {
      this.camera.up.set(0, 1, 0);
      this.currentUp.set(0, 1, 0);
      this.dioramaCamera.syncImmediate();
      clampCameraPositionToDiorama(this.camera.position);
    }
  }

  public cycleMode(): CameraModeId {
    const idx = ALL_CAMERA_MODE_IDS.indexOf(this.mode);
    const next = ALL_CAMERA_MODE_IDS[(idx + 1) % ALL_CAMERA_MODE_IDS.length];
    this.setMode(next);
    return next;
  }

  public setStagePose(pose: StageCameraPose, immediate = false): void {
    this.dioramaCamera.setPose({
      target: pose.target,
      azimuthDeg: pose.azimuthDeg,
      elevationDeg: pose.elevationDeg,
      distance: pose.distance,
      immediate,
    });
    if (this.mode === 'helicopter_orbit' && immediate) {
      clampCameraPositionToDiorama(this.camera.position);
    }
  }

  public isBulletTimeEnabled(): boolean {
    return this.manualBulletTime;
  }

  public setBulletTimeEnabled(enabled: boolean): void {
    this.manualBulletTime = enabled;
  }

  public toggleBulletTime(): boolean {
    this.manualBulletTime = !this.manualBulletTime;
    return this.manualBulletTime;
  }

  public setAutoImpactSlowMoEnabled(enabled: boolean): void {
    this.autoImpactSlowMoEnabled = enabled;
  }

  public isAutoImpactSlowMoEnabled(): boolean {
    return this.autoImpactSlowMoEnabled;
  }

  public triggerSlowMoPulse(durationRealS = 1.1, scale = BULLET_TIME_SCALE): void {
    if (!this.autoImpactSlowMoEnabled) return;
    const dur = Math.max(0.1, durationRealS);
    if (dur > this.slowMoPulseRemainingRealS) {
      this.slowMoPulseRemainingRealS = dur;
    }
    this.slowMoPulseScale = THREE.MathUtils.clamp(scale, 0.15, 0.9);
  }

  public getTargetTimeScale(): number {
    if (this.manualBulletTime) {
      return BULLET_TIME_SCALE;
    }
    if (this.slowMoPulseRemainingRealS > 0) {
      return this.slowMoPulseScale;
    }
    return 1.0;
  }

  public getTimeScale(): number {
    return this.currentTimeScale;
  }

  /**
   * Advances Bullet-Time ramp using unscaled real frame time and returns current timeScale.
   */
  public updateTimeScale(realDtSeconds: number): number {
    const dt = Number.isFinite(realDtSeconds) && realDtSeconds > 0 ? Math.min(realDtSeconds, 0.1) : 0;
    if (this.slowMoPulseRemainingRealS > 0 && dt > 0) {
      this.slowMoPulseRemainingRealS = Math.max(0, this.slowMoPulseRemainingRealS - dt);
    }
    const target = this.getTargetTimeScale();
    const alpha = dt > 0 ? 1 - Math.exp(-12.0 * dt) : 1;
    this.currentTimeScale = THREE.MathUtils.lerp(this.currentTimeScale, target, alpha);
    return this.currentTimeScale;
  }

  public addTrauma(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.trauma = Math.min(1.0, this.trauma + amount);
  }

  public getTrauma(): number {
    return this.trauma;
  }

  public notifyActionEvent(
    position: readonly [number, number, number],
    priority = 1,
    durationS = 2.4,
  ): void {
    if (
      this.actionFocusTimerS <= 0 ||
      priority >= this.actionFocusPriority
    ) {
      this.actionFocusPos.set(position[0], position[1], position[2]);
      this.actionFocusPriority = priority;
      this.actionFocusDurationS = Math.max(0.5, durationS);
      this.actionFocusTimerS = this.actionFocusDurationS;
    }
  }

  public onStageReset(primaryTrain: ArticulatedTrain | null, stagePose?: StageCameraPose): void {
    this.trauma = 0;
    this.actionFocusTimerS = 0;
    this.actionFocusPriority = 0;
    this.slowMoPulseRemainingRealS = 0;
    this.hasInitializedFollow = false;
    if (stagePose) {
      this.setStagePose(stagePose, this.mode === 'helicopter_orbit');
    }
    this.update(0.016, 0.016, primaryTrain);
  }

  public update(
    realDtSeconds: number,
    scaledDtSeconds: number,
    primaryTrain: ArticulatedTrain | null,
  ): void {
    const realDt = Number.isFinite(realDtSeconds) && realDtSeconds > 0 ? Math.min(realDtSeconds, 0.1) : 0;
    const simDt = Number.isFinite(scaledDtSeconds) && scaledDtSeconds > 0 ? Math.min(scaledDtSeconds, 0.1) : 0;

    // Decay screen shake trauma & advance deterministic noise phase
    if (this.trauma > 0 && realDt > 0) {
      this.trauma = Math.max(0, this.trauma - realDt * 1.45);
    }
    this.shakePhase += realDt * 34.0;
    const shakeMag = this.trauma * this.trauma;
    _shakeOffset.set(
      Math.sin(this.shakePhase * 1.37) * 1.25 * shakeMag,
      Math.cos(this.shakePhase * 1.91) * 0.95 * shakeMag,
      Math.sin(this.shakePhase * 2.43) * 1.25 * shakeMag,
    );

    if (this.actionFocusTimerS > 0 && realDt > 0) {
      this.actionFocusTimerS = Math.max(0, this.actionFocusTimerS - realDt);
      if (this.actionFocusTimerS === 0) {
        this.actionFocusPriority = 0;
      }
    }

    if (this.mode === 'helicopter_orbit') {
      this.dioramaCamera.update(realDt);
      this.camera.up.set(0, 1, 0);
      if (shakeMag > 0.001) {
        this.camera.position.addScaledVector(_shakeOffset, 0.65);
      }
      clampCameraPositionToDiorama(this.camera.position);
      return;
    }

    if (this.mode === 'nose_cam') {
      this.updateNoseCam(realDt, primaryTrain);
      return;
    }

    this.updateActionCam(realDt, simDt, primaryTrain);
  }

  private updateNoseCam(realDt: number, primaryTrain: ArticulatedTrain | null): void {
    const lead = primaryTrain?.cars[0];
    if (!lead || !lead.body.isValid()) {
      this.dioramaCamera.update(realDt);
      this.camera.up.set(0, 1, 0);
      clampCameraPositionToDiorama(this.camera.position);
      return;
    }

    const pos = lead.body.translation();
    const rot = lead.body.rotation();
    _carPos.set(pos.x, pos.y, pos.z);
    _carQuat.set(rot.x, rot.y, rot.z, rot.w);

    // Mount forward of socket_headlight so the player gets a clean unobstructed cowcatcher/cab view
    _localNoseOffset.set(
      lead.headlightLocal.x,
      Math.max(2.65, lead.headlightLocal.y + 0.35),
      lead.headlightLocal.z + 3.8,
    );
    _desiredCamPos.copy(_localNoseOffset).applyQuaternion(_carQuat).add(_carPos);

    _fwd.set(0, 0, 1).applyQuaternion(_carQuat);
    if (!Number.isFinite(_fwd.x) || _fwd.lengthSq() < 1e-5) {
      _fwd.copy(lead.lastForwardDir);
    }
    _fwd.normalize();
    // Clamp vertical pitch so nose_cam stays readable even if a car flips vertically
    if (Math.abs(_fwd.y) > 0.72) {
      _fwd.y = Math.sign(_fwd.y) * 0.72;
      _fwd.normalize();
    }

    // Stabilized horizon roll clamping (+/- 0.28 rad = ~16 deg)
    _carUp.set(0, 1, 0).applyQuaternion(_carQuat).normalize();
    _flatRight.crossVectors(_worldUp, _fwd);
    if (_flatRight.lengthSq() < 1e-5) {
      _flatRight.set(1, 0, 0);
    } else {
      _flatRight.normalize();
    }
    _flatUp.crossVectors(_fwd, _flatRight).normalize();

    const rawRoll = Math.atan2(_carUp.dot(_flatRight), _carUp.dot(_flatUp));
    const clampedRoll = THREE.MathUtils.clamp(rawRoll, -0.28, 0.28);
    _stabilizedUp
      .copy(_flatUp)
      .multiplyScalar(Math.cos(clampedRoll))
      .addScaledVector(_flatRight, Math.sin(clampedRoll))
      .normalize();

    if (this.trauma > 0.001) {
      _desiredCamPos.addScaledVector(_shakeOffset, 0.38);
    }
    clampCameraPositionToDiorama(_desiredCamPos);

    _desiredLookTarget.copy(_desiredCamPos).addScaledVector(_fwd, 28.0);
    _desiredLookTarget.y = Math.max(0.4, _desiredLookTarget.y);

    if (!this.hasInitializedFollow) {
      this.currentPos.copy(_desiredCamPos);
      this.currentLook.copy(_desiredLookTarget);
      this.currentUp.copy(_stabilizedUp);
      this.hasInitializedFollow = true;
    } else {
      const alpha = realDt > 0 ? 1 - Math.exp(-26.0 * realDt) : 1;
      this.currentPos.lerp(_desiredCamPos, alpha);
      this.currentLook.lerp(_desiredLookTarget, alpha);
      this.currentUp.lerp(_stabilizedUp, alpha).normalize();
    }

    clampCameraPositionToDiorama(this.currentPos);
    this.camera.position.copy(this.currentPos);
    this.camera.up.copy(this.currentUp);
    this.camera.lookAt(this.currentLook);
  }

  private updateActionCam(
    realDt: number,
    simDt: number,
    primaryTrain: ArticulatedTrain | null,
  ): void {
    const lead = primaryTrain?.cars[0];
    if (!lead || !lead.body.isValid()) {
      this.dioramaCamera.update(realDt);
      this.camera.up.set(0, 1, 0);
      clampCameraPositionToDiorama(this.camera.position);
      return;
    }

    const p = lead.body.translation();
    _carPos.set(p.x, Math.max(0.5, p.y + 1.8), p.z);

    // Gently orbit chase angle while moving or focusing on crashes
    this.actionOrbitAngleRad += simDt * 0.14;

    const focusBlend =
      this.actionFocusTimerS > 0 && this.actionFocusDurationS > 0
        ? Math.min(1, this.actionFocusTimerS / Math.min(0.8, this.actionFocusDurationS))
        : 0;

    if (focusBlend > 0) {
      _desiredLookTarget.copy(_carPos).lerp(this.actionFocusPos, 0.72 * focusBlend);
    } else {
      _desiredLookTarget.copy(_carPos);
    }
    _desiredLookTarget.x = THREE.MathUtils.clamp(
      _desiredLookTarget.x,
      -DIORAMA_BOUNDS.halfWidthM,
      DIORAMA_BOUNDS.halfWidthM,
    );
    _desiredLookTarget.z = THREE.MathUtils.clamp(
      _desiredLookTarget.z,
      -DIORAMA_BOUNDS.halfDepthM,
      DIORAMA_BOUNDS.halfDepthM,
    );
    _desiredLookTarget.y = THREE.MathUtils.clamp(_desiredLookTarget.y, 0.5, DIORAMA_BOUNDS.maxTargetY);

    // Position chase camera offset behind/beside lead forward direction + slow cinematic sweep
    const fwd = lead.lastForwardDir;
    const baseAngle = Math.atan2(-fwd.z, -fwd.x) + Math.sin(this.actionOrbitAngleRad) * 0.55;
    const dist = THREE.MathUtils.lerp(40, 29, focusBlend);
    const height = THREE.MathUtils.lerp(17.5, 13.0, focusBlend);

    _desiredCamPos.set(
      _desiredLookTarget.x + Math.cos(baseAngle) * dist,
      _desiredLookTarget.y + height,
      _desiredLookTarget.z + Math.sin(baseAngle) * dist,
    );

    if (this.trauma > 0.001) {
      _desiredCamPos.add(_shakeOffset);
      _desiredLookTarget.addScaledVector(_shakeOffset, 0.25);
    }
    clampCameraPositionToDiorama(_desiredCamPos);

    if (!this.hasInitializedFollow) {
      this.currentPos.copy(_desiredCamPos);
      this.currentLook.copy(_desiredLookTarget);
      this.hasInitializedFollow = true;
    } else {
      const posAlpha = realDt > 0 ? 1 - Math.exp(-5.2 * realDt) : 1;
      const lookAlpha = realDt > 0 ? 1 - Math.exp(-8.5 * realDt) : 1;
      this.currentPos.lerp(_desiredCamPos, posAlpha);
      this.currentLook.lerp(_desiredLookTarget, lookAlpha);
    }

    clampCameraPositionToDiorama(this.currentPos);
    this.camera.up.set(0, 1, 0);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
  }
}
