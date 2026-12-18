precision highp float;

//#include common

in vec3 vDir;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uCloudCoverage;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform sampler2D uEquirectSky;
uniform float uUsePhotographicSky;
uniform float uSkyYaw;
uniform float uCloudTime;
out vec4 fragColor;

const float RECIPROCAL_PI = 0.3183098861837907;
const float RECIPROCAL_PI2 = 0.15915494309189535;
const mat2 CLOUD_ROT = mat2(0.80, 0.60, -0.60, 0.80);

vec2 equirectUv(vec3 dir) {
  float u = atan(dir.z, dir.x) * RECIPROCAL_PI2 + 0.5;
  float v = asin(clamp(dir.y, -1.0, 1.0)) * RECIPROCAL_PI + 0.5;
  return vec2(u, v);
}

float cloudFbm(vec2 p) {
  float a = valueNoise(p) * 0.65;
  p = CLOUD_ROT * p * 2.13 + vec2(13.7, 29.3);
  a += valueNoise(p) * 0.25;
  p = CLOUD_ROT * p * 2.07 + vec2(8.1, 19.2);
  return a + valueNoise(p) * 0.10;
}

// Curved Earth cloud shell projection so clouds recede naturally to the horizon.
vec2 projectCloudShell(vec3 dir, float altitudeKm) {
  float y = max(dir.y, 0.015);
  const float R = 6371.0;
  float distKm = sqrt(R * R * y * y + 2.0 * R * altitudeKm + altitudeKm * altitudeKm) - R * y;
  return dir.xz * distKm;
}

float cumulusDensity(vec2 p, float coverage, float t) {
  vec2 drift = vec2(t * 0.035, t * 0.014);
  vec2 warp = vec2(valueNoise(p * 0.16 + drift * 0.4), valueNoise(p * 0.16 - drift * 0.3 + 5.2));
  float shape = cloudFbm(p * 0.24 + drift + warp * 0.65);
  float edge = mix(0.68, 0.24, saturate1(coverage));
  return smoothstep(edge, edge + 0.32, shape);
}

