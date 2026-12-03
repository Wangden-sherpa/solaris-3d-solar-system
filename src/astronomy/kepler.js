/**
 * Real-time J2000.0 Keplerian Orbital Mechanics & Lunar Phase Engine
 * Based on NASA/JPL Standish (1992) planetary orbital elements (1800 AD – 2050 AD).
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const J2000_JD = 2451545.0;
const AU_KM = 149597870.7;

/** Convert JS Date (or ms timestamp) to Julian Day Number */
export function dateToJulianDay(date) {
  const ms = typeof date === 'number' ? date : date.getTime();
  return ms / 86400000.0 + 2440587.5;
}

/** Normalize angle in degrees to [0, 360) */
export function normDeg(deg) {
  let a = deg % 360;
  if (a < 0) a += 360;
  return a;
}

/**
 * Solve Kepler's Equation: M = E - e * sin(E) using Newton-Raphson iteration.
 * @param {number} M_rad - Mean anomaly in radians
 * @param {number} e - Eccentricity
 * @returns {number} Eccentric anomaly E in radians
 */
export function solveKepler(M_rad, e) {
  let M = M_rad % (2 * Math.PI);
  if (M > Math.PI) M -= 2 * Math.PI;
  if (M < -Math.PI) M += 2 * Math.PI;

  let E = M + e * Math.sin(M);
  for (let i = 0; i < 8; i++) {
    const f = E - e * Math.sin(E) - M;
    const fPrime = 1 - e * Math.cos(E);
    const delta = f / fPrime;
    E -= delta;
    if (Math.abs(delta) < 1e-8) break;
  }
  return E;
}

/**
 * Compute real heliocentric ecliptic coordinates (AU) for a planet with J2000 kepler elements.
 * Returns { x, y, z, rAU, lonDeg, latDeg, velocityKms } in Three.js Y-up space
 * (ecliptic plane = XZ plane, +Y = ecliptic North).
 */
export function computeHeliocentricState(kepler, jd) {
  const T = (jd - J2000_JD) / 36525.0; // Julian centuries since J2000

  const a = kepler.a + kepler.dA * T;
  const e = kepler.e + kepler.dE * T;
  const I = (kepler.I + kepler.dI * T) * DEG2RAD;
  const L = kepler.L + kepler.dL * T;
  const wBar = kepler.wBar + kepler.dwBar * T;
  const omega = (kepler.omega + kepler.dOmega * T) * DEG2RAD;

  const w = (wBar - (kepler.omega + kepler.dOmega * T)) * DEG2RAD; // argument of perihelion
  const M_deg = normDeg(L - wBar);
  const M = M_deg * DEG2RAD;

  const E = solveKepler(M, e);

  // Heliocentric coordinates in orbital plane
  const xPrime = a * (Math.cos(E) - e);
  const yPrime = a * Math.sqrt(1 - e * e) * Math.sin(E);

  const cosO = Math.cos(omega);
  const sinO = Math.sin(omega);
  const cosI = Math.cos(I);
  const sinI = Math.sin(I);
  const cosW = Math.cos(w);
  const sinW = Math.sin(w);

  // Ecliptic J2000 coordinates (xEcl = vernal equinox, yEcl = +90 deg, zEcl = ecliptic north)
  const xEcl =
    (cosW * cosO - sinW * sinO * cosI) * xPrime +
    (-sinW * cosO - cosW * sinO * cosI) * yPrime;
  const yEcl =
    (cosW * sinO + sinW * cosO * cosI) * xPrime +
    (-sinW * sinO + cosW * cosO * cosI) * yPrime;
  const zEcl = sinW * sinI * xPrime + cosW * sinI * yPrime;

  const rAU = Math.sqrt(xEcl * xEcl + yEcl * yEcl + zEcl * zEcl);
  const lonDeg = normDeg(Math.atan2(yEcl, xEcl) * RAD2DEG);
  const latDeg = Math.asin(Math.max(-1, Math.min(1, zEcl / rAU))) * RAD2DEG;

  // Vis-viva equation for instantaneous orbital velocity (km/s): mu_sun = 1.3271244e11 km^3/s^2
  const rKm = rAU * AU_KM;
  const aKm = a * AU_KM;
  const velocityKms = Math.sqrt(1.3271244e11 * (2 / rKm - 1 / aKm));

  // Map ecliptic (xEcl, yEcl, zEcl) -> Three.js right-handed Y-up:
  // x_3d = xEcl, y_3d = zEcl (north up), z_3d = -yEcl (so counterclockwise prograde orbits when viewed from +Y!)
  return {
    x: xEcl,
    y: zEcl,
    z: -yEcl,
    rAU,
    lonDeg,
    latDeg,
    velocityKms,
    a,
    e,
  };
}

/**
 * Map a real AU heliocentric vector onto our scene's display radius
 * preserving exact true orbital angle, inclination, and eccentricity ratio!
 */
export function mapOrbitToScenePosition(body, state, realisticScale = false) {
  if (!body.kepler || body.orbitDistanceCinematic === 0) {
    return { x: 0, y: 0, z: 0 };
  }
  const baseRadius = realisticScale
    ? 22 + Math.pow(body.kepler.a, 0.72) * 38
    : body.orbitDistanceCinematic;

  // Keep true eccentricity proportion (rAU / a) and true 3D orbital direction!
  const scaleFactor = (baseRadius / state.a) * (state.rAU > 0 ? 1 : 0);
  return {
    x: state.x * scaleFactor,
    y: state.y * scaleFactor,
    z: state.z * scaleFactor,
  };
}

/**
 * Sample a closed 3D elliptical orbit trajectory curve in scene coordinates.
 */
export function sampleOrbitPoints(body, jdCenter, realisticScale = false, segments = 256) {
  if (!body.kepler) return [];
  const periodDays = body.orbitalPeriodDays || 365.25;
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const jd = jdCenter + (i / segments) * periodDays;
    const state = computeHeliocentricState(body.kepler, jd);
    pts.push(mapOrbitToScenePosition(body, state, realisticScale));
  }
  return pts;
}

/**
 * Calculate accurate Lunar Phase, Illumination %, and Phase Name for any Julian Day.
 * Uses synodic reference New Moon JDE 2451550.09766 (Jan 6 2000 18:14 UTC).
 */
export function computeLunarPhase(jd) {
  const synodicMonth = 29.530588861;
  const refNewMoon = 2451550.09766;
  let age = (jd - refNewMoon) % synodicMonth;
  if (age < 0) age += synodicMonth;
  const fraction = age / synodicMonth; // 0 = New, 0.5 = Full
  const illumination = (1 - Math.cos(fraction * 2 * Math.PI)) * 50; // 0..100%

  let name = 'New Moon';
  if (fraction < 0.03 || fraction >= 0.97) name = 'New Moon';
  else if (fraction < 0.22) name = 'Waxing Crescent';
  else if (fraction < 0.28) name = 'First Quarter';
  else if (fraction < 0.47) name = 'Waxing Gibbous';
  else if (fraction < 0.53) name = 'Full Moon';
  else if (fraction < 0.72) name = 'Waning Gibbous';
  else if (fraction < 0.78) name = 'Last Quarter';
  else name = 'Waning Crescent';

  return {
    ageDays: age,
    fraction,
    illuminationPct: illumination,
    name,
    phaseAngleRad: fraction * 2 * Math.PI,
  };
}
