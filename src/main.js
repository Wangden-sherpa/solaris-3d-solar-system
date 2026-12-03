import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import { CELESTIAL_BODIES, CINEMATIC_TOUR_STOPS } from './data/solarSystemData.js';
import { dateToJulianDay, computeLunarPhase } from './astronomy/kepler.js';
import { buildStarfield } from './scene/Starfield.js';
import { buildSun } from './scene/SunBuilder.js';
import { buildPlanetSystem } from './scene/PlanetBuilder.js';
import { buildBeltsAndComet } from './scene/AsteroidBelt.js';
import { CameraRig } from './scene/CameraRig.js';

/* ============================================================================
 * SOLARIS — Photorealistic 3D Solar System Application
 * ============================================================================ */

const loadingScreen = document.getElementById('loading-screen');
const loadingBar = document.getElementById('loading-bar');
const loadingStatus = document.getElementById('loading-status');
const container = document.getElementById('canvas-container');
const labelsLayer = document.getElementById('labels-layer');

// Simulation & UI state
const state = {
  simTimeMs: Date.now(),
  isPlaying: true,
  direction: 1,
  speedDaysPerSec: 1.2, // Smooth visible orbital & axial motion right on launch
  realisticScale: false,
  showOrbits: true,
  showLabels: true,
  showMoons: true,
  showAsteroids: true,
  showComet: true,
  bloomEnabled: true,
  showGrid: false,
  selectedId: null,
  tourActive: false,
  tourIndex: 0,
  tourTimerSec: 0,
};

// ============================================================================
// 1. WebGL2 Renderer + Linear HDR Post-Processing Pipeline (ACES + Selective Bloom)
// ============================================================================
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x010308);

const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.08, 4500);
const cameraRig = new CameraRig(camera, renderer.domElement);

// HalfFloat HDR RenderTarget so UnrealBloomPass blooms only HDR solar/star/city emitters!
const hdrTarget = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
  type: THREE.HalfFloatType,
  samples: 4,
});
const composer = new EffectComposer(renderer, hdrTarget);
composer.addPass(new RenderPass(scene, camera));

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.62, // strength
  0.52, // radius
  0.88  // threshold — keeps planets crystal sharp while blooming Sun, corona & bright stars!
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

// Subtle deep-space ambient starlight fill (adjustable via slider)
const ambientLight = new THREE.AmbientLight(0x88a8d8, 0.18);
scene.add(ambientLight);

// Optional Ecliptic Reference Polar Grid
const eclipticGrid = new THREE.PolarGridHelper(185, 24, 12, 128, 0x2a4572, 0x162640);
eclipticGrid.material.transparent = true;
eclipticGrid.material.opacity = 0.28;
eclipticGrid.visible = false;
scene.add(eclipticGrid);

// ============================================================================
// 2. Async 2K Spacecraft Texture Loader with Graceful Fallback
// ============================================================================
const textureLoader = new THREE.TextureLoader();

function loadTextureSafe(url) {
  return new Promise((resolve) => {
    textureLoader.load(
      url,
      (tex) => resolve(tex),
      undefined,
      () => resolve(null)
    );
  });
}

async function loadAllAssets() {
  const manifest = {
    sun: './textures/2k_sun.jpg',
    mercury: './textures/2k_mercury.jpg',
    venusSurface: './textures/2k_venus_surface.jpg',
    venusAtmo: './textures/2k_venus_atmosphere.jpg',
    earthDay: './textures/2k_earth_daymap.jpg',
    earthNight: './textures/2k_earth_nightmap.jpg',
    earthClouds: './textures/2k_earth_clouds.jpg',
    earthSpec: './textures/2k_earth_specular_map.jpg',
    earthNormal: './textures/2k_earth_normal_map.jpg',
    moon: './textures/2k_moon.jpg',
    mars: './textures/2k_mars.jpg',
    jupiter: './textures/2k_jupiter.jpg',
    saturn: './textures/2k_saturn.jpg',
    saturnRing: './textures/2k_saturn_ring_alpha.png',
    uranus: './textures/2k_uranus.jpg',
    neptune: './textures/2k_neptune.jpg',
    milkyWay: './textures/2k_stars_milky_way.jpg',
  };

  const keys = Object.keys(manifest);
  const loaded = {};
  let completed = 0;

  await Promise.all(
    keys.map(async (k) => {
      loaded[k] = await loadTextureSafe(manifest[k]);
      completed++;
      const pct = Math.round((completed / keys.length) * 85) + 10;
      loadingBar.style.width = `${pct}%`;
      loadingStatus.textContent = `Loaded 2K spacecraft imagery (${completed}/${keys.length})…`;
    })
  );

  return loaded;
}

