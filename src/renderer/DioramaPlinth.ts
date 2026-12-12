import * as THREE from 'three';
import { DIORAMA_BOUNDS } from '../core/types';

export interface DioramaPlinthOptions {
  includeCalibrationShowcase?: boolean;
}

/**
 * Physical museum-style miniature-city tabletop diorama plinth (220 m x 160 m)
 * per BUILD_BRIEF.md Invariant #2 & Sprint 0 specification:
 * - Bevelled dark-walnut outer frame + satin slate inner bezel + polished brass corner brackets
 * - Multi-strata earth / sedimentary bedrock cross-section fascia
 * - Tabletop scenic surface receiving crisp 4096 soft shadows
 * - Sprint 0 calibration showcase (true-metal 1.0 spheres, dielectric spheres, HDR bloom beacon,
 *   and a 1.435 m standard-gauge gleaming steel rail & timber sleeper swatch)
 */
export class DioramaPlinth {
  public readonly root = new THREE.Group();
  public readonly calibrationGroup = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  public constructor(options: DioramaPlinthOptions = {}) {
    this.root.name = 'DioramaPlinth';
    this.calibrationGroup.name = 'CalibrationShowcase';

    this.buildTabletopAndBorder();
    if (options.includeCalibrationShowcase ?? true) {
      this.buildCalibrationShowcase();
      this.root.add(this.calibrationGroup);
    }
  }

