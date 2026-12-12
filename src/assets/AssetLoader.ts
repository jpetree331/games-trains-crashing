import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { AssetCatalog, AssetCatalogEntry, AssetLane } from '../core/types';

export interface LoadedAssetPrototype {
  readonly entry: AssetCatalogEntry;
  readonly scene: THREE.Group;
  readonly parts: ReadonlyMap<string, THREE.Object3D>;
  readonly sockets: ReadonlyMap<string, THREE.Object3D>;
}

export interface AssetInstance {
  readonly entry: AssetCatalogEntry;
  readonly root: THREE.Group;
  readonly parts: ReadonlyMap<string, THREE.Object3D>;
  readonly sockets: ReadonlyMap<string, THREE.Object3D>;
  getPart(name: string): THREE.Object3D | undefined;
  getSocket(name: string): THREE.Object3D | undefined;
}

export interface AssetLoaderOptions {
  /** Base path to public assets directory (defaults to './assets/'). */
  baseUrl?: string;
  /** Texture anisotropic filtering level (defaults to 8). */
  anisotropy?: number;
  /** Optional custom GLTFLoader instance. */
  gltfLoader?: GLTFLoader;
}

function normalizeBaseUrl(raw?: string): string {
  const value = (raw ?? './assets/').trim();
  return value.endsWith('/') ? value : `${value}/`;
}

/**
 * Ensures loaded glTF meshes cast & receive shadows and wire packed _orm.webp textures
 * across aoMap (R), roughnessMap (G), and metalnessMap (B) with Linear color space.
 */
export function configureLoadedGltfMaterials(root: THREE.Object3D, anisotropy = 8): void {
  const safeAniso = Math.max(1, Math.floor(anisotropy));

  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) {
      return;
    }
    node.castShadow = true;
    node.receiveShadow = true;

    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const mat of materials) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) {
        continue;
      }

      // Wire packed ORM texture consistently across AO (R), Roughness (G), and Metalness (B)
      const ormTex = mat.roughnessMap ?? mat.metalnessMap ?? mat.aoMap ?? null;
      if (ormTex) {
        if (!mat.roughnessMap) {
          mat.roughnessMap = ormTex;
        }
        if (!mat.metalnessMap) {
          mat.metalnessMap = ormTex;
        }
        if (!mat.aoMap) {
          mat.aoMap = ormTex;
        }
      }

      if (mat.aoMap) {
        mat.aoMap.colorSpace = THREE.NoColorSpace;
        mat.aoMapIntensity = 1.0;
      }
      if (mat.roughnessMap) {
        mat.roughnessMap.colorSpace = THREE.NoColorSpace;
      }
      if (mat.metalnessMap) {
        mat.metalnessMap.colorSpace = THREE.NoColorSpace;
      }
      if (mat.normalMap) {
        mat.normalMap.colorSpace = THREE.NoColorSpace;
      }

      mat.envMapIntensity = 1.0;

      const textures = [
        mat.map,
        mat.normalMap,
        mat.roughnessMap,
        mat.metalnessMap,
        mat.aoMap,
        mat.emissiveMap,
      ];
      for (const tex of textures) {
        if (tex) {
          tex.anisotropy = safeAniso;
        }
      }
    }
  });
}

/**
 * Indexes catalog-declared parts and sockets (plus any socket_* / bogie_* / wheelset_* nodes)
 * inside a loaded or cloned Three.js asset root.
 */
export function collectPartsAndSockets(
  root: THREE.Object3D,
  entry: AssetCatalogEntry,
): { parts: Map<string, THREE.Object3D>; sockets: Map<string, THREE.Object3D> } {
  const byName = new Map<string, THREE.Object3D>();
  root.traverse((obj) => {
    if (obj.name && !byName.has(obj.name)) {
      byName.set(obj.name, obj);
    }
  });

  const parts = new Map<string, THREE.Object3D>();
  for (const partName of entry.parts) {
    const found = byName.get(partName);
    if (found) {
      parts.set(partName, found);
    }
  }
  for (const [name, obj] of byName.entries()) {
    if ((name.startsWith('bogie_') || name.startsWith('wheelset_')) && !parts.has(name)) {
      parts.set(name, obj);
    }
  }

  const sockets = new Map<string, THREE.Object3D>();
  for (const socketName of entry.sockets) {
    const normalized = socketName.startsWith('socket_') ? socketName : `socket_${socketName}`;
    const found = byName.get(socketName) ?? byName.get(normalized);
    if (found) {
      sockets.set(normalized, found);
    }
  }
  for (const [name, obj] of byName.entries()) {
    if (name.startsWith('socket_') && !sockets.has(name)) {
      sockets.set(name, obj);
    }
  }

  return { parts, sockets };
}

/**
 * Clones a cached GLTF prototype into an independent scene-graph instance sharing GPU buffers/materials
 * while giving each instance its own mutable transforms, parts, and sockets.
 */
export function instantiateFromPrototype(prototype: LoadedAssetPrototype): AssetInstance {
  const root = prototype.scene.clone(true);
  root.name = prototype.entry.id;
  const { parts, sockets } = collectPartsAndSockets(root, prototype.entry);

  return {
    entry: prototype.entry,
    root,
    parts,
    sockets,
    getPart: (name: string) => parts.get(name),
    getSocket: (name: string) => {
      const normalized = name.startsWith('socket_') ? name : `socket_${name}`;
      return sockets.get(name) ?? sockets.get(normalized);
    },
  };
}

