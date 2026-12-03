import * as THREE from 'three';
import { createCometTailMaterial } from './shaders.js';

/**
 * Builds:
 *  1. Main Asteroid Belt (3,200 GPU-instanced displaced rocky 3D asteroids between Mars & Jupiter)
 *  2. Kuiper Belt (1,600 icy distant objects beyond Neptune)
 *  3. Animated Halley-style Comet with glowing icy coma + blue solar-wind ion tail & curved dust tail
 *     dynamically oriented away from the Sun every frame!
 */
export function buildBeltsAndComet() {
  const beltsGroup = new THREE.Group();
  beltsGroup.name = 'AsteroidAndKuiperBelts';

  // Low-poly displaced rocky asteroid geometry shared across thousands of GPU instances
  const rockGeo = new THREE.IcosahedronGeometry(1, 1);
  const pos = rockGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const d = 0.78 + 0.34 * Math.abs(Math.sin(x * 3.7 + y * 5.1) * Math.cos(z * 4.3));
    pos.setXYZ(i, x * d, y * d * 0.78, z * d * 1.12);
  }
  rockGeo.computeVertexNormals();

  // Deterministic PRNG
  let seed = 918273;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  function createInstancedBelt({ count, innerR, outerR, thickness, minSize, maxSize, palette }) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.08,
    });
    const inst = new THREE.InstancedMesh(rockGeo, mat, count);
    inst.instanceMatrix.setUsage(THREE.StaticDrawUsage);

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    for (let i = 0; i < count; i++) {
      // Soft bell-curve radial density inside belt
      const t = (rand() + rand()) * 0.5;
      const r = innerR + t * (outerR - innerR);
      const angle = rand() * Math.PI * 2;
      const y = (rand() + rand() - 1.0) * thickness;

      dummy.position.set(Math.cos(angle) * r, y, Math.sin(angle) * r);
      dummy.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);

      const s = minSize + Math.pow(rand(), 3.2) * (maxSize - minSize);
      dummy.scale.set(s * (0.7 + rand() * 0.6), s * (0.6 + rand() * 0.5), s * (0.7 + rand() * 0.6));
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);

      const hex = palette[Math.floor(rand() * palette.length)];
      color.setHex(hex).multiplyScalar(0.75 + rand() * 0.5);
      inst.setColorAt(i, color);
    }

    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    return inst;
  }

  // Main Asteroid Belt between Mars (43) & Jupiter (67)
  const mainBelt = createInstancedBelt({
    count: 3200,
    innerR: 50.5,
    outerR: 59.5,
    thickness: 2.3,
    minSize: 0.06,
    maxSize: 0.32,
    palette: [0x8b8278, 0x766e66, 0x9e9285, 0x625a54, 0xaa9c8c],
  });
  beltsGroup.add(mainBelt);

  // Kuiper Belt icy objects beyond Neptune (148)
  const kuiperBelt = createInstancedBelt({
    count: 1600,
    innerR: 160.0,
    outerR: 196.0,
    thickness: 7.5,
    minSize: 0.12,
    maxSize: 0.45,
    palette: [0x8ea6be, 0xa8b8c9, 0x7a8ca0, 0x999ea8],
  });
  beltsGroup.add(kuiperBelt);

  // =========================================================================
  // Animated Halley-style Comet with anti-solar blue Ion Tail & warm Dust Tail
  // =========================================================================
  const cometRoot = new THREE.Group();
  cometRoot.name = 'CometHalley';

  const nucleus = new THREE.Mesh(
    rockGeo,
    new THREE.MeshStandardMaterial({ color: 0xb8d4e8, roughness: 0.85 })
  );
  nucleus.scale.setScalar(0.24);
  cometRoot.add(nucleus);

  // Glowing icy coma
  const comaMat = new THREE.MeshBasicMaterial({
    color: 0x9be7ff,
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const coma = new THREE.Mesh(new THREE.SphereGeometry(0.68, 24, 24), comaMat);
  cometRoot.add(coma);

  // Tail pivot rotated every frame so +Z points strictly AWAY from the Sun!
  const tailPivot = new THREE.Group();
  cometRoot.add(tailPivot);

  // Straight electric-blue ion tail (pushed radially outward by solar wind)
  const ionGeo = new THREE.ConeGeometry(0.82, 13.5, 24, 1, true);
  ionGeo.translate(0, 6.75, 0);
  ionGeo.rotateX(Math.PI / 2);
  const ionMat = createCometTailMaterial('#58c4ff', 0.68);
  const ionTail = new THREE.Mesh(ionGeo, ionMat);
  tailPivot.add(ionTail);

  // Wider golden-cream dust tail angled slightly behind orbital motion
  const dustGeo = new THREE.ConeGeometry(1.55, 10.5, 24, 1, true);
  dustGeo.translate(0, 5.25, 0);
  dustGeo.rotateX(Math.PI / 2);
  const dustMat = createCometTailMaterial('#ffe2b8', 0.38);
  const dustTail = new THREE.Mesh(dustGeo, dustMat);
  dustTail.rotation.y = 0.16;
  tailPivot.add(dustTail);

  // Elliptical inclined comet trajectory line
  const cometA = 76;
  const cometB = 34;
  const cometFocusOffset = Math.sqrt(cometA * cometA - cometB * cometB) * 0.78;
  const cometInclination = THREE.MathUtils.degToRad(22);

  function cometPositionAtAngle(theta, scaleMult = 1) {
    const xLocal = Math.cos(theta) * cometA - cometFocusOffset;
    const zLocal = Math.sin(theta) * cometB;
    const y = zLocal * Math.sin(cometInclination);
    const z = zLocal * Math.cos(cometInclination);
    return new THREE.Vector3(xLocal * scaleMult, y * scaleMult, z * scaleMult);
  }

  const cometOrbitPts = [];
  for (let i = 0; i <= 180; i++) {
    cometOrbitPts.push(cometPositionAtAngle((i / 180) * Math.PI * 2));
  }
  const cometOrbitLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(cometOrbitPts),
    new THREE.LineBasicMaterial({
      color: 0x66c7ff,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    })
  );

  const cometGroup = new THREE.Group();
  cometGroup.add(cometRoot);
  cometGroup.add(cometOrbitLine);

  const antiSolarTarget = new THREE.Vector3();

  return {
    beltsGroup,
    cometGroup,
    setScaleMode(realistic) {
      const mScale = realistic ? 1.55 : 1.0;
      const kScale = realistic ? 2.55 : 1.0;
      mainBelt.scale.setScalar(mScale);
      kuiperBelt.scale.setScalar(kScale);
      cometGroup.scale.setScalar(realistic ? 1.5 : 1.0);
    },
    setOrbitVisible(visible) {
      cometOrbitLine.visible = visible;
    },
    update(elapsedTime, jd, simDeltaDays) {
      // Gentle differential orbital drift of both belts
      mainBelt.rotation.y += simDeltaDays * 0.00055 + 0.00008;
      kuiperBelt.rotation.y += simDeltaDays * 0.00006 + 0.000015;

      // Advance Halley-like comet along inclined ellipse (faster near perihelion!)
      const theta = ((jd - 2451545.0) * 0.0018 + 0.72) % (Math.PI * 2);
      const cPos = cometPositionAtAngle(theta, 1);
      cometRoot.position.copy(cPos);

      // Tail ALWAYS points directly away from Sun (0,0,0), growing brighter closer to Sun!
      antiSolarTarget.copy(cPos).multiplyScalar(2.0);
      tailPivot.lookAt(antiSolarTarget);

      const sunDist = cPos.length();
      const tailFactor = THREE.MathUtils.clamp(48 / Math.max(12, sunDist), 0.35, 1.65);
      tailPivot.scale.set(1, 1, tailFactor);
      coma.scale.setScalar(0.8 + tailFactor * 0.35);

      ionMat.uniforms.uTime.value = elapsedTime;
      dustMat.uniforms.uTime.value = elapsedTime;
    },
  };
}
