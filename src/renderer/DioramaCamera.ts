import * as THREE from 'three';
import { DIORAMA_BOUNDS } from '../core/types';

export interface DioramaCameraLimits {
  minDistance: number;
  maxDistance: number;
  minElevationRad: number;
  maxElevationRad: number;
  minCameraY: number;
  maxTargetX: number;
  maxTargetZ: number;
  minTargetY: number;
  maxTargetY: number;
}

export const DEFAULT_DIORAMA_CAMERA_LIMITS: Readonly<DioramaCameraLimits> = {
  minDistance: 14,
  maxDistance: 275,
  minElevationRad: THREE.MathUtils.degToRad(8.5),
  maxElevationRad: THREE.MathUtils.degToRad(82.0),
  minCameraY: DIORAMA_BOUNDS.minCameraY,
  maxTargetX: DIORAMA_BOUNDS.halfWidthM,
  maxTargetZ: DIORAMA_BOUNDS.halfDepthM,
  minTargetY: 0.0,
  maxTargetY: DIORAMA_BOUNDS.maxTargetY,
};

/**
 * Clamped damped tabletop orbit camera conforming to BUILD_BRIEF.md Invariant #5:
 * A 4-year-old dragging/pinching/scrolling wildly can never clip underground (y < 2 m)
 * or pan away from the 220 m x 160 m diorama tabletop.
 */
export class DioramaCamera {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly limits: DioramaCameraLimits;

  private readonly desiredTarget = new THREE.Vector3(0, 1.5, 0);
  private readonly currentTarget = new THREE.Vector3(0, 1.5, 0);

  private desiredAzimuthRad = THREE.MathUtils.degToRad(36);
  private currentAzimuthRad = THREE.MathUtils.degToRad(36);

  private desiredElevationRad = THREE.MathUtils.degToRad(32);
  private currentElevationRad = THREE.MathUtils.degToRad(32);

  private desiredDistance = 92;
  private currentDistance = 92;

  private readonly dampingLambda = 11.5;

  private domElement: HTMLElement | null = null;
  private readonly activePointers = new Map<number, { x: number; y: number; button: number }>();
  private lastPinchDistance: number | null = null;

  public constructor(aspect = 16 / 9, limits: Partial<DioramaCameraLimits> = {}) {
    this.limits = { ...DEFAULT_DIORAMA_CAMERA_LIMITS, ...limits };
    this.camera = new THREE.PerspectiveCamera(38, Math.max(0.1, aspect), 0.5, 950);
    this.enforceConstraints();
    this.syncImmediate();
  }

  public get target(): THREE.Vector3 {
    return this.currentTarget.clone();
  }

  public get distance(): number {
    return this.currentDistance;
  }

  public get elevationRad(): number {
    return this.currentElevationRad;
  }

  public get azimuthRad(): number {
    return this.currentAzimuthRad;
  }

  public setPose(options: {
    target?: [number, number, number];
    azimuthDeg?: number;
    elevationDeg?: number;
    distance?: number;
    immediate?: boolean;
  }): void {
    if (options.target) {
      this.desiredTarget.set(options.target[0], options.target[1], options.target[2]);
    }
    if (options.azimuthDeg !== undefined && Number.isFinite(options.azimuthDeg)) {
      this.desiredAzimuthRad = THREE.MathUtils.degToRad(options.azimuthDeg);
    }
    if (options.elevationDeg !== undefined && Number.isFinite(options.elevationDeg)) {
      this.desiredElevationRad = THREE.MathUtils.degToRad(options.elevationDeg);
    }
    if (options.distance !== undefined && Number.isFinite(options.distance)) {
      this.desiredDistance = options.distance;
    }
    this.enforceConstraints();
    if (options.immediate) {
      this.syncImmediate();
    }
  }

  public orbit(deltaAzimuthRad: number, deltaElevationRad: number): void {
    if (Number.isFinite(deltaAzimuthRad)) {
      this.desiredAzimuthRad += deltaAzimuthRad;
    }
    if (Number.isFinite(deltaElevationRad)) {
      this.desiredElevationRad += deltaElevationRad;
    }
    this.enforceConstraints();
  }