  public dispose(): void {
    for (const geo of this.geometries) {
      geo.dispose();
    }
    for (const mat of this.materials) {
      mat.dispose();
    }
    this.geometries.length = 0;
    this.materials.length = 0;
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private createBevelledBoxGeometry(
    width: number,
    height: number,
    depth: number,
    bevel = 0.25,
  ): THREE.BufferGeometry {
    const b = Math.min(bevel, Math.min(width, height, depth) * 0.24);
    const hw = Math.max(0.01, width * 0.5 - b);
    const hh = Math.max(0.01, height * 0.5 - b);
    const shape = new THREE.Shape();
    shape.moveTo(-hw, -hh);
    shape.lineTo(hw, -hh);
    shape.lineTo(hw, hh);
    shape.lineTo(-hw, hh);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.02, depth - 2 * b),
      bevelEnabled: true,
      bevelSegments: 2,
      steps: 1,
      bevelSize: b,
      bevelThickness: b,
    });
    geo.center();
    geo.computeVertexNormals();
    return this.trackGeo(geo);
  }

  private buildTabletopAndBorder(): void {
    const W = DIORAMA_BOUNDS.widthM;
    const D = DIORAMA_BOUNDS.depthM;
    const H = DIORAMA_BOUNDS.plinthThicknessM;
    const rim = DIORAMA_BOUNDS.borderRimWidthM;

    const walnutMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3a261a,
        roughness: 0.42,
        metalness: 0.0,
      }),
    );

    const slateTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2a303a,
        roughness: 0.52,
        metalness: 0.05,
      }),
    );

    const brassBracketMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xebcc85,
        roughness: 0.2,
        metalness: 1.0,
      }),
    );

    const topsoilMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5d6e49,
        roughness: 0.88,
        metalness: 0.0,
      }),
    );

    const earthFasciaMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x624936,
        roughness: 0.9,
        metalness: 0.0,
      }),
    );

    const bedrockMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4b4e54,
        roughness: 0.86,
        metalness: 0.0,
      }),
    );

    // 1. Playable tabletop surface (top exactly at y = 0.0 m)
    const topSlabThickness = 1.6;
    const topSlabGeo = this.trackGeo(new THREE.BoxGeometry(W, topSlabThickness, D));
    const topSlab = new THREE.Mesh(topSlabGeo, topsoilMat);
    topSlab.position.set(0, -topSlabThickness * 0.5, 0);
    topSlab.receiveShadow = true;
    topSlab.castShadow = false;
    this.root.add(topSlab);

    // 2. Layered cross-section fascia (subsoil + bedrock strata visible inside cutout / rim)
    const subsoilH = 2.6;
    const subsoilGeo = this.trackGeo(new THREE.BoxGeometry(W - 0.1, subsoilH, D - 0.1));
    const subsoil = new THREE.Mesh(subsoilGeo, earthFasciaMat);
    subsoil.position.set(0, -topSlabThickness - subsoilH * 0.5, 0);
    subsoil.receiveShadow = true;
    this.root.add(subsoil);

    const bedrockH = H - topSlabThickness - subsoilH;
    const bedrockGeo = this.trackGeo(new THREE.BoxGeometry(W - 0.1, bedrockH, D - 0.1));
    const bedrock = new THREE.Mesh(bedrockGeo, bedrockMat);
    bedrock.position.set(0, -topSlabThickness - subsoilH - bedrockH * 0.5, 0);
    bedrock.receiveShadow = true;
    this.root.add(bedrock);

    // 3. Bevelled dark-walnut museum plinth border rails (flush lip +0.45 m above y=0)
    const frameHeight = H + 0.45;
    const frameCenterY = -H + frameHeight * 0.5;

    const longRailGeo = this.createBevelledBoxGeometry(W + rim * 2, frameHeight, rim, 0.32);
    const northRail = new THREE.Mesh(longRailGeo, walnutMat);
    northRail.position.set(0, frameCenterY, -(D * 0.5 + rim * 0.5));
    northRail.castShadow = true;
    northRail.receiveShadow = true;
    this.root.add(northRail);

    const southRail = new THREE.Mesh(longRailGeo, walnutMat);
    southRail.position.set(0, frameCenterY, D * 0.5 + rim * 0.5);
    southRail.castShadow = true;
    southRail.receiveShadow = true;
    this.root.add(southRail);

    const shortRailGeo = this.createBevelledBoxGeometry(rim, frameHeight, D, 0.32);
    const westRail = new THREE.Mesh(shortRailGeo, walnutMat);
    westRail.position.set(-(W * 0.5 + rim * 0.5), frameCenterY, 0);
    westRail.castShadow = true;
    westRail.receiveShadow = true;
    this.root.add(westRail);

    const eastRail = new THREE.Mesh(shortRailGeo, walnutMat);
    eastRail.position.set(W * 0.5 + rim * 0.5, frameCenterY, 0);
    eastRail.castShadow = true;
    eastRail.receiveShadow = true;
    this.root.add(eastRail);

    // 4. Inner satin slate bezel trim strip
    const innerLipH = 0.55;
    const innerLipW = 0.65;
    const innerLongGeo = this.createBevelledBoxGeometry(W + innerLipW * 2, innerLipH, innerLipW, 0.1);
    const innerShortGeo = this.createBevelledBoxGeometry(innerLipW, innerLipH, D, 0.1);
    for (const sign of [-1, 1]) {
      const mLong = new THREE.Mesh(innerLongGeo, slateTrimMat);
      mLong.position.set(0, 0.22, sign * (D * 0.5 + innerLipW * 0.35));
      mLong.receiveShadow = true;
      this.root.add(mLong);

      const mShort = new THREE.Mesh(innerShortGeo, slateTrimMat);
      mShort.position.set(sign * (W * 0.5 + innerLipW * 0.35), 0.22, 0);
      mShort.receiveShadow = true;
      this.root.add(mShort);
    }

    // 5. Four gleaming true-metal (metalness = 1.0) polished brass corner accent caps
    const cornerCapGeo = this.createBevelledBoxGeometry(rim + 0.5, frameHeight + 0.16, rim + 0.5, 0.24);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cap = new THREE.Mesh(cornerCapGeo, brassBracketMat);
        cap.position.set(
          sx * (W * 0.5 + rim * 0.5),
          frameCenterY + 0.04,
          sz * (D * 0.5 + rim * 0.5),
        );
        cap.castShadow = true;
        cap.receiveShadow = true;
        this.root.add(cap);
      }
    }
  }

  private buildCalibrationShowcase(): void {
    // A. PBR Material Calibration Spheres on a slate museum pedestal (proves 0.50/0.42/0.25 reflection sky + HDR bloom)
    const pedestalMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x2c323d, roughness: 0.58, metalness: 0.0 }),
    );
    const pedestalGeo = this.createBevelledBoxGeometry(30, 0.8, 5.4, 0.14);
    const pedestal = new THREE.Mesh(pedestalGeo, pedestalMat);
    pedestal.position.set(0, 0.4, -10);
    pedestal.castShadow = true;
    pedestal.receiveShadow = true;
    this.calibrationGroup.add(pedestal);

    const sphereGeo = this.trackGeo(new THREE.SphereGeometry(1.35, 40, 28));
    const sphereSpecs: Array<{
      name: string;
      color: number;
      metalness: number;
      roughness: number;
      emissive?: number;
      emissiveIntensity?: number;
    }> = [
      { name: 'Chrome_M1', color: 0xd6dbe2, metalness: 1.0, roughness: 0.09 },
      { name: 'BrushedSteel_M1', color: 0xb2b8c2, metalness: 1.0, roughness: 0.34 },
      { name: 'PolishedBrass_M1', color: 0xebcc85, metalness: 1.0, roughness: 0.2 },
      { name: 'CastDarkIron_M1', color: 0x6e737b, metalness: 1.0, roughness: 0.52 },
      { name: 'FreightLiveryRed_D0', color: 0xc8372d, metalness: 0.0, roughness: 0.36 },
      { name: 'ConcretePier_D0', color: 0x8f8c86, metalness: 0.0, roughness: 0.84 },
      {
        name: 'HDRHeadlampBloom',
        color: 0xfff0c8,
        metalness: 0.0,
        roughness: 0.2,
        emissive: 0xffd996,
        emissiveIntensity: 2.8,
      },
    ];

    const spacing = 4.1;
    const startX = -((sphereSpecs.length - 1) * spacing) * 0.5;
    sphereSpecs.forEach((spec, idx) => {
      const mat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: spec.color,
          metalness: spec.metalness,
          roughness: spec.roughness,
          emissive: spec.emissive ?? 0x000000,
          emissiveIntensity: spec.emissiveIntensity ?? 0.0,
        }),
      );
      const sphere = new THREE.Mesh(sphereGeo, mat);
      sphere.name = spec.name;
      sphere.position.set(startX + idx * spacing, 0.8 + 1.35, -10);
      sphere.castShadow = true;
      sphere.receiveShadow = true;
      this.calibrationGroup.add(sphere);
    });

    // B. Standard-gauge (1.435 m) gleaming steel I-rail & timber sleeper swatch (34 m section)
    const swatchLengthM = 34;
    const trackZ = 4.5;

    // Extruded trapezoidal gravel ballast crown
    const ballastShape = new THREE.Shape();
    ballastShape.moveTo(-2.6, 0);
    ballastShape.lineTo(2.6, 0);
    ballastShape.lineTo(1.75, 0.42);
    ballastShape.lineTo(-1.75, 0.42);
    ballastShape.closePath();

    const ballastGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(ballastShape, {
        depth: swatchLengthM,
        bevelEnabled: true,
        bevelSegments: 2,
        bevelSize: 0.06,
        bevelThickness: 0.06,
      }),
    );
    ballastGeo.rotateY(Math.PI * 0.5);
    ballastGeo.translate(-swatchLengthM * 0.5, 0, trackZ);
    ballastGeo.computeVertexNormals();

    const ballastMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x6f6d69, roughness: 0.92, metalness: 0.0 }),
    );
    const ballastMesh = new THREE.Mesh(ballastGeo, ballastMat);
    ballastMesh.castShadow = true;
    ballastMesh.receiveShadow = true;
    this.calibrationGroup.add(ballastMesh);

    // Instanced creosote timber sleepers every 0.60 m
    const sleeperCount = Math.floor(swatchLengthM / 0.6);
    const sleeperGeo = this.createBevelledBoxGeometry(0.26, 0.17, 2.6, 0.02);
    const sleeperMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x453325, roughness: 0.82, metalness: 0.0 }),
    );
    const sleepers = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperCount);
    sleepers.castShadow = true;
    sleepers.receiveShadow = true;

    const tiePlateGeo = this.createBevelledBoxGeometry(0.22, 0.03, 0.34, 0.008);
    const tiePlateMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x5c6169, roughness: 0.54, metalness: 1.0 }),
    );
    const tiePlates = new THREE.InstancedMesh(tiePlateGeo, tiePlateMat, sleeperCount * 2);
    tiePlates.castShadow = true;
    tiePlates.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const halfGauge = DIORAMA_BOUNDS.standardTrackGaugeM * 0.5;
    for (let i = 0; i < sleeperCount; i += 1) {
      const x = -swatchLengthM * 0.5 + 0.5 + i * 0.6;
      dummy.position.set(x, 0.48, trackZ);
      dummy.updateMatrix();
      sleepers.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, 0.575, trackZ - halfGauge);
      dummy.updateMatrix();
      tiePlates.setMatrixAt(i * 2, dummy.matrix);

      dummy.position.set(x, 0.575, trackZ + halfGauge);
      dummy.updateMatrix();
      tiePlates.setMatrixAt(i * 2 + 1, dummy.matrix);
    }
    sleepers.instanceMatrix.needsUpdate = true;
    tiePlates.instanceMatrix.needsUpdate = true;
    this.calibrationGroup.add(sleepers);
    this.calibrationGroup.add(tiePlates);

    // Extruded realistic I-beam steel rails (metalness = 1.0, bright steel reflectance)
    const railProfile = new THREE.Shape();
    railProfile.moveTo(-0.075, 0.0);
    railProfile.lineTo(0.075, 0.0);
    railProfile.lineTo(0.075, 0.022);
    railProfile.lineTo(0.018, 0.035);
    railProfile.lineTo(0.018, 0.125);
    railProfile.lineTo(0.038, 0.135);
    railProfile.lineTo(0.038, 0.172);
    railProfile.lineTo(-0.038, 0.172);
    railProfile.lineTo(-0.038, 0.135);
    railProfile.lineTo(-0.018, 0.125);
    railProfile.lineTo(-0.018, 0.035);
    railProfile.lineTo(-0.075, 0.022);
    railProfile.closePath();

    const railGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(railProfile, {
        depth: swatchLengthM,
        bevelEnabled: true,
        bevelSegments: 2,
        bevelSize: 0.004,
        bevelThickness: 0.004,
      }),
    );
    railGeo.rotateY(Math.PI * 0.5);
    railGeo.translate(-swatchLengthM * 0.5, 0, 0);
    railGeo.computeVertexNormals();

    const steelRailMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xbac0c9,
        metalness: 1.0,
        roughness: 0.28,
      }),
    );

    for (const sign of [-1, 1]) {
      const rail = new THREE.Mesh(railGeo, steelRailMat);
      rail.name = sign < 0 ? 'CalibrationRailNorth' : 'CalibrationRailSouth';
      rail.position.set(0, 0.59, trackZ + sign * halfGauge);
      rail.castShadow = true;
      rail.receiveShadow = true;
      this.calibrationGroup.add(rail);
    }
  }
}
