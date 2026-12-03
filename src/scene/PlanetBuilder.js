import * as THREE from 'three';
import {
  createEarthMaterial,
  createCloudLayerMaterial,
  createAtmosphereMaterial,
  createRingMaterial,
  createSaturnSurfaceMaterial,
} from './shaders.js';
import { getProceduralBodyTextures } from '../textures/ProceduralTextures.js';
import {
  computeHeliocentricState,
  mapOrbitToScenePosition,
  sampleOrbitPoints,
} from '../astronomy/kepler.js';

const DEG2RAD = Math.PI / 180;

/**
 * Create an irregular cratered 3D rock geometry for tiny captured moons (Phobos, Deimos).
 */
function createIrregularMoonGeometry(seed = 1) {
  const geo = new THREE.SphereGeometry(1, 32, 24);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const bump =
      1.0 +
      0.16 * Math.sin(x * 3.1 + seed) * Math.cos(y * 2.7) +
      0.10 * Math.cos(z * 4.3 - seed * 1.7) +
      0.06 * Math.sin((x + y + z) * 6.5);
    pos.setXYZ(i, x * bump * 1.18, y * bump * 0.88, z * bump * 0.96);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a complete planet assembly:
 *  - Real 2K spacecraft textures (or crisp procedural PBR textures for Pluto & moons)
 *  - Custom Earth Day/Night+CityLights+Specular+Sunset shader & independent animated cloud deck
 *  - Custom Saturn shader with real-time ring shadow projection onto Saturn's clouds
 *  - Custom Ring shader (Saturn, Uranus, Neptune) with real-time oblate planet shadow across rings
 *  - Sun-aware Rayleigh atmospheric scattering halo
 *  - All major moons with tilted orbital planes, moon orbit rings & tidal locking
 *  - True J2000 elliptical orbit trajectory curve
 */
export function buildPlanetSystem(bodyData, textures, initialJd, maxAnisotropy = 8) {
  const orbitRoot = new THREE.Group(); // Placed at heliocentric position
  orbitRoot.name = `planet_root_${bodyData.id}`;

  const tiltGroup = new THREE.Group(); // Axial obliquity tilt
  tiltGroup.rotation.z = bodyData.axialTilt * DEG2RAD;
  orbitRoot.add(tiltGroup);

  const oblateness = bodyData.oblateness || 1.0;
  let currentRadius = bodyData.radiusCinematic;

  // Shared high-resolution sphere geometry (unit radius, scaled dynamically)
  const sphereGeo = new THREE.SphereGeometry(1, 72, 72);

  // Pick material per planet class
  let planetMaterial;
  let cloudMesh = null;
  let cloudMaterial = null;
  let ringMesh = null;
  let ringMaterial = null;
  let atmosphereMaterial = null;
  let atmosphereMesh = null;

  const mapTex = textures.map || null;
  if (mapTex) {
    mapTex.colorSpace = THREE.SRGBColorSpace;
    mapTex.anisotropy = maxAnisotropy;
  }

  if (bodyData.id === 'earth') {
    const dayMap = mapTex || getProceduralBodyTextures('moon', 512, 256).map;
    if (textures.nightMap) {
      textures.nightMap.colorSpace = THREE.SRGBColorSpace;
      textures.nightMap.anisotropy = maxAnisotropy;
    }
    if (textures.clouds) {
      textures.clouds.colorSpace = THREE.SRGBColorSpace;
      textures.clouds.anisotropy = maxAnisotropy;
    }
    if (textures.specularMap) textures.specularMap.anisotropy = maxAnisotropy;
    if (textures.normalMap) textures.normalMap.anisotropy = maxAnisotropy;

    planetMaterial = createEarthMaterial({
      dayMap,
      nightMap: textures.nightMap || null,
      specularMap: textures.specularMap || null,
      normalMap: textures.normalMap || null,
      cloudsMap: textures.clouds || null,
    });

    if (textures.clouds) {
      cloudMaterial = createCloudLayerMaterial(textures.clouds, '#ffffff', 0.9);
      cloudMesh = new THREE.Mesh(new THREE.SphereGeometry(1.013, 64, 64), cloudMaterial);
      tiltGroup.add(cloudMesh);
    }
  } else if (bodyData.id === 'saturn' && mapTex) {
    planetMaterial = createSaturnSurfaceMaterial({
      map: mapTex,
      innerRadius: currentRadius * bodyData.rings.innerScale,
      outerRadius: currentRadius * bodyData.rings.outerScale,
    });
  } else if (bodyData.id === 'venus') {
    const surfaceTex = mapTex || getProceduralBodyTextures('titan', 512, 256).map;
    planetMaterial = new THREE.MeshStandardMaterial({
      map: surfaceTex,
      roughness: 0.82,
      metalness: 0.02,
    });
    if (textures.clouds) {
      textures.clouds.colorSpace = THREE.SRGBColorSpace;
      textures.clouds.anisotropy = maxAnisotropy;
      cloudMaterial = createCloudLayerMaterial(textures.clouds, '#ffe6b8', 0.94);
      cloudMesh = new THREE.Mesh(new THREE.SphereGeometry(1.015, 64, 64), cloudMaterial);
      tiltGroup.add(cloudMesh);
    }
  } else {
    let albedo = mapTex;
    let bump = null;
    if (!albedo) {
      const proc = getProceduralBodyTextures(bodyData.proceduralStyle || bodyData.id, 1024, 512);
      albedo = proc.map;
      bump = proc.bumpMap;
    } else if (['mercury', 'mars'].includes(bodyData.id)) {
      // Use luminance of real NASA map as crisp micro-bump relief
      bump = albedo;
    }
    planetMaterial = new THREE.MeshStandardMaterial({
      map: albedo,
      bumpMap: bump,
      bumpScale: bodyData.id === 'mercury' ? 0.028 : bodyData.id === 'mars' ? 0.024 : 0.015,
      roughness: ['jupiter', 'saturn', 'uranus', 'neptune'].includes(bodyData.id) ? 0.72 : 0.9,
      metalness: 0.02,
    });
  }

  const planetMesh = new THREE.Mesh(sphereGeo, planetMaterial);
  planetMesh.scale.set(currentRadius, currentRadius * oblateness, currentRadius);
  planetMesh.userData = { bodyId: bodyData.id, isClickable: true };
  tiltGroup.add(planetMesh);

  if (cloudMesh) {
    cloudMesh.scale.set(currentRadius, currentRadius * oblateness, currentRadius);
  }

  // Sun-aware Rayleigh atmospheric scattering halo
  if (bodyData.atmosphere) {
    atmosphereMaterial = createAtmosphereMaterial(bodyData.atmosphere);
    atmosphereMesh = new THREE.Mesh(
      new THREE.SphereGeometry(bodyData.atmosphere.scale, 56, 56),
      atmosphereMaterial
    );
    atmosphereMesh.scale.set(currentRadius, currentRadius * oblateness, currentRadius);
    tiltGroup.add(atmosphereMesh);
  }

  // Planetary Ring Systems (Saturn, Uranus, Neptune) with real-time planet shadow!
  if (bodyData.rings) {
    const innerR = currentRadius * bodyData.rings.innerScale;
    const outerR = currentRadius * bodyData.rings.outerScale;
    const ringGeo = new THREE.RingGeometry(bodyData.rings.innerScale, bodyData.rings.outerScale, 180, 4);

    if (textures.ringMap) {
      textures.ringMap.colorSpace = THREE.SRGBColorSpace;
      textures.ringMap.anisotropy = maxAnisotropy;
    }

    ringMaterial = createRingMaterial({
      ringMap: textures.ringMap || null,
      innerRadius: bodyData.rings.innerScale,
      outerRadius: bodyData.rings.outerScale,
      planetRadius: currentRadius,
      oblateness,
      ringType: bodyData.rings.type,
    });

    ringMesh = new THREE.Mesh(ringGeo, ringMaterial);
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.scale.setScalar(currentRadius);
    tiltGroup.add(ringMesh);
  }

  // Build All Major Moons of this Planet
  const moonEntries = [];
  const moonsGroup = new THREE.Group();
  moonsGroup.name = `moons_${bodyData.id}`;
  orbitRoot.add(moonsGroup);

  const tiltedMoonsGroup = new THREE.Group();
  tiltGroup.add(tiltedMoonsGroup);

  for (let mIdx = 0; mIdx < (bodyData.moons || []).length; mIdx++) {
    const mData = bodyData.moons[mIdx];
    const mPlane = new THREE.Group();
    mPlane.rotation.z = (mData.inclinationDeg || 0) * DEG2RAD;
    mPlane.rotation.y = mIdx * 1.7 + 0.4; // Spread ascending nodes naturally

    const hostGroup = mData.followPlanetTilt ? tiltedMoonsGroup : moonsGroup;
    hostGroup.add(mPlane);

    // Subtle moon orbital ring line
    const mOrbitPts = [];
    for (let k = 0; k <= 96; k++) {
      const ang = (k / 96) * Math.PI * 2;
      mOrbitPts.push(new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang)));
    }
    const mOrbitGeo = new THREE.BufferGeometry().setFromPoints(mOrbitPts);
    const mOrbitMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(mData.color || '#8aa6cc'),
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    const mOrbitLine = new THREE.LineLoop(mOrbitGeo, mOrbitMat);
    mOrbitLine.scale.setScalar(mData.orbitRadius);
    mPlane.add(mOrbitLine);

    // Moon texture (real 2K LRO NASA map for Earth's Moon, crisp procedural PBR for all others!)
    let mAlbedo = textures.moonMaps?.[mData.id] || null;
    let mBump = null;
    if (mAlbedo) {
      mAlbedo.colorSpace = THREE.SRGBColorSpace;
      mAlbedo.anisotropy = maxAnisotropy;
      mBump = mAlbedo;
    } else {
      const proc = getProceduralBodyTextures(mData.proceduralStyle || 'moon', 512, 256);
      mAlbedo = proc.map;
      mBump = proc.bumpMap;
    }

    const mGeo = mData.irregular
      ? createIrregularMoonGeometry(mIdx * 7 + 3)
      : new THREE.SphereGeometry(1, 44, 44);
    const mMat = new THREE.MeshStandardMaterial({
      map: mAlbedo,
      bumpMap: mBump,
      bumpScale: mData.proceduralStyle === 'titan' ? 0.0 : 0.025,
      roughness: mData.proceduralStyle === 'enceladus' || mData.proceduralStyle === 'europa' ? 0.55 : 0.92,
      metalness: 0.02,
    });

    const mHolder = new THREE.Group();
    const mMesh = new THREE.Mesh(mGeo, mMat);
    mMesh.scale.setScalar(mData.radiusCinematic);
    mMesh.userData = { bodyId: mData.id, parentId: bodyData.id, isClickable: true };
    mHolder.add(mMesh);

    // Optional moon atmosphere (Titan's iconic orange nitrogen-methane haze, Triton's thin frost haze)
    let mAtmoMat = null;
    let mAtmoMesh = null;
    if (mData.atmosphere) {
      mAtmoMat = createAtmosphereMaterial(mData.atmosphere);
      mAtmoMesh = new THREE.Mesh(new THREE.SphereGeometry(mData.atmosphere.scale, 36, 36), mAtmoMat);
      mAtmoMesh.scale.setScalar(mData.radiusCinematic);
      mHolder.add(mAtmoMesh);
    }

    mPlane.add(mHolder);

    moonEntries.push({
      id: mData.id,
      parentId: bodyData.id,
      data: mData,
      holder: mHolder,
      mesh: mMesh,
      orbitLine: mOrbitLine,
      atmoMesh: mAtmoMesh,
      atmoMat: mAtmoMat,
      currentRadius: mData.radiusCinematic,
      currentOrbitRadius: mData.orbitRadius,
      phaseOffset: mIdx * 2.13 + 0.65,
      getWorldPosition(targetVec) {
        return mHolder.getWorldPosition(targetVec);
      },
      getRadius() {
        return this.currentRadius;
      },
    });
  }

  // Build Planet's True 3D Elliptical Heliocentric Orbit Line
  const orbitLineMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(bodyData.color),
    transparent: true,
    opacity: bodyData.id === 'pluto' ? 0.22 : 0.34,
    depthWrite: false,
  });
  let orbitLineGeo = new THREE.BufferGeometry();
  const orbitLine = new THREE.Line(orbitLineGeo, orbitLineMat);
  orbitLine.name = `orbit_line_${bodyData.id}`;

  function rebuildOrbitLine(jdCenter, realisticScale) {
    const pts = sampleOrbitPoints(bodyData, jdCenter, realisticScale, 280);
    const vecs = pts.map((p) => new THREE.Vector3(p.x, p.y, p.z));
    orbitLine.geometry.dispose();
    orbitLine.geometry = new THREE.BufferGeometry().setFromPoints(vecs);
  }
  rebuildOrbitLine(initialJd, false);

  // Scratch vectors to avoid per-frame GC allocations
  const tmpWorldCenter = new THREE.Vector3();
  const tmpAxis = new THREE.Vector3();
  const sunOrigin = new THREE.Vector3(0, 0, 0);

  let latestState = computeHeliocentricState(bodyData.kepler, initialJd);
  let cloudDrift = 0;

  return {
    id: bodyData.id,
    data: bodyData,
    group: orbitRoot,
    mesh: planetMesh,
    orbitLine,
    moons: moonEntries,
    moonsGroups: [moonsGroup, tiltedMoonsGroup],
    getRadius: () => currentRadius,
    getState: () => latestState,
    setAmbient(val) {
      if (planetMaterial.uniforms?.uAmbient) planetMaterial.uniforms.uAmbient.value = val;
      if (cloudMaterial?.uniforms?.uAmbient) cloudMaterial.uniforms.uAmbient.value = val;
      if (ringMaterial?.uniforms?.uAmbient) ringMaterial.uniforms.uAmbient.value = val;
    },
    setMoonsVisible(visible) {
      moonsGroup.visible = visible;
      tiltedMoonsGroup.visible = visible;
    },
    setOrbitVisible(visible) {
      orbitLine.visible = visible;
      for (const m of moonEntries) m.orbitLine.visible = visible;
    },
    setScaleMode(realistic, currentJd) {
      currentRadius = realistic ? bodyData.radiusRealistic : bodyData.radiusCinematic;
      planetMesh.scale.set(currentRadius, currentRadius * oblateness, currentRadius);
      if (cloudMesh) cloudMesh.scale.set(currentRadius, currentRadius * oblateness, currentRadius);
      if (atmosphereMesh) atmosphereMesh.scale.set(currentRadius, currentRadius * oblateness, currentRadius);
      if (ringMesh && bodyData.rings) {
        ringMesh.scale.setScalar(currentRadius);
        ringMaterial.uniforms.uPlanetRadius.value = currentRadius;
      }
      if (bodyData.id === 'saturn' && planetMaterial.uniforms?.uInnerRadius) {
        planetMaterial.uniforms.uInnerRadius.value = currentRadius * bodyData.rings.innerScale;
        planetMaterial.uniforms.uOuterRadius.value = currentRadius * bodyData.rings.outerScale;
      }

      const orbitRatio = currentRadius / bodyData.radiusCinematic;
      for (const m of moonEntries) {
        m.currentRadius = realistic ? m.data.radiusRealistic : m.data.radiusCinematic;
        m.mesh.scale.setScalar(m.currentRadius);
        if (m.atmoMesh) m.atmoMesh.scale.setScalar(m.currentRadius);
        m.currentOrbitRadius = m.data.orbitRadius * Math.max(0.75, orbitRatio);
        m.orbitLine.scale.setScalar(m.currentOrbitRadius);
      }

      rebuildOrbitLine(currentJd, realistic);
    },
    update(jd, simDeltaDays, realisticScale) {
      // 1. Update true J2000 heliocentric position
      latestState = computeHeliocentricState(bodyData.kepler, jd);
      const pos = mapOrbitToScenePosition(bodyData, latestState, realisticScale);
      orbitRoot.position.set(pos.x, pos.y, pos.z);

      // 2. Authentic sidereal axial rotation (including retrograde Venus, Uranus & Pluto!)
      const rotDays = bodyData.rotationPeriodHours / 24.0;
      // Cap extreme visual spin at ultra-high timewarp so planets rotate smoothly without strobing
      const cappedSpinDelta = Math.sign(simDeltaDays) * Math.min(Math.abs(simDeltaDays), Math.abs(rotDays) * 0.14);
      planetMesh.rotation.y += (cappedSpinDelta / rotDays) * Math.PI * 2;

      // 3. Independent cloud rotation (Earth cyclones + Venus 4-day super-rotation!)
      if (cloudMesh) {
        if (bodyData.id === 'venus') {
          cloudMesh.rotation.y -= Math.sign(simDeltaDays || 1) * Math.min(Math.abs(simDeltaDays), 0.35) * 1.4;
        } else {
          cloudMesh.rotation.y = planetMesh.rotation.y + cloudDrift;
          cloudDrift += Math.min(Math.abs(simDeltaDays), 0.5) * 0.08 + 0.00018;
          if (planetMaterial.uniforms?.uCloudOffset) {
            planetMaterial.uniforms.uCloudOffset.value = (cloudDrift / (Math.PI * 2)) % 1.0;
          }
        }
      }

      // 4. Update custom shader uniforms with live world center & axial tilt normal
      orbitRoot.getWorldPosition(tmpWorldCenter);
      tmpAxis.set(0, 1, 0).applyQuaternion(tiltGroup.quaternion).normalize();

      if (planetMaterial.uniforms?.uSunPos) planetMaterial.uniforms.uSunPos.value.copy(sunOrigin);
      if (planetMaterial.uniforms?.uPlanetCenter) planetMaterial.uniforms.uPlanetCenter.value.copy(tmpWorldCenter);
      if (planetMaterial.uniforms?.uRingNormal) planetMaterial.uniforms.uRingNormal.value.copy(tmpAxis);

      if (ringMaterial) {
        ringMaterial.uniforms.uSunPos.value.copy(sunOrigin);
        ringMaterial.uniforms.uPlanetCenter.value.copy(tmpWorldCenter);
        ringMaterial.uniforms.uPlanetAxis.value.copy(tmpAxis);
      }
      if (atmosphereMaterial) {
        atmosphereMaterial.uniforms.uSunPos.value.copy(sunOrigin);
      }

      // 5. Update moons along their orbits (including Earth's real Lunar Phase alignment!)
      for (const m of moonEntries) {
        let angle;
        if (m.id === 'moon') {
          // Align Earth's Moon accurately to real synodic lunar phase relative to Earth->Sun line!
          const sunAngleFromEarth = Math.atan2(-pos.z, -pos.x);
          const synodicMonth = 29.530588861;
          const refNewMoon = 2451550.09766;
          const synodicAngle = ((jd - refNewMoon) / synodicMonth) * Math.PI * 2;
          // At New Moon (0), Moon lies between Earth and Sun; at Full Moon (PI), opposite Sun!
          angle = sunAngleFromEarth - synodicAngle;
        } else {
          const daysSinceJ2000 = jd - 2451545.0;
          angle = m.phaseOffset + (daysSinceJ2000 / m.data.orbitalPeriodDays) * Math.PI * 2;
        }

        const r = m.currentOrbitRadius;
        m.holder.position.set(Math.cos(angle) * r, 0, Math.sin(angle) * r);

        if (m.data.tidallyLocked) {
          m.mesh.rotation.y = -angle + Math.PI;
        } else {
          m.mesh.rotation.y += 0.012;
        }
        if (m.atmoMat) {
          m.atmoMat.uniforms.uSunPos.value.copy(sunOrigin);
        }
      }
    },
  };
}