void main() {
  vec3 dir = normalize(vDir);
  vec3 c;
  if (uUsePhotographicSky > 0.5) {
    // Rotate only around Y to keep the equirectangular horizon level at y = 0.
    float cs = cos(uSkyYaw);
    float sn = sin(uSkyYaw);
    vec3 hdrDir = normalize(vec3(dir.x * cs + dir.z * sn, max(dir.y, -0.025), -dir.x * sn + dir.z * cs));
    c = texture(uEquirectSky, equirectUv(hdrDir)).rgb;
    // Enrich daytime sky vibrancy: deepen cobalt zenith & crisp sky saturation.
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = max(vec3(0.0), mix(vec3(lum), c, 1.36));
    float zenithW = smoothstep(0.05, 0.75, dir.y);
    c = mix(c, c * vec3(0.78, 0.96, 1.24) + vec3(0.015, 0.08, 0.22), zenithW * 0.55);
  } else {
    c = skyRadiance(dir, uSunDir, uMoonDir, uCloudCoverage);
  }

  float el = uSunDir.y;
  float day = smoothstep(SKY_DAY_EL_LO, SKY_DAY_EL_HI, el);
  float sunsetBand = smoothstep(-0.16, -0.02, el) * (1.0 - smoothstep(0.04, 0.22, el));
  float mu = dot(dir, uSunDir);
  vec3 tint = sunTint(el);

  // 1. High-altitude wispy cirrus veil for atmospheric depth.
  if (dir.y > 0.02 && uCloudCoverage > 0.05) {
    vec2 cp = projectCloudShell(dir, 7.8);
    vec2 stretch = vec2(cp.x * 0.12 + cp.y * 0.08, cp.y * 0.35 - cp.x * 0.15) + vec2(uCloudTime * 0.02, 0.0);
    float cirrus = cloudFbm(stretch);
    float cirrusMask = smoothstep(0.38, 0.76, cirrus) * smoothstep(0.02, 0.18, dir.y) * 0.36 * saturate1(uCloudCoverage * 1.2);
    vec3 cirrusDay = tint * 1.25 + vec3(0.22);
    vec3 cirrusSunset = vec3(1.05, 0.45, 0.32) * (0.65 + 0.55 * saturate1(mu * 0.5 + 0.5));
    vec3 cirrusCol = mix(vec3(0.22, 0.28, 0.42), mix(cirrusDay, cirrusSunset, sunsetBand), day);
    c = mix(c, cirrusCol, cirrusMask);
  }

  // 2. Sculpted 3D-lit cumulus & stratocumulus deck with Beer-Powder silver linings.
  if (dir.y > -0.01 && uCloudCoverage > 0.02) {
    vec2 p = projectCloudShell(dir, 2.3);
    float dens = cumulusDensity(p, uCloudCoverage, uCloudTime);
    if (dens > 0.002) {
      vec2 sunStep = normalize(uSunDir.xz + vec2(1e-4, 0.0));
      float dSun1 = cumulusDensity(p + sunStep * 0.45, uCloudCoverage, uCloudTime);
      float dSun2 = cumulusDensity(p + sunStep * 1.35, uCloudCoverage, uCloudTime);
      float sunTrans = exp(-(dSun1 * 0.7 + dSun2 * 0.5) * 2.4);
      float powder = 1.0 - exp(-dens * 3.2);
      float mie = pow(saturate1(mu), 8.0) * 0.65 + pow(saturate1(mu), 36.0) * 1.25;

      vec3 dayCool = vec3(0.46, 0.60, 0.82);
      vec3 sunsetCool = vec3(0.42, 0.22, 0.38);
      vec3 ambientCool = mix(vec3(0.06, 0.08, 0.12), mix(dayCool, sunsetCool, sunsetBand), day);
      vec3 dayTop = tint * (1.45 + mie) + vec3(0.30);
      vec3 sunsetTop = vec3(1.15, 0.48, 0.18) * (0.95 + mie * 0.85) + vec3(0.18, 0.06, 0.10);
      vec3 litTop = mix(vec3(0.10, 0.12, 0.16), mix(dayTop, sunsetTop, sunsetBand), day);
      vec3 cloudCol = mix(ambientCool, litTop, saturate1(sunTrans * (0.48 + 0.82 * powder)));

      // Soften clouds smoothly into atmospheric mist right on the horizon.
      float horizonFade = smoothstep(-0.01, 0.075, dir.y);
      c = mix(c, cloudCol, dens * horizonFade * 0.92);
    }
  }

  // 3. Dramatic atmospheric coastal mist & misty wisps banking along the horizon.
  float mistBand = exp(-max(dir.y, 0.0) * 14.5);
  float azAngle = atan(dir.z, dir.x);
  float mistWisp = valueNoise(vec2(azAngle * 3.5 + uCloudTime * 0.012, dir.y * 16.0 - uCloudTime * 0.008));
  float mistLayer = saturate1(mistBand * (0.52 + 0.48 * mistWisp));
  vec3 dayMist = uFogColor * 1.02 + vec3(0.14, 0.24, 0.32);
  vec3 sunsetMist = mix(vec3(0.32, 0.18, 0.36), vec3(0.95, 0.42, 0.18), pow(saturate1(mu * 0.5 + 0.5), 2.2));
  vec3 baseMist = mix(vec3(0.05, 0.07, 0.10), mix(dayMist, sunsetMist, sunsetBand), day);
  vec3 sunBloom = tint * pow(saturate1(mu * 0.5 + 0.5), 4.0) * (0.36 + 0.45 * sunsetBand) * day;
  vec3 mistCol = baseMist + sunBloom;
  // Blend mist smoothly with the slab distance fog.
  float slabFog = clamp((80.0 / max(dir.y, 0.015) - uFogNear) / max(uFogFar - uFogNear, 1.0), 0.0, 1.0);
  float totalMist = max(mistLayer * 0.68, slabFog * 0.72);
  // Keep sunset horizon glowing rather than muted grey-blue.
  c = mix(c, mistCol, saturate1(totalMist) * (1.0 - 0.35 * sunsetBand));
  c = mix(c * 0.6, c, smoothstep(-0.04, 0.015, dir.y));

#ifdef TONEMAP
  c = finish(c);
#endif
  fragColor = vec4(c, 1.0);
}
