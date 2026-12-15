import * as THREE from 'three';
import type { GameController } from '../core/GameController';
import type { HotspotObstacleKind, HotspotSlot } from '../core/types';
import type { CameraModeId } from '../renderer/CameraDirector';
import { getHotspotKindSvg, getTrackSwitchSvg } from './icons';

export const MAX_TAP_DRAG_PX = 8;

const HOTSPOT_COLORS: Readonly<Record<HotspotObstacleKind, number>> = {
  none: 0x38bdf8,
  launch_ramp: 0xfacc15,
  domino_tower: 0x2dd4bf,
  fuel_barrels: 0xef4444,
  bowling_pins: 0xfb7185,
  oncoming_train: 0xf97316,
};

const HOTSPOT_LABELS: Readonly<Record<HotspotObstacleKind, string>> = {
  none: 'Clear Pad',
  launch_ramp: 'Launch Ramp',
  domino_tower: 'Domino Tower',
  fuel_barrels: 'Explosive Barrels',
  bowling_pins: 'Giant Bowling Pins',
  oncoming_train: 'Oncoming Train',
};

export function isShortTap(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  maxDragPx = MAX_TAP_DRAG_PX,
): boolean {
  return Math.hypot(endX - startX, endY - startY) < maxDragPx;
}

export function getHotspotRingColor(kind: HotspotObstacleKind): number {
  return HOTSPOT_COLORS[kind];
}

