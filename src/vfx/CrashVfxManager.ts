import * as THREE from 'three';
import { SIMULATION_BUDGETS } from '../core/types';

export type VfxPoolId =
  | 'sparks'
  | 'exhaust'
  | 'rocket'
  | 'fireballs'
  | 'shockwaves'
  | 'scorchMarks'
  | 'dust'
  | 'glassShards'
  | 'waterSplashes'
  | 'popStars';

export const VFX_POOL_CAPACITIES: Readonly<Record<VfxPoolId, number>> = {
  sparks: 520,
  exhaust: 300,
  rocket: 120,
  fireballs: 240,
  shockwaves: 32,
  scorchMarks: 48,
  dust: 360,
  glassShards: 160,
  waterSplashes: 140,
  popStars: 80,
};

const TOTAL_VFX_CAPACITY = Object.values(VFX_POOL_CAPACITIES).reduce((sum, n) => sum + n, 0);
if (TOTAL_VFX_CAPACITY > SIMULATION_BUDGETS.maxInstancedParticles) {
  throw new Error(
    `VFX pool capacity (${TOTAL_VFX_CAPACITY}) exceeds SIMULATION_BUDGETS.maxInstancedParticles (${SIMULATION_BUDGETS.maxInstancedParticles})`,
  );
}

type OrientationMode = 'velocity_stretch' | 'billboard' | 'flat_ring' | 'flat_decal' | 'tumble';

interface ParticlePoolData {
  readonly id: VfxPoolId;
  readonly capacity: number;
  readonly orientation: OrientationMode;
  readonly gravityY: number;
  readonly drag: number;
  readonly bounceGround: boolean;
  readonly mesh: THREE.InstancedMesh;
  readonly alive: Uint8Array;
  readonly posX: Float32Array;
  readonly posY: Float32Array;
  readonly posZ: Float32Array;
  readonly velX: Float32Array;
  readonly velY: Float32Array;
  readonly velZ: Float32Array;
  readonly age: Float32Array;
  readonly life: Float32Array;
  readonly sizeStart: Float32Array;
  readonly sizeEnd: Float32Array;
  readonly rotX: Float32Array;
  readonly rotY: Float32Array;
  readonly rotZ: Float32Array;
  readonly spinX: Float32Array;
  readonly spinY: Float32Array;
  readonly spinZ: Float32Array;
  readonly colStartR: Float32Array;
  readonly colStartG: Float32Array;
  readonly colStartB: Float32Array;
  readonly colEndR: Float32Array;
  readonly colEndG: Float32Array;
  readonly colEndB: Float32Array;
  cursor: number;
  activeCount: number;
}

const _pos = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _mat = new THREE.Matrix4();
const _color = new THREE.Color();
const _forwardZ = new THREE.Vector3(0, 0, 1);
const _flatGroundQuat = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(1, 0, 0),
  -Math.PI * 0.5,
);
const _upY = new THREE.Vector3(0, 1, 0);

function createSoftPuffTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x += 1) {
      const nx = (x / (size - 1)) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const alpha = r >= 1 ? 0 : Math.pow(1 - r, 1.65);
      // Subtle cloud lobe variation without allocations
      const shade = 0.88 + 0.12 * Math.cos(nx * 3.1) * Math.sin(ny * 3.1);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(255 * shade);
      data[idx + 1] = Math.round(255 * shade);
      data[idx + 2] = Math.round(255 * shade);
      data[idx + 3] = Math.round(255 * alpha);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a fireball puff texture with a bright core and dark soot rim
 * so HDR bloom glows richly around the core without whiting out the smoke edge.
 */
function createFireballRimTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x += 1) {
      const nx = (x / (size - 1)) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const idx = (y * size + x) * 4;
      if (r >= 1) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
        continue;
      }
      // Bright inner core (r < 0.42), dark charcoal rim (r in 0.45..0.88), soft outer falloff
      const coreMix = THREE.MathUtils.clamp(1 - (r - 0.18) / 0.48, 0, 1);
      const rimShade = 0.08 + 0.92 * Math.pow(coreMix, 1.4);
      const alpha = Math.pow(1 - r, 1.25);
      data[idx] = Math.round(255 * rimShade);
      data[idx + 1] = Math.round(255 * rimShade);
      data[idx + 2] = Math.round(255 * rimShade);
      data[idx + 3] = Math.round(255 * alpha);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createScorchDecalTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x += 1) {
      const nx = (x / (size - 1)) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const angle = Math.atan2(ny, nx);
      const rayNoise = 0.86 + 0.14 * Math.sin(angle * 7.0) * Math.cos(angle * 11.0);
      const effR = r / rayNoise;
      const alpha = effR >= 1 ? 0 : Math.pow(1 - effR, 1.5) * 0.78;
      const idx = (y * size + x) * 4;
      data[idx] = 18;
      data[idx + 1] = 15;
      data[idx + 2] = 14;
      data[idx + 3] = Math.round(255 * alpha);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createStarGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const points = 5;
  const outerR = 0.65;
  const innerR = 0.28;
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / points - Math.PI * 0.5;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) {
      shape.moveTo(x, y);
    } else {
      shape.lineTo(x, y);
    }
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