/**
 * Runtime loader & cache for public/assets/catalog.json and headless-Blender glTF prototypes.
 */
export class AssetLoader {
  public readonly baseUrl: string;
  private readonly anisotropy: number;
  private readonly gltfLoader: GLTFLoader;

  private catalog: AssetCatalog | null = null;
  private catalogPromise: Promise<AssetCatalog> | null = null;
  private readonly entryMap = new Map<string, AssetCatalogEntry>();
  private readonly prototypePromises = new Map<string, Promise<LoadedAssetPrototype>>();
  private readonly loadedPrototypes = new Map<string, LoadedAssetPrototype>();

  public constructor(options: AssetLoaderOptions = {}) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.anisotropy = options.anisotropy ?? 8;
    this.gltfLoader = options.gltfLoader ?? new GLTFLoader();
  }

  public async loadCatalog(): Promise<AssetCatalog> {
    if (this.catalog) {
      return this.catalog;
    }
    if (this.catalogPromise) {
      return this.catalogPromise;
    }

    this.catalogPromise = (async () => {
      const url = `${this.baseUrl}catalog.json`;
      const resp = await fetch(url);
      if (!resp.ok) {
        throw new Error(`Failed to fetch asset catalog '${url}' (${resp.status} ${resp.statusText})`);
      }
      const parsed = (await resp.json()) as AssetCatalog;
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.assets)) {
        throw new Error(`Invalid asset catalog format at '${url}'`);
      }

      this.entryMap.clear();
      for (const entry of parsed.assets) {
        this.entryMap.set(entry.id, entry);
      }
      this.catalog = parsed;
      return parsed;
    })();

    try {
      return await this.catalogPromise;
    } catch (err) {
      this.catalogPromise = null;
      throw err;
    }
  }

  public getEntry(id: string): AssetCatalogEntry | undefined {
    return this.entryMap.get(id);
  }

  public getAllEntries(): AssetCatalogEntry[] {
    return this.catalog ? [...this.catalog.assets] : [];
  }

  public getEntriesByLane(lane: AssetLane): AssetCatalogEntry[] {
    return this.getAllEntries().filter((entry) => entry.lane === lane);
  }

  public async loadPrototype(id: string): Promise<LoadedAssetPrototype> {
    const existing = this.prototypePromises.get(id);
    if (existing) {
      return existing;
    }

    const promise = (async () => {
      await this.loadCatalog();
      const entry = this.entryMap.get(id);
      if (!entry) {
        throw new Error(`Asset '${id}' not found in catalog.json`);
      }

      const gltfUrl = `${this.baseUrl}${entry.path}`;
      const gltf: GLTF = await this.gltfLoader.loadAsync(gltfUrl);
      const sceneGroup = gltf.scene ?? new THREE.Group();
      sceneGroup.name = `${entry.id}_prototype`;

      configureLoadedGltfMaterials(sceneGroup, this.anisotropy);
      const { parts, sockets } = collectPartsAndSockets(sceneGroup, entry);

      const prototype: LoadedAssetPrototype = {
        entry,
        scene: sceneGroup,
        parts,
        sockets,
      };
      this.loadedPrototypes.set(id, prototype);
      return prototype;
    })();

    this.prototypePromises.set(id, promise);
    try {
      return await promise;
    } catch (err) {
      this.prototypePromises.delete(id);
      throw err;
    }
  }

  public async preloadAll(ids?: readonly string[]): Promise<void> {
    const catalog = await this.loadCatalog();
    const targetIds = ids ?? catalog.assets.map((asset) => asset.id);
    await Promise.all(targetIds.map((id) => this.loadPrototype(id)));
  }

  public async instantiateAsset(id: string): Promise<AssetInstance> {
    const prototype = await this.loadPrototype(id);
    return instantiateFromPrototype(prototype);
  }

  /**
   * Synchronously clones an already-preloaded prototype without awaiting fetch.
   * Returns null if the prototype has not been loaded yet.
   */
  public instantiateCached(id: string): AssetInstance | null {
    const prototype = this.loadedPrototypes.get(id);
    return prototype ? instantiateFromPrototype(prototype) : null;
  }

  public dispose(): void {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const disposedTexs = new Set<THREE.Texture>();

    for (const proto of this.loadedPrototypes.values()) {
      proto.scene.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) {
          return;
        }
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          obj.geometry.dispose();
          disposedGeos.add(obj.geometry);
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat || disposedMats.has(mat)) {
            continue;
          }
          if (mat instanceof THREE.MeshStandardMaterial) {
            for (const tex of [
              mat.map,
              mat.normalMap,
              mat.roughnessMap,
              mat.metalnessMap,
              mat.aoMap,
              mat.emissiveMap,
            ]) {
              if (tex && !disposedTexs.has(tex)) {
                tex.dispose();
                disposedTexs.add(tex);
              }
            }
          }
          mat.dispose();
          disposedMats.add(mat);
        }
      });
    }

    this.loadedPrototypes.clear();
    this.prototypePromises.clear();
    this.entryMap.clear();
    this.catalog = null;
    this.catalogPromise = null;
  }
}