export function clampPickerScreenCoords(
  clientX: number,
  clientY: number,
  bubbleWidth: number,
  bubbleHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { left: number; top: number } {
  const pad = 16;
  const maxLeft = Math.max(pad, viewportWidth - bubbleWidth - pad);
  const maxTop = Math.max(pad, viewportHeight - bubbleHeight - pad);
  const left = Math.min(maxLeft, Math.max(pad, clientX - bubbleWidth * 0.5));
  const top = Math.min(maxTop, Math.max(pad + 68, clientY - bubbleHeight - 24));
  return { left, top };
}

interface SwitchMarkerEntry {
  kind: 'switch';
  id: string;
  worldPos: THREE.Vector3;
  branch0AngleRad: number;
  branch1AngleRad: number;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  beaconGroup: THREE.Group;
  beaconMat: THREE.MeshStandardMaterial;
  hitMesh: THREE.Mesh;
  badgeEl: HTMLDivElement;
  lastBranchIndex: 0 | 1;
}

interface HotspotMarkerEntry {
  kind: 'hotspot';
  id: string;
  slot: HotspotSlot;
  worldPos: THREE.Vector3;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  beaconGroup: THREE.Group;
  beaconMat: THREE.MeshStandardMaterial;
  hitMesh: THREE.Mesh;
  badgeEl: HTMLDivElement;
  lastObstacleKind: HotspotObstacleKind;
}

type MarkerEntry = SwitchMarkerEntry | HotspotMarkerEntry;

export interface WorldHotspotsOptions {
  scene: THREE.Scene;
  container: HTMLElement;
  domElement: HTMLElement;
  controller: GameController;
}

/**
 * Interactive 3D Track Switch & Obstacle Hotspot pads:
 * - Renders pulsing 3D track pads + projected crisp SVG beacon pins
 * - Raycasts short canvas taps (< 8 px drag) without interfering with camera orbit drags
 * - Flips TrackSwitches (0 <-> 1) with clank SFX and opens a 1-click >= 56 px obstacle picker bubble
 */
export class WorldHotspots {
  public readonly root = new THREE.Group();

  private readonly scene: THREE.Scene;
  private readonly container: HTMLElement;
  private readonly domElement: HTMLElement;
  private readonly controller: GameController;

  private readonly overlayEl: HTMLDivElement;
  private pickerBubbleEl: HTMLDivElement | null = null;
  private openPickerSlotId: string | null = null;

  private readonly markers: MarkerEntry[] = [];
  private readonly hitTargets: THREE.Object3D[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly projVec = new THREE.Vector3();
  private pointerStart: { id: number; x: number; y: number } | null = null;

  private readonly unsubscribeStage: () => void;
  private readonly unsubscribeState: () => void;
  private elapsedS = 0;
  private disposed = false;

  public constructor(options: WorldHotspotsOptions) {
    this.scene = options.scene;
    this.container = options.container;
    this.domElement = options.domElement;
    this.controller = options.controller;

    this.root.name = 'WorldHotspotsRoot';
    this.scene.add(this.root);

    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'world-hotspots-layer';
    this.overlayEl.dataset.testid = 'world-hotspots-layer';
    this.container.appendChild(this.overlayEl);

    this.domElement.addEventListener('pointerdown', this.onCanvasPointerDown);
    this.domElement.addEventListener('pointerup', this.onCanvasPointerUp);
    this.domElement.addEventListener('pointercancel', this.onCanvasPointerCancel);

    this.unsubscribeStage = this.controller.onStageRebuilt(() => {
      this.rebuildForStage();
    });
    this.unsubscribeState = this.controller.subscribe(() => {
      this.syncMarkerStates();
    });

    this.rebuildForStage();
  }

  public getOpenPickerSlotId(): string | null {
    return this.openPickerSlotId;
  }

  public getMarkerCount(): number {
    return this.markers.length;
  }

  public rebuildForStage(): void {
    if (this.disposed) return;
    this.closePicker();
    this.clearMarkers();

    const graph = this.controller.stageManager.activeTrackGraph;
    if (!graph) return;

    const ringGeo = new THREE.RingGeometry(2.05, 2.85, 32);
    ringGeo.rotateX(-Math.PI * 0.5);
    const beaconGeo = new THREE.OctahedronGeometry(0.95, 0);
    const arrowGeo = new THREE.ConeGeometry(0.85, 1.9, 6);
    arrowGeo.rotateX(Math.PI * 0.5);
    const hitSphereGeo = new THREE.SphereGeometry(4.6, 12, 10);
    this.geometries.push(ringGeo, beaconGeo, arrowGeo, hitSphereGeo);

    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
    this.materials.push(hitMat);

    // 1. TrackSwitch markers
    for (const sw of graph.getSwitches()) {
      const inc = graph.getSegment(sw.incomingSegmentId);
      const b0Seg = graph.getSegment(sw.branchSegmentIds[0]);
      const b1Seg = graph.getSegment(sw.branchSegmentIds[1]);
      if (!inc || !b0Seg || !b1Seg) continue;
      const sample = graph.sampleSegment(sw.incomingSegmentId, inc.lengthM);
      const b0 = graph.sampleSegment(sw.branchSegmentIds[0], Math.min(2, b0Seg.lengthM));
      const b1 = graph.sampleSegment(sw.branchSegmentIds[1], Math.min(2, b1Seg.lengthM));
      const branch0AngleRad = Math.atan2(b0.tangent.x, b0.tangent.z);
      const branch1AngleRad = Math.atan2(b1.tangent.x, b1.tangent.z);

      const colorHex = sw.activeBranchIndex === 0 ? 0x22ee66 : 0xff8822;
      const ringMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const beaconMat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 1.6,
        roughness: 0.25,
        metalness: 0.15,
      });
      this.materials.push(ringMat, beaconMat);

      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.set(sample.position.x, sample.position.y + 0.08, sample.position.z);

      const beaconGroup = new THREE.Group();
      beaconGroup.position.set(sample.position.x, sample.position.y + 4.4, sample.position.z);
      const arrowMesh = new THREE.Mesh(arrowGeo, beaconMat);
      beaconGroup.add(arrowMesh);
      beaconGroup.rotation.y = sw.activeBranchIndex === 0 ? branch0AngleRad : branch1AngleRad;

      const hitMesh = new THREE.Mesh(hitSphereGeo, hitMat);
      hitMesh.position.set(sample.position.x, sample.position.y + 2.2, sample.position.z);
      hitMesh.userData = { markerKind: 'switch', markerId: sw.id };

      this.root.add(ringMesh, beaconGroup, hitMesh);
      this.hitTargets.push(hitMesh);

      const badgeEl = document.createElement('div');
      badgeEl.className = `world-pin-badge is-switch-${sw.activeBranchIndex}`;
      badgeEl.dataset.testid = `pin-switch-${sw.id}`;
      badgeEl.innerHTML = getTrackSwitchSvg(sw.activeBranchIndex);
      this.overlayEl.appendChild(badgeEl);

      this.markers.push({
        kind: 'switch',
        id: sw.id,
        worldPos: sample.position.clone(),
        branch0AngleRad,
        branch1AngleRad,
        ringMesh,
        ringMat,
        beaconGroup,
        beaconMat,
        hitMesh,
        badgeEl,
        lastBranchIndex: sw.activeBranchIndex,
      });
    }

    // 2. HotspotSlot markers
    for (const slot of this.controller.stageManager.getHotspotSlots()) {
      const kind = this.controller.stageManager.getHotspotKind(slot.id);
      const colorHex = getHotspotRingColor(kind);

      const ringMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const beaconMat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 1.5,
        roughness: 0.25,
        metalness: 0.2,
      });
      this.materials.push(ringMat, beaconMat);

      const worldPos = new THREE.Vector3(slot.position[0], slot.position[1], slot.position[2]);
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.set(worldPos.x, worldPos.y + 0.14, worldPos.z);

      const beaconGroup = new THREE.Group();
      beaconGroup.position.set(worldPos.x, worldPos.y + 4.3, worldPos.z);
      const diamondMesh = new THREE.Mesh(beaconGeo, beaconMat);
      beaconGroup.add(diamondMesh);

      const hitMesh = new THREE.Mesh(hitSphereGeo, hitMat);
      hitMesh.position.set(worldPos.x, worldPos.y + 2.2, worldPos.z);
      hitMesh.userData = { markerKind: 'hotspot', markerId: slot.id };

      this.root.add(ringMesh, beaconGroup, hitMesh);
      this.hitTargets.push(hitMesh);

      const badgeEl = document.createElement('div');
      badgeEl.className = `world-pin-badge is-kind-${kind}`;
      badgeEl.dataset.testid = `pin-hotspot-${slot.id}`;
      badgeEl.innerHTML = getHotspotKindSvg(kind);
      this.overlayEl.appendChild(badgeEl);

      this.markers.push({
        kind: 'hotspot',
        id: slot.id,
        slot,
        worldPos,
        ringMesh,
        ringMat,
        beaconGroup,
        beaconMat,
        hitMesh,
        badgeEl,
        lastObstacleKind: kind,
      });
    }
  }

  public syncMarkerStates(): void {
    if (this.disposed) return;
    for (const marker of this.markers) {
      if (marker.kind === 'switch') {
        const branch = this.controller.stageManager.getSwitchState(marker.id);
        if (branch !== marker.lastBranchIndex) {
          marker.lastBranchIndex = branch;
          const colorHex = branch === 0 ? 0x22ee66 : 0xff8822;
          marker.ringMat.color.setHex(colorHex);
          marker.beaconMat.color.setHex(colorHex);
          marker.beaconMat.emissive.setHex(colorHex);
          marker.beaconGroup.rotation.y =
            branch === 0 ? marker.branch0AngleRad : marker.branch1AngleRad;
          marker.badgeEl.className = `world-pin-badge is-switch-${branch}`;
          marker.badgeEl.innerHTML = getTrackSwitchSvg(branch);
        }
      } else {
        const kind = this.controller.stageManager.getHotspotKind(marker.id);
        if (kind !== marker.lastObstacleKind) {
          marker.lastObstacleKind = kind;
          const colorHex = getHotspotRingColor(kind);
          marker.ringMat.color.setHex(colorHex);
          marker.beaconMat.color.setHex(colorHex);
          marker.beaconMat.emissive.setHex(colorHex);
          marker.badgeEl.className = `world-pin-badge is-kind-${kind}`;
          marker.badgeEl.innerHTML = getHotspotKindSvg(kind);
        }
      }
    }
  }

  public update(realDtSeconds: number, camera: THREE.PerspectiveCamera, cameraMode: CameraModeId): void {
    if (this.disposed) return;
    this.elapsedS += Math.max(0, Math.min(0.1, realDtSeconds));

    const showPins = cameraMode === 'helicopter_orbit';
    const rect = this.domElement.getBoundingClientRect();
    const width = Math.max(1, rect.width || window.innerWidth || 1280);
    const height = Math.max(1, rect.height || window.innerHeight || 720);

    for (let i = 0; i < this.markers.length; i += 1) {
      const m = this.markers[i];
      const phase = this.elapsedS * 3.1 + i * 0.9;
      const pulse = 1.0 + Math.sin(phase) * 0.11;
      m.ringMesh.scale.setScalar(pulse);
      m.ringMat.opacity = 0.52 + Math.sin(phase) * 0.2;

      const bobY = m.worldPos.y + 4.3 + Math.sin(phase * 1.1) * 0.35;
      m.beaconGroup.position.y = bobY;
      if (m.kind === 'hotspot') {
        m.beaconGroup.rotation.y = this.elapsedS * 1.4 + i;
      }

      if (!showPins) {
        m.badgeEl.style.opacity = '0';
        continue;
      }

      this.projVec.set(m.worldPos.x, bobY + 1.4, m.worldPos.z).project(camera);
      if (this.projVec.z > 1 || this.projVec.z < -1) {
        m.badgeEl.style.opacity = '0';
        continue;
      }
      const sx = rect.left + (this.projVec.x * 0.5 + 0.5) * width;
      const sy = rect.top + (-this.projVec.y * 0.5 + 0.5) * height;
      const inBounds = sx >= 24 && sx <= width - 24 && sy >= 74 && sy <= height - 74;
      m.badgeEl.style.opacity = inBounds ? '1' : '0';
      m.badgeEl.style.left = `${sx.toFixed(1)}px`;
      m.badgeEl.style.top = `${sy.toFixed(1)}px`;
    }

    if (!showPins && this.pickerBubbleEl) {
      this.closePicker();
    }
  }

  public openHotspotPicker(slotId: string, clientX: number, clientY: number): void {
    const slot = this.controller.stageManager
      .getHotspotSlots()
      .find((s) => s.id === slotId);
    if (!slot) return;

    this.closePicker();
    this.openPickerSlotId = slotId;

    const currentKind = this.controller.stageManager.getHotspotKind(slotId);
    const bubble = document.createElement('div');
    bubble.className = 'hotspot-picker-bubble';
    bubble.dataset.testid = `hotspot-picker-${slotId}`;

    for (const kind of slot.allowedKinds) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hotspot-picker-btn';
      if (kind === currentKind) {
        btn.classList.add('is-selected');
      }
      btn.innerHTML = getHotspotKindSvg(kind);
      btn.setAttribute('aria-label', `${slot.label}: ${HOTSPOT_LABELS[kind]}`);
      btn.title = HOTSPOT_LABELS[kind];
      btn.dataset.testid = `hotspot-pick-${slotId}-${kind}`;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.closePicker();
        void this.controller.setHotspotKind(slotId, kind);
      });
      bubble.appendChild(btn);
    }

    const estW = slot.allowedKinds.length * 66 + 16;
    const estH = 74;
    const pos = clampPickerScreenCoords(
      clientX,
      clientY,
      estW,
      estH,
      window.innerWidth || 1280,
      window.innerHeight || 720,
    );
    bubble.style.left = `${pos.left.toFixed(0)}px`;
    bubble.style.top = `${pos.top.toFixed(0)}px`;

    this.overlayEl.appendChild(bubble);
    this.pickerBubbleEl = bubble;
  }

  public closePicker(): void {
    if (this.pickerBubbleEl) {
      this.pickerBubbleEl.remove();
      this.pickerBubbleEl = null;
    }
    this.openPickerSlotId = null;
  }

  private readonly onCanvasPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return;
    }
    this.pointerStart = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
  };

  private readonly onCanvasPointerCancel = (): void => {
    this.pointerStart = null;
  };

  private readonly onCanvasPointerUp = (event: PointerEvent): void => {
    const start = this.pointerStart;
    this.pointerStart = null;
    if (!start || start.id !== event.pointerId) {
      return;
    }
    if (!isShortTap(start.x, start.y, event.clientX, event.clientY)) {
      return;
    }

    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNdc, this.controller.cameraDirector.camera);
    const hits = this.raycaster.intersectObjects(this.hitTargets, false);
    if (hits.length === 0) {
      this.closePicker();
      return;
    }

    const userData = hits[0].object.userData as {
      markerKind?: 'switch' | 'hotspot';
      markerId?: string;
    };
    if (userData.markerKind === 'switch' && userData.markerId) {
      this.closePicker();
      this.controller.toggleSwitch(userData.markerId);
      return;
    }

    if (userData.markerKind === 'hotspot' && userData.markerId) {
      if (this.openPickerSlotId === userData.markerId) {
        this.closePicker();
      } else {
        this.openHotspotPicker(userData.markerId, event.clientX, event.clientY);
      }
    }
  };

  private clearMarkers(): void {
    this.markers.length = 0;
    this.hitTargets.length = 0;
    this.root.clear();
    this.overlayEl.replaceChildren();
    for (const geo of this.geometries) geo.dispose();
    for (const mat of this.materials) mat.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.domElement.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.domElement.removeEventListener('pointerup', this.onCanvasPointerUp);
    this.domElement.removeEventListener('pointercancel', this.onCanvasPointerCancel);
    this.unsubscribeStage();
    this.unsubscribeState();
    this.closePicker();
    this.clearMarkers();
    this.root.removeFromParent();
    this.overlayEl.remove();
  }
}