/**
 * Pooled GPU/instanced Crash VFX system:
 * - Fixed ring-buffer InstancedMesh pools strictly totaling <= 2,000 particles
 * - Zero per-frame heap allocations during emit() and update()
 * - HDR bloom sparks, locomotive diesel/steam exhaust, Throttle-4 rocket overdrive plumes,
 *   volumetric-rim fireballs + shockwaves + scorch marks, dust, glass shards, water splashes,
 *   and Cartoon Chaos pop stars.
 */
export class CrashVfxManager {
  public readonly root = new THREE.Group();

  private readonly pools: Record<VfxPoolId, ParticlePoolData>;
  private readonly poolList: ParticlePoolData[];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private rngState = 0x9e3779b9;
  private disposed = false;

  public constructor() {
    this.root.name = 'CrashVfxManager';

    const puffTex = createSoftPuffTexture(64);
    const fireballTex = createFireballRimTexture(64);
    const scorchTex = createScorchDecalTexture(64);
    this.textures.push(puffTex, fireballTex, scorchTex);

    const sparkGeo = new THREE.BoxGeometry(0.11, 0.11, 1.0);
    const billboardGeo = new THREE.PlaneGeometry(1.0, 1.0);
    const rocketGeo = new THREE.ConeGeometry(0.42, 1.5, 6);
    rocketGeo.rotateX(-Math.PI * 0.5);
    const shockwaveGeo = new THREE.RingGeometry(0.72, 1.0, 28);
    const glassGeo = new THREE.OctahedronGeometry(0.32, 0);
    glassGeo.scale(1.0, 1.4, 0.18);
    const starGeo = createStarGeometry();
    this.geometries.push(sparkGeo, billboardGeo, rocketGeo, shockwaveGeo, glassGeo, starGeo);

    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const exhaustMat = new THREE.MeshBasicMaterial({
      map: puffTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    const rocketMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const fireballMat = new THREE.MeshBasicMaterial({
      map: fireballTex,
      color: 0xffffff,
      toneMapped: false,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const shockwaveMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const scorchMat = new THREE.MeshBasicMaterial({
      map: scorchTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const dustMat = new THREE.MeshBasicMaterial({
      map: puffTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.08,
      metalness: 0.88,
      emissive: 0x99dcff,
      emissiveIntensity: 0.65,
      transparent: true,
      opacity: 0.9,
    });
    const splashMat = new THREE.MeshBasicMaterial({
      map: puffTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const popStarMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
      side: THREE.DoubleSide,
    });

    this.materials.push(
      sparkMat,
      exhaustMat,
      rocketMat,
      fireballMat,
      shockwaveMat,
      scorchMat,
      dustMat,
      glassMat,
      splashMat,
      popStarMat,
    );

    this.pools = {
      sparks: this.createPool('sparks', VFX_POOL_CAPACITIES.sparks, sparkGeo, sparkMat, {
        orientation: 'velocity_stretch',
        gravityY: -16.0,
        drag: 1.4,
        bounceGround: true,
      }),
      exhaust: this.createPool('exhaust', VFX_POOL_CAPACITIES.exhaust, billboardGeo, exhaustMat, {
        orientation: 'billboard',
        gravityY: 2.2,
        drag: 1.8,
        bounceGround: false,
      }),
      rocket: this.createPool('rocket', VFX_POOL_CAPACITIES.rocket, rocketGeo, rocketMat, {
        orientation: 'velocity_stretch',
        gravityY: 0.4,
        drag: 2.6,
        bounceGround: false,
      }),
      fireballs: this.createPool('fireballs', VFX_POOL_CAPACITIES.fireballs, billboardGeo, fireballMat, {
        orientation: 'billboard',
        gravityY: 3.4,
        drag: 2.4,
        bounceGround: false,
      }),
      shockwaves: this.createPool('shockwaves', VFX_POOL_CAPACITIES.shockwaves, shockwaveGeo, shockwaveMat, {
        orientation: 'flat_ring',
        gravityY: 0,
        drag: 0,
        bounceGround: false,
      }),
      scorchMarks: this.createPool('scorchMarks', VFX_POOL_CAPACITIES.scorchMarks, billboardGeo, scorchMat, {
        orientation: 'flat_decal',
        gravityY: 0,
        drag: 0,
        bounceGround: false,
      }),
      dust: this.createPool('dust', VFX_POOL_CAPACITIES.dust, billboardGeo, dustMat, {
        orientation: 'billboard',
        gravityY: -1.1,
        drag: 2.2,
        bounceGround: false,
      }),
      glassShards: this.createPool('glassShards', VFX_POOL_CAPACITIES.glassShards, glassGeo, glassMat, {
        orientation: 'tumble',
        gravityY: -14.5,
        drag: 0.35,
        bounceGround: true,
      }),
      waterSplashes: this.createPool('waterSplashes', VFX_POOL_CAPACITIES.waterSplashes, billboardGeo, splashMat, {
        orientation: 'billboard',
        gravityY: -11.5,
        drag: 0.9,
        bounceGround: false,
      }),
      popStars: this.createPool('popStars', VFX_POOL_CAPACITIES.popStars, starGeo, popStarMat, {
        orientation: 'billboard',
        gravityY: -4.5,
        drag: 1.6,
        bounceGround: false,
      }),
    };

    this.poolList = Object.values(this.pools);
  }

  public getTotalAllocatedInstances(): number {
    let total = 0;
    for (const pool of this.poolList) {
      total += pool.capacity;
    }
    return total;
  }

  public getActiveParticleCount(): number {
    let active = 0;
    for (const pool of this.poolList) {
      active += pool.activeCount;
    }
    return active;
  }

  public getPoolCounts(): Record<VfxPoolId, { active: number; capacity: number }> {
    return {
      sparks: { active: this.pools.sparks.activeCount, capacity: this.pools.sparks.capacity },
      exhaust: { active: this.pools.exhaust.activeCount, capacity: this.pools.exhaust.capacity },
      rocket: { active: this.pools.rocket.activeCount, capacity: this.pools.rocket.capacity },
      fireballs: {
        active: this.pools.fireballs.activeCount,
        capacity: this.pools.fireballs.capacity,
      },
      shockwaves: {
        active: this.pools.shockwaves.activeCount,
        capacity: this.pools.shockwaves.capacity,
      },
      scorchMarks: {
        active: this.pools.scorchMarks.activeCount,
        capacity: this.pools.scorchMarks.capacity,
      },
      dust: { active: this.pools.dust.activeCount, capacity: this.pools.dust.capacity },
      glassShards: {
        active: this.pools.glassShards.activeCount,
        capacity: this.pools.glassShards.capacity,
      },
      waterSplashes: {
        active: this.pools.waterSplashes.activeCount,
        capacity: this.pools.waterSplashes.capacity,
      },
      popStars: {
        active: this.pools.popStars.activeCount,
        capacity: this.pools.popStars.capacity,
      },
    };
  }

  /**
   * Velocity-stretched HDR metallic sparks (intensity > 2.5 triggers crisp UnrealBloomPass glow).
   */
  public emitSparks(
    position: readonly [number, number, number],
    velocityHint: readonly [number, number, number] = [0, 4, 0],
    count = 16,
    intensity = 1.0,
  ): void {
    if (this.disposed) return;
    const pool = this.pools.sparks;
    const clampedCount = Math.min(pool.capacity, Math.max(1, Math.floor(count)));
    const hdrMult = Math.max(1.0, intensity) * 3.8; // > 2.5 HDR bloom threshold

    for (let i = 0; i < clampedCount; i += 1) {
      const vx = velocityHint[0] * 0.45 + this.randRange(-11, 11) * intensity;
      const vy = Math.max(1.5, velocityHint[1] * 0.35 + this.randRange(3, 14) * intensity);
      const vz = velocityHint[2] * 0.45 + this.randRange(-11, 11) * intensity;
      this.spawnParticle(
        pool,
        position[0] + this.randRange(-0.4, 0.4),
        position[1] + this.randRange(-0.2, 0.5),
        position[2] + this.randRange(-0.4, 0.4),
        vx,
        vy,
        vz,
        this.randRange(0.26, 0.62),
        this.randRange(0.9, 1.45),
        0.35,
        0,
        0,
        0,
        0,
        0,
        0,
        hdrMult,
        hdrMult * 0.62,
        hdrMult * 0.22,
        2.6,
        0.65,
        0.12,
      );
    }
  }

  /**
   * Diesel heat/soot wisps or white steam puffs emitted from locomotive socket_exhaust.
   */
  public emitExhaust(
    position: readonly [number, number, number],
    trainVelocity: readonly [number, number, number],
    kind: 'diesel' | 'steam',
    count = 2,
  ): void {
    if (this.disposed) return;
    const pool = this.pools.exhaust;
    const n = Math.min(12, Math.max(1, Math.floor(count)));
    const isSteam = kind === 'steam';

    for (let i = 0; i < n; i += 1) {
      this.spawnParticle(
        pool,
        position[0] + this.randRange(-0.18, 0.18),
        position[1] + this.randRange(-0.05, 0.22),
        position[2] + this.randRange(-0.18, 0.18),
        trainVelocity[0] * 0.25 + this.randRange(-1.1, 1.1),
        (isSteam ? 5.8 : 4.2) + this.randRange(0.5, 2.2),
        trainVelocity[2] * 0.25 + this.randRange(-1.1, 1.1),
        isSteam ? this.randRange(0.75, 1.35) : this.randRange(0.55, 0.95),
        isSteam ? 0.95 : 0.62,
        isSteam ? 3.8 : 2.3,
        0,
        0,
        this.randRange(0, Math.PI * 2),
        0,
        0,
        this.randRange(-0.8, 0.8),
        isSteam ? 0.92 : 0.24,
        isSteam ? 0.94 : 0.24,
        isSteam ? 0.98 : 0.26,
        isSteam ? 0.72 : 0.14,
        isSteam ? 0.75 : 0.14,
        isSteam ? 0.78 : 0.16,
      );
    }
  }

  /**
   * Roaring blue-orange HDR rocket thruster cones at Throttle 4 (Rocket Overdrive).
   */
  public emitRocketPlume(
    position: readonly [number, number, number],
    backwardDir: readonly [number, number, number],
    count = 3,
  ): void {
    if (this.disposed) return;
    const pool = this.pools.rocket;
    const n = Math.min(12, Math.max(1, Math.floor(count)));

    for (let i = 0; i < n; i += 1) {
      const isBlueCore = i % 2 === 0;
      const speed = this.randRange(18, 28);
      this.spawnParticle(
        pool,
        position[0] + this.randRange(-0.25, 0.25),
        position[1] + this.randRange(-0.2, 0.2),
        position[2] + this.randRange(-0.25, 0.25),
        backwardDir[0] * speed + this.randRange(-2.2, 2.2),
        backwardDir[1] * speed + this.randRange(-1.2, 1.8),
        backwardDir[2] * speed + this.randRange(-2.2, 2.2),
        this.randRange(0.14, 0.28),
        this.randRange(0.95, 1.45),
        0.35,
        0,
        0,
        0,
        0,
        0,
        0,
        isBlueCore ? 1.5 : 4.2,
        isBlueCore ? 3.0 : 1.9,
        isBlueCore ? 4.8 : 0.45,
        3.6,
        1.1,
        0.2,
      );
    }
  }

  /**
   * Volumetric HDR-core + dark-smoke-rim fireball, expanding shockwave ring, ground scorch decal,
   * radial HDR sparks, and optional Cartoon Chaos pop stars.
   */
  public emitExplosion(
    position: readonly [number, number, number],
    blastRadiusM = 14,
    isCartoon = false,
    scorchY = 0.14,
  ): void {
    if (this.disposed) return;
    const scaleFactor = THREE.MathUtils.clamp(blastRadiusM / 14.0, 0.65, 2.0);
    const fbPool = this.pools.fireballs;
    const fbCount = Math.round(24 * scaleFactor);

    for (let i = 0; i < fbCount; i += 1) {
      const isCore = i < fbCount * 0.55;
      const ang = this.randRange(0, Math.PI * 2);
      const horiz = this.randRange(1.5, 10.5) * scaleFactor;
      this.spawnParticle(
        fbPool,
        position[0] + this.randRange(-1.4, 1.4) * scaleFactor,
        position[1] + this.randRange(-0.4, 1.8),
        position[2] + this.randRange(-1.4, 1.4) * scaleFactor,
        Math.cos(ang) * horiz,
        this.randRange(3.5, 11.5) * scaleFactor,
        Math.sin(ang) * horiz,
        this.randRange(0.55, 1.25),
        (isCore ? 2.4 : 3.2) * scaleFactor,
        (isCore ? 5.6 : 7.8) * scaleFactor,
        0,
        0,
        this.randRange(0, Math.PI * 2),
        0,
        0,
        this.randRange(-1.2, 1.2),
        isCore ? 4.2 : 1.9,
        isCore ? 2.1 : 0.75,
        isCore ? 0.55 : 0.18,
        0.24,
        0.16,
        0.14,
      );
    }

    // Expanding shockwave ring
    this.spawnParticle(
      this.pools.shockwaves,
      position[0],
      Math.max(0.25, position[1]),
      position[2],
      0,
      0,
      0,
      0.52,
      1.8,
      Math.max(10, blastRadiusM * 1.15),
      0,
      0,
      0,
      0,
      0,
      0,
      4.0,
      2.3,
      0.85,
      0.8,
      0.35,
      0.08,
    );

    // Persistent ground scorch mark decal (cleared on reset())
    this.spawnParticle(
      this.pools.scorchMarks,
      position[0],
      scorchY,
      position[2],
      0,
      0,
      0,
      36.0,
      Math.max(6.5, blastRadiusM * 0.58),
      Math.max(6.5, blastRadiusM * 0.58),
      0,
      this.randRange(0, Math.PI * 2),
      0,
      0,
      0,
      0,
      1.0,
      1.0,
      1.0,
      0.85,
      0.85,
      0.85,
    );

    this.emitSparks(position, [0, 9, 0], Math.round(28 * scaleFactor), 1.35 * scaleFactor);
    this.emitDustPlume(position, 3.2 * scaleFactor, Math.round(16 * scaleFactor));

    if (isCartoon) {
      this.emitPopStars(position, 14);
    }
  }

  /**
   * Billowing concrete/masonry dust clouds on bridge & building fractures.
   */
  public emitDustPlume(
    position: readonly [number, number, number],
    spreadM = 3.5,
    count = 16,
  ): void {
    if (this.disposed) return;
    const pool = this.pools.dust;
    const n = Math.min(pool.capacity, Math.max(1, Math.floor(count)));

    for (let i = 0; i < n; i += 1) {
      const ang = this.randRange(0, Math.PI * 2);
      const r = this.randRange(0.2, spreadM);
      this.spawnParticle(
        pool,
        position[0] + Math.cos(ang) * r,
        Math.max(0.4, position[1] + this.randRange(-0.5, spreadM * 0.8)),
        position[2] + Math.sin(ang) * r,
        Math.cos(ang) * this.randRange(1.8, 6.5),
        this.randRange(1.4, 5.2),
        Math.sin(ang) * this.randRange(1.8, 6.5),
        this.randRange(0.85, 1.85),
        this.randRange(1.8, 3.2),
        this.randRange(5.5, 8.8),
        0,
        0,
        this.randRange(0, Math.PI * 2),
        0,
        0,
        this.randRange(-0.9, 0.9),
        0.68,
        0.64,
        0.58,
        0.48,
        0.46,
        0.43,
      );
    }
  }

  /**
   * Glittering tumbling glass shards on glass skyscraper hits.
   */
  public emitGlassShards(
    position: readonly [number, number, number],
    spreadM = 5.0,
    count = 22,
  ): void {
    if (this.disposed) return;
    const pool = this.pools.glassShards;
    const n = Math.min(pool.capacity, Math.max(1, Math.floor(count)));

    for (let i = 0; i < n; i += 1) {
      const ang = this.randRange(0, Math.PI * 2);
      this.spawnParticle(
        pool,
        position[0] + Math.cos(ang) * this.randRange(0.5, spreadM),
        Math.max(0.8, position[1] + this.randRange(-1.5, spreadM)),
        position[2] + Math.sin(ang) * this.randRange(0.5, spreadM),
        Math.cos(ang) * this.randRange(3.5, 11.0),
        this.randRange(1.0, 8.5),
        Math.sin(ang) * this.randRange(3.5, 11.0),
        this.randRange(0.9, 1.75),
        this.randRange(0.85, 1.75),
        0.4,
        this.randRange(0, Math.PI),
        this.randRange(0, Math.PI),
        this.randRange(0, Math.PI),
        this.randRange(-12, 12),
        this.randRange(-12, 12),
        this.randRange(-12, 12),
        0.82,
        0.95,
        1.0,
        0.55,
        0.82,
        0.95,
      );
    }
  }

  /**
   * White water-spray plumes when trains, trusses, or cargo hit the canyon river.
   */
  public emitWaterSplash(
    position: readonly [number, number, number],
    intensity = 1.0,
    count = 20,
  ): void {
    if (this.disposed) return;
    const pool = this.pools.waterSplashes;
    const n = Math.min(pool.capacity, Math.max(1, Math.floor(count)));
    const mult = THREE.MathUtils.clamp(intensity, 0.7, 2.0);

    for (let i = 0; i < n; i += 1) {
      const ang = this.randRange(0, Math.PI * 2);
      const radial = this.randRange(1.2, 6.2) * mult;
      this.spawnParticle(
        pool,
        position[0] + Math.cos(ang) * this.randRange(0.2, 1.6),
        0.35,
        position[2] + Math.sin(ang) * this.randRange(0.2, 1.6),
        Math.cos(ang) * radial,
        this.randRange(5.5, 14.5) * mult,
        Math.sin(ang) * radial,
        this.randRange(0.6, 1.25),
        1.1 * mult,
        3.4 * mult,
        0,
        0,
        this.randRange(0, Math.PI * 2),
        0,
        0,
        this.randRange(-1.5, 1.5),
        0.94,
        0.98,
        1.0,
        0.74,
        0.89,
        0.96,
      );
    }
  }

  /**
   * Comic impact stars layered onto big Cartoon Chaos bounces & crashes.
   */
  public emitPopStars(position: readonly [number, number, number], count = 10): void {
    if (this.disposed) return;
    const pool = this.pools.popStars;
    const n = Math.min(pool.capacity, Math.max(1, Math.floor(count)));

    for (let i = 0; i < n; i += 1) {
      const ang = (i / n) * Math.PI * 2 + this.randRange(-0.25, 0.25);
      const speed = this.randRange(4.5, 11.5);
      const palette = i % 3;
      const r = palette === 0 ? 3.2 : palette === 1 ? 3.0 : 0.45;
      const g = palette === 0 ? 2.6 : palette === 1 ? 0.55 : 2.8;
      const b = palette === 0 ? 0.3 : palette === 1 ? 2.6 : 3.0;
      this.spawnParticle(
        pool,
        position[0] + Math.cos(ang) * 0.5,
        position[1] + this.randRange(0.2, 1.2),
        position[2] + Math.sin(ang) * 0.5,
        Math.cos(ang) * speed,
        this.randRange(3.5, 9.0),
        Math.sin(ang) * speed,
        this.randRange(0.55, 0.95),
        this.randRange(1.1, 1.8),
        0.2,
        0,
        0,
        this.randRange(0, Math.PI * 2),
        0,
        0,
        this.randRange(-6.0, 6.0),
        r,
        g,
        b,
        r * 0.85,
        g * 0.85,
        b * 0.85,
      );
    }
  }

  /**
   * Advances all pooled particles and packs live transforms into GPU InstancedMesh buffers
   * with zero per-frame allocations.
   */
  public update(dtSeconds: number, camera?: THREE.Camera | null): void {
    if (this.disposed) return;
    const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? Math.min(dtSeconds, 0.1) : 0;
    const camQuat = camera ? camera.quaternion : null;

    for (let pIdx = 0; pIdx < this.poolList.length; pIdx += 1) {
      const pool = this.poolList[pIdx];
      let liveCount = 0;
      const cap = pool.capacity;

      for (let i = 0; i < cap; i += 1) {
        if (pool.alive[i] === 0) continue;

        if (dt > 0) {
          pool.age[i] += dt;
          if (pool.age[i] >= pool.life[i]) {
            pool.alive[i] = 0;
            continue;
          }

          if (pool.drag > 0) {
            const damp = Math.exp(-pool.drag * dt);
            pool.velX[i] *= damp;
            pool.velY[i] *= damp;
            pool.velZ[i] *= damp;
          }
          pool.velY[i] += pool.gravityY * dt;

          pool.posX[i] += pool.velX[i] * dt;
          pool.posY[i] += pool.velY[i] * dt;
          pool.posZ[i] += pool.velZ[i] * dt;

          if (pool.bounceGround && pool.posY[i] < 0.08) {
            pool.posY[i] = 0.08;
            pool.velY[i] = Math.abs(pool.velY[i]) * 0.42;
            pool.velX[i] *= 0.72;
            pool.velZ[i] *= 0.72;
          }

          pool.rotX[i] += pool.spinX[i] * dt;
          pool.rotY[i] += pool.spinY[i] * dt;
          pool.rotZ[i] += pool.spinZ[i] * dt;
        }

        const t = THREE.MathUtils.clamp(pool.age[i] / Math.max(0.001, pool.life[i]), 0, 1);
        const size = THREE.MathUtils.lerp(pool.sizeStart[i], pool.sizeEnd[i], t);

        _pos.set(pool.posX[i], pool.posY[i], pool.posZ[i]);

        if (pool.orientation === 'velocity_stretch') {
          _vel.set(pool.velX[i], pool.velY[i], pool.velZ[i]);
          const speed = _vel.length();
          if (speed > 1e-4) {
            _dir.copy(_vel).divideScalar(speed);
            _quat.setFromUnitVectors(_forwardZ, _dir);
          } else {
            _quat.identity();
          }
          const stretch = THREE.MathUtils.clamp(speed * 0.095, 0.4, 3.8) * size;
          _scale.set(size, size, stretch);
        } else if (pool.orientation === 'billboard') {
          if (camQuat) {
            _quat.copy(camQuat);
          } else {
            _quat.identity();
          }
          if (pool.rotZ[i] !== 0) {
            _euler.set(0, 0, pool.rotZ[i]);
            // Apply billboard Z spin without allocation via temporary quaternion multiply
            _quat.multiply(_flatSpinQuat.setFromAxisAngle(_forwardZ, pool.rotZ[i]));
          }
          _scale.set(size, size, size);
        } else if (pool.orientation === 'flat_ring' || pool.orientation === 'flat_decal') {
          _quat.copy(_flatGroundQuat);
          if (pool.rotY[i] !== 0) {
            _quat.premultiply(_flatSpinQuat.setFromAxisAngle(_upY, pool.rotY[i]));
          }
          _scale.set(size, size, 1.0);
        } else {
          _euler.set(pool.rotX[i], pool.rotY[i], pool.rotZ[i]);
          _quat.setFromEuler(_euler);
          _scale.set(size, size, size);
        }

        _mat.compose(_pos, _quat, _scale);
        pool.mesh.setMatrixAt(liveCount, _mat);

        _color.setRGB(
          THREE.MathUtils.lerp(pool.colStartR[i], pool.colEndR[i], t),
          THREE.MathUtils.lerp(pool.colStartG[i], pool.colEndG[i], t),
          THREE.MathUtils.lerp(pool.colStartB[i], pool.colEndB[i], t),
        );
        pool.mesh.setColorAt(liveCount, _color);
        liveCount += 1;
      }

      pool.activeCount = liveCount;
      pool.mesh.count = liveCount;
      if (liveCount > 0) {
        pool.mesh.instanceMatrix.needsUpdate = true;
        if (pool.mesh.instanceColor) {
          pool.mesh.instanceColor.needsUpdate = true;
        }
      }
    }
  }

  public reset(): void {
    if (this.disposed) return;
    for (const pool of this.poolList) {
      pool.alive.fill(0);
      pool.cursor = 0;
      pool.activeCount = 0;
      pool.mesh.count = 0;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
    for (const pool of this.poolList) {
      pool.mesh.removeFromParent();
      pool.mesh.dispose();
    }
    for (const geo of this.geometries) geo.dispose();
    for (const mat of this.materials) mat.dispose();
    for (const tex of this.textures) tex.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.textures.length = 0;
    this.root.clear();
  }

  private createPool(
    id: VfxPoolId,
    capacity: number,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    cfg: {
      orientation: OrientationMode;
      gravityY: number;
      drag: number;
      bounceGround: boolean;
    },
  ): ParticlePoolData {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = `VfxPool_${id}`;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Pre-allocate instanceColor buffer once at construction time so update() never allocates
    _color.setRGB(1, 1, 1);
    mesh.setColorAt(0, _color);
    if (mesh.instanceColor) {
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    mesh.count = 0;
    this.root.add(mesh);

    return {
      id,
      capacity,
      orientation: cfg.orientation,
      gravityY: cfg.gravityY,
      drag: cfg.drag,
      bounceGround: cfg.bounceGround,
      mesh,
      alive: new Uint8Array(capacity),
      posX: new Float32Array(capacity),
      posY: new Float32Array(capacity),
      posZ: new Float32Array(capacity),
      velX: new Float32Array(capacity),
      velY: new Float32Array(capacity),
      velZ: new Float32Array(capacity),
      age: new Float32Array(capacity),
      life: new Float32Array(capacity),
      sizeStart: new Float32Array(capacity),
      sizeEnd: new Float32Array(capacity),
      rotX: new Float32Array(capacity),
      rotY: new Float32Array(capacity),
      rotZ: new Float32Array(capacity),
      spinX: new Float32Array(capacity),
      spinY: new Float32Array(capacity),
      spinZ: new Float32Array(capacity),
      colStartR: new Float32Array(capacity),
      colStartG: new Float32Array(capacity),
      colStartB: new Float32Array(capacity),
      colEndR: new Float32Array(capacity),
      colEndG: new Float32Array(capacity),
      colEndB: new Float32Array(capacity),
      cursor: 0,
      activeCount: 0,
    };
  }

  private spawnParticle(
    pool: ParticlePoolData,
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    sizeStart: number,
    sizeEnd: number,
    rotX: number,
    rotY: number,
    rotZ: number,
    spinX: number,
    spinY: number,
    spinZ: number,
    c0R: number,
    c0G: number,
    c0B: number,
    c1R: number,
    c1G: number,
    c1B: number,
  ): void {
    const idx = pool.cursor;
    pool.cursor = (idx + 1) % pool.capacity;
    if (pool.alive[idx] === 0) {
      pool.activeCount = Math.min(pool.capacity, pool.activeCount + 1);
    }

    pool.alive[idx] = 1;
    pool.posX[idx] = px;
    pool.posY[idx] = py;
    pool.posZ[idx] = pz;
    pool.velX[idx] = vx;
    pool.velY[idx] = vy;
    pool.velZ[idx] = vz;
    pool.age[idx] = 0;
    pool.life[idx] = Math.max(0.05, life);
    pool.sizeStart[idx] = sizeStart;
    pool.sizeEnd[idx] = sizeEnd;
    pool.rotX[idx] = rotX;
    pool.rotY[idx] = rotY;
    pool.rotZ[idx] = rotZ;
    pool.spinX[idx] = spinX;
    pool.spinY[idx] = spinY;
    pool.spinZ[idx] = spinZ;
    pool.colStartR[idx] = c0R;
    pool.colStartG[idx] = c0G;
    pool.colStartB[idx] = c0B;
    pool.colEndR[idx] = c1R;
    pool.colEndG[idx] = c1G;
    pool.colEndB[idx] = c1B;
  }

  private rand01(): number {
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return ((x >>> 0) % 100_000) / 100_000;
  }

  private randRange(min: number, max: number): number {
    return min + (max - min) * this.rand01();
  }
}

const _flatSpinQuat = new THREE.Quaternion();
