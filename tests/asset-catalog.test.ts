import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  collectPartsAndSockets,
  configureLoadedGltfMaterials,
  instantiateFromPrototype,
} from '../src/assets/AssetLoader';
import {
  LANE_TRI_CEILINGS,
  type AssetCatalog,
  type AssetCatalogEntry,
  type CollisionHullSpec,
} from '../src/core/types';

const ROOT_DIR = resolve(__dirname, '..');
const ASSETS_DIR = resolve(ROOT_DIR, 'public/assets');
const CATALOG_PATH = resolve(ASSETS_DIR, 'catalog.json');

const REQUIRED_V1_ASSET_IDS: readonly string[] = [
  // Locomotives (3)
  'loco_diesel_heavy',
  'loco_bullet_hsr',
  'loco_steam_express',
  // Rolling stock (6)
  'car_steam_tender',
  'car_bullet_coach',
  'car_boxcar_freight',
  'car_tanker_fuel',
  'car_flatbed_containers',
  'car_hopper_coal',
  // Bridges & pre-sliced pier chunks (7)
  'bridge_truss_span',
  'bridge_girder_deck',
  'bridge_arch_segment',
  'bridge_pier_tall',
  'bridge_pier_chunk_base',
  'bridge_pier_chunk_mid',
  'bridge_pier_chunk_cap',
  // Modular buildings (5)
  'bldg_glass_column',
  'bldg_glass_floor_slab',
  'bldg_curtain_panel',
  'bldg_brick_tier',
  'bldg_roof_mechanical',
  // Props (8)
  'prop_shipping_container',
  'prop_launch_ramp',
  'prop_fuel_barrel_cluster',
  'prop_concrete_barrier',
  'prop_pine_tree',
  'prop_signal_gantry',
  'prop_bowling_pin_giant',
  'prop_watermelon_giant',
];

interface GltfJson {
  buffers?: Array<{ uri?: string }>;
  images?: Array<{ uri?: string; mimeType?: string }>;
  nodes?: Array<{ name?: string }>;
}

function isLosslessWebp(filePath: string): boolean {
  const buf = readFileSync(filePath);
  return (
    buf.length >= 16 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP' &&
    buf.subarray(12, 16).toString('ascii') === 'VP8L'
  );
}

function computeAssetSha256(gltfPath: string, gltf: GltfJson): string {
  const hash = createHash('sha256');
  hash.update(Buffer.from('GLTF\x00'));
  hash.update(readFileSync(gltfPath));

  const bufUris = (gltf.buffers ?? [])
    .map((b) => b.uri)
    .filter((u): u is string => Boolean(u))
    .sort();
  for (const uri of bufUris) {
    const binPath = resolve(dirname(gltfPath), uri);
    hash.update(Buffer.from(`BIN\x00${uri}\x00`));
    hash.update(readFileSync(binPath));
  }

  const imgUris = (gltf.images ?? [])
    .map((img) => img.uri)
    .filter((u): u is string => Boolean(u))
    .sort();
  for (const uri of imgUris) {
    const imgPath = resolve(dirname(gltfPath), uri);
    const filename = uri.split('/').pop() ?? uri;
    hash.update(Buffer.from(`WEBP\x00${filename}\x00`));
    hash.update(readFileSync(imgPath));
  }

  return hash.digest('hex');
}

function assertPositiveCollisionHull(hull: CollisionHullSpec): void {
  if (hull.kind === 'box') {
    expect(hull.halfExtents).toBeDefined();
    expect(hull.halfExtents?.length).toBe(3);
    for (const dim of hull.halfExtents ?? []) {
      expect(dim).toBeGreaterThan(0);
    }
  } else if (hull.kind === 'cylinder') {
    expect(hull.radius).toBeGreaterThan(0);
    expect(hull.halfHeight).toBeGreaterThan(0);
  } else if (hull.kind === 'compound_boxes') {
    expect(hull.boxes && hull.boxes.length).toBeGreaterThan(0);
    for (const box of hull.boxes ?? []) {
      expect(box.halfExtents.length).toBe(3);
      for (const dim of box.halfExtents) {
        expect(dim).toBeGreaterThan(0);
      }
    }
  } else {
    throw new Error(`Unsupported collision kind: ${String((hull as { kind?: unknown }).kind)}`);
  }
}

