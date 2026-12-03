import * as THREE from 'three';

/* ============================================================================
 * 1. LIVING SUN PHOTOSPHERE SHADER (Real 2K texture + animated 3D plasma FBM + limb darkening)
 * ============================================================================ */
export function createSunMaterial(sunTexture) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uMap: { value: sunTexture },
      uHasMap: { value: sunTexture ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vUv = uv;
        vLocalPos = normalize(position);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uMap;
      uniform float uHasMap;

      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      // Fast 3D hash noise for boiling solar granulation
      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise3D(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      float fbm(vec3 p) {
        float v = 0.0;
        float a = 0.52;
        for (int i = 0; i < 5; i++) {
          v += a * noise3D(p);
          p = p * 2.07 + vec3(13.1, 7.4, 5.7);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        float t = uTime * 0.12;
        vec3 p = vLocalPos * 5.2;
        float n1 = fbm(p + vec3(t, -t * 0.6, t * 0.4));
        float n2 = fbm(p * 2.3 + vec3(-t * 1.1, t * 0.8, n1 * 1.4));
        float plasma = clamp(n1 * 0.58 + n2 * 0.55, 0.0, 1.0);

        vec3 baseCol;
        if (uHasMap > 0.5) {
          vec2 warp = vec2(n1 - 0.5, n2 - 0.5) * 0.018;
          vec3 texA = texture2D(uMap, fract(vUv + warp + vec2(uTime * 0.0025, 0.0))).rgb;
          vec3 texB = texture2D(uMap, fract(vUv - warp * 0.7 - vec2(uTime * 0.0014, 0.0005))).rgb;
          baseCol = mix(texA, texB, 0.45);
          // Boost vivid solar contrast & dynamic convection brightness
          baseCol = pow(baseCol, vec3(0.92)) * (0.85 + 0.55 * plasma);
        } else {
          vec3 darkSpot = vec3(0.85, 0.16, 0.02);
          vec3 midOrange = vec3(1.15, 0.52, 0.08);
          vec3 hotCore = vec3(1.55, 1.25, 0.72);
          baseCol = mix(darkSpot, midOrange, smoothstep(0.22, 0.62, plasma));
          baseCol = mix(baseCol, hotCore, smoothstep(0.62, 0.92, plasma));
        }

        // Physical Eddington limb darkening + bright hot core + chromospheric red-orange rim
        float ndotv = clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
        float limb = pow(ndotv, 0.45);
        vec3 rimTint = vec3(1.45, 0.36, 0.05);
        vec3 coreTint = vec3(1.42, 1.24, 0.96);

        vec3 color = baseCol * mix(rimTint, coreTint, limb);

        // Subtle blazing active regions / faculae
        float flare = smoothstep(0.74, 0.96, plasma);
        color += vec3(1.3, 0.95, 0.45) * flare * 0.55;

        // HDR radiance > 1.0 drives selective UnrealBloomPass for authentic solar glow
        gl_FragColor = vec4(color * 1.48, 1.0);
      }
    `,
    toneMapped: false,
  });
}

/* ============================================================================
 * 2. VOLUMETRIC SOLAR CORONA SHELL (Animated radiating plasma halo)
 * ============================================================================ */
export function createSunCoronaMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vLocalPos = normalize(position);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      void main() {
        float ndotv = dot(normalize(vNormal), normalize(vViewDir));
        // BackSide shell: fades smoothly from inner edge outward
        float glow = pow(clamp(1.0 - abs(ndotv), 0.0, 1.0), 3.1);
        float streamer = noise(vLocalPos * 6.5 + vec3(uTime * 0.18, -uTime * 0.12, uTime * 0.09));
        float intensity = glow * (0.72 + 0.48 * streamer);

        vec3 innerColor = vec3(1.4, 0.86, 0.36);
        vec3 outerColor = vec3(1.1, 0.28, 0.04);
        vec3 col = mix(outerColor, innerColor, glow);

        gl_FragColor = vec4(col * intensity * 1.15, intensity * 0.85);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
  });
}

/* ============================================================================
 * 3. EARTH PHOTOREALISTIC DAY/NIGHT + CITY LIGHTS + SPECULAR OCEAN + SUNSET SHADER
 * ============================================================================ */
export function createEarthMaterial({ dayMap, nightMap, specularMap, normalMap, cloudsMap }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uDayMap: { value: dayMap },
      uNightMap: { value: nightMap },
      uSpecMap: { value: specularMap },
      uNormalMap: { value: normalMap },
      uCloudsMap: { value: cloudsMap },
      uSunPos: { value: new THREE.Vector3(0, 0, 0) },
      uAmbient: { value: 0.16 },
      uCloudOffset: { value: 0.0 },
      uHasNight: { value: nightMap ? 1.0 : 0.0 },
      uHasSpec: { value: specularMap ? 1.0 : 0.0 },
      uHasNormal: { value: normalMap ? 1.0 : 0.0 },
      uHasClouds: { value: cloudsMap ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldTangent;
      varying vec3 vWorldBitangent;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;

        mat3 nMat = mat3(modelMatrix);
        vec3 N = normalize(nMat * normal);
        // Compute analytic spherical tangent for accurate tangent-space normal mapping
        vec3 upRef = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 T = normalize(cross(upRef, N));
        vec3 B = cross(N, T);

        vWorldNormal = N;
        vWorldTangent = T;
        vWorldBitangent = B;

        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uDayMap;
      uniform sampler2D uNightMap;
      uniform sampler2D uSpecMap;
      uniform sampler2D uNormalMap;
      uniform sampler2D uCloudsMap;
      uniform vec3 uSunPos;
      uniform float uAmbient;
      uniform float uCloudOffset;
      uniform float uHasNight;
      uniform float uHasSpec;
      uniform float uHasNormal;
      uniform float uHasClouds;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldTangent;
      varying vec3 vWorldBitangent;

      void main() {
        vec3 L = normalize(uSunPos - vWorldPos);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 geomN = normalize(vWorldNormal);

        // Perturb surface normal with real topographic normal map
        vec3 N = geomN;
        if (uHasNormal > 0.5) {
          vec3 mapN = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
          mapN.xy *= 0.85;
          mat3 TBN = mat3(normalize(vWorldTangent), normalize(vWorldBitangent), geomN);
          N = normalize(TBN * mapN);
        }

        float NdotL_geom = dot(geomN, L);
        float NdotL = max(dot(N, L), 0.0);

        vec3 dayColor = texture2D(uDayMap, vUv).rgb;
        float oceanMask = uHasSpec > 0.5 ? texture2D(uSpecMap, vUv).r : 0.35;

        // Subtle soft shadow projected by upper cloud deck onto ocean/continents
        float cloudShadow = 1.0;
        if (uHasClouds > 0.5) {
          vec2 cUv = vec2(fract(vUv.x + uCloudOffset + 0.002), clamp(vUv.y - 0.001, 0.0, 1.0));
          float cVal = texture2D(uCloudsMap, cUv).r;
          cloudShadow = 1.0 - cVal * 0.32 * smoothstep(0.0, 0.3, NdotL_geom);
        }

        // Specular sunlit ocean reflection (crisp GGX-like sun glint on water only)
        vec3 H = normalize(L + V);
        float specBase = pow(max(dot(N, H), 0.0), 42.0);
        float specBroad = pow(max(dot(geomN, H), 0.0), 10.0);
        vec3 oceanSpec = vec3(1.0, 0.96, 0.88) * (specBase * 0.72 + specBroad * 0.14) * oceanMask * smoothstep(0.0, 0.18, NdotL_geom);

        // Day illumination with subtle ambient starlight bounce
        vec3 dayLit = dayColor * (NdotL * 1.18 * cloudShadow + uAmbient * 0.22) + oceanSpec * cloudShadow;

        // Atmospheric Rayleigh twilight sunset band along terminator
        float terminator = exp(-pow((NdotL_geom + 0.02) * 7.5, 2.0));
        vec3 twilightGlow = vec3(0.95, 0.38, 0.14) * terminator * 0.24 * (0.4 + 0.6 * (1.0 - oceanMask * 0.5));

        // Subtle atmospheric aerial perspective blue tint near sunlit limb
        float fresnel = pow(1.0 - max(dot(geomN, V), 0.0), 3.6);
        vec3 limbBlue = vec3(0.24, 0.58, 1.0) * fresnel * 0.42 * smoothstep(-0.15, 0.35, NdotL_geom);

        // Night-side golden human city lights emerging smoothly after sunset
        vec3 nightLit = dayColor * (uAmbient * 0.14);
        if (uHasNight > 0.5) {
          vec3 cities = texture2D(uNightMap, vUv).rgb;
          float nightMask = smoothstep(0.10, -0.18, NdotL_geom);
          // Warm golden-amber city glow slightly above 1.0 on brightest megacities for delicate sparkle
          nightLit += cities * vec3(1.38, 1.05, 0.64) * nightMask * 1.35;
        }

        float dayFactor = smoothstep(-0.12, 0.18, NdotL_geom);
        vec3 finalColor = mix(nightLit, dayLit, dayFactor) + twilightGlow + limbBlue;

        gl_FragColor = vec4(finalColor, 1.0);
      }
    `,
  });
}

