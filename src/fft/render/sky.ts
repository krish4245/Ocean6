/**
 * Procedural sky (spec §1.7). One analytic shader serves two purposes:
 *  - rendered by a `CubeCamera` into a 128² cubemap whenever timeOfDay or
 *    cloudCoverage changes (the water's reflection source, linear);
 *  - drawn directly as the visible skybox (tonemapped + sRGB).
 * Sun direction from timeOfDay: elevation = sin((t − 6)/12 · π), azimuth fixed.
 * The moon shares the sun's azimuth (so its glitter path faces the default
 * camera) and climbs as the sun sinks: highest (~17°) at midnight.
 */
import * as THREE from "three";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { withCommon } from "./shaders/include";
import { SKY } from "./skyConstants";
import skyVert from "./shaders/sky.vert.glsl?raw";
import skyFrag from "./shaders/sky.frag.glsl?raw";

const CUBE_SIZE = 128;
/** Radians; the sun sits toward −z (in front of a camera looking down −z). */
const SUN_AZIMUTH = 2.75;

const AMB_ZENITH_DAY = new THREE.Color(...SKY.zenithDay);
const AMB_HORIZON_DAY = new THREE.Color(...SKY.horizonDay);
const AMB_ZENITH_NIGHT = new THREE.Color(...SKY.zenithNight);
const AMB_HORIZON_NIGHT = new THREE.Color(...SKY.horizonNight);
const AMB_GROUND_NIGHT = new THREE.Color(0.02, 0.05, 0.07);
const SUN_TINT_HIGH = new THREE.Color(...SKY.sunTintHigh);
const SUN_TINT_LOW = new THREE.Color(...SKY.sunTintLow);

export function sunDirectionFromTime(timeOfDay: number, out = new THREE.Vector3()): THREE.Vector3 {
  const y = Math.sin(((timeOfDay - 6) / 12) * Math.PI);
  const horizontal = Math.sqrt(Math.max(0, 1 - y * y));
  return out.set(horizontal * Math.sin(SUN_AZIMUTH), y, horizontal * Math.cos(SUN_AZIMUTH)).normalize();
}

const MOON_RISE_EL = SKY.moonRiseEl;
const MOON_FULL_EL = SKY.moonFullEl;

/** Moon direction for the sun's elevation: on the horizon as it rises, ~17° at midnight. */
export function moonDirectionFromSun(sunDir: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
  const y = 0.3 * Math.min(1, Math.max(0, (sunDir.y - MOON_RISE_EL) / (-1 - MOON_RISE_EL)));
  const horizontal = Math.sqrt(Math.max(0, 1 - y * y));
  return out.set(horizontal * Math.sin(SUN_AZIMUTH), y, horizontal * Math.cos(SUN_AZIMUTH)).normalize();
}

/** Moonlight strength (0–1) for the sun's elevation. */
export function moonIntensityFromSun(sunDir: THREE.Vector3): number {
  const t = Math.min(1, Math.max(0, (sunDir.y - MOON_RISE_EL) / (MOON_FULL_EL - MOON_RISE_EL)));
  return t * t * (3 - 2 * t);
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** The scene's fog as shared sky-shader uniforms (colour kept linear). */
interface FogUniforms {
  color: { value: THREE.Color };
  near: { value: number };
  far: { value: number };
}

function makeSkyMaterial(
  tonemap: boolean,
  sunDir: THREE.Vector3,
  moonDir: THREE.Vector3,
  coverage: { value: number },
  fog: FogUniforms,
  equirectSky: { value: THREE.Texture | null },
  usePhotographicSky: { value: number },
  skyYaw: { value: number },
  cloudTime: { value: number },
): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: skyVert,
    fragmentShader: withCommon(skyFrag),
    defines: tonemap ? { TONEMAP: 1 } : {},
    uniforms: {
      uSunDir: { value: sunDir },
      uMoonDir: { value: moonDir },
      uCloudCoverage: coverage,
      uFogColor: fog.color,
      uFogNear: fog.near,
      uFogFar: fog.far,
      uEquirectSky: equirectSky,
      uUsePhotographicSky: usePhotographicSky,
      uSkyYaw: skyYaw,
      uCloudTime: cloudTime,
    },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
  });
}

