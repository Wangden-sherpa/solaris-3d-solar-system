import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CELESTIAL_BODIES } from '../src/data/solarSystemData.js';
import { dateToJulianDay, computeHeliocentricState, computeLunarPhase, normDeg } from '../src/astronomy/kepler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.resolve(__dirname, '..', 'public', 'data', 'ephemeris-digest.json');
fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });

const AU_KM = 149597870.7;

const ZODIAC = [
  'Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo',
  'Libra', 'Scorpius', 'Sagittarius', 'Capricornus', 'Aquarius', 'Pisces',
];

function zodiacSign(lonDeg) {
  const idx = Math.floor(normDeg(lonDeg) / 30) % 12;
  return ZODIAC[idx];
}

function angularSeparationDeg(lonA, lonB) {
  let d = Math.abs(normDeg(lonA) - normDeg(lonB));
  if (d > 180) d = 360 - d;
  return d;
}

function generateDigest(now = new Date()) {
  const jd = dateToJulianDay(now);
  const lunar = computeLunarPhase(jd);

  const planets = CELESTIAL_BODIES.filter((b) => b.kepler);
  const states = {};
  for (const p of planets) {
    states[p.id] = computeHeliocentricState(p.kepler, jd);
  }

  const earth = states.earth;

  // Geocentric elongations & Earth-planet distances
  const planetSummaries = planets.map((p) => {
    const s = states[p.id];
    const dx = s.x - earth.x;
    const dy = s.y - earth.y;
    const dz = s.z - earth.z;
    const earthDistAU = Math.sqrt(dx * dx + dy * dy + dz * dz);

    // Geocentric ecliptic longitude (note z = -yEcl)
    const geoLon = p.id === 'earth' ? null : normDeg(Math.atan2(-dz, dx) * (180 / Math.PI));
    const sunGeoLon = normDeg(Math.atan2(earth.z, -earth.x) * (180 / Math.PI));
    const elongation = geoLon === null ? 0 : angularSeparationDeg(geoLon, sunGeoLon);

    let visibility = 'Host Planet';
    if (p.id !== 'earth') {
      if (elongation < 15) visibility = 'Near Solar Conjunction (Hidden in Glare)';
      else if (elongation > 155) visibility = 'Near Opposition (Bright All Night)';
      else {
        const diff = normDeg(geoLon - sunGeoLon);
        visibility = diff < 180 ? `Evening Sky (${Math.round(elongation)}° E)` : `Morning Sky (${Math.round(elongation)}° W)`;
      }
    }

    return {
      id: p.id,
      name: p.name,
      sunDistanceAU: Number(s.rAU.toFixed(4)),
      earthDistanceAU: Number(earthDistAU.toFixed(4)),
      earthDistanceMkm: Number(((earthDistAU * AU_KM) / 1e6).toFixed(2)),
      orbitalVelocityKms: Number(s.velocityKms.toFixed(2)),
      heliocentricLonDeg: Number(s.lonDeg.toFixed(2)),
      constellationRegion: zodiacSign(geoLon ?? s.lonDeg),
      elongationDeg: Number(elongation.toFixed(1)),
      visibility,
    };
  });

  // Detect tight heliocentric or geocentric planetary pairings (conjunctions / alignments)
  const highlights = [];
  const majorIds = ['mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];
  for (let i = 0; i < majorIds.length; i++) {
    for (let j = i + 1; j < majorIds.length; j++) {
      const a = planetSummaries.find((x) => x.id === majorIds[i]);
      const b = planetSummaries.find((x) => x.id === majorIds[j]);
      const sep = angularSeparationDeg(a.heliocentricLonDeg, b.heliocentricLonDeg);
      if (sep < 16) {
        highlights.push({
          title: `${a.name} – ${b.name} Heliocentric Alignment`,
          detail: `Separated by just ${sep.toFixed(1)}° in heliocentric longitude (${a.constellationRegion} / ${b.constellationRegion}).`,
        });
      }
    }
  }

  // Find brightest/best-positioned outer planet
  const outer = planetSummaries
    .filter((p) => ['mars', 'jupiter', 'saturn'].includes(p.id))
    .sort((a, b) => b.elongationDeg - a.elongationDeg)[0];

  if (outer) {
    highlights.unshift({
      title: `Prime Viewing Target: ${outer.name}`,
      detail: `${outer.name} is ${outer.visibility.toLowerCase()} at ${outer.earthDistanceAU} AU (${outer.earthDistanceMkm}M km from Earth), traveling at ${outer.orbitalVelocityKms} km/s.`,
    });
  }

  if (highlights.length < 2) {
    const mars = planetSummaries.find((p) => p.id === 'mars');
    highlights.push({
      title: `Mars Telemetry`,
      detail: `Currently ${mars.earthDistanceMkm}M km from Earth (${mars.visibility}).`,
    });
  }

  const digest = {
    generatedAtISO: now.toISOString(),
    julianDay: Number(jd.toFixed(5)),
    lunar: {
      phaseName: lunar.name,
      illuminationPct: Number(lunar.illuminationPct.toFixed(1)),
      ageDays: Number(lunar.ageDays.toFixed(2)),
    },
    highlights: highlights.slice(0, 4),
    planets: planetSummaries,
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(digest, null, 2), 'utf8');
  console.log(`Updated ${OUT_FILE} for ${digest.generatedAtISO} (Moon: ${digest.lunar.phaseName}, ${digest.lunar.illuminationPct}%)`);
}

generateDigest();