  public zoom(scaleFactor: number): void {
    if (!Number.isFinite(scaleFactor) || scaleFactor <= 0) {
      return;
    }
    this.desiredDistance *= scaleFactor;
    this.enforceConstraints();
  }

  /**
   * Pans target along the tabletop XZ plane relative to current camera heading.
   */
  public panScreen(deltaPixelsX: number, deltaPixelsY: number, viewportHeight = 720): void {
    if (!Number.isFinite(deltaPixelsX) || !Number.isFinite(deltaPixelsY)) {
      return;
    }
    const safeH = Math.max(1, viewportHeight);
    const metersPerPixel =
      (2 * this.desiredDistance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5))) /
      safeH;

    const sinAz = Math.sin(this.currentAzimuthRad);
    const cosAz = Math.cos(this.currentAzimuthRad);

    // Camera right vector in XZ plane & forward vector in XZ plane
    const rightX = -sinAz;
    const rightZ = cosAz;
    const forwardX = -cosAz;
    const forwardZ = -sinAz;

    const moveRight = -deltaPixelsX * metersPerPixel;
    const moveForward = deltaPixelsY * metersPerPixel;

    this.desiredTarget.x += rightX * moveRight + forwardX * moveForward;
    this.desiredTarget.z += rightZ * moveRight + forwardZ * moveForward;
    this.enforceConstraints();
  }

  public setTarget(x: number, y: number, z: number): void {
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      this.desiredTarget.set(x, y, z);
      this.enforceConstraints();
    }
  }

  public update(deltaSeconds: number): void {
    const dt = Number.isFinite(deltaSeconds) && deltaSeconds > 0 ? Math.min(deltaSeconds, 0.25) : 0;
    const alpha = dt > 0 ? 1 - Math.exp(-this.dampingLambda * dt) : 1;

    this.currentTarget.lerp(this.desiredTarget, alpha);
    this.currentAzimuthRad = THREE.MathUtils.lerp(
      this.currentAzimuthRad,
      this.desiredAzimuthRad,
      alpha,
    );
    this.currentElevationRad = THREE.MathUtils.lerp(
      this.currentElevationRad,
      this.desiredElevationRad,
      alpha,
    );
    this.currentDistance = THREE.MathUtils.lerp(this.currentDistance, this.desiredDistance, alpha);

    this.applySphericalToCamera();
  }

  public syncImmediate(): void {
    this.enforceConstraints();
    this.currentTarget.copy(this.desiredTarget);
    this.currentAzimuthRad = this.desiredAzimuthRad;
    this.currentElevationRad = this.desiredElevationRad;
    this.currentDistance = this.desiredDistance;
    this.applySphericalToCamera();
  }

  public attachDomEvents(domElement: HTMLElement): void {
    this.detachDomEvents();
    this.domElement = domElement;
    domElement.addEventListener('pointerdown', this.onPointerDown);
    domElement.addEventListener('pointermove', this.onPointerMove);
    domElement.addEventListener('pointerup', this.onPointerUp);
    domElement.addEventListener('pointercancel', this.onPointerUp);
    domElement.addEventListener('wheel', this.onWheel, { passive: false });
    domElement.addEventListener('contextmenu', this.onContextMenu);
  }

  public detachDomEvents(): void {
    if (!this.domElement) {
      return;
    }
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.domElement.removeEventListener('pointercancel', this.onPointerUp);
    this.domElement.removeEventListener('wheel', this.onWheel);
    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
    this.activePointers.clear();
    this.lastPinchDistance = null;
    this.domElement = null;
  }

  private enforceConstraints(): void {
    this.desiredTarget.x = THREE.MathUtils.clamp(
      this.desiredTarget.x,
      -this.limits.maxTargetX,
      this.limits.maxTargetX,
    );
    this.desiredTarget.z = THREE.MathUtils.clamp(
      this.desiredTarget.z,
      -this.limits.maxTargetZ,
      this.limits.maxTargetZ,
    );
    this.desiredTarget.y = THREE.MathUtils.clamp(
      this.desiredTarget.y,
      this.limits.minTargetY,
      this.limits.maxTargetY,
    );

    this.desiredDistance = THREE.MathUtils.clamp(
      this.desiredDistance,
      this.limits.minDistance,
      this.limits.maxDistance,
    );

    // Ensure camera elevation is sufficient to keep camera Y >= minCameraY
    const minSinElev = Math.min(
      0.95,
      Math.max(0, (this.limits.minCameraY - this.desiredTarget.y) / this.desiredDistance),
    );
    const dynamicMinElev = Math.max(this.limits.minElevationRad, Math.asin(minSinElev));

    this.desiredElevationRad = THREE.MathUtils.clamp(
      this.desiredElevationRad,
      dynamicMinElev,
      this.limits.maxElevationRad,
    );
  }

  private applySphericalToCamera(): void {
    // Clamp current state too so mid-damping interpolation can never dip below bounds
    this.currentTarget.x = THREE.MathUtils.clamp(
      this.currentTarget.x,
      -this.limits.maxTargetX,
      this.limits.maxTargetX,
    );
    this.currentTarget.z = THREE.MathUtils.clamp(
      this.currentTarget.z,
      -this.limits.maxTargetZ,
      this.limits.maxTargetZ,
    );
    this.currentTarget.y = THREE.MathUtils.clamp(
      this.currentTarget.y,
      this.limits.minTargetY,
      this.limits.maxTargetY,
    );
    this.currentDistance = THREE.MathUtils.clamp(
      this.currentDistance,
      this.limits.minDistance,
      this.limits.maxDistance,
    );
    this.currentElevationRad = THREE.MathUtils.clamp(
      this.currentElevationRad,
      this.limits.minElevationRad,
      this.limits.maxElevationRad,
    );

    const cosElev = Math.cos(this.currentElevationRad);
    const sinElev = Math.sin(this.currentElevationRad);
    const x = this.currentTarget.x + Math.cos(this.currentAzimuthRad) * cosElev * this.currentDistance;
    const y = Math.max(
      this.limits.minCameraY,
      this.currentTarget.y + sinElev * this.currentDistance,
    );
    const z = this.currentTarget.z + Math.sin(this.currentAzimuthRad) * cosElev * this.currentDistance;

    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.currentTarget);
  }

  private readonly onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.domElement?.setPointerCapture(event.pointerId);
    this.activePointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      button: event.button,
    });
    if (this.activePointers.size === 2) {
      const pts = [...this.activePointers.values()];
      this.lastPinchDistance = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const prev = this.activePointers.get(event.pointerId);
    if (!prev) {
      return;
    }
    const dx = event.clientX - prev.x;
    const dy = event.clientY - prev.y;
    prev.x = event.clientX;
    prev.y = event.clientY;

    const viewportH = this.domElement?.clientHeight || 720;

    if (this.activePointers.size === 1) {
      const isPan = prev.button === 2 || prev.button === 1 || event.shiftKey;
      if (isPan) {
        this.panScreen(dx, dy, viewportH);
      } else {
        this.orbit(dx * 0.0065, dy * 0.0055);
      }
    } else if (this.activePointers.size === 2) {
      const pts = [...this.activePointers.values()];
      const pinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (this.lastPinchDistance && this.lastPinchDistance > 8 && pinchDist > 8) {
        this.zoom(this.lastPinchDistance / pinchDist);
      }
      this.lastPinchDistance = pinchDist;
      this.panScreen(dx * 0.5, dy * 0.5, viewportH);
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (this.domElement?.hasPointerCapture(event.pointerId)) {
      this.domElement.releasePointerCapture(event.pointerId);
    }
    this.activePointers.delete(event.pointerId);
    if (this.activePointers.size < 2) {
      this.lastPinchDistance = null;
    }
  };

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const factor = event.deltaY > 0 ? 1.09 : 1 / 1.09;
    this.zoom(factor);
  };
}