describe('Sprint 1 Asset Catalog & PBR AssetLoader Contract', () => {
  const catalog = JSON.parse(readFileSync(CATALOG_PATH, 'utf-8')) as AssetCatalog;
  const byId = new Map<string, AssetCatalogEntry>(catalog.assets.map((entry) => [entry.id, entry]));

  it('registers all 29 required V1 asset IDs with unique IDs and valid version', () => {
    expect(catalog.version).toBe(1);
    expect(byId.size).toBe(catalog.assets.length);
    for (const reqId of REQUIRED_V1_ASSET_IDS) {
      expect(byId.has(reqId), `Missing required asset '${reqId}' in catalog.json`).toBe(true);
    }
  });

  it('validates files on disk, lossless WebP PBR maps, budgets, collision hulls, parts/sockets, and SHA-256 seals', () => {
    for (const entry of catalog.assets) {
      const ceiling = LANE_TRI_CEILINGS[entry.lane];
      expect(ceiling).toBeGreaterThan(0);
      expect(entry.tris).toBeGreaterThan(0);
      expect(entry.tris).toBeLessThanOrEqual(entry.triBudget);
      expect(entry.triBudget).toBeLessThanOrEqual(ceiling);
      expect(entry.massKg).toBeGreaterThan(0);
      assertPositiveCollisionHull(entry.collision);

      const gltfPath = resolve(ASSETS_DIR, entry.path);
      expect(existsSync(gltfPath), `Missing glTF file for '${entry.id}'`).toBe(true);
      const gltf = JSON.parse(readFileSync(gltfPath, 'utf-8')) as GltfJson;

      expect((gltf.buffers ?? []).length).toBeGreaterThan(0);
      for (const buf of gltf.buffers ?? []) {
        expect(buf.uri).toBeTruthy();
        const binPath = resolve(dirname(gltfPath), buf.uri ?? '');
        expect(existsSync(binPath), `Missing .bin buffer '${buf.uri}' for '${entry.id}'`).toBe(true);
      }

      const suffixes = new Set<string>();
      expect((gltf.images ?? []).length).toBeGreaterThanOrEqual(3);
      for (const img of gltf.images ?? []) {
        expect(img.uri).toBeTruthy();
        const imgPath = resolve(dirname(gltfPath), img.uri ?? '');
        expect(existsSync(imgPath), `Missing texture '${img.uri}' for '${entry.id}'`).toBe(true);
        expect(isLosslessWebp(imgPath), `Texture '${img.uri}' is not lossless VP8L WebP`).toBe(true);
        const lower = (img.uri ?? '').toLowerCase();
        if (lower.endsWith('_albedo.webp')) suffixes.add('_albedo');
        if (lower.endsWith('_normal.webp')) suffixes.add('_normal');
        if (lower.endsWith('_orm.webp')) suffixes.add('_orm');
      }
      expect(suffixes.has('_albedo')).toBe(true);
      expect(suffixes.has('_normal')).toBe(true);
      expect(suffixes.has('_orm')).toBe(true);

      const nodeNames = new Set((gltf.nodes ?? []).map((n) => n.name ?? ''));
      for (const part of entry.parts) {
        expect(nodeNames.has(part), `Missing part '${part}' in glTF '${entry.id}'`).toBe(true);
      }
      for (const socket of entry.sockets) {
        expect(nodeNames.has(socket), `Missing socket '${socket}' in glTF '${entry.id}'`).toBe(true);
      }

      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.sha256).toBe(computeAssetSha256(gltfPath, gltf));
    }
  });

  it('enforces locomotive/rolling-stock articulation, explosive tags, and pier fracture chunk links', () => {
    for (const entry of catalog.assets) {
      if (entry.lane === 'locomotives' || entry.lane === 'rolling_stock') {
        expect(entry.parts).toContain('bogie_front');
        expect(entry.parts).toContain('bogie_rear');
        expect(entry.parts.some((p) => p.startsWith('wheelset_0'))).toBe(true);
        expect(entry.sockets).toContain('socket_coupler_front');
        expect(entry.sockets).toContain('socket_coupler_rear');
      }
      if (entry.lane === 'locomotives') {
        expect(entry.sockets).toContain('socket_headlight');
        expect(entry.sockets).toContain('socket_exhaust');
      }
    }

    const tanker = byId.get('car_tanker_fuel');
    expect(tanker?.explosive?.blastRadiusM).toBeGreaterThan(10);
    expect(tanker?.explosive?.peakImpulse).toBeGreaterThan(100_000);

    const barrels = byId.get('prop_fuel_barrel_cluster');
    expect(barrels?.explosive?.blastRadiusM).toBeGreaterThan(5);
    expect(barrels?.explosive?.peakImpulse).toBeGreaterThan(100_000);

    const pier = byId.get('bridge_pier_tall');
    expect(pier?.fractureChunkIds).toEqual([
      'bridge_pier_chunk_base',
      'bridge_pier_chunk_mid',
      'bridge_pier_chunk_cap',
    ]);
    for (const chunkId of pier?.fractureChunkIds ?? []) {
      expect(byId.has(chunkId)).toBe(true);
    }
  });

  it('configures ORM textures and instantiates independent articulated clones via AssetLoader helpers', () => {
    const entry = byId.get('loco_diesel_heavy');
    expect(entry).toBeDefined();
    if (!entry) return;

    const ormTex = new THREE.DataTexture(new Uint8Array([255, 128, 255, 255]), 1, 1);
    const normTex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    const mat = new THREE.MeshStandardMaterial({
      roughnessMap: ormTex,
      normalMap: normTex,
    });
    const geo = new THREE.BoxGeometry(1, 1, 1);

    const protoScene = new THREE.Group();
    const hull = new THREE.Mesh(geo, mat);
    hull.name = 'loco_diesel_heavy';

    const bogieFront = new THREE.Mesh(geo, mat);
    bogieFront.name = 'bogie_front';
    const bogieRear = new THREE.Mesh(geo, mat);
    bogieRear.name = 'bogie_rear';
    hull.add(bogieFront, bogieRear);

    for (let i = 0; i < 6; i += 1) {
      const ws = new THREE.Mesh(geo, mat);
      ws.name = `wheelset_${i}`;
      (i < 3 ? bogieFront : bogieRear).add(ws);
    }
    for (const sName of entry.sockets) {
      const sock = new THREE.Object3D();
      sock.name = sName;
      hull.add(sock);
    }
    protoScene.add(hull);

    configureLoadedGltfMaterials(protoScene, 8);
    expect(hull.castShadow).toBe(true);
    expect(hull.receiveShadow).toBe(true);
    expect(mat.aoMap).toBe(ormTex);
    expect(mat.metalnessMap).toBe(ormTex);
    expect(mat.aoMap?.colorSpace).toBe(THREE.NoColorSpace);
    expect(mat.normalMap?.colorSpace).toBe(THREE.NoColorSpace);
    expect(ormTex.anisotropy).toBe(8);

    const { parts, sockets } = collectPartsAndSockets(protoScene, entry);
    const proto = { entry, scene: protoScene, parts, sockets };

    const instA = instantiateFromPrototype(proto);
    const instB = instantiateFromPrototype(proto);

    expect(instA.root).not.toBe(instB.root);
    expect(instA.getPart('bogie_front')).toBeDefined();
    expect(instA.getPart('bogie_front')).not.toBe(instB.getPart('bogie_front'));
    expect(instA.getSocket('socket_coupler_front')).toBeDefined();
    expect(instA.getSocket('socket_coupler_front')).not.toBe(instB.getSocket('socket_coupler_front'));

    // Mutating instance A bogie rotation must not mutate instance B, while sharing GPU buffers
    instA.getPart('bogie_front')!.rotation.y = 0.25;
    expect(instB.getPart('bogie_front')!.rotation.y).toBe(0);
    expect((instA.getPart('bogie_front') as THREE.Mesh).geometry).toBe(
      (instB.getPart('bogie_front') as THREE.Mesh).geometry,
    );

    geo.dispose();
    mat.dispose();
    ormTex.dispose();
    normTex.dispose();
  });
});
