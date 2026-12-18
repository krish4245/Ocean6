precision highp float;
precision highp samplerCube;

//#include common

in vec3 vWorld;
in vec3 vNormal;
in float vDist;

uniform samplerCube uSky;
uniform vec3 uSunDir;
uniform float uSunIntensity;
uniform float uSunElevation;
uniform float uTime;
uniform float uLinearOut;

out vec4 fragColor;

const vec3 CORAL_SAND = vec3(0.64, 0.60, 0.48);
const vec3 REEF_ROCK = vec3(0.36, 0.37, 0.28);
const vec3 SEAGRASS = vec3(0.14, 0.29, 0.14);

void main() {
  vec3 n = normalize(vNormal);
  vec2 xz = vWorld.xz;
  float y = vWorld.y;

  // Fine sand ripples and organic seabed patches locked to world coordinates.
  float ripple = 0.5 + 0.5 * sin(xz.x * 3.8 + xz.y * 1.7 + valueNoise(xz * 0.45) * 4.0);
  float patchN = valueNoise(xz * 0.065 + 2.3) * 0.6 + valueNoise(xz * 0.22 - 4.1) * 0.4;
  float fineN = valueNoise(xz * 1.8 + 9.0);

  vec3 sand = CORAL_SAND * (0.90 + 0.14 * ripple) * (0.92 + 0.14 * fineN);
  // Reef limestone outcrops on raised banks.
  float rockMask = smoothstep(-4.4, -3.1, y + (patchN - 0.5) * 1.1);
  vec3 rock = REEF_ROCK * (0.78 + 0.42 * fineN);
  vec3 albedo = mix(sand, rock, rockMask);

  // Seagrass beds in mid-depth sandy pockets.
  float grassBand = smoothstep(-7.6, -5.8, y) * (1.0 - smoothstep(-4.6, -3.7, y));
  float grassMask = grassBand * smoothstep(0.56, 0.78, patchN) * (1.0 - rockMask);
  albedo = mix(albedo, SEAGRASS * (0.75 + 0.45 * fineN), grassMask * 0.85);

  // Sun + sky ambient + animated underwater caustics web.
  vec3 l = normalize(uSunDir);
  vec3 sunCol = sunTint(uSunElevation) * uSunIntensity;
  float nDotL = max(dot(n, l), 0.15);
  vec3 skyUp = texture(uSky, vec3(0.0, 1.0, 0.0)).rgb;

  vec2 cUv = (xz + l.xz * uTime * 0.55) * 0.32;
  float c = caustics(cUv, uTime);
  float causticFade = 1.0 - smoothstep(45.0, 150.0, vDist);
  float causticBoost = 1.0 + min(c, 2.4) * 0.65 * causticFade * max(l.y, 0.2);

  vec3 light = (sunCol * nDotL * 0.95 + skyUp * 0.72) * causticBoost;
  vec3 colour = albedo * light;

  fragColor = vec4(uLinearOut > 0.5 ? colour : finish(colour), 1.0);
}