// ============================================================================
// 3. Scene Registry & Initialization
// ============================================================================
const bodyRegistry = new Map(); // id -> descriptor for camera, inspector, raycasting & labels
const planetSystems = [];
const clickableMeshes = [];
const labelElements = new Map();
let sunSystem = null;
let starfield = null;
let beltsAndComet = null;

function createBodyLabel(id, name, color, isMoon = false) {
  const el = document.createElement('button');
  el.className = `body-label${isMoon ? ' moon-label' : ''}`;
  el.innerHTML = `<span class="label-dot" style="background:${color};box-shadow:0 0 6px ${color}"></span><span>${name}</span>`;
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    stopTour();
    selectAndFocusBody(id);
  });
  labelsLayer.appendChild(el);
  labelElements.set(id, el);
}

async function init() {
  const tex = await loadAllAssets();
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const initialJd = dateToJulianDay(state.simTimeMs);

  loadingStatus.textContent = 'Assembling orbital mechanics, rings, moons & custom shaders…';
  loadingBar.style.width = '96%';

  // 1. Deep Space Milky Way + 24,000 Spectral Stars
  if (tex.milkyWay) tex.milkyWay.colorSpace = THREE.SRGBColorSpace;
  starfield = buildStarfield(tex.milkyWay);
  scene.add(starfield.group);

  // 2. Living Sun
  const sunData = CELESTIAL_BODIES.find((b) => b.id === 'sun');
  if (tex.sun) {
    tex.sun.colorSpace = THREE.SRGBColorSpace;
    tex.sun.anisotropy = maxAniso;
  }
  sunSystem = buildSun(sunData, tex.sun);
  scene.add(sunSystem.group);
  clickableMeshes.push(sunSystem.mesh);
  bodyRegistry.set('sun', {
    id: 'sun',
    data: sunData,
    isMoon: false,
    parentId: null,
    getWorldPosition: (v) => v.set(0, 0, 0),
    getRadius: () => sunSystem.getRadius(),
  });
  createBodyLabel('sun', 'Sun', sunData.color, false);

  // 3. Every Planet + All 16 Major Moons
  const texLookup = {
    mercury: { map: tex.mercury },
    venus: { map: tex.venusSurface, clouds: tex.venusAtmo },
    earth: {
      map: tex.earthDay,
      nightMap: tex.earthNight,
      clouds: tex.earthClouds,
      specularMap: tex.earthSpec,
      normalMap: tex.earthNormal,
      moonMaps: { moon: tex.moon },
    },
    mars: { map: tex.mars },
    jupiter: { map: tex.jupiter },
    saturn: { map: tex.saturn, ringMap: tex.saturnRing },
    uranus: { map: tex.uranus },
    neptune: { map: tex.neptune },
    pluto: {},
  };

  for (const bodyData of CELESTIAL_BODIES) {
    if (bodyData.id === 'sun') continue;
    const pSys = buildPlanetSystem(bodyData, texLookup[bodyData.id] || {}, initialJd, maxAniso);
    pSys.update(initialJd, 0, state.realisticScale);
    scene.add(pSys.group);
    scene.add(pSys.orbitLine);
    planetSystems.push(pSys);
    clickableMeshes.push(pSys.mesh);

    bodyRegistry.set(bodyData.id, {
      id: bodyData.id,
      data: bodyData,
      system: pSys,
      isMoon: false,
      parentId: null,
      getWorldPosition: (v) => pSys.group.getWorldPosition(v),
      getRadius: () => pSys.getRadius(),
    });
    createBodyLabel(bodyData.id, bodyData.name, bodyData.color, false);

    // Register every moon!
    for (const moon of pSys.moons) {
      clickableMeshes.push(moon.mesh);
      bodyRegistry.set(moon.id, {
        id: moon.id,
        data: moon.data,
        moonEntry: moon,
        parentSystem: pSys,
        isMoon: true,
        parentId: bodyData.id,
        getWorldPosition: (v) => moon.getWorldPosition(v),
        getRadius: () => moon.getRadius(),
      });
      createBodyLabel(moon.id, moon.data.name, moon.data.color, true);
    }
  }

  // 4. Main Asteroid Belt + Kuiper Belt + Halley's Comet
  beltsAndComet = buildBeltsAndComet();
  scene.add(beltsAndComet.beltsGroup);
  scene.add(beltsAndComet.cometGroup);

  // 5. Build UI Dock, Bind Events & Load Automated Sky Digest
  buildPlanetDock();
  bindControls();
  loadCelestialDigest();

  // Finish loading smoothly
  loadingBar.style.width = '100%';
  setTimeout(() => {
    loadingScreen.classList.add('fade-out');
  }, 260);

  animate();
}

