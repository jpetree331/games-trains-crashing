import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DIORAMA_BOUNDS, LANE_TRI_CEILINGS, SIMULATION_BUDGETS } from '../src/core/types';
import { DioramaCamera } from '../src/renderer/DioramaCamera';
import { DioramaPlinth } from '../src/renderer/DioramaPlinth';
import { createDioramaShaderDefinition } from '../src/renderer/DioramaShader';
import {
  BLOOM_HDR_THRESHOLD,
  createReflectionSkyEquirectTexture,
  evaluateReflectionSkyLinear,
  getSunDirectionVector,
  REFLECTION_SKY_HORIZON,
  REFLECTION_SKY_NADIR,
  REFLECTION_SKY_ZENITH,
  SKY_HEMI_COLOR_HEX,
  SUN_ELEVATION_DEG,
  SUN_SHADOW_MAP_SIZE,
} from '../src/renderer/RenderRig';
import viteConfig from '../vite.config';

const ROOT_DIR = resolve(__dirname, '..');

describe('BUILD_BRIEF locked stack, configuration, and render/camera invariants', () => {
  it('pins every dependency and devDependency in package.json to exact versions with zero ^ or ~', () => {
    const pkgJson = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf-8')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };

    expect(pkgJson.dependencies).toEqual({
      '@dimforge/rapier3d-compat': '0.21.0',
      three: '0.187.0',
    });

    expect(pkgJson.devDependencies).toEqual({
      '@types/node': '22.20.8',
      '@types/three': '0.187.0',
      typescript: '5.9.3',
      vite: '8.4.2',
      vitest: '5.1.2',
    });

    const allVersions = [
      ...Object.values(pkgJson.dependencies),
      ...Object.values(pkgJson.devDependencies),
    ];
    for (const ver of allVersions) {
      expect(ver.startsWith('^')).toBe(false);
      expect(ver.startsWith('~')).toBe(false);
      expect(ver).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it('configures Vite with base "./", strict dev port 5173, and strict preview port 4173', () => {
    expect(viteConfig.base).toBe('./');
    expect(viteConfig.server?.port).toBe(5173);
    expect(viteConfig.server?.strictPort).toBe(true);
    expect(viteConfig.preview?.port).toBe(4173);
    expect(viteConfig.preview?.strictPort).toBe(true);
  });

  it('matches art/pipeline.json and public/assets/catalog.json to locked lane ceilings', () => {
    const pipelineJson = JSON.parse(
      readFileSync(resolve(ROOT_DIR, 'art/pipeline.json'), 'utf-8'),
    ) as {
      lane_tri_ceilings: Record<string, number>;
      settings: { ground_tolerance_m: number };
    };

    expect(pipelineJson.lane_tri_ceilings).toEqual(LANE_TRI_CEILINGS);
    expect(pipelineJson.settings.ground_tolerance_m).toBe(0.03);

    const catalogJson = JSON.parse(
      readFileSync(resolve(ROOT_DIR, 'public/assets/catalog.json'), 'utf-8'),
    ) as { version: number; assets: unknown[] };
    expect(catalogJson.version).toBe(1);
    expect(Array.isArray(catalogJson.assets)).toBe(true);

    expect(SIMULATION_BUDGETS.maxActiveDynamicBodies).toBe(600);
    expect(SIMULATION_BUDGETS.maxInstancedParticles).toBe(2000);
  });

  it('calibrates the graded 0.50 / 0.42 / 0.25 neutral-grey reflection sky, 45.5 deg sun, and post shader', () => {
    const [zR, zG, zB] = evaluateReflectionSkyLinear(0.5, 1.0, false);
    const [hR, hG, hB] = evaluateReflectionSkyLinear(0.5, 0.5, false);
    const [nR, nG, nB] = evaluateReflectionSkyLinear(0.5, 0.0, false);

    expect(zR).toBeCloseTo(REFLECTION_SKY_ZENITH, 5);
    expect(zG).toBeCloseTo(0.5, 5);
    expect(zB).toBeCloseTo(0.5, 5);

    expect(hR).toBeCloseTo(REFLECTION_SKY_HORIZON, 5);
    expect(hG).toBeCloseTo(0.42, 5);
    expect(hB).toBeCloseTo(0.42, 5);

    expect(nR).toBeCloseTo(REFLECTION_SKY_NADIR, 5);
    expect(nG).toBeCloseTo(0.25, 5);
    expect(nB).toBeCloseTo(0.25, 5);

    const tex = createReflectionSkyEquirectTexture(64, 33, true);
    expect(tex.mapping).toBe(THREE.EquirectangularReflectionMapping);
    expect(tex.colorSpace).toBe(THREE.LinearSRGBColorSpace);
    expect(tex.image.data?.length).toBe(64 * 33 * 4);
    tex.dispose();

    const sunDir = getSunDirectionVector();
    expect(sunDir.length()).toBeCloseTo(1.0, 6);
    const computedElevationDeg = THREE.MathUtils.radToDeg(Math.asin(sunDir.y));
    expect(computedElevationDeg).toBeCloseTo(SUN_ELEVATION_DEG, 4);

    expect(SUN_SHADOW_MAP_SIZE).toBe(4096);
    expect(SKY_HEMI_COLOR_HEX).toBe(0x4f6995);
    expect(BLOOM_HDR_THRESHOLD).toBe(1.0);

    const shader = createDioramaShaderDefinition(1920, 1080);
    expect(shader.uniforms.uTiltShiftEnabled.value).toBe(1.0);
    expect(shader.uniforms.uSharpenAmount.value).toBeGreaterThan(0.15);
    expect(shader.uniforms.uVignetteStrength.value).toBeGreaterThan(0.2);
    expect(shader.fragmentShader).toContain('interleavedGradientNoise');
  });

  it('clamps DioramaCamera against underground clipping and out-of-bounds panning (Invariant #5)', () => {
    const cam = new DioramaCamera(16 / 9);

    // Attempt wild out-of-bounds pan, negative underground elevation, and extreme zoom
    cam.setTarget(9999, -500, -9999);
    cam.orbit(12.5, -Math.PI);
    cam.zoom(0.0001);
    cam.update(1.0);
    cam.syncImmediate();

    expect(cam.camera.position.y).toBeGreaterThanOrEqual(DIORAMA_BOUNDS.minCameraY);
    expect(cam.target.x).toBeLessThanOrEqual(DIORAMA_BOUNDS.halfWidthM);
    expect(cam.target.x).toBeGreaterThanOrEqual(-DIORAMA_BOUNDS.halfWidthM);
    expect(cam.target.z).toBeLessThanOrEqual(DIORAMA_BOUNDS.halfDepthM);
    expect(cam.target.z).toBeGreaterThanOrEqual(-DIORAMA_BOUNDS.halfDepthM);
    expect(cam.target.y).toBeGreaterThanOrEqual(0);
    expect(cam.distance).toBeGreaterThanOrEqual(cam.limits.minDistance);

    // Attempt extreme zoom-out and overhead pitch + screen pan storm
    cam.zoom(99999);
    cam.orbit(0, Math.PI * 3);
    cam.panScreen(500_000, -500_000, 720);
    cam.syncImmediate();

    expect(cam.distance).toBeLessThanOrEqual(cam.limits.maxDistance);
    expect(cam.camera.position.y).toBeGreaterThanOrEqual(DIORAMA_BOUNDS.minCameraY);
    expect(Math.abs(cam.target.x)).toBeLessThanOrEqual(DIORAMA_BOUNDS.halfWidthM);
    expect(Math.abs(cam.target.z)).toBeLessThanOrEqual(DIORAMA_BOUNDS.halfDepthM);
  });

  it('constructs the 220m x 160m DioramaPlinth with true-metal calibration swatches and disposes cleanly', () => {
    const plinth = new DioramaPlinth({ includeCalibrationShowcase: true });
    expect(plinth.root.children.length).toBeGreaterThan(5);

    const chromeSphere = plinth.calibrationGroup.getObjectByName('Chrome_M1') as THREE.Mesh;
    expect(chromeSphere).toBeDefined();
    const chromeMat = chromeSphere.material as THREE.MeshStandardMaterial;
    expect(chromeMat.metalness).toBe(1.0);

    const railNorth = plinth.calibrationGroup.getObjectByName('CalibrationRailNorth') as THREE.Mesh;
    const railSouth = plinth.calibrationGroup.getObjectByName('CalibrationRailSouth') as THREE.Mesh;
    expect(railNorth).toBeDefined();
    expect(railSouth).toBeDefined();
    expect(Math.abs(railSouth.position.z - railNorth.position.z)).toBeCloseTo(
      DIORAMA_BOUNDS.standardTrackGaugeM,
      4,
    );

    plinth.dispose();
  });
});
