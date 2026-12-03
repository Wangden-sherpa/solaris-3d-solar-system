import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..', 'public', 'textures');
fs.mkdirSync(OUT_DIR, { recursive: true });

// Real 2K equirectangular planetary & Milky Way maps (CC BY 4.0 Solar System Scope / NASA imagery)
const TEXTURES = [
  { file: '2k_sun.jpg', urls: ['https://www.solarsystemscope.com/textures/download/2k_sun.jpg'] },
  { file: '2k_mercury.jpg', urls: ['https://www.solarsystemscope.com/textures/download/2k_mercury.jpg'] },
  { file: '2k_venus_surface.jpg', urls: ['https://www.solarsystemscope.com/textures/download/2k_venus_surface.jpg'] },
  { file: '2k_venus_atmosphere.jpg', urls: ['https://www.solarsystemscope.com/textures/download/2k_venus_atmosphere.jpg'] },
  {
    file: '2k_earth_daymap.jpg',
    urls: [
      'https://www.solarsystemscope.com/textures/download/2k_earth_daymap.jpg',
      'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/planets/earth_atmos_2048.jpg',
    ],
  },
  { file: '2k_earth_nightmap.jpg', urls: ['https://www.solarsystemscope.com/textures/download/2k_earth_nightmap.jpg'] },
  {
    file: '2k_earth_clouds.jpg',
    urls: [
      'https://www.solarsystemscope.com/textures/download/2k_earth_clouds.jpg',
      'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/planets/earth_clouds_1024.png',
    ],
  },
  {
    file: '2k_earth_specular_map.jpg',
    urls: [
      'https://www.solarsystemscope.com/textures/download/2k_earth_specular_map.tif', // skip tif; try jpg below
      'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/planets/earth_specular_2048.jpg',
    ],
  },
  {
    file: '2k_earth_normal_map.jpg',
    urls: [
      'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/planets/earth_normal_2048.jpg',
    ],
  },
  {
    file: '2k_moon.jpg',
    urls: [
      'https://www.solarsystemscope.com/textures/download/2k_moon.jpg',
      'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/planets/moon_1024.jpg',
    ],
  },
  { file: '2k_mars.jpg', urls: ['https://www.solarsystemscope.com/textures/download/2k_mars.jpg'] },
  { file: '2k_jupiter.jpg', urls: ['https://www.solarsystemscope.com/textures/download/2k_jupiter.jpg'] },
  { file: '2k_saturn.jpg', urls: ['https://www.solarsystemscope.com/textures/download/2k_saturn.jpg'] },
  { file: '2k_saturn_ring_alpha.png', urls: ['https://www.solarsystemscope.com/textures/download/2k_saturn_ring_alpha.png'] },
  { file: '2k_uranus.jpg', urls: ['https://www.solarsystemscope.com/textures/download/2k_uranus.jpg'] },
  { file: '2k_neptune.jpg', urls: ['https://www.solarsystemscope.com/textures/download/2k_neptune.jpg'] },
  { file: '2k_stars_milky_way.jpg', urls: ['https://www.solarsystemscope.com/textures/download/2k_stars_milky_way.jpg'] },
];

function isValidImageBuffer(buf, filename) {
  if (!buf || buf.length < 4096) return false;
  const isJpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (filename.endsWith('.png')) return isPng || isJpg;
  return isJpg || isPng;
}

async function downloadOne(item) {
  const dest = path.join(OUT_DIR, item.file);
  if (fs.existsSync(dest)) {
    const existing = fs.readFileSync(dest);
    if (isValidImageBuffer(existing, item.file)) {
      console.log(`  [cached] ${item.file} (${Math.round(existing.length / 1024)} KB)`);
      return true;
    }
  }

  for (const url of item.urls) {
    if (url.endsWith('.tif')) continue;
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'SOLARIS-Observatory/1.0' },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) continue;
      const arr = await res.arrayBuffer();
      const buf = Buffer.from(arr);
      if (!isValidImageBuffer(buf, item.file)) {
        console.warn(`  [invalid] ${item.file} from ${url} (not JPEG/PNG)`);
        continue;
      }
      fs.writeFileSync(dest, buf);
      console.log(`  [ok]     ${item.file} (${Math.round(buf.length / 1024)} KB)`);
      return true;
    } catch (err) {
      console.warn(`  [retry]  ${item.file} from ${url}: ${err.message}`);
    }
  }
  console.warn(`  [skip]   ${item.file} (will use high-res procedural PBR texture fallback)`);
  return false;
}

async function main() {
  console.log('Fetching real 2K planetary & Milky Way textures into public/textures/...');
  let okCount = 0;
  const results = await Promise.all(TEXTURES.map((t) => downloadOne(t)));
  okCount = results.filter(Boolean).length;
  console.log(`\nDone: ${okCount}/${TEXTURES.length} real spacecraft textures ready.`);
}

main();