// ============================================================================
// 4. UI Dock, Planet Inspector & Automated Sky Digest Feed
// ============================================================================
function buildPlanetDock() {
  const dock = document.getElementById('planet-dock');
  dock.innerHTML = '';

  const dockItems = [
    ...CELESTIAL_BODIES.map((b) => ({ id: b.id, name: b.name, color: b.color, isSaturn: b.id === 'saturn' })),
  ];
  // Insert Earth's Moon right next to Earth for instant 1-click access!
  const earthIdx = dockItems.findIndex((x) => x.id === 'earth');
  dockItems.splice(earthIdx + 1, 0, { id: 'moon', name: 'Moon', color: '#cfd2d6', isSaturn: false });

  for (const item of dockItems) {
    const btn = document.createElement('button');
    btn.className = 'planet-nav-btn';
    btn.dataset.bodyId = item.id;
    btn.innerHTML = `<span class="planet-swatch${item.isSaturn ? ' saturn-swatch' : ''}" style="background:${item.color};box-shadow:0 0 8px ${item.color}88"></span><span>${item.name}</span>`;
    btn.addEventListener('click', () => {
      stopTour();
      selectAndFocusBody(item.id);
    });
    dock.appendChild(btn);
  }
}

function updateDockActiveState(activeId) {
  document.querySelectorAll('.planet-nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.bodyId === activeId);
  });
}

function openInspector(id) {
  const entry = bodyRegistry.get(id);
  if (!entry) return;
  const d = entry.data;

  document.getElementById('inspector-type').textContent = d.type;
  document.getElementById('inspector-name').textContent = d.name;
  document.getElementById('inspector-tagline').textContent = d.tagline;
  document.getElementById('inspector-desc').textContent = d.description;

  const statsEl = document.getElementById('inspector-stats');
  statsEl.innerHTML = d.stats
    .map(
      (s) => `
      <div class="stat-card">
        <div class="stat-label">${s.label}</div>
        <div class="stat-value">${s.value}</div>
      </div>`
    )
    .join('');

  // Show clickable moon pills when viewing a planet with moons
  const moonsWrap = document.getElementById('inspector-moons-wrap');
  const moonsList = document.getElementById('inspector-moons-list');
  if (!entry.isMoon && d.moons && d.moons.length > 0) {
    moonsWrap.classList.remove('hidden');
    moonsList.innerHTML = '';
    for (const m of d.moons) {
      const chip = document.createElement('button');
      chip.className = 'moon-chip';
      chip.innerHTML = `<span class="dot" style="background:${m.color}"></span><span>${m.name}</span>`;
      chip.addEventListener('click', () => {
        stopTour();
        selectAndFocusBody(m.id);
      });
      moonsList.appendChild(chip);
    }
  } else {
    moonsWrap.classList.add('hidden');
  }

  // Show "Return to Planet" button when inspecting a moon
  const parentBtn = document.getElementById('btn-parent-body');
  if (entry.isMoon && entry.parentId) {
    const parentData = bodyRegistry.get(entry.parentId)?.data;
    parentBtn.textContent = `Return to ${parentData?.name || 'Planet'}`;
    parentBtn.classList.remove('hidden');
  } else {
    parentBtn.classList.add('hidden');
  }

  // Lunar phase row visible on Earth or Moon
  document.getElementById('tel-moon-phase-row').style.display =
    id === 'earth' || id === 'moon' ? 'flex' : 'none';

  document.getElementById('inspector-panel').classList.remove('hidden');
}

