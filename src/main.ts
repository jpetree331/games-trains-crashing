import * as THREE from 'three';
import { AssetLoader } from './assets/AssetLoader';
import type { PhysicsModeId } from './core/types';
import { PhysicsWorld, RAPIER } from './physics/PhysicsWorld';
import { DioramaCamera } from './renderer/DioramaCamera';
import { DioramaPlinth } from './renderer/DioramaPlinth';
import { RenderRig } from './renderer/RenderRig';

interface CalibrationBlock {
  bodyHandle: number;
  mesh: THREE.Mesh;
}

async function populateSprint1Showcase(loader: AssetLoader, parentGroup: THREE.Group): Promise<number> {
  const catalog = await loader.loadCatalog();
  const spawn = async (
    id: string,
    x: number,
    y: number,
    z: number,
    rotY = 0,
  ) => {
    const inst = await loader.instantiateAsset(id);
    inst.root.position.set(x, y, z);
    inst.root.rotation.y = rotY;
    parentGroup.add(inst.root);
    return inst;
  };

  // 1. Realistic Train Fleet Lineup (3 parallel demonstration lanes)
  const eastRot = Math.PI * 0.5;
  await Promise.all([
    spawn('loco_diesel_heavy', -24, 0, -26, eastRot),
    spawn('car_tanker_fuel', -3, 0, -26, eastRot),
    spawn('car_boxcar_freight', 34, 0, -26, eastRot),
    spawn('prop_launch_ramp', -44, 0, -26, eastRot),

    spawn('loco_steam_express', -18, 0, -35, eastRot),
    spawn('car_steam_tender', -1, 0, -35, eastRot),
    spawn('car_hopper_coal', 15, 0, -35, eastRot),

    spawn('loco_bullet_hsr', -16, 0, -44, eastRot),
    spawn('car_bullet_coach', 6, 0, -44, eastRot),
    spawn('prop_signal_gantry', -30, 0, -44, eastRot),
  ]);

  // Attach ISO shipping container directly to car_flatbed_containers cargo socket
  const flatbed = await spawn('car_flatbed_containers', 15, 0, -26, eastRot);
  const cargoSocket = flatbed.getSocket('socket_cargo_0');
  const container = await loader.instantiateAsset('prop_shipping_container');
  if (cargoSocket) {
    cargoSocket.add(container.root);
  } else {
    container.root.position.set(15, 1.42, -26);
    container.root.rotation.y = eastRot;
    parentGroup.add(container.root);
  }

  // 2. Bridges & Pre-Sliced Concrete Pier Fracture Chunks
  await Promise.all([
    spawn('bridge_pier_tall', 52, 0, -11.5),
    spawn('bridge_pier_tall', 52, 0, 11.5),
    spawn('bridge_truss_span', 52, 14.0, 0),
    spawn('bridge_arch_segment', 74, 0, 0),
    spawn('bridge_girder_deck', 34, 0, 22, eastRot),
    spawn('bridge_pier_chunk_base', 32, 0, 36),
    spawn('bridge_pier_chunk_mid', 41, 0, 36),
    spawn('bridge_pier_chunk_cap', 50, 0, 36),
  ]);

  // 3. Modular Destructible Skyscraper & Brick Commercial Building
  const towerX = -56;
  const towerZ = -2;
  const storyH = 5.08;
  for (let floor = 0; floor < 2; floor += 1) {
    const baseY = floor * storyH;
    await spawn('bldg_glass_floor_slab', towerX, baseY, towerZ);
    const colY = baseY + 0.58;
    await Promise.all([
      spawn('bldg_glass_column', towerX - 6.3, colY, towerZ - 6.3),
      spawn('bldg_glass_column', towerX + 6.3, colY, towerZ - 6.3),
      spawn('bldg_glass_column', towerX - 6.3, colY, towerZ + 6.3),
      spawn('bldg_glass_column', towerX + 6.3, colY, towerZ + 6.3),
      spawn('bldg_curtain_panel', towerX, colY, towerZ + 6.7),
      spawn('bldg_curtain_panel', towerX, colY, towerZ - 6.7),
      spawn('bldg_curtain_panel', towerX + 6.7, colY, towerZ, Math.PI * 0.5),
      spawn('bldg_curtain_panel', towerX - 6.7, colY, towerZ, Math.PI * 0.5),
    ]);
  }
  await spawn('bldg_roof_mechanical', towerX, storyH * 2, towerZ);

  await Promise.all([
    spawn('bldg_brick_tier', -36, 0, 18),
    spawn('bldg_brick_tier', -36, 4.2, 18),
    spawn('prop_fuel_barrel_cluster', -18, 0, 22),
    spawn('prop_concrete_barrier', -13, 0, 22),
    spawn('prop_pine_tree', -26, 0, 6),
    spawn('prop_pine_tree', -28, 0, -8),
    spawn('prop_pine_tree', 28, 0, -14),
    spawn('prop_bowling_pin_giant', 16, 0, 24),
    spawn('prop_watermelon_giant', 21, 0, 24),
  ]);

  return catalog.assets.length;
}

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) {
    throw new Error('Missing #app root container');
  }

  const aspect = Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight);
  const dioramaCamera = new DioramaCamera(aspect);
  dioramaCamera.setPose({
    target: [0, 3.2, -10],
    azimuthDeg: 44,
    elevationDeg: 25,
    distance: 96,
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

  const showcaseGroup = new THREE.Group();
  showcaseGroup.name = 'Sprint1AssetShowcase';
  renderRig.scene.add(showcaseGroup);

  const assetLoader = new AssetLoader({
    baseUrl: './assets/',
    anisotropy: Math.min(8, renderRig.renderer.capabilities.getMaxAnisotropy()),
  });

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

  // Lightweight Sprint 0/1 diagnostic pill (replaced by full KidHud in Sprint 5)
  const badge = document.createElement('div');
  badge.className = 'rig-badge';
  const statusLabel = document.createElement('span');
  const modeBtn = document.createElement('button');
  const lensBtn = document.createElement('button');
  const dropBtn = document.createElement('button');

  let loadedAssetCount = 0;
  const updateBadgeText = (): void => {
    const modeLabel = physicsWorld.mode === 'heavy_iron' ? 'Heavy Iron' : 'Cartoon Chaos';
    const assetTag = loadedAssetCount > 0 ? `${loadedAssetCount} PBR Assets` : 'Loading Assets...';
    statusLabel.textContent = `Diorama Rig | ${assetTag} | ${modeLabel}`;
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

  void populateSprint1Showcase(assetLoader, showcaseGroup)
    .then((count) => {
      loadedAssetCount = count;
      updateBadgeText();
    })
    .catch((err: unknown) => {
      console.error('Failed to load Sprint 1 PBR asset showcase:', err);
      statusLabel.textContent = 'Diorama Rig | Asset Load Error (see console)';
    });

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
