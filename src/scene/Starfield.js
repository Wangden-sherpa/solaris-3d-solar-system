import * as THREE from 'three';

/**
 * Builds an ultra-realistic deep-space background:
 *  1. 360° Milky Way galactic panorama sphere tilted at the true 60.2° galactic-to-ecliptic inclination
 *  2. 24,000 individual 3D stars following realistic Harvard O/B/A/F/G/K/M spectral blackbody colors
 *     and realistic apparent magnitude distribution, rendered with crisp soft-core GLSL circular discs.
 */
export function buildStarfield(milkyWayTexture = null) {
  const group = new THREE.Group();
  group.name = 'DeepSpaceStarfield';

  // 1. Milky Way panoramic sphere (real 2K ESO/Solar System Scope galactic band)
  const skyGeo = new THREE.SphereGeometry(1850, 64, 48);
  const skyMat = new THREE.MeshBasicMaterial({
    map: milkyWayTexture || null,
    color: milkyWayTexture ? new THREE.Color(0x9db4dc) : new THREE.Color(0x040712),
    side: THREE.BackSide,
    depthWrite: false,
    transparent: true,
    opacity: 0.72,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  // Real Milky Way plane is inclined ~60.2° to Earth's ecliptic plane!
  skyMesh.rotation.set(THREE.MathUtils.degToRad(60.2), THREE.MathUtils.degToRad(28), THREE.MathUtils.degToRad(14));
  group.add(skyMesh);

  // 2. 24,000 Physically Colored Spectral Stars (Harvard O B A F G K M distribution)
  const STAR_COUNT = 24000;
  const positions = new Float32Array(STAR_COUNT * 3);
  const colors = new Float32Array(STAR_COUNT * 3);
  const sizes = new Float32Array(STAR_COUNT);
  const phases = new Float32Array(STAR_COUNT);

  // Authentic Planck blackbody spectral palette
  const spectralPalette = [
    { weight: 0.03, color: new THREE.Color('#9bb8ff') }, // O/B — brilliant blue-white (Rigel, Spica)
    { weight: 0.12, color: new THREE.Color('#cad8ff') }, // A — icy blue-white (Sirius, Vega)
    { weight: 0.22, color: new THREE.Color('#f4f6ff') }, // F — crisp pure white (Procyon)
    { weight: 0.28, color: new THREE.Color('#fff4d8') }, // G — warm solar yellow-white (Capella)
    { weight: 0.23, color: new THREE.Color('#ffd3a1') }, // K — golden amber (Arcturus)
    { weight: 0.12, color: new THREE.Color('#ffad7a') }, // M — soft ruby orange (Betelgeuse, Antares)
  ];

  // Deterministic PRNG
  let seed = 424242;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  function pickSpectralColor() {
    let r = rand();
    for (const s of spectralPalette) {
      r -= s.weight;
      if (r <= 0) return s.color;
    }
    return spectralPalette[2].color;
  }

  // Matrix to bias ~35% of fainter stars softly near the tilted Galactic plane
  const galacticRot = new THREE.Euler(
    THREE.MathUtils.degToRad(60.2),
    THREE.MathUtils.degToRad(28),
    THREE.MathUtils.degToRad(14)
  );
  const tmpVec = new THREE.Vector3();

  for (let i = 0; i < STAR_COUNT; i++) {
    const inGalacticBand = i < STAR_COUNT * 0.38;
    const radius = 1150 + rand() * 580;

    if (inGalacticBand) {
      const lon = rand() * Math.PI * 2;
      // Gaussian concentration near galactic equator
      const lat = (rand() + rand() + rand() - 1.5) * 0.28;
      tmpVec.set(
        Math.cos(lat) * Math.cos(lon) * radius,
        Math.sin(lat) * radius,
        Math.cos(lat) * Math.sin(lon) * radius
      );
      tmpVec.applyEuler(galacticRot);
    } else {
      const u = rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      tmpVec.set(s * Math.cos(theta) * radius, u * radius, s * Math.sin(theta) * radius);
    }

    positions[i * 3] = tmpVec.x;
    positions[i * 3 + 1] = tmpVec.y;
    positions[i * 3 + 2] = tmpVec.z;

    const col = pickSpectralColor();
    // Power-law apparent magnitude brightness: many subtle faint stars, rare dazzling 1st-mag jewels
    const mag = Math.pow(rand(), 5.2);
    const lum = 0.34 + mag * 1.15;
    colors[i * 3] = col.r * lum;
    colors[i * 3 + 1] = col.g * lum;
    colors[i * 3 + 2] = col.b * lum;

    sizes[i] = 1.1 + mag * 5.8;
    phases[i] = rand() * Math.PI * 2;
  }

  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  starGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  starGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const starMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aPhase;

      uniform float uTime;
      uniform float uPixelRatio;

      varying vec3 vColor;
      varying float vTwinkle;

      void main() {
        vColor = aColor;
        // Subtle optical scintillation on bright stars
        vTwinkle = 0.88 + 0.12 * sin(uTime * 1.7 + aPhase);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(aSize * uPixelRatio * (900.0 / max(200.0, -mvPosition.z)), 1.0, 9.5);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vTwinkle;

      void main() {
        vec2 c = gl_PointCoord - vec2(0.5);
        float d = length(c) * 2.0;
        if (d > 1.0) discard;

        // Sharp Airy-disc bright center + delicate optical halo
        float core = exp(-d * d * 7.5);
        float halo = pow(1.0 - d, 3.0) * 0.45;
        float alpha = clamp(core + halo, 0.0, 1.0);

        gl_FragColor = vec4(vColor * vTwinkle * (0.9 + core * 0.65), alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });

  const starPoints = new THREE.Points(starGeo, starMat);
  starPoints.frustumCulled = false;
  group.add(starPoints);

  return {
    group,
    update(elapsedTime) {
      starMat.uniforms.uTime.value = elapsedTime;
    },
  };
}