function selectAndFocusBody(id, flightOpts = {}) {
  const entry = bodyRegistry.get(id);
  if (!entry) return;
  state.selectedId = id;
  updateDockActiveState(id);
  openInspector(id);

  const defaultMult =
    id === 'saturn' ? 4.3 : id === 'sun' ? 3.5 : entry.isMoon ? 4.4 : 3.7;
  const defaultElev = id === 'saturn' ? 0.34 : 0.22;

  cameraRig.flyToBody(entry, {
    distanceMultiplier: flightOpts.distanceMultiplier ?? defaultMult,
    elevation: flightOpts.elevation ?? defaultElev,
    duration: flightOpts.duration ?? 1.55,
    lockedByTour: flightOpts.lockedByTour ?? false,
  });
}

async function loadCelestialDigest() {
  const digestEl = document.getElementById('digest-content');
  try {
    const res = await fetch(`./data/ephemeris-digest.json?t=${Date.now()}`);
    if (!res.ok) throw new Error('Digest not found');
    const data = await res.json();

    const genDate = new Date(data.generatedAtISO).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });

    const highlightsHtml = (data.highlights || [])
      .map(
        (h) => `
        <div class="digest-card">
          <h4>${h.title}</h4>
          <p>${h.detail}</p>
        </div>`
      )
      .join('');

    const planetsRows = (data.planets || [])
      .filter((p) => p.id !== 'earth')
      .map(
        (p) => `
        <div class="telemetry-row" style="cursor:pointer" data-jump-id="${p.id}">
          <span>${p.name} <small style="color:#697c9e">(${p.constellationRegion})</small></span>
          <strong>${p.earthDistanceAU} AU</strong>
        </div>`
      )
      .join('');

    digestEl.innerHTML = `
      <div class="digest-card">
        <h4>
          <span>Lunar Ephemeris</span>
          <span class="digest-pill">${data.lunar.phaseName}</span>
        </h4>
        <div class="telemetry-row"><span>Illumination</span><strong>${data.lunar.illuminationPct}%</strong></div>
        <div class="telemetry-row"><span>Lunar Age</span><strong>${data.lunar.ageDays} days</strong></div>
        <div class="digest-meta" style="margin-top:6px;">Synced: ${genDate} • JD ${data.julianDay}</div>
      </div>
      ${highlightsHtml}
      <div class="digest-card">
        <h4>Live Geocentric Distances</h4>
        ${planetsRows}
      </div>
    `;

    digestEl.querySelectorAll('[data-jump-id]').forEach((row) => {
      row.addEventListener('click', () => {
        stopTour();
        selectAndFocusBody(row.dataset.jumpId);
      });
    });
  } catch {
    digestEl.innerHTML = `
      <div class="digest-card">
        <h4>Live J2000 Ephemeris Active</h4>
        <p>Run <code>node scripts/update-ephemeris.mjs</code> or enable your scheduled automation to populate automated daily astronomical sky digests here.</p>
      </div>`;
  }
}

// ============================================================================
// 5. Guided Cinematic Tour
// ============================================================================
function startTour() {
  state.tourActive = true;
  state.tourIndex = 0;
  state.tourTimerSec = 0;
  document.getElementById('btn-tour').classList.add('active');
  document.getElementById('tour-banner').classList.remove('hidden');
  applyTourStop(0);
}

