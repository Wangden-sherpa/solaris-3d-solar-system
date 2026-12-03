import * as THREE from 'three';

/**
 * Deterministic high-resolution procedural PBR texture synthesizer for
 * planetary moons (Io, Europa, Ganymede, Callisto, Titan, Enceladus, Iapetus,
 * Triton, Pluto, Charon, Phobos/Deimos) and fallback planetary maps.
 * Produces rich equirectangular CanvasTextures + matched bump/relief maps.
 */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Seamless 3D value noise evaluated on unit sphere -> ZERO polar pinching or UV seam!
function hash3(ix, iy, iz, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647) + Math.imul(seed, 1597334677);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise3(x, y, z, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const c000 = hash3(ix, iy, iz, seed);
  const c100 = hash3(ix + 1, iy, iz, seed);
  const c010 = hash3(ix, iy + 1, iz, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, seed);
  const c001 = hash3(ix, iy, iz + 1, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;

  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

function fbm3(x, y, z, seed, octaves = 5) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * freq, y * freq, z * freq, seed + i * 31);
    freq *= 2.08;
    amp *= 0.5;
  }
  return sum;
}

function clamp(v, lo = 0, hi = 1) {
  return v < lo ? lo : v > hi ? hi : v;
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function mixRGB(c1, c2, t) {
  const k = clamp(t);
  return [
    c1[0] + (c2[0] - c1[0]) * k,
    c1[1] + (c2[1] - c1[1]) * k,
    c1[2] + (c2[2] - c1[2]) * k,
  ];
}

const textureCache = new Map();

/**
 * Generates paired { map, bumpMap } seamless spherical textures for a named astronomical style.
 */
export function getProceduralBodyTextures(style, width = 512, height = 256) {
  const key = `${style}_${width}x${height}`;
  if (textureCache.has(key)) return textureCache.get(key);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const data = img.data;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = width;
  bumpCanvas.height = height;
  const bCtx = bumpCanvas.getContext('2d');
  const bImg = bCtx.createImageData(width, height);
  const bData = bImg.data;

  // Deterministic seed per style
  let seed = 101;
  for (let i = 0; i < style.length; i++) seed = (seed * 33 + style.charCodeAt(i)) >>> 0;
  const rng = mulberry32(seed);

  // Pre-generate spherical impact craters (for rocky/icy worlds)
  const craterCount = ['moon', 'callisto', 'rocky', 'charon', 'ganymede'].includes(style)
    ? 48
    : ['pluto', 'triton', 'enceladus', 'iapetus'].includes(style)
      ? 24
      : style === 'io'
        ? 22
        : 0;

  const craters = [];
  for (let c = 0; c < craterCount; c++) {
    const theta = rng() * Math.PI * 2;
    const u = rng() * 2 - 1;
    const s = Math.sqrt(1 - u * u);
    craters.push({
      x: s * Math.cos(theta),
      y: u,
      z: s * Math.sin(theta),
      r: 0.055 + Math.pow(rng(), 2.2) * 0.24,
      bright: rng() > 0.62,
    });
  }

  for (let py = 0; py < height; py++) {
    const v = (py + 0.5) / height;
    const phi = v * Math.PI; // 0 (north pole) .. PI (south pole)
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    for (let px = 0; px < width; px++) {
      const u = (px + 0.5) / width;
      const theta = u * Math.PI * 2;
      const sx = sinPhi * Math.cos(theta);
      const sy = cosPhi;
      const sz = sinPhi * Math.sin(theta);

      const n1 = fbm3(sx * 3.2, sy * 3.2, sz * 3.2, seed, 5);
      const n2 = fbm3(sx * 7.8 + n1 * 1.4, sy * 7.8, sz * 7.8 - n1 * 1.2, seed + 17, 4);
      const ridged = 1.0 - Math.abs(fbm3(sx * 5.2, sy * 5.2, sz * 5.2, seed + 53, 4) * 2.0 - 1.0);

      // Crater height & rim contribution
      let craterH = 0;
      let craterTint = 0;
      for (let c = 0; c < craters.length; c++) {
        const cr = craters[c];
        const dx = sx - cr.x;
        const dy = sy - cr.y;
        const dz = sz - cr.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        const rr = cr.r * cr.r;
        if (d2 < rr * 2.25) {
          const d = Math.sqrt(d2) / cr.r;
          if (d < 1.0) {
            craterH -= (1.0 - d * d) * 0.45;
          } else {
            const rim = Math.exp(-Math.pow((d - 1.05) * 4.5, 2));
            craterH += rim * 0.26;
            if (cr.bright) craterTint += rim * 0.42;
          }
        }
      }

      let rgb = [180, 180, 180];
      let hVal = clamp(0.5 + (n1 - 0.5) * 0.6 + (n2 - 0.5) * 0.35 + craterH * 0.55);

      if (style === 'io') {
        // Volcanic sulfur yellow, bright cream frost, orange-red pyroclastic rings & dark calderas
        rgb = mixRGB([212, 168, 52], [248, 232, 128], smoothstep(0.32, 0.72, n1));
        rgb = mixRGB(rgb, [196, 86, 28], smoothstep(0.55, 0.85, n2));
        if (craterH < -0.18) rgb = mixRGB(rgb, [38, 24, 18], clamp((-craterH - 0.18) * 3.8));
      } else if (style === 'europa') {
        // Smooth snowy water ice crisscrossed by sharp rust-brown tectonic lineae
        const crack1 = Math.pow(clamp(ridged), 7.5);
        const crack2 = Math.pow(clamp(1.0 - Math.abs(fbm3(sx * 9.5, sy * 9.5, sz * 9.5, seed + 89, 3) * 2 - 1)), 9.0);
        const lineae = clamp(crack1 * 0.9 + crack2 * 0.7);
        rgb = mixRGB([224, 218, 206], [244, 243, 240], n1);
        rgb = mixRGB(rgb, [138, 86, 62], lineae * 0.85);
        hVal = clamp(0.55 + lineae * 0.25 + (n2 - 0.5) * 0.15);
      } else if (style === 'ganymede') {
        // Ancient dark Galileo Regio + bright grooved icy swaths
        const grooved = smoothstep(0.45, 0.62, n1);
        rgb = mixRGB([92, 82, 74], [198, 192, 182], grooved);
        rgb = mixRGB(rgb, [238, 236, 230], clamp(craterTint + ridged * grooved * 0.35));
      } else if (style === 'callisto') {
        // Dark carbonaceous ice speckled with glittering bright impact craters
        rgb = mixRGB([68, 61, 56], [118, 108, 99], n1);
        rgb = mixRGB(rgb, [225, 224, 220], clamp(craterTint * 1.45));
      } else if (style === 'enceladus') {
        // Mirror-bright snow globe + pale blue south-polar tiger stripes
        rgb = mixRGB([228, 236, 245], [250, 252, 255], n1);
        const southPolar = smoothstep(-0.55, -0.88, sy);
        const stripes = Math.pow(clamp(ridged), 6.0) * southPolar;
        rgb = mixRGB(rgb, [118, 188, 232], stripes * 0.85);
        hVal = clamp(0.5 + (n2 - 0.5) * 0.2 + stripes * 0.35 + craterH * 0.3);
      } else if (style === 'titan') {
        // Smooth golden-orange atmospheric hydrocarbon haze bands + darker north polar hood
        const band = 0.5 + 0.5 * Math.sin(sy * 9.0 + n1 * 2.2);
        rgb = mixRGB([206, 138, 52], [238, 184, 96], band * 0.65 + n2 * 0.35);
        const northHood = smoothstep(0.62, 0.94, sy);
        rgb = mixRGB(rgb, [132, 84, 34], northHood * 0.65);
        hVal = 0.5;
      } else if (style === 'iapetus') {
        // Iconic yin-yang two-tone surface: coal-black Cassini Regio vs snowy ice hemisphere
        const split = smoothstep(-0.22, 0.25, sx + (n1 - 0.5) * 0.35);
        rgb = mixRGB([42, 34, 29], [225, 220, 212], split);
        rgb = mixRGB(rgb, [242, 240, 236], craterTint * 0.6);
      } else if (style === 'triton') {
        // Pinkish-cream nitrogen frost southern cap + dimpled cantaloupe terrain
        const cap = smoothstep(0.15, -0.35, sy + (n1 - 0.5) * 0.25);
        const cantaloupe = mixRGB([165, 146, 136], [202, 182, 174], ridged);
        const frost = mixRGB([224, 194, 186], [244, 228, 224], n2);
        rgb = mixRGB(cantaloupe, frost, cap);
      } else if (style === 'pluto') {
        // Reddish-brown Cthulhu tholins + iconic bright heart-shaped Tombaugh Regio (Sputnik Planitia)!
        rgb = mixRGB([194, 164, 142], [232, 212, 194], n1);
        // Dark reddish equatorial Cthulhu Macula band
        const eqDark = smoothstep(0.42, 0.0, Math.abs(sy + 0.12)) * smoothstep(-0.1, 0.4, -sx);
        rgb = mixRGB(rgb, [112, 54, 42], eqDark * 0.82);
        // Iconic heart-shaped Tombaugh Regio near +X hemisphere
        const hx = (Math.atan2(sz, sx) - 0.3) * 2.4;
        const hy = (sy - 0.08) * 2.7;
        const heart = Math.pow(hx * hx + hy * hy - 0.45, 3) - hx * hx * hy * hy * hy * 1.4;
        if (sx > 0.2 && heart < 0.08) {
          const smoothHeart = smoothstep(0.08, -0.04, heart);
          rgb = mixRGB(rgb, [246, 238, 228], smoothHeart * 0.94);
          hVal = mix(hVal, 0.5, smoothHeart * 0.8);
        }
      } else if (style === 'charon') {
        // Grey icy crust + famous reddish-brown Mordor Macula north polar cap
        rgb = mixRGB([128, 124, 122], [176, 172, 168], n1);
        const mordor = smoothstep(0.64, 0.88, sy + (n2 - 0.5) * 0.16);
        rgb = mixRGB(rgb, [126, 68, 56], mordor * 0.88);
        rgb = mixRGB(rgb, [215, 212, 208], craterTint * 0.6);
      } else if (style === 'rocky') {
        rgb = mixRGB([86, 78, 70], [148, 136, 124], n1);
        rgb = mixRGB(rgb, [175, 165, 152], craterTint * 0.5);
      } else {
        // Crisp lunar maria + cratered highlands fallback
        const maria = smoothstep(0.32, 0.54, n1);
        rgb = mixRGB([108, 108, 112], [198, 198, 200], maria);
        rgb = mixRGB(rgb, [235, 235, 238], craterTint * 0.7);
      }

      const idx = (py * width + px) * 4;
      data[idx] = clamp(rgb[0], 0, 255);
      data[idx + 1] = clamp(rgb[1], 0, 255);
      data[idx + 2] = clamp(rgb[2], 0, 255);
      data[idx + 3] = 255;

      const bByte = Math.round(clamp(hVal) * 255);
      bData[idx] = bByte;
      bData[idx + 1] = bByte;
      bData[idx + 2] = bByte;
      bData[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  bumpMap.needsUpdate = true;

  const out = { map, bumpMap };
  textureCache.set(key, out);
  return out;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Generates a crisp radial starburst glow texture for the Sun's far-distance solar radiance.
 */
export function createSunGlowSpriteTexture(size = 512) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  // Soft golden exponential radial glow
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, cx);
  grad.addColorStop(0.0, 'rgba(255, 252, 235, 1.0)');
  grad.addColorStop(0.14, 'rgba(255, 224, 150, 0.82)');
  grad.addColorStop(0.32, 'rgba(255, 158, 56, 0.34)');
  grad.addColorStop(0.58, 'rgba(255, 92, 20, 0.09)');
  grad.addColorStop(1.0, 'rgba(255, 60, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle anamorphic optical diffraction rays (4 soft spikes)
  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 4);
    const rayGrad = ctx.createLinearGradient(-cx, 0, cx, 0);
    rayGrad.addColorStop(0, 'rgba(255, 190, 110, 0)');
    rayGrad.addColorStop(0.45, 'rgba(255, 232, 180, 0.16)');
    rayGrad.addColorStop(0.5, 'rgba(255, 250, 230, 0.32)');
    rayGrad.addColorStop(0.55, 'rgba(255, 232, 180, 0.16)');
    rayGrad.addColorStop(1, 'rgba(255, 190, 110, 0)');
    ctx.fillStyle = rayGrad;
    ctx.fillRect(-cx, -2.2, size, 4.4);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