export class Sky {
  readonly sunDirection = new THREE.Vector3(0, 1, 0);
  readonly moonDirection = new THREE.Vector3(0, 1, 0);
  readonly skybox: THREE.Mesh;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly target: THREE.WebGLCubeRenderTarget;
  private readonly cubeCamera: THREE.CubeCamera;
  private readonly cubeScene: THREE.Scene;
  private readonly usePhotographicSky = { value: 0 };
  private readonly equirectSky: { value: THREE.Texture | null } = { value: null };
  private readonly skyYaw = { value: 0 };
  private readonly cloudTime = { value: 0 };
  private photographicTexture: THREE.DataTexture | null = null;
  private readonly photographicSunDirection = new THREE.Vector3();
  private readonly photographicHorizon = new THREE.Color(0.45, 0.62, 0.78);
  private readonly coverage = { value: 0 };
  private readonly fog: FogUniforms = {
    color: { value: new THREE.Color(1, 1, 1) },
    near: { value: 0 },
    far: { value: 1e9 },
  };
  private lastTime = NaN;
  private lastCoverage = NaN;
  private lastFog = "";
  private lastCloudBake = -1e9;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.target = new THREE.WebGLCubeRenderTarget(CUBE_SIZE, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.cubeCamera = new THREE.CubeCamera(0.1, 10, this.target);
    this.cubeScene = new THREE.Scene();
    const geo = new THREE.BoxGeometry(2, 2, 2);
    const inner = new THREE.Mesh(
      geo,
      makeSkyMaterial(
        false,
        this.sunDirection,
        this.moonDirection,
        this.coverage,
        this.fog,
        this.equirectSky,
        this.usePhotographicSky,
        this.skyYaw,
        this.cloudTime,
      ),
    );
    inner.frustumCulled = false;
    this.cubeScene.add(inner);

    this.skybox = new THREE.Mesh(
      geo,
      makeSkyMaterial(
        true,
        this.sunDirection,
        this.moonDirection,
        this.coverage,
        this.fog,
        this.equirectSky,
        this.usePhotographicSky,
        this.skyYaw,
        this.cloudTime,
      ),
    );
    this.skybox.frustumCulled = false;
    this.skybox.renderOrder = -1;
  }

  get cubemap(): THREE.CubeTexture {
    return this.target.texture;
  }

  /** Moonlight strength (0 by day, 1 at night). */
  get moonIntensity(): number {
    return moonIntensityFromSun(this.sunDirection);
  }

  /**
   * Linear colour of direct sunlight for the current elevation — the
   * shader's `sunTint` (warm near the horizon, gone below it).
   */
  sunColor(out = new THREE.Color()): THREE.Color {
    const el = this.sunDirection.y;
    const warm = 1 - smoothstep(0, SKY.sunWarmEl, el);
    const s = smoothstep(SKY.sunFadeEl, 0, el);
    return out.copy(SUN_TINT_HIGH).lerp(SUN_TINT_LOW, warm * warm).multiplyScalar(s);
  }

  /**
   * Ambient sky / ground colours (linear) for a hemisphere light: the
   * shader's zenith and horizon gradient at the current sun elevation, the
   * ground a dim sea-blue.
   */
  ambient(out = { sky: new THREE.Color(), ground: new THREE.Color() }): { sky: THREE.Color; ground: THREE.Color } {
    const el = this.sunDirection.y;
    const day = smoothstep(SKY.dayElLo, SKY.dayElHi, el);
    const zenith = out.sky.copy(AMB_ZENITH_NIGHT).lerp(AMB_ZENITH_DAY, day);
    const horizon = out.ground.copy(AMB_HORIZON_NIGHT).lerp(AMB_HORIZON_DAY, day);
    zenith.lerp(horizon, 0.5);
    horizon.multiplyScalar(0.35).lerp(AMB_GROUND_NIGHT, 0.5);
    return out;
  }

  /** Average linear sky colour near the horizon (for distant vegetation fog matching). */
  horizonColor(out = new THREE.Color()): THREE.Color {
    if (this.usePhotographicSky.value > 0.5) return out.copy(this.photographicHorizon);
    const el = this.sunDirection.y;
    const day = smoothstep(SKY.dayElLo, SKY.dayElHi, el);
    return out.copy(AMB_HORIZON_NIGHT).lerp(AMB_HORIZON_DAY, day);
  }

  /** Bumped every time the cubemap / sun / moon are re-rendered; consumers re-bind on change. */
  version = 0;

  /** Force the next `update` to re-render (e.g. after a WebGL context restore). */
  invalidate(): void {
    this.lastTime = NaN;
    this.lastCoverage = NaN;
    this.lastFog = "";
    this.lastCloudBake = -1e9;
  }

  /** Load a CC0 photographic sky and align its sun with the active sun light. */
  async loadPhotographic(url: string): Promise<void> {
    try {
      const hdr = await new HDRLoader().loadAsync(url);
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      hdr.minFilter = THREE.LinearFilter;
      hdr.magFilter = THREE.LinearFilter;
      hdr.generateMipmaps = false;
      this.photographicSunDirection.copy(findBrightSkyDirection(hdr));
      this.photographicHorizon.copy(sampleHorizonColor(hdr));
      this.photographicTexture = hdr;
      this.equirectSky.value = hdr;
      this.usePhotographicSky.value = 1;
      this.lastTime = NaN;
    } catch (err) {
      // The procedural sky remains a complete offline fallback.
      console.warn(`Photographic sky unavailable: ${String(err)}`);
    }
  }