function stopTour() {
  if (!state.tourActive) return;
  state.tourActive = false;
  document.getElementById('btn-tour').classList.remove('active');
  document.getElementById('tour-banner').classList.add('hidden');
}

function applyTourStop(idx) {
  const stop = CINEMATIC_TOUR_STOPS[idx];
  state.tourIndex = idx;
  state.tourTimerSec = 0;

  document.getElementById('tour-step-tag').textContent = `STOP ${idx + 1} / ${CINEMATIC_TOUR_STOPS.length}`;
  document.getElementById('tour-title').textContent = stop.title;
  document.getElementById('tour-caption').textContent = stop.caption;

  if (stop.targetId === 'overview') {
    state.selectedId = null;
    updateDockActiveState(null);
    document.getElementById('inspector-panel').classList.add('hidden');
    cameraRig.flyToOverview({ realisticScale: state.realisticScale, duration: 2.0, lockedByTour: true });
  } else {
    selectAndFocusBody(stop.targetId, {
      distanceMultiplier: stop.distanceMultiplier,
      elevation: stop.elevation,
      duration: 1.9,
      lockedByTour: true,
    });
  }
}

// ============================================================================
// 6. Controls, Speed Slider, Raycasting & Keyboard Shortcuts
// ============================================================================
function speedFromSlider(v) {
  // Exponential curve: 0 => Real-Time (1 sec/sec), positive => forward days/sec, negative => reverse
  if (Math.abs(v) < 0.15) return 1 / 86400; // Real-time 1x
  const sign = Math.sign(v);
  const mag = Math.abs(v);
  // Maps [0.15..6] smoothly from ~1 min/sec up to ~180 days/sec
  return sign * Math.pow(10, mag - 1.55) * 0.25;
}

function formatSpeed(daysPerSec) {
  const abs = Math.abs(daysPerSec);
  const sign = daysPerSec < 0 ? '-' : '';
  if (abs <= 1.5 / 86400) return 'Real-Time (1×)';
  const secPerSec = abs * 86400;
  if (secPerSec < 3600) return `${sign}${Math.round(secPerSec / 60)} min / sec`;
  if (abs < 1) return `${sign}${(abs * 24).toFixed(1)} hrs / sec`;
  if (abs < 30) return `${sign}${abs.toFixed(1)} days / sec`;
  return `${sign}${(abs / 30.44).toFixed(1)} mos / sec`;
}