/* ============================================================================
 * 4. EARTH / VENUS DYNAMIC CLOUD LAYER SHADER (Lit accurately by Sun position)
 * ============================================================================ */
export function createCloudLayerMaterial(cloudsMap, tintHex = '#ffffff', opacity = 0.88) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: cloudsMap },
      uSunPos: { value: new THREE.Vector3(0, 0, 0) },
      uTint: { value: new THREE.Color(tintHex) },
      uOpacity: { value: opacity },
      uAmbient: { value: 0.14 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uSunPos;
      uniform vec3 uTint;
      uniform float uOpacity;
      uniform float uAmbient;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float cloudDensity = dot(tex.rgb, vec3(0.3333));
        float alpha = smoothstep(0.06, 0.82, cloudDensity) * uOpacity;
        if (alpha < 0.008) discard;

        vec3 L = normalize(uSunPos - vWorldPos);
        vec3 N = normalize(vWorldNormal);
        float ndotl = dot(N, L);
        float diffuse = smoothstep(-0.15, 0.72, ndotl);

        // Warm rosy sunset scatter on clouds right at the terminator
        float sunset = exp(-pow((ndotl + 0.02) * 8.0, 2.0));
        vec3 sunsetColor = vec3(1.0, 0.56, 0.34) * sunset * 0.32;

        vec3 col = tex.rgb * uTint * (diffuse * 1.12 + uAmbient * 0.08) + sunsetColor;
        // Fade cloud opacity slightly over night side so city lights shine through cleanly
        float nightAlphaFade = mix(0.28, 1.0, smoothstep(-0.2, 0.25, ndotl));
        gl_FragColor = vec4(col, alpha * nightAlphaFade);
      }
    `,
    transparent: true,
    depthWrite: false,
  });
}

/* ============================================================================
 * 5. RAYLEIGH ATMOSPHERE LIMB GLOW SHADER (Sun-aware realistic limb scattering!)
 * ============================================================================ */
export function createAtmosphereMaterial({ color = '#4ea3ff', intensity = 0.8, power = 3.5 }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uIntensity: { value: intensity },
      uPower: { value: power },
      uSunPos: { value: new THREE.Vector3(0, 0, 0) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uPower;
      uniform vec3 uSunPos;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunPos - vWorldPos);

        // BackSide outer atmosphere shell produces soft outer halo around silhouette
        float rim = pow(clamp(0.68 - dot(N, V), 0.0, 1.0), uPower);
        float sunSide = smoothstep(-0.32, 0.45, dot(N, L));
        float alpha = rim * uIntensity * (0.08 + 0.92 * sunSide);

        gl_FragColor = vec4(uColor * alpha * 1.25, alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    depthWrite: false,
  });
}

/* ============================================================================
 * 6. SATURN / URANUS / NEPTUNE PLANETARY RING SHADER WITH REAL-TIME PLANET SHADOW!
 * ============================================================================ */
export function createRingMaterial({
  ringMap,
  innerRadius,
  outerRadius,
  planetRadius,
  oblateness = 0.902,
  ringType = 'saturn',
}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRingMap: { value: ringMap },
      uHasMap: { value: ringMap ? 1.0 : 0.0 },
      uSunPos: { value: new THREE.Vector3(0, 0, 0) },
      uPlanetCenter: { value: new THREE.Vector3(0, 0, 0) },
      uPlanetAxis: { value: new THREE.Vector3(0, 1, 0) },
      uInnerRadius: { value: innerRadius },
      uOuterRadius: { value: outerRadius },
      uPlanetRadius: { value: planetRadius },
      uOblateness: { value: oblateness },
      uRingType: { value: ringType === 'saturn' ? 0 : ringType === 'uranus' ? 1 : 2 },
      uAmbient: { value: 0.16 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;

      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uRingMap;
      uniform float uHasMap;
      uniform vec3 uSunPos;
      uniform vec3 uPlanetCenter;
      uniform vec3 uPlanetAxis;
      uniform float uInnerRadius;
      uniform float uOuterRadius;
      uniform float uPlanetRadius;
      uniform float uOblateness;
      uniform int uRingType;
      uniform float uAmbient;

      varying vec3 vLocalPos;
      varying vec3 vWorldPos;

      void main() {
        float dist = length(vLocalPos.xy);
        float t = (dist - uInnerRadius) / max(0.0001, (uOuterRadius - uInnerRadius));
        if (t < 0.0 || t > 1.0) discard;

        vec3 ringColor;
        float alpha;

        if (uRingType == 0) {
          // Saturn: combine real Cassini alpha/color map + razor-sharp radial ringlets
          if (uHasMap > 0.5) {
            vec4 tex = texture2D(uRingMap, vec2(t, 0.5));
            ringColor = tex.rgb * vec3(1.06, 1.01, 0.92);
            alpha = tex.a;
          } else {
            ringColor = mix(vec3(0.68, 0.61, 0.50), vec3(0.92, 0.85, 0.72), sin(t * 14.0) * 0.5 + 0.5);
            alpha = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.92, 1.0, t)) * 0.85;
          }

          // Fine Cassini micro-ringlet texture detail
          float ringlets = 0.84 + 0.16 * sin(t * 210.0) * sin(t * 77.0);
          ringColor *= ringlets;

          // Sharpen famous Cassini Division (~0.62..0.675) & Encke Gap (~0.88)
          float cassini = smoothstep(0.605, 0.625, t) * (1.0 - smoothstep(0.665, 0.682, t));
          float encke = smoothstep(0.872, 0.879, t) * (1.0 - smoothstep(0.885, 0.892, t));
          alpha *= (1.0 - cassini * 0.88) * (1.0 - encke * 0.82);
          alpha = clamp(alpha * 1.15, 0.0, 0.96);
        } else if (uRingType == 1) {
          // Uranus: delicate crisp narrow icy-slate rings (Epsilon, Delta, Gamma, Eta, Beta, Alpha)
          float band =
            exp(-pow((t - 0.86) * 34.0, 2.0)) * 0.78 +
            exp(-pow((t - 0.64) * 58.0, 2.0)) * 0.42 +
            exp(-pow((t - 0.49) * 54.0, 2.0)) * 0.48 +
            exp(-pow((t - 0.31) * 46.0, 2.0)) * 0.35 +
            exp(-pow((t - 0.14) * 42.0, 2.0)) * 0.28 +
            0.05 * smoothstep(0.05, 0.95, t);
          ringColor = mix(vec3(0.55, 0.78, 0.86), vec3(0.82, 0.94, 0.98), band);
          alpha = clamp(band * 0.62, 0.0, 0.65);
        } else {
          // Neptune: subtle Adams & Le Verrier dusty azure rings
          float band =
            exp(-pow((t - 0.82) * 48.0, 2.0)) * 0.55 +
            exp(-pow((t - 0.44) * 42.0, 2.0)) * 0.35 +
            0.04;
          ringColor = vec3(0.52, 0.68, 0.96);
          alpha = clamp(band * 0.42, 0.0, 0.45);
        }

        if (alpha < 0.01) discard;

        // Real-time analytical shadow cast by the planet onto its own rings!
        vec3 toSun = normalize(uSunPos - vWorldPos);
        vec3 rel = vWorldPos - uPlanetCenter;
        // Compensate gently for polar oblateness along planet spin axis
        vec3 axis = normalize(uPlanetAxis);
        float axialComp = dot(rel, axis);
        vec3 relScaled = rel + axis * axialComp * (1.0 / max(0.5, uOblateness) - 1.0);
        float toSunAxial = dot(toSun, axis);
        vec3 dirScaled = normalize(toSun + axis * toSunAxial * (1.0 / max(0.5, uOblateness) - 1.0));

        float b = dot(relScaled, dirScaled);
        float shadow = 1.0;
        if (b < 0.0) {
          // Closest approach distance of ray from ring pixel toward Sun to planet center
          vec3 closest = relScaled - b * dirScaled;
          float dCenter = length(closest);
          // Crisp umbra with tiny soft penumbra edge
          shadow = smoothstep(uPlanetRadius * 0.975, uPlanetRadius * 1.035, dCenter);
        }

        // Backlit / forward-scattered icy shimmer
        vec3 V = normalize(cameraPosition - vWorldPos);
        float scatter = 0.86 + 0.22 * pow(max(dot(-V, toSun), 0.0), 3.0);

        vec3 litColor = ringColor * scatter * mix(uAmbient * 0.16, 1.12, shadow);
        gl_FragColor = vec4(litColor, alpha);
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
}

/* ============================================================================
 * 7. SATURN PLANET SURFACE SHADER WITH REAL-TIME RING SHADOW CAST ONTO CLOUDS!
 * ============================================================================ */
export function createSaturnSurfaceMaterial({ map, innerRadius, outerRadius }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
      uSunPos: { value: new THREE.Vector3(0, 0, 0) },
      uPlanetCenter: { value: new THREE.Vector3(0, 0, 0) },
      uRingNormal: { value: new THREE.Vector3(0, 1, 0) },
      uInnerRadius: { value: innerRadius },
      uOuterRadius: { value: outerRadius },
      uAmbient: { value: 0.16 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uSunPos;
      uniform vec3 uPlanetCenter;
      uniform vec3 uRingNormal;
      uniform float uInnerRadius;
      uniform float uOuterRadius;
      uniform float uAmbient;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunPos - vWorldPos);
        vec3 V = normalize(cameraPosition - vWorldPos);

        vec3 albedo = texture2D(uMap, vUv).rgb;
        float ndotl = max(dot(N, L), 0.0);

        // Intersect ray from surface point toward Sun with equatorial ring plane
        vec3 ringN = normalize(uRingNormal);
        float denom = dot(L, ringN);
        float ringShadow = 1.0;
        if (abs(denom) > 0.001 && ndotl > 0.0) {
          float tHit = dot(uPlanetCenter - vWorldPos, ringN) / denom;
          if (tHit > 0.0) {
            vec3 hitPos = vWorldPos + L * tHit;
            float r = length(hitPos - uPlanetCenter);
            if (r >= uInnerRadius && r <= uOuterRadius) {
              float rt = (r - uInnerRadius) / (uOuterRadius - uInnerRadius);
              // Leave Cassini division letting sunlight shine through onto Saturn's bands!
              float cassini = smoothstep(0.605, 0.625, rt) * (1.0 - smoothstep(0.665, 0.682, rt));
              float opticalDepth = (0.58 + 0.18 * sin(rt * 65.0)) * (1.0 - cassini * 0.9);
              opticalDepth *= smoothstep(0.0, 0.08, rt) * (1.0 - smoothstep(0.93, 1.0, rt));
              ringShadow = 1.0 - clamp(opticalDepth, 0.0, 0.72);
            }
          }
        }

        // Subtle golden atmospheric limb brightening on sunlit side
        float limb = pow(1.0 - max(dot(N, V), 0.0), 3.2);
        vec3 haze = vec3(0.95, 0.85, 0.65) * limb * 0.24 * smoothstep(-0.1, 0.4, dot(N, L));

        vec3 col = albedo * (ndotl * 1.15 * ringShadow + uAmbient * 0.18) + haze;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/* ============================================================================
 * 8. COMET SOLAR-WIND ION & DUST TAIL SHADER
 * ============================================================================ */
export function createCometTailMaterial(colorHex = '#66c7ff', opacity = 0.65) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;

      void main() {
        // vUv.y = 0 at comet nucleus, 1 at far tail tip
        float along = pow(1.0 - vUv.y, 1.65);
        float streak = 0.78 + 0.22 * sin(vUv.x * 24.0 - uTime * 3.5 + vUv.y * 8.0);
        float alpha = along * streak * uOpacity;
        gl_FragColor = vec4(uColor * (1.25 + along * 0.5), alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
  });
}
