import * as THREE from 'three';

export interface DioramaShaderUniforms {
  [uniform: string]: THREE.IUniform;
  tDiffuse: THREE.IUniform<THREE.Texture | null>;
  uResolution: THREE.IUniform<THREE.Vector2>;
  uTiltShiftEnabled: THREE.IUniform<number>;
  uFocusCenterY: THREE.IUniform<number>;
  uFocusBandHalfWidth: THREE.IUniform<number>;
  uMaxBlurPx: THREE.IUniform<number>;
  uSharpenAmount: THREE.IUniform<number>;
  uVignetteStrength: THREE.IUniform<number>;
  uDitherStrength: THREE.IUniform<number>;
}

/**
 * Final Miniature-City Diorama post-processing shader pass adapted from art-pipeline:
 * 1. Optional Tilt-Shift near/far screen-band defocus (12-tap Vogel golden-angle disc kernel)
 * 2. Crisp 4-tap unsharp mask (`0.25`) inside the focal band so bevelled steel & rivets pop
 * 3. Aspect-correct soft corner vignette
 * 4. +-0.5/255 Jimenez interleaved gradient noise anti-banding dither
 */
export function createDioramaShaderDefinition(width = 1280, height = 720): {
  name: string;
  uniforms: DioramaShaderUniforms;
  vertexShader: string;
  fragmentShader: string;
} {
  return {
    name: 'DioramaShader',
    uniforms: {
      tDiffuse: { value: null },
      uResolution: { value: new THREE.Vector2(Math.max(1, width), Math.max(1, height)) },
      uTiltShiftEnabled: { value: 1.0 },
      uFocusCenterY: { value: 0.49 },
      uFocusBandHalfWidth: { value: 0.19 },
      uMaxBlurPx: { value: 5.2 },
      uSharpenAmount: { value: 0.25 },
      uVignetteStrength: { value: 0.42 },
      uDitherStrength: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform vec2 uResolution;
      uniform float uTiltShiftEnabled;
      uniform float uFocusCenterY;
      uniform float uFocusBandHalfWidth;
      uniform float uMaxBlurPx;
      uniform float uSharpenAmount;
      uniform float uVignetteStrength;
      uniform float uDitherStrength;

      varying vec2 vUv;

      float interleavedGradientNoise(vec2 pixelCoord) {
        return fract(52.9829189 * fract(dot(pixelCoord, vec2(0.06711056, 0.00583715))));
      }

      void main() {
        vec2 texel = 1.0 / max(uResolution, vec2(1.0));
        vec4 baseSample = texture2D(tDiffuse, vUv);
        vec3 color = baseSample.rgb;

        // Compute vertical tilt-shift defocus weight (0 in sharp miniature focus band, 1 at near/far edges)
        float distFromBand = max(0.0, abs(vUv.y - uFocusCenterY) - uFocusBandHalfWidth);
        float maxRange = max(0.001, 0.5 - uFocusBandHalfWidth);
        float coc = smoothstep(0.0, 1.0, clamp(distFromBand / maxRange, 0.0, 1.0));
        float blurFactor = coc * uTiltShiftEnabled;

        // 1. Crisp 4-tap unsharp mask in the in-focus band (fades smoothly into defocus band)
        float sharpWeight = uSharpenAmount * (1.0 - blurFactor);
        if (sharpWeight > 0.001) {
          vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb;
          vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb;
          vec3 e = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb;
          vec3 w = texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb;
          vec3 neighborAvg = 0.25 * (n + s + e + w);
          color += (color - neighborAvg) * sharpWeight;
        }

        // 2. Miniature tilt-shift Vogel golden-angle disc blur in near/far vertical bands
        float blurRadiusPx = blurFactor * uMaxBlurPx;
        if (blurRadiusPx > 0.15) {
          vec3 acc = color;
          float totalW = 1.0;
          const int TAPS = 12;
          const float GOLDEN_ANGLE = 2.39996323;
          for (int i = 0; i < TAPS; i++) {
            float fi = float(i) + 0.5;
            float r = sqrt(fi / float(TAPS)) * blurRadiusPx;
            float theta = fi * GOLDEN_ANGLE;
            vec2 offset = vec2(cos(theta), sin(theta)) * r * texel;
            vec3 tapColor = texture2D(tDiffuse, clamp(vUv + offset, vec2(0.001), vec2(0.999))).rgb;
            float w = 1.0 - 0.25 * (fi / float(TAPS));
            acc += tapColor * w;
            totalW += w;
          }
          color = mix(color, acc / totalW, smoothstep(0.0, 0.25, blurFactor));
        }

        // 3. Aspect-correct soft tabletop vignette (1.0 radius at screen corners)
        vec2 centered = vUv - 0.5;
        float aspect = uResolution.x / max(uResolution.y, 1.0);
        vec2 normCoord = vec2(centered.x * aspect, centered.y) / vec2(0.5 * aspect, 0.5);
        float cornerDist = length(normCoord) / 1.41421356;
        float vig = 1.0 - uVignetteStrength * smoothstep(0.45, 1.05, cornerDist);
        color *= vig;

        // 4. +-0.5/255 interleaved gradient noise anti-banding dither
        float dither = (interleavedGradientNoise(gl_FragCoord.xy) - 0.5) / 255.0;
        color = clamp(color + dither * uDitherStrength, 0.0, 1.0);

        gl_FragColor = vec4(color, baseSample.a);
      }
    `,
  };
}