function bindControls() {
  const speedSlider = document.getElementById('time-speed-slider');
  const speedLabel = document.getElementById('time-speed-label');

  const syncSpeed = () => {
    const val = parseFloat(speedSlider.value);
    state.speedDaysPerSec = speedFromSlider(val);
    speedLabel.textContent = state.isPlaying ? formatSpeed(state.speedDaysPerSec) : 'Paused';
  };
  speedSlider.addEventListener('input', syncSpeed);
  syncSpeed();

  const playPauseBtn = document.getElementById('btn-play-pause');
  const playPauseIcon = document.getElementById('play-pause-icon');
  const togglePlay = () => {
    state.isPlaying = !state.isPlaying;
    playPauseIcon.innerHTML = state.isPlaying ? '&#10074;&#10074;' : '&#9654;';
    playPauseBtn.classList.toggle('active', state.isPlaying);
    speedLabel.textContent = state.isPlaying ? formatSpeed(state.speedDaysPerSec) : 'Paused';
  };
  playPauseBtn.addEventListener('click', togglePlay);

  document.getElementById('btn-rev').addEventListener('click', () => {
    const cur = parseFloat(speedSlider.value);
    speedSlider.value = String(Math.max(-6, cur > 0 ? -Math.max(1.5, cur) : cur - 0.8));
    if (!state.isPlaying) togglePlay();
    syncSpeed();
  });

  document.getElementById('btn-fwd').addEventListener('click', () => {
    const cur = parseFloat(speedSlider.value);
    speedSlider.value = String(Math.min(6, cur < 0 ? Math.max(1.5, -cur) : cur + 0.8));
    if (!state.isPlaying) togglePlay();
    syncSpeed();
  });

  document.getElementById('btn-now').addEventListener('click', () => {
    state.simTimeMs = Date.now();
    speedSlider.value = '0';
    state.isPlaying = true;
    playPauseIcon.innerHTML = '&#10074;&#10074;';
    playPauseBtn.classList.add('active');
    syncSpeed();
  });

  // Top bar actions
  document.getElementById('btn-overview').addEventListener('click', () => {
    stopTour();
    state.selectedId = null;
    updateDockActiveState(null);
    document.getElementById('inspector-panel').classList.add('hidden');
    cameraRig.flyToOverview({ realisticScale: state.realisticScale });
  });

  document.getElementById('btn-tour').addEventListener('click', () => {
    if (state.tourActive) stopTour();
    else startTour();
  });
  document.getElementById('btn-tour-prev').addEventListener('click', () => {
    applyTourStop((state.tourIndex - 1 + CINEMATIC_TOUR_STOPS.length) % CINEMATIC_TOUR_STOPS.length);
  });
  document.getElementById('btn-tour-next').addEventListener('click', () => {
    applyTourStop((state.tourIndex + 1) % CINEMATIC_TOUR_STOPS.length);
  });
  document.getElementById('btn-tour-stop').addEventListener('click', stopTour);

  document.getElementById('btn-scale-mode').addEventListener('click', () => {
    state.realisticScale = !state.realisticScale;
    document.getElementById('scale-mode-label').textContent = state.realisticScale
      ? 'Scale: Realistic'
      : 'Scale: Cinematic';
    document.getElementById('btn-scale-mode').classList.toggle('active', state.realisticScale);
    const jd = dateToJulianDay(state.simTimeMs);
    sunSystem.setScaleMode(state.realisticScale);
    for (const p of planetSystems) p.setScaleMode(state.realisticScale, jd);
    beltsAndComet.setScaleMode(state.realisticScale);
    if (state.selectedId) {
      selectAndFocusBody(state.selectedId);
    } else {
      cameraRig.flyToOverview({ realisticScale: state.realisticScale });
    }
  });

  // Settings & Digest drawers
  const settingsPop = document.getElementById('settings-popover');
  const digestPanel = document.getElementById('digest-panel');

  document.getElementById('btn-settings').addEventListener('click', () => {
    digestPanel.classList.add('hidden');
    settingsPop.classList.toggle('hidden');
  });
  document.getElementById('close-settings').addEventListener('click', () => settingsPop.classList.add('hidden'));

  document.getElementById('btn-live-digest').addEventListener('click', () => {
    settingsPop.classList.add('hidden');
    digestPanel.classList.toggle('hidden');
  });
  document.getElementById('close-digest').addEventListener('click', () => digestPanel.classList.add('hidden'));

  document.getElementById('close-inspector').addEventListener('click', () => {
    document.getElementById('inspector-panel').classList.add('hidden');
  });
  document.getElementById('btn-surface-close').addEventListener('click', () => {
    if (state.selectedId) {
      const entry = bodyRegistry.get(state.selectedId);
      if (entry) cameraRig.flyToCloseOrbit(entry);
    }
  });
  document.getElementById('btn-parent-body').addEventListener('click', () => {
    const entry = bodyRegistry.get(state.selectedId);
    if (entry?.parentId) selectAndFocusBody(entry.parentId);
  });

  // Visual toggles
  document.getElementById('toggle-orbits').addEventListener('change', (e) => {
    state.showOrbits = e.target.checked;
    for (const p of planetSystems) p.setOrbitVisible(state.showOrbits);
    beltsAndComet.setOrbitVisible(state.showOrbits);
  });
  document.getElementById('toggle-labels').addEventListener('change', (e) => {
    state.showLabels = e.target.checked;
    labelsLayer.style.display = state.showLabels ? 'block' : 'none';
  });
  document.getElementById('toggle-moons').addEventListener('change', (e) => {
    state.showMoons = e.target.checked;
    for (const p of planetSystems) p.setMoonsVisible(state.showMoons);
  });
  document.getElementById('toggle-asteroids').addEventListener('change', (e) => {
    state.showAsteroids = e.target.checked;
    beltsAndComet.beltsGroup.visible = state.showAsteroids;
  });
  document.getElementById('toggle-comet').addEventListener('change', (e) => {
    state.showComet = e.target.checked;
    beltsAndComet.cometGroup.visible = state.showComet;
  });
  document.getElementById('toggle-bloom').addEventListener('change', (e) => {
    state.bloomEnabled = e.target.checked;
    bloomPass.enabled = state.bloomEnabled;
  });
  document.getElementById('toggle-grid').addEventListener('change', (e) => {
    state.showGrid = e.target.checked;
    eclipticGrid.visible = state.showGrid;
  });

  document.getElementById('slider-bloom').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    bloomPass.strength = v;
    document.getElementById('bloom-val').textContent = v.toFixed(2);
  });

  document.getElementById('slider-ambient').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    ambientLight.intensity = v;
    for (const p of planetSystems) p.setAmbient(v);
    document.getElementById('ambient-val').textContent = v.toFixed(2);
  });

  // Cinema mode (hide/show HUD)
  const toggleHud = () => {
    const hidden = document.body.classList.toggle('hud-hidden');
    document.getElementById('btn-restore-hud').classList.toggle('hidden', !hidden);
    labelsLayer.style.opacity = hidden ? '0' : '1';
  };
  document.getElementById('btn-hide-hud').addEventListener('click', toggleHud);
  document.getElementById('btn-restore-hud').addEventListener('click', toggleHud);

  // 3D Raycasting click-to-focus on planets & moons
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let pointerDownPos = { x: 0, y: 0 };

  renderer.domElement.addEventListener('pointerdown', (e) => {
    pointerDownPos = { x: e.clientX, y: e.clientY };
  });

  renderer.domElement.addEventListener('pointerup', (e) => {
    const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    if (dist > 6) return; // Ignore orbit drags

    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    const hits = raycaster.intersectObjects(clickableMeshes, false);
    if (hits.length > 0) {
      const hitId = hits[0].object.userData.bodyId;
      if (hitId) {
        stopTour();
        selectAndFocusBody(hitId);
      }
    }
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.code === 'Space') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'h' || e.key === 'H') {
      toggleHud();
    } else if (e.key === '0') {
      stopTour();
      state.selectedId = null;
      updateDockActiveState(null);
      document.getElementById('inspector-panel').classList.add('hidden');
      cameraRig.flyToOverview({ realisticScale: state.realisticScale });
    } else if (e.key === 'Escape') {
      stopTour();
      document.getElementById('inspector-panel').classList.add('hidden');
      settingsPop.classList.add('hidden');
      digestPanel.classList.add('hidden');
    } else if (e.key >= '1' && e.key <= '9') {
      const idx = parseInt(e.key, 10);
      const target = CELESTIAL_BODIES[idx];
      if (target) {
        stopTour();
        selectAndFocusBody(target.id);
      }
    }
  });

  // Responsive resize
  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
    bloomPass.setSize(w, h);
  });
}

