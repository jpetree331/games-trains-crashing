import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { DIORAMA_BOUNDS } from '../core/types';
import { createDioramaShaderDefinition, type DioramaShaderUniforms } from './DioramaShader';

/**
 * Locked calibrated lighting & reflection constants per BUILD_BRIEF.md Invariant #2
 * and docs/research/2026-12-11-art-pipeline-threejs-adaptation.md.
 */
export const REFLECTION_SKY_ZENITH = 0.5;
export const REFLECTION_SKY_HORIZON = 0.42;
export const REFLECTION_SKY_NADIR = 0.25;

export const SUN_ELEVATION_DEG = 45.5;
export const SUN_AZIMUTH_DEG = 38.0;
export const SUN_SHADOW_MAP_SIZE = 4096;
export const SKY_HEMI_COLOR_HEX = 0x4f6995;
export const BLOOM_HDR_THRESHOLD = 1.0;
export const BLOOM_STRENGTH = 0.45;
export const BLOOM_RADIUS = 0.35;

/**
 * Unit vector pointing toward the directional sun (45.5 deg elevation).
 */
export function getSunDirectionVector(target = new THREE.Vector3()): THREE.Vector3 {
  const elevRad = THREE.MathUtils.degToRad(SUN_ELEVATION_DEG);
  const azimRad = THREE.MathUtils.degToRad(SUN_AZIMUTH_DEG);
  const cosElev = Math.cos(elevRad);
  return target
    .set(Math.cos(azimRad) * cosElev, Math.sin(elevRad), Math.sin(azimRad) * cosElev)
    .normalize();
}

/**
 * Evaluates the calibrated graded neutral-grey reflection sky (0.50 zenith / 0.42 horizon / 0.25 nadir)
 * in linear RGB for equirectangular coordinates u in [0, 1], v in [0, 1] (v=0 nadir, v=0.5 horizon, v=1 zenith).
 */
export function evaluateReflectionSkyLinear(
  u: number,
  v: number,
  includeSunSpecularLobe = false,
): [number, number, number] {
  const clampedV = THREE.MathUtils.clamp(v, 0, 1);
  // Polar elevation angle: -pi/2 at nadir (v=0), 0 at horizon (v=0.5), +pi/2 at zenith (v=1)
  const elevationRad = (clampedV - 0.5) * Math.PI;
  const sinElev = Math.sin(elevationRad);

  let baseGray: number;
  if (sinElev >= 0) {
    // Smooth horizon (0.42) -> zenith (0.50) grade
    const t = Math.pow(sinElev, 0.75);
    baseGray = THREE.MathUtils.lerp(REFLECTION_SKY_HORIZON, REFLECTION_SKY_ZENITH, t);
  } else {
    // Smooth horizon (0.42) -> nadir (0.25) grade
    const t = Math.pow(-sinElev, 0.75);
    baseGray = THREE.MathUtils.lerp(REFLECTION_SKY_HORIZON, REFLECTION_SKY_NADIR, t);
  }

  let r = baseGray;
  let g = baseGray;
  let b = baseGray;

  if (includeSunSpecularLobe) {
    const phi = (u - 0.5) * Math.PI * 2;
    const cosElev = Math.cos(elevationRad);
    const dirX = Math.cos(phi) * cosElev;
    const dirY = sinElev;
    const dirZ = Math.sin(phi) * cosElev;
    const sun = getSunDirectionVector();
    const cosAngle = Math.max(0, dirX * sun.x + dirY * sun.y + dirZ * sun.z);
    // Subtle warm sun highlight lobe so curved chrome/steel picks up sun sparkle without shifting base grade
    const lobe = Math.pow(cosAngle, 96) * 0.65 + Math.pow(cosAngle, 16) * 0.04;
    r += lobe * 1.08;
    g += lobe * 0.98;
    b += lobe * 0.84;
  }

  return [r, g, b];
}

/**
 * Generates an equirectangular Float32 DataTexture of the graded neutral-grey reflection sky.
 * Pure CPU data builder — safe to test headlessly without WebGL context.
 */
export function createReflectionSkyEquirectTexture(
  width = 256,
  height = 128,
  includeSunSpecularLobe = true,
): THREE.DataTexture {
  const data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const v = height > 1 ? y / (height - 1) : 0.5;
    for (let x = 0; x < width; x += 1) {
      const u = width > 1 ? x / (width - 1) : 0.5;
      const [r, g, b] = evaluateReflectionSkyLinear(u, v, includeSunSpecularLobe);
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = 1.0;
    }
  }

  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

export interface RenderRigOptions {
  container: HTMLElement;
  camera: THREE.PerspectiveCamera;
  tiltShiftEnabled?: boolean;
  enableGtao?: boolean;
}

export class RenderRig {
  public readonly scene: THREE.Scene;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly composer: EffectComposer;
  public readonly renderPass: RenderPass;
  public readonly gtaoPass: GTAOPass;
  public readonly bloomPass: UnrealBloomPass;
  public readonly outputPass: OutputPass;
  public readonly dioramaPass: ShaderPass;

  private readonly container: HTMLElement;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private readonly environmentTarget: THREE.WebGLRenderTarget;
  private tiltShiftEnabled: boolean;

