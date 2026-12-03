import * as THREE from 'three';
import { createSunMaterial, createSunCoronaMaterial } from './shaders.js';
import { createSunGlowSpriteTexture } from '../textures/ProceduralTextures.js';

/**
 * Builds our living G2V star:
 *  - High-segment boiling photosphere mesh (real 2K solar map + animated 3D convection plasma)
 *  - Dual volumetric additive corona shells
 *  - Animated magnetic prominence flare arcs rising off the limb
 *  - Soft starburst optical glow sprite for majestic visibility across deep space
 *  - Physically tuned PointLight illuminating every planet and moon
 */
export function buildSun(bodyData, sunTexture) {
  const group = new THREE.Group();
  group.name = 'sun';

  const baseRadius = bodyData.radiusCinematic;

  // 1. Living photosphere
  const sunGeo = new THREE.SphereGeometry(1, 96, 96);
  const sunMat = createSunMaterial(sunTexture);
  const sunMesh = new THREE.Mesh(sunGeo, sunMat);
  sunMesh.scale.setScalar(baseRadius);
  sunMesh.userData = { bodyId: 'sun', isClickable: true };
  group.add(sunMesh);

  // 2. Inner & outer volumetric corona shells
  const innerCoronaMat = createSunCoronaMaterial();
  const innerCorona = new THREE.Mesh(new THREE.SphereGeometry(1.16, 64, 64), innerCoronaMat);
  innerCorona.scale.setScalar(baseRadius);
  group.add(innerCorona);

  const outerCoronaMat = createSunCoronaMaterial();
  const outerCorona = new THREE.Mesh(new THREE.SphereGeometry(1.42, 48, 48), outerCoronaMat);
  outerCorona.scale.setScalar(baseRadius);
  group.add(outerCorona);

  // 3. Delicate magnetic coronal prominence loops arcing off the limb
  const flareGroup = new THREE.Group();
  const flareMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ff7a24'),
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });

  const loopConfigs = [
    { rotX: 0.4, rotY: 0.5, rotZ: 0.2, scale: 0.28 },
    { rotX: -0.9, rotY: 2.1, rotZ: -0.3, scale: 0.22 },
    { rotX: 1.4, rotY: 4.0, rotZ: 0.6, scale: 0.25 },
  ];
  for (const cfg of loopConfigs) {
    const loopGeo = new THREE.TorusGeometry(cfg.scale, 0.014, 10, 40, Math.PI);
    const loopMesh = new THREE.Mesh(loopGeo, flareMat);
    loopMesh.position.set(0.95, 0, 0);
    loopMesh.rotation.z = -Math.PI / 2;
    const pivot = new THREE.Group();
    pivot.rotation.set(cfg.rotX, cfg.rotY, cfg.rotZ);
    pivot.add(loopMesh);
    flareGroup.add(pivot);
  }
  flareGroup.scale.setScalar(baseRadius);
  group.add(flareGroup);

  // 4. Radial starburst halo sprite (visible from across the outer Solar System)
  const glowTex = createSunGlowSpriteTexture(512);
  const spriteMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: new THREE.Color('#ffbe6b'),
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const glowSprite = new THREE.Sprite(spriteMat);
  glowSprite.scale.setScalar(baseRadius * 7.2);
  group.add(glowSprite);

  // 5. Primary Solar PointLight (decay = 0 so distant gas/ice giants remain crisply sunlit like Cassini/Voyager photos!)
  const sunLight = new THREE.PointLight(0xfff6e8, 2.75, 0, 0);
  sunLight.position.set(0, 0, 0);
  group.add(sunLight);

  let currentRadius = baseRadius;

  return {
    id: 'sun',
    data: bodyData,
    group,
    mesh: sunMesh,
    getRadius: () => currentRadius,
    setScaleMode(realistic) {
      currentRadius = realistic ? bodyData.radiusRealistic : bodyData.radiusCinematic;
      sunMesh.scale.setScalar(currentRadius);
      innerCorona.scale.setScalar(currentRadius);
      outerCorona.scale.setScalar(currentRadius);
      flareGroup.scale.setScalar(currentRadius);
      glowSprite.scale.setScalar(currentRadius * 7.2);
    },
    update(elapsedTime, simDeltaDays) {
      sunMat.uniforms.uTime.value = elapsedTime;
      innerCoronaMat.uniforms.uTime.value = elapsedTime * 1.1;
      outerCoronaMat.uniforms.uTime.value = elapsedTime * 0.75 + 4.2;
      // Differential solar rotation (~25.38 days)
      sunMesh.rotation.y += (simDeltaDays / 25.38) * Math.PI * 2 * 0.15 + 0.0005;
      flareGroup.rotation.y = sunMesh.rotation.y * 1.04;
      flareMat.opacity = 0.36 + 0.22 * Math.sin(elapsedTime * 1.4);
    },
  };
}