// ============================================================================
// 7. Projected 3D Labels & Live Telemetry Updater
// ============================================================================
const projVec = new THREE.Vector3();
const worldVec = new THREE.Vector3();

function updateLabels() {
  if (!state.showLabels || document.body.classList.contains('hud-hidden')) return;

  const w = window.innerWidth;
  const h = window.innerHeight;
  const camPos = camera.position;

  for (const [id, entry] of bodyRegistry.entries()) {
    const el = labelElements.get(id);
    if (!el) continue;

    // Show moon labels cleanly only when moons are enabled AND camera is near their host planet (or selected)
    if (entry.isMoon) {
      if (!state.showMoons) {
        el.style.display = 'none';
        continue;
      }
      const parentEntry = bodyRegistry.get(entry.parentId);
      parentEntry.getWorldPosition(worldVec);
      const distToParent = camPos.distanceTo(worldVec);
      const moonVisibleThreshold = entry.id === 'moon' ? 42 : 34;
      if (distToParent > moonVisibleThreshold && state.selectedId !== entry.id && state.selectedId !== entry.parentId) {
        el.style.display = 'none';
        continue;
      }
    }

    entry.getWorldPosition(worldVec);
    const radius = entry.getRadius();
    projVec.copy(worldVec);
    projVec.y += radius * 1.28 + 0.15;
    projVec.project(camera);

    // Hide if behind camera or out of viewport
    if (projVec.z > 1 || projVec.z < -1 || projVec.x < -1.08 || projVec.x > 1.08 || projVec.y < -1.08 || projVec.y > 1.08) {
      el.style.display = 'none';
      continue;
    }

    const sx = (projVec.x * 0.5 + 0.5) * w;
    const sy = (-projVec.y * 0.5 + 0.5) * h;

    el.style.display = 'flex';
    el.style.left = `${sx.toFixed(1)}px`;
    el.style.top = `${sy.toFixed(1)}px`;
  }
}