  public constructor(options: RenderRigOptions) {
    this.container = options.container;
    this.camera = options.camera;
    this.tiltShiftEnabled = options.tiltShiftEnabled ?? true;

    const width = Math.max(1, this.container.clientWidth || window.innerWidth || 1280);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight || 720);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    // 1. WebGLRenderer configured for ACESFilmic HDR + 4096 PCF soft shadows
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(this.renderer.domElement);

    // 2. Scene with museum studio twilight backdrop + calibrated 0.50/0.42/0.25 PMREM reflection sky
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x182131);

    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();
    const equirectSky = createReflectionSkyEquirectTexture(256, 128, true);
    this.environmentTarget = this.pmremGenerator.fromEquirectangular(equirectSky);
    equirectSky.dispose();
    this.scene.environment = this.environmentTarget.texture;
    this.scene.environmentIntensity = 1.0;

    // 3. Warm 45.5 deg directional sun fitted tightly to the 220m x 160m diorama plinth
    const sunDir = getSunDirectionVector();
    this.sunLight = new THREE.DirectionalLight(0xfff3de, 3.3);
    this.sunLight.position.copy(sunDir).multiplyScalar(170);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(SUN_SHADOW_MAP_SIZE, SUN_SHADOW_MAP_SIZE);
    const shadowCam = this.sunLight.shadow.camera;
    const padX = DIORAMA_BOUNDS.halfWidthM + 30;
    const padZ = DIORAMA_BOUNDS.halfDepthM + 35;
    shadowCam.left = -padX;
    shadowCam.right = padX;
    shadowCam.top = padZ;
    shadowCam.bottom = -padZ;
    shadowCam.near = 15;
    shadowCam.far = 370;
    shadowCam.updateProjectionMatrix();
    this.sunLight.shadow.bias = -0.0003;
    this.sunLight.shadow.normalBias = 0.025;
    this.sunLight.shadow.radius = 1.5;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // 4. Cool sky hemisphere fill (#4f6995) + warm ground bounce
    this.hemiLight = new THREE.HemisphereLight(SKY_HEMI_COLOR_HEX, 0x3b3228, 1.35);
    this.hemiLight.position.set(0, 80, 0);
    this.scene.add(this.hemiLight);

    // 5. Post-processing EffectComposer (HalfFloat HDR 4x MSAA target -> RenderPass -> GTAO -> HDR Bloom -> Output -> Diorama Tilt-Shift/Sharpen/Vignette/Dither)
    const composerTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(width * pixelRatio)),
      Math.max(1, Math.floor(height * pixelRatio)),
      {
        type: THREE.HalfFloatType,
        samples: 4,
      },
    );
    this.composer = new EffectComposer(this.renderer, composerTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);

    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    this.gtaoPass = new GTAOPass(this.scene, this.camera, width, height);
    this.gtaoPass.output = GTAOPass.OUTPUT.Default;
    this.gtaoPass.blendIntensity = 0.82;
    this.gtaoPass.enabled = options.enableGtao ?? true;
    this.gtaoPass.updateGtaoMaterial({
      radius: 1.45,
      distanceExponent: 1.5,
      thickness: 1.0,
      scale: 1.0,
      samples: 16,
    });
    this.gtaoPass.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 4,
      rings: 2,
      samples: 16,
    });
    const clipHalfX = DIORAMA_BOUNDS.halfWidthM + 15;
    const clipHalfZ = DIORAMA_BOUNDS.halfDepthM + 15;
    this.gtaoPass.setSceneClipBox(
      new THREE.Box3(
        new THREE.Vector3(-clipHalfX, -15, -clipHalfZ),
        new THREE.Vector3(clipHalfX, 70, clipHalfZ),
      ),
    );
    this.composer.addPass(this.gtaoPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      BLOOM_STRENGTH,
      BLOOM_RADIUS,
      BLOOM_HDR_THRESHOLD,
    );
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    const dioramaShader = createDioramaShaderDefinition(width * pixelRatio, height * pixelRatio);
    this.dioramaPass = new ShaderPass(dioramaShader);
    this.setTiltShiftEnabled(this.tiltShiftEnabled);
    this.composer.addPass(this.dioramaPass);
  }

  public get isTiltShiftEnabled(): boolean {
    return this.tiltShiftEnabled;
  }

  public setTiltShiftEnabled(enabled: boolean): void {
    this.tiltShiftEnabled = enabled;
    const uniforms = this.dioramaPass.uniforms as DioramaShaderUniforms;
    uniforms.uTiltShiftEnabled.value = enabled ? 1.0 : 0.0;
  }

  public resize(width: number, height: number): void {
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    this.camera.aspect = safeW / safeH;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(safeW, safeH);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(safeW, safeH);
    this.gtaoPass.setSize(safeW, safeH);
    this.bloomPass.setSize(safeW, safeH);

    const uniforms = this.dioramaPass.uniforms as DioramaShaderUniforms;
    uniforms.uResolution.value.set(safeW * pixelRatio, safeH * pixelRatio);
  }

  public render(deltaSeconds?: number): void {
    this.composer.render(deltaSeconds);
  }

  public dispose(): void {
    this.composer.dispose();
    this.environmentTarget.dispose();
    this.pmremGenerator.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
