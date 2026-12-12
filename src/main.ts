import * as THREE from 'three';
import type { PhysicsModeId } from './core/types';
import { PhysicsWorld, RAPIER } from './physics/PhysicsWorld';
import { DioramaCamera } from './renderer/DioramaCamera';
import { DioramaPlinth } from './renderer/DioramaPlinth';
import { RenderRig } from './renderer/RenderRig';

interface CalibrationBlock {
  bodyHandle: number;
  mesh: THREE.Mesh;
}

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) {
    throw new Error('Missing #app root container');
  }

  const aspect = Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight);
  const dioramaCamera = new DioramaCamera(aspect);
  dioramaCamera.setPose({
    target: [0, 1.4, -2],
    azimuthDeg: 52,
    elevationDeg: 27,
    distance: 46,
    immediate: true,
  });

  const renderRig = new RenderRig({
    container,
    camera: dioramaCamera.camera,
    tiltShiftEnabled: true,
  });
  dioramaCamera.attachDomEvents(renderRig.renderer.domElement);

  const plinth = new DioramaPlinth({ includeCalibrationShowcase: true });
  renderRig.scene.add(plinth.root);

  // Initialize fixed-step Rapier3D physics world + live calibration test blocks on the tabletop
  const physicsWorld = await PhysicsWorld.create({
    initialMode: 'heavy_iron',
    createTabletopFloor: true,
  });

  const blockGeo = new THREE.BoxGeometry(2.4, 2.4, 2.4);
  const blockMats = [
    new THREE.MeshStandardMaterial({ color: 0xd97d24, roughness: 0.4, metalness: 0.1 }),
    new THREE.MeshStandardMaterial({ color: 0x2a7a8c, roughness: 0.38, metalness: 0.1 }),
    new THREE.MeshStandardMaterial({ color: 0xb2b8c2, roughness: 0.3, metalness: 1.0 }),
  ];

  const blocks: CalibrationBlock[] = [];
  const spawnCalibrationDrop = (): void => {
    for (const blk of blocks) {
      renderRig.scene.remove(blk.mesh);
    }
    blocks.length = 0;
    physicsWorld.reset();

    for (let i = 0; i < 6; i += 1) {
      const x = -6 + (i % 3) * 6;
      const y = 6 + Math.floor(i / 3) * 4.5;
      const z = 14 + (i % 2) * 0.35;
      const { body } = physicsWorld.createTrackedBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(x, y, z)
          .setRotation({ x: 0.08, y: 0.15 * i, z: 0.05, w: 0.98 }),
        [RAPIER.ColliderDesc.cuboid(1.2, 1.2, 1.2).setDensity(650)],
        'car',
      );

      const mesh = new THREE.Mesh(blockGeo, blockMats[i % blockMats.length]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.position.set(x, y, z);
      renderRig.scene.add(mesh);
      blocks.push({ bodyHandle: body.handle, mesh });
    }
  };

  spawnCalibrationDrop();

  // Lightweight Sprint 0 diagnostic pill (replaced by full KidHud in Sprint 5)
  const badge = document.createElement('div');
  badge.className = 'rig-badge';
  const statusLabel = document.createElement('span');
  const modeBtn = document.createElement('button');
  const lensBtn = document.createElement('button');
  const dropBtn = document.createElement('button');

  const updateBadgeText = (): void => {
    const modeLabel = physicsWorld.mode === 'heavy_iron' ? 'Heavy Iron' : 'Cartoon Chaos';
    statusLabel.textContent = `Diorama Rig | ${modeLabel}`;
    modeBtn.textContent = `Mode: ${modeLabel}`;
    lensBtn.textContent = `Tilt-Shift: ${renderRig.isTiltShiftEnabled ? 'ON' : 'OFF'}`;
    dropBtn.textContent = 'Reset Drop';
  };

  modeBtn.addEventListener('click', () => {
    const nextMode: PhysicsModeId =
      physicsWorld.mode === 'heavy_iron' ? 'cartoon_chaos' : 'heavy_iron';
    physicsWorld.setPhysicsMode(nextMode);
    updateBadgeText();
  });

  lensBtn.addEventListener('click', () => {
    renderRig.setTiltShiftEnabled(!renderRig.isTiltShiftEnabled);
    updateBadgeText();
  });

  dropBtn.addEventListener('click', () => {
    spawnCalibrationDrop();
  });

  updateBadgeText();
  badge.append(statusLabel, modeBtn, lensBtn, dropBtn);
  container.appendChild(badge);

  window.addEventListener('resize', () => {
    renderRig.resize(window.innerWidth, window.innerHeight);
  });

  let lastTimeMs = performance.now();
  const animate = (nowMs: number): void => {
    requestAnimationFrame(animate);
    const dt = Math.min(0.1, Math.max(0, (nowMs - lastTimeMs) / 1000));
    lastTimeMs = nowMs;

    physicsWorld.step(dt);
    for (const blk of blocks) {
      const body = physicsWorld.rawWorld.getRigidBody(blk.bodyHandle);
      if (!body || !body.isEnabled()) {
        blk.mesh.visible = false;
        continue;
      }
      const pos = body.translation();
      const rot = body.rotation();
      blk.mesh.visible = true;
      blk.mesh.position.set(pos.x, pos.y, pos.z);
      blk.mesh.quaternion.set(rot.x, rot.y, rot.z, rot.w);
    }

    dioramaCamera.update(dt);
    renderRig.render(dt);
  };

  requestAnimationFrame(animate);
}

void bootstrap();