  /** Re-render the cubemap when inputs change or slowly as clouds drift with wind. */
  update(timeOfDay: number, cloudCoverage: number, fog: { color: string; near: number; far: number }, simTime = 0): void {
    this.cloudTime.value = simTime;
    const fogKey = `${fog.color}/${fog.near}/${fog.far}`;
    const inputsChanged = timeOfDay !== this.lastTime || cloudCoverage !== this.lastCoverage || fogKey !== this.lastFog;
    if (!inputsChanged) return;
    this.version++;
    this.lastTime = timeOfDay;
    this.lastCoverage = cloudCoverage;
    this.lastFog = fogKey;
    this.lastCloudBake = simTime;
    sunDirectionFromTime(timeOfDay, this.sunDirection);
    moonDirectionFromSun(this.sunDirection, this.moonDirection);
    this.coverage.value = cloudCoverage;
    this.fog.color.value.set(fog.color);
    this.fog.near.value = fog.near;
    this.fog.far.value = fog.far;
    // The photographed sky is useful only near its captured sun elevation.
    // Keep the requested solar position authoritative for the water and lights.
    if (this.photographicTexture && Math.abs(this.sunDirection.y - this.photographicSunDirection.y) < 0.06) {
      const hdr = this.photographicSunDirection;
      const simAz = Math.atan2(this.sunDirection.x, this.sunDirection.z);
      const hdrAz = Math.atan2(hdr.x, hdr.z);
      this.skyYaw.value = hdrAz - simAz;
      this.usePhotographicSky.value = 1;
    } else {
      this.skyYaw.value = 0;
      this.usePhotographicSky.value = 0;
    }
    this.cubeCamera.quaternion.identity();
    this.cubeCamera.update(this.renderer, this.cubeScene);
  }

  dispose(): void {
    this.target.dispose();
    (this.skybox.material as THREE.Material).dispose();
    this.skybox.geometry.dispose();
    this.cubeScene.traverse((o) => {
      if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose();
    });
    this.photographicTexture?.dispose();
  }
}

/** Find the brightest pixel in the upper equirectangular hemisphere (the sun disc). */
function findBrightSkyDirection(texture: THREE.DataTexture): THREE.Vector3 {
  const image = texture.image as { data: Float32Array | Uint16Array; width: number; height: number };
  const { data, width, height } = image;
  const channel = (i: number): number =>
    texture.type === THREE.HalfFloatType ? THREE.DataUtils.fromHalfFloat(data[i]!) : data[i]!;
  let bestX = Math.floor(width / 2);
  let bestY = Math.floor(height * 0.2);
  let brightest = -Infinity;
  for (let y = 0; y < Math.floor(height / 2); y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const luminance = channel(i) * 0.2126 + channel(i + 1) * 0.7152 + channel(i + 2) * 0.0722;
      if (luminance > brightest) {
        brightest = luminance;
        bestX = x;
        bestY = y;
      }
    }
  }
  const u = (bestX + 0.5) / width;
  const imageV = (bestY + 0.5) / height;
  const v = texture.flipY ? 1 - imageV : imageV;
  const azimuth = (u - 0.5) * Math.PI * 2;
  const elevation = (v - 0.5) * Math.PI;
  const horizontal = Math.cos(elevation);
  return new THREE.Vector3(horizontal * Math.cos(azimuth), Math.sin(elevation), horizontal * Math.sin(azimuth)).normalize();
}

/** Sample mean linear RGB just above the equirectangular horizon (~2° elevation). */
function sampleHorizonColor(texture: THREE.DataTexture): THREE.Color {
  const image = texture.image as { data: Float32Array | Uint16Array; width: number; height: number };
  const { data, width, height } = image;
  const channel = (i: number): number =>
    texture.type === THREE.HalfFloatType ? THREE.DataUtils.fromHalfFloat(data[i]!) : data[i]!;
  // ~2 degrees above equator.
  const targetV = 0.5 + 2 / 180;
  const imageV = texture.flipY ? 1 - targetV : targetV;
  const y = Math.min(height - 1, Math.max(0, Math.floor(imageV * height)));
  let r = 0;
  let g = 0;
  let b = 0;
  const step = Math.max(1, Math.floor(width / 64));
  let count = 0;
  for (let x = 0; x < width; x += step) {
    const i = (y * width + x) * 4;
    r += Math.min(channel(i), 2.5);
    g += Math.min(channel(i + 1), 2.5);
    b += Math.min(channel(i + 2), 2.5);
    count++;
  }
  const aces = (x: number): number => {
    const a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
    return Math.min(1, Math.max(0, (x * (a * x + b)) / (x * (c * x + d) + e)));
  };
  return new THREE.Color(aces(r / count), aces(g / count), aces(b / count));
}