const dateFormatter = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  timeZoneName: 'short',
});

let lastHudTick = 0;

function updateLiveTelemetry(nowMs, jd) {
  if (nowMs - lastHudTick < 120) return;
  lastHudTick = nowMs;

  document.getElementById('sim-date-display').textContent = `${dateFormatter.format(new Date(state.simTimeMs))}  •  JD ${jd.toFixed(2)}`;

  if (!state.selectedId) return;
  const entry = bodyRegistry.get(state.selectedId);
  if (!entry) return;

  const distEl = document.getElementById('tel-distance');
  const lonEl = document.getElementById('tel-lon');
  const velEl = document.getElementById('tel-vel');

  if (entry.id === 'sun') {
    distEl.textContent = '0.000 AU (Origin)';
    lonEl.textContent = 'Barycenter';
    velEl.textContent = '220 km/s (Galactic)';
  } else if (entry.isMoon) {
    const parentSys = entry.parentSystem;
    const ps = parentSys.getState();
    distEl.textContent = `${ps.rAU.toFixed(4)} AU (via ${parentSys.data.name})`;
    lonEl.textContent = `${ps.lonDeg.toFixed(2)}°`;
    velEl.textContent = `${ps.velocityKms.toFixed(2)} km/s`;
  } else {
    const s = entry.system.getState();
    distEl.textContent = `${s.rAU.toFixed(4)} AU (${(s.rAU * 149.598).toFixed(1)}M km)`;
    lonEl.textContent = `${s.lonDeg.toFixed(2)}°`;
    velEl.textContent = `${s.velocityKms.toFixed(2)} km/s`;
  }

  if (entry.id === 'earth' || entry.id === 'moon') {
    const lunar = computeLunarPhase(jd);
    document.getElementById('tel-moon-phase').textContent = `${lunar.name} (${lunar.illuminationPct.toFixed(0)}%)`;
  }
}

// ============================================================================
// 8. Main 60 FPS Render Loop
// ============================================================================
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);

  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  const simDeltaDays = state.isPlaying ? state.speedDaysPerSec * dt : 0;
  state.simTimeMs += simDeltaDays * 86400000;
  const jd = dateToJulianDay(state.simTimeMs);

  // Advance Tour auto-timer
  if (state.tourActive) {
    state.tourTimerSec += dt;
    const stop = CINEMATIC_TOUR_STOPS[state.tourIndex];
    if (state.tourTimerSec >= stop.durationSec) {
      applyTourStop((state.tourIndex + 1) % CINEMATIC_TOUR_STOPS.length);
    }
  }

  // Update celestial mechanics & custom shaders
  starfield.update(elapsed);
  sunSystem.update(elapsed, simDeltaDays);
  for (const p of planetSystems) {
    p.update(jd, simDeltaDays, state.realisticScale);
  }
  beltsAndComet.update(elapsed, jd, simDeltaDays);

  cameraRig.update();
  updateLabels();
  updateLiveTelemetry(performance.now(), jd);

  composer.render();
}

init();
