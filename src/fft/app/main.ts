/**
 * Demo bootstrap: renderer, scene, Ocean, cameras, GUI, HUD, loading
 * sequence, RAF loop. Exposes `window.__app` for the e2e tests.
 */
import * as THREE from "three";
import { cloneParams, DEFAULT_PARAMS, tierConfig, type OceanParams, type QualityTier } from "../core/params";
import { GpuTimer } from "../gpu/gpuTimer";
import { hasHeightReadback } from "../render/cascadeTextures";
import { Ocean } from "../render/ocean";
import { ReefSeafloor } from "../render/reef";
import { SunShafts } from "../render/sunShafts";
import { CinematicPost } from "../render/cinematicPost";
import { Underwater } from "../render/underwater";
import { BoatSelection } from "./assets/boatSelection";
import type { Boat } from "./assets/boatSelection";
import { Buoyancy } from "./buoyancy";
import { RainSystem, type RainFrame } from "./rain/rainSystem";
import { SpraySystem, type SprayBowSource, type SprayFrame } from "./spray/spraySystem";
import { Wake } from "./wake";
import { FoamTrail } from "./fx/foamTrail";
import { SurfaceWildlife } from "./fx/surfaceWildlife";
import { BowSheet } from "./fx/bowSheet";
import { CameraRig, MODE_INDEX, type CameraMode } from "./cameras";
import { BoatAudio } from "./audio";
import { OceanActivities } from "./activities";
import { WaterRamps } from "./ramps";
import { StuntTracker } from "./stunts";
import { formatLoss, formatPreviousLoss, GpuWatch, loadLoss, saveLoss } from "./gpuWatch";
import { Gui } from "./gui";
import { Hud, type HudStats } from "./hud";
import { LoadingOverlay, nextFrame } from "./loading";
import { FRAME_BUDGET_MS, FrameBudget } from "./performance";
import { INITIAL_PRESET, PRESET_NAMES, PRESETS, getPath, presetParams, setPath } from "./presets";
import "./styles.css";

interface AppApi {
  ready: Promise<void>;
  params: () => OceanParams;
  setParam: (path: string, v: unknown) => Promise<void>;
  setPreset: (name: string) => Promise<void>;
  setQuality: (tier: QualityTier) => Promise<void>;
  setMode: (m: CameraMode) => Promise<void>;
  setBoat: (kind: Boat) => Promise<void>;
  setFishEnabled: (enabled: boolean) => Promise<void>;
  triggerSurfaceJump: () => boolean;
  setRenderScale: (scale: number) => Promise<void>;
  frame: () => Promise<void>;
  /**
   * Deterministic driver for tests: pause the RAF loop and run `frames`
   * ticks of exactly `dt` seconds each (default one), then resume RAF.
   * Key state set before the call (keyboard.down) is read by every tick.
   */
  step: (dt: number, frames?: number) => Promise<void>;
  /** `step(dt, round(seconds / dt))` — advance the sim by `seconds` of fixed-dt ticks. */
  advance: (seconds: number, dt?: number) => Promise<void>;
  /** Sim clock in seconds (the sum of the dts ticked so far). */
  simTime: () => number;
  stats: () => HudStats;
  /** Switch the GPU section timer (off by default; `?gpuTimer=1` in the URL turns it on at boot). */
  setGpuTimer: (on: boolean) => Promise<void>;
  /** True between `webglcontextlost` and the rebuild that follows `webglcontextrestored`. */
  contextLost: () => boolean;
  /** The lost-context breadcrumbs: the stage in progress, frames since the mode switch, the GPU string. */
  gpuWatch: () => { stage: string; frame: number; mode: string; lostAt: string | null; gpu: string };
  camera: () => { position: [number, number, number]; mode: CameraMode };
  /** Teleport the camera (switches to fly mode so nothing pulls it back). */
  setCameraPosition: (p: [number, number, number]) => Promise<void>;
  /** True while the camera is below the water surface. */
  underwater: () => boolean;
  /** Point the (fly) camera along a world direction. */
  setCameraDirection: (d: [number, number, number]) => Promise<void>;
  /** Sun-shaft state: refracted sun on screen (uv, v down) and the pass strength (0 = off). */
  sunShafts: () => { sunUv: [number, number]; strength: number; sunDir: [number, number, number] };
  /** Spray particle counts (live readback): all, breaking-crest, bow. */
  spray: () => { alive: number; crest: number; bow: number; capacity: number };
  /** Rain (spec §1.16): streaks drawn, ripples stamped, intensity in force. */
  rain: () => { streaks: number; ripples: number; intensity: number };
  hull: () => { position: [number, number, number]; waterHeight: number };
  /** Ship state: speed m/s along the heading; pitch/roll/heading radians. */
  ship: () => { speed: number; pitch: number; roll: number; heading: number; model: "gltf" | "procedural" | "reference" };
  /** Resolves once the ship and palm assets have loaded or fallen back (spec §1.15). */
  assetsReady: Promise<void>;
  /** Stunt score & count. */
  stunts: () => { score: number; count: number; ramps: number };
  /** Island dressing (kept zeroed since island was removed for max FPS). */
  vegetation: () => { palms: number; rocks: number; model: "gltf" | "procedural" };
  /** Wake field (max |height| m, max foam) over a 4×4 block at world offset (dx, dz) from the hull. */
  wakeSample: (dx: number, dz: number) => { height: number; foam: number };
  /** Store the current frame's pixels under a name (read on the next frame). */
  snapshot: (name: string) => Promise<void>;
  /** Mean absolute RGB difference (0–255) between two snapshots. */
  diff: (a: string, b: string) => number;
  /** RGBA (0–255) of the last rendered frame at normalised (u, v), v down. */
  pixel: (u: number, v: number) => Promise<[number, number, number, number]>;
  /**
   * Luminance (0–255) down the screen column at normalised `u`, top row
   * first — one `readPixels` of a 1-pixel-wide strip. The cheap way to
   * measure vertical high-frequency energy (rain streaks) from a test.
   */
  column: (u: number) => Promise<number[]>;
  preset: () => string;
}

declare global {
  interface Window {
    __app: AppApi;
  }
}

/** Thrown when the GPU cannot run the demo; the loading overlay shows the message. */
class UnsupportedError extends Error {}

/**
 * Every pass renders into float targets, which WebGL2 only guarantees with
 * `EXT_color_buffer_float` (absent on some Android / older Intel / software
 * GL). Without it three's framebuffers come up incomplete and the ocean is
 * silently black. (`OES_texture_float_linear` is optional: `gpu/targets`
 * falls back to nearest filtering.)
 */
function requireCapabilities(renderer: THREE.WebGLRenderer): void {
  if (!renderer.capabilities.isWebGL2) throw new UnsupportedError("This demo needs WebGL2.");
  if (!renderer.extensions.has("EXT_color_buffer_float")) {
    throw new UnsupportedError("This demo needs WebGL2 with float render targets (EXT_color_buffer_float), which this GPU or browser does not provide.");
  }
}

async function boot(loading: LoadingOverlay): Promise<void> {
  const root = document.getElementById("app") as HTMLElement;
  const ui = document.getElementById("ui") as HTMLElement;

  // 1. Water: renderer + simulation.
  await loading.next();
  const query = new URLSearchParams(location.search);
  let renderer: THREE.WebGLRenderer;
  // The browser's own reason for a refused context (a site blocked after a
  // GPU crash, a blocklisted driver) arrives as an event, not in the throw.
  const canvas = document.createElement("canvas");
  let creationError = "";
  canvas.addEventListener("webglcontextcreationerror", (e) => {
    creationError = (e as WebGLContextEvent).statusMessage;
  });
  try {
    // Disabling MSAA on the full-screen water surface yields a large FPS boost
    // across integrated and laptop GPUs without hurting mipmapped waves.
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
  } catch (err) {
    const previous = loadLoss();
    throw new UnsupportedError(
      [`This demo needs WebGL2, which this browser could not create.`, creationError || String(err), previous ? formatPreviousLoss(previous) : ""]
        .filter(Boolean)
        .join("\n\n"),
    );
  }
  requireCapabilities(renderer);
  // Breadcrumbs for a lost context: `?diag=1` probes every frame, not only
  // the first ones after a mode switch.
  const watch = new GpuWatch(renderer, query.get("diag") === "1" ? Infinity : undefined);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  const budget = new FrameBudget();
  let userDprCap = Infinity;
  let params = presetParams(INITIAL_PRESET, DEFAULT_PARAMS);
  const maxDpr = (): number => Math.min(window.devicePixelRatio || 1, tierConfig(params.quality).dprCap, userDprCap);
  let dpr = maxDpr() * budget.scale;
  const applyRenderScale = (): void => {
    const next = maxDpr() * budget.scale;
    if (Math.abs(next - dpr) < 0.001) return;
    dpr = next;
    renderer.setPixelRatio(dpr);
  };
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.domElement.id = "canvas";
  root.insertBefore(renderer.domElement, loading.el);

  renderer.info.autoReset = false;
  let presetName = INITIAL_PRESET;
  const scene = new THREE.Scene();
  const sceneFog = new THREE.Fog(params.fog.color, params.fog.near, params.fog.far);
  scene.fog = sceneFog;
  // GPU section timings (EXT_disjoint_timer_query_webgl2; no-op when absent).
  const gpuTimer = new GpuTimer(renderer);
  // Off by default: the queries cost 2–7 % of frame rate (docs/perf.md).
  // `?gpuTimer=1` or `__app.setGpuTimer(true)` turns them on.
  let userGpuTiming = query.get("gpuTimer") === "1";
  gpuTimer.enabled = userGpuTiming || budget.benchmarking;
  const ocean = new Ocean(renderer, params, { timer: gpuTimer });
  scene.add(ocean);
  // Give the glTF boat, palms and rocks the same HDR sky that the water reflects.
  scene.environment = ocean.sky.cubemap;
  scene.environmentIntensity = 1.0;
  if (!hasHeightReadback(ocean.sim)) throw new Error("simulation has no height readback (buoyancy)");
  const sim = ocean.sim;
  let fftMiB = estimateFftMiB(sim.cascades);
  await nextFrame();

  // 2. Environment: hull, lights, cameras.
  await loading.next();
  const buoyancy = new Buoyancy(sim);
  // The camera's own surface sampler: in boat / probe modes `buoyancy`
  // reads the block around the hull, and a camera outside it would get the
  // block's clamped edge (a false "underwater"). Separate readback slots.
  const cameraBuoyancy = new Buoyancy(sim, { slotBase: 1000 });
  const ramps = new WaterRamps();
  scene.add(ramps);
  const activities = new OceanActivities();
  scene.add(activities);
  const rig = new CameraRig(renderer.domElement, window.innerWidth / window.innerHeight, buoyancy, ramps);
  scene.add(rig.hull, rig.hull.probes);
  const wildlife = new SurfaceWildlife(ramps);
  const wildlifeWater = { heightAt: (x: number, z: number) => buoyancy.covers(x, z) ? buoyancy.heightAt(x, z) : 0 };
  scene.add(wildlife.group);
  // Boat files load on selection. The physics proxy stays fixed for every skin.
  const boatAssetReady = Promise.resolve();
  const boats = new BoatSelection(rig.hull, renderer, root);
  window.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() === "b" && !e.repeat && !(e.target instanceof HTMLSelectElement)) boats.cycle();
  });
  const wake = new Wake(renderer);
  scene.add(wake.debug);
  const foamTrail = new FoamTrail();
  const bowSheet = new BowSheet();
  scene.add(foamTrail.points, bowSheet);
  // Spray (spec §1.14): crest + bow particles, drawn after the water.
  const spray = new SpraySystem(renderer);
  scene.add(spray.points);
  // Rain (spec §1.16): the streak curtain, drawn last; its ripple field is
  // bound to the water each tick.
  const rain = new RainSystem(renderer);
  scene.add(rain.mesh);
  rig.onModeChange((m) => {
    watch.modeChanged(m);
    if (m !== "boat") {
      wake.reset();
      foamTrail.reset();
      ocean.material.setWake(null);
    }
    spray.reset();
    rain.reset();
  });
  const sun = new THREE.DirectionalLight(0xffffff, 2.5);
  const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x24405a, 0.8);
  scene.add(sun, hemi);
  // Sun shadow map (spec §1.15): masts and sails shadow the deck. 1024²,
  // a ±70 m box around the chase camera, refreshed by hand once per tick in
  // boat mode (the ship is the only caster; nothing else receives).
  // Sun shadow map: only enabled on high+ quality tiers so medium runs >60 FPS everywhere.
  const useShadows = tierConfig(params.quality).shadowSize > 0;
  renderer.shadowMap.enabled = useShadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  sun.castShadow = useShadows;
  sun.shadow.mapSize.set(tierConfig(params.quality).shadowSize || 512, tierConfig(params.quality).shadowSize || 512);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -9;
  sun.shadow.camera.right = sun.shadow.camera.top = 9;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 220;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.035;
  // Every lit material samples the map whether or not it receives shadows,
  // so it must exist from the first render; after that only boat mode
  // (the only mode with a receiver in the box) refreshes it.
  renderer.shadowMap.needsUpdate = true;
  const underwater = new Underwater();
  scene.add(underwater.mesh);
  const sunShafts = new SunShafts(renderer);
  const cinematicPost = new CinematicPost(renderer);
  // Endless 3D coral reef, boulders, and caustics seafloor (active on high+ tiers or underwater).
  const reef = new ReefSeafloor();
  reef.setParams(params);
  scene.add(reef);
  const audio = new BoatAudio();
  const stunts = new StuntTracker(root, () => {
    audio.playStuntChime();
  });
  rig.onModeChange((m) => {
    if (m !== "boat") stunts.reset();
  });
  const varietyOrder = ["calmAzure", "sunset", "viceNeon", "emeraldLagoon", "tropics", "fairWeather", "foggy", "storm"].filter((n) => PRESET_NAMES.includes(n));
  const dynamicCycleStopPresets = ["calmAzure", "tropics", "sunset", "viceNeon", "emeraldLagoon"];
  let dynamicColors = false;
  let dynamicPhase = 0;
  let dynamicTimer = 0;
  const dynColA = new THREE.Color();
  const dynColB = new THREE.Color();
  let toastTimer = 0;
  const toast = document.createElement("div");
  toast.style.cssText =
    "position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:30;padding:5px 14px;border-radius:999px;background:rgba(12,20,24,0.68);color:#e8f2ee;font:600 12px/1.2 system-ui,sans-serif;letter-spacing:0.08em;text-transform:uppercase;backdrop-filter:blur(10px);pointer-events:none;opacity:0;transition:opacity 0.25s ease;";
  root.appendChild(toast);
  const showToast = (text: string, ms = 1800): void => {
    toast.textContent = text;
    toast.style.opacity = "1";
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.style.opacity = "0";
    }, ms);
  };
  showToast("Shift: Nitro · Hit Rings & Ramps (+100 PTS) · G: Dynamic Colors · V/T: Presets", 4200);
  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    if (key === "m" && !e.repeat) {
      const muted = audio.toggleMute();
      showToast(muted ? "Audio Muted" : "Audio On");
    } else if (key === "p" && !e.repeat) {
      audio.setPaused(document.hidden || rig.photoMode);
    } else if (key === "g" && !e.repeat) {
      dynamicColors = !dynamicColors;
      showToast(dynamicColors ? "Dynamic Colors: ON" : "Dynamic Colors: OFF");
    } else if (key === "t" && !e.repeat) {
      dynamicColors = false;
      const target = presetName === "sunset" ? "calmAzure" : "sunset";
      void setPreset(target);
      showToast(PRESETS[target]?.label ?? target);
    } else if (key === "v" && !e.repeat && varietyOrder.length > 0) {
      dynamicColors = false;
      const idx = (varietyOrder.indexOf(presetName) + 1) % varietyOrder.length;
      const nextName = varietyOrder[idx]!;
      void setPreset(nextName);
      showToast(PRESETS[nextName]?.label ?? nextName);
    }
  });
  let isUnderwater = false;
  // "Buoyancy Probes": in boat mode the ship's sample points + force arrows;
  // otherwise a 5×5 grid of water-height markers around the camera.
  let probesOn = false;
  const probes = new THREE.Group();
  probes.visible = false;
  const probeGeo = new THREE.SphereGeometry(0.25, 8, 6);
  const probeMat = new THREE.MeshBasicMaterial({ color: 0xff5533 });
  for (let i = 0; i < 25; i++) probes.add(new THREE.Mesh(probeGeo, probeMat));
  scene.add(probes);
  await nextFrame();

  // 3. Sky.
  await loading.next();
  await boatAssetReady;
  await ocean.sky.loadPhotographic("/assets/kloppenheim_05_puresky_2k.hdr");
  // Start in the boat. There are no mode buttons or keyboard mode switches.
  rig.setMode("boat");
  ocean.sky.update(params.sky.timeOfDay, params.sky.cloudCoverage, params.fog);
  await nextFrame();

  // 4. Shaders.
  await loading.next();
  ocean.update(rig.camera, 0, 0);
  renderer.compile(scene, rig.camera);
  cinematicPost.render(scene, rig.camera, ocean.sky.sunDirection, 0, 0, false, 0, 0, "high", false);
  await nextFrame();

  // UI.
  const card = buildModeCard(ui, rig);
  const hud = new Hud(ui, card.fps, "GPU WebGL2", gpuTimer.supported);
  const gui = new Gui(ui, params, presetName, maxDpr(), "gpu" in navigator);
  wildlife.mountControls(gui.el.querySelector<HTMLElement>(".panel-body"), true);
  gui.setGpuTiming(userGpuTiming && gpuTimer.supported, gpuTimer.supported);
  const perfToggle = document.createElement("button");
  perfToggle.className = "performance-toggle";
  perfToggle.type = "button";
  perfToggle.textContent = "F3 · Performance";
  perfToggle.setAttribute("aria-expanded", "false");
  root.appendChild(perfToggle);
  const togglePerformance = (): void => {
    const open = ui.classList.toggle("is-open");
    perfToggle.setAttribute("aria-expanded", String(open));
    perfToggle.textContent = open ? "F3 · Close performance" : "F3 · Performance";
  };
  perfToggle.addEventListener("click", togglePerformance);
  window.addEventListener("keydown", (event) => {
    if (event.code === "F3" && !event.repeat) {
      event.preventDefault();
      togglePerformance();
    }
  });

  /** Sim clock (seconds); advanced by the tick, read by the rebuild too. */
  let simTime = 0;
  let rebuilding = false;
  const applyParams = (next: OceanParams): void => {
    params = next;
    const tier = tierConfig(params.quality);
    const shadowsOn = tier.shadowSize > 0;
    renderer.shadowMap.enabled = shadowsOn;
    sun.castShadow = shadowsOn;
    const shadowSize = tier.shadowSize || 512;
    if (sun.shadow.mapSize.x !== shadowSize || (!shadowsOn && sun.shadow.map)) {
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      sun.shadow.mapSize.set(shadowSize, shadowSize);
    }
    renderer.shadowMap.needsUpdate = true;
    ocean.setParams(params);
    fftMiB = estimateFftMiB(sim.cascades);
    applyRenderScale();
    gui.setPixelRatio(maxDpr());
    reef.setParams(params);
    sceneFog.color.set(params.fog.color);
    sceneFog.near = params.fog.near;
    sceneFog.far = params.fog.far;
    gui.sync(params);
  };

  /**
   * Rebuild the GPU side for `tier` behind the "rebuilding" pill. With
   * `force` the ocean is rebuilt even when the tier is unchanged (context
   * restore: the render-target contents are gone).
   */
  const rebuild = async (tier: QualityTier, force = false): Promise<void> => {
    if (rebuilding) return;
    rebuilding = true;
    if (force) {
      // Before any tick runs on the new context: the readback buffers,
      // fences and timer queries of the old one are dead objects now.
      ocean.contextRestored();
      wake.reset();
      ocean.material.setWake(null);
      gpuTimer.reset();
      watch.fill();
    }
    gui.setRebuilding(true);
    await nextFrame();
    await nextFrame();
    const next = cloneParams(params);
    next.quality = tier;
    applyParams(next);
    spray.reset();
    rain.reset();
    ocean.update(rig.camera, simTime, 0);
    renderer.compile(scene, rig.camera);
    await frame();
    gui.setRebuilding(false);
    rebuilding = false;
  };
  const setQuality = (tier: QualityTier): Promise<void> => {
    budget.setAuto(false);
    gui.setAutoQuality(false);
    gpuTimer.enabled = userGpuTiming;
    return rebuild(tier);
  };

  // WebGL context loss (spec §3): three stops rendering by itself; we pause
  // the simulation and readbacks, say so in the HUD, and on restore rebuild
  // through the quality path.
  let contextLost = false;
  renderer.domElement.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    contextLost = true;
    hud.setGpuLabel("GPU context lost");
    // What the frame was doing, on the overlay and kept for the next visit
    // (a browser that then refuses a context shows it on the gate).
    const report = watch.report(params.quality);
    saveLoss(report);
    console.warn(`WebGL context lost while: ${report.stage} (frame ${report.frame} of ${report.mode} mode) on ${report.gpu}`);
    loading.lost(formatLoss(report));
  });
  renderer.domElement.addEventListener("webglcontextrestored", () => {
    void rebuild(params.quality, true).then(() => {
      contextLost = false;
      hud.setGpuLabel("GPU WebGL2");
      loading.recovered();
    });
  });

  const setPreset = (name: string): Promise<void> => {
    dynamicColors = false;
    presetName = name;
    gui.setPreset(name);
    const next = presetParams(name, params);
    next.fresnel.ssr = params.fresnel.ssr;
    next.spray.enabled = params.spray.enabled;
    next.weather.rainEnabled = params.weather.rainEnabled;
    next.underwater.sunShafts = params.underwater.sunShafts;
    applyParams(next);
    return frame();
  };

  gui.onChange((e) => {
    switch (e.kind) {
      case "quality":
        void setQuality(e.tier);
        break;
      case "preset":
        void setPreset(e.name);
        break;
      case "param":
        {
          const next = setPath(params, e.path, e.value);
          if (e.path === "weather.rainEnabled" && e.value && next.weather.rain === 0) next.weather.rain = 0.45;
          applyParams(next);
        }
        break;
      case "pixelRatio":
        userDprCap = e.value;
        applyRenderScale();
        gui.setPixelRatio(maxDpr());
        break;
      case "autoQuality":
        budget.setAuto(e.value);
        gpuTimer.enabled = userGpuTiming || budget.benchmarking;
        break;
      case "gpuTiming":
        userGpuTiming = e.value;
        gpuTimer.enabled = userGpuTiming || budget.benchmarking;
        break;
      case "toggle":
        if (e.id === "buoyancyProbes") probesOn = e.value;
        else if (e.id === "wakeProbes") wake.debug.visible = e.value;
        break;
      case "sunShafts":
        applyParams(setPath(params, "underwater.sunShafts", e.value));
        break;
    }
  });

  window.addEventListener("resize", () => {
    applyRenderScale();
    gui.setPixelRatio(maxDpr());
    renderer.setSize(window.innerWidth, window.innerHeight);
    rig.camera.aspect = window.innerWidth / window.innerHeight;
    rig.camera.updateProjectionMatrix();
  });

  // RAF runs at display cadence; rendering is capped at 60 Hz.
  let lastNow = performance.now();
  let nextFrameAt = 0;
  let shadowTimer = 1 / 30;
  let wakeTimer = 1 / 60;
  let frameWaiters: (() => void)[] = [];
  let pendingSnapshot: string | null = null;
  let pendingPixel: { u: number; v: number; resolve: (p: [number, number, number, number]) => void } | null = null;
  let pendingColumn: { u: number; resolve: (c: number[]) => void } | null = null;
  const snapshots = new Map<string, Uint8Array>();
  const tmpDir = new THREE.Vector3();
  const tmpColor = new THREE.Color();
  const tmpAmbient = { sky: new THREE.Color(), ground: new THREE.Color() };
  // Per-frame inputs are mutated in place — the tick allocates nothing.
  const sprayBow: SprayBowSource = { samples: [], heading: 0, speed: 0 };
  const sprayFrame: SprayFrame = {
    dt: 0,
    params,
    cascades: sim.cascades,
    camera: rig.camera,
    sky: ocean.sky,
    bow: null,
    hidden: false,
    bufferHeight: 0,
  };
  const rainFrame: RainFrame = {
    dt: 0,
    t: 0,
    params,
    camera: rig.camera,
    sky: ocean.sky,
    hidden: false,
    bufferHeight: 0,
  };
  /** One sim + render step of `dt` seconds (RAF-timed live, fixed when driven). */
  const tick = (dt: number, intervalMs = dt * 1000, measure = true): void => {
    if (contextLost && !rebuilding) {
      // Nothing to draw into; keep the clock and the frame waiters moving.
      const waiters = frameWaiters;
      frameWaiters = [];
      for (const w of waiters) w();
      return;
    }
    // Wall-clock seconds: the sim applies `waves.animationSpeed` itself
    // (evolvePass / oceanCpu), so it must not be applied here as well.
    const simDt = rig.photoMode ? 0 : dt;
    simTime += simDt;
    const t0 = performance.now();
    renderer.info.reset();
    gpuTimer.poll();

    const boat = rig.mode === "boat";
    probes.visible = probesOn && !boat;
    rig.hull.probes.visible = probesOn && boat;
    const probeCentre = boat ? rig.hull.position : rig.camera.position;
    // Read back last frame's displacement strictly over the hull footprint.
    if ((boat || probes.visible) && !rig.photoMode) {
      watch.mark("hull height readback");
      buoyancy.update(probeCentre.x, probeCentre.z, boat ? rig.hull.physics.footprintRadius : 0);
    }
    rig.update(dt);
    boats.update(params.quality, rig.camera);
    wildlife.update(simDt, rig.hull, wildlifeWater, params.quality);
    if (boat && !rig.photoMode) {
      const h = rig.hull;
      const act = activities.update(dt, simTime, h.position.x, h.position.y, h.position.z);
      if (act.ringsHit > 0) {
        rig.triggerBoost(0.38, 6.5);
        const title = act.aerialRingsHit > 0 ? "AERIAL RING!" : "RING COLLECTED!";
        stunts.awardBonus(title, 100 * act.ringsHit, "NITRO +38% · SPEED SURGE", true);
      }
      if (act.padsHit > 0) {
        rig.triggerBoost(1.0, 9.5);
        stunts.awardBonus("TURBO BOOST PAD!", 50, "NITRO FULL · MAX SPEED", false);
      }
      const targetBearing = Math.atan2(-act.nearestDx, -act.nearestDz);
      let relAngle = targetBearing - h.heading;
      while (relAngle > Math.PI) relAngle -= Math.PI * 2;
      while (relAngle < -Math.PI) relAngle += Math.PI * 2;
      stunts.updateHudState(rig.nitro, -relAngle, act.nearestDist, act.nearestLabel);
      stunts.update(dt, h.physics, rig.lastWaterHeight);
      audio.update(dt, h.speed, h.physics.throttle, h.physics.body.angularVelocity.x);
    } else if (!rig.photoMode) {
      activities.update(dt, simTime, rig.camera.position.x, rig.camera.position.y, rig.camera.position.z);
      stunts.updateHudState(1, 0, 0, "");
    }
    if (dynamicColors) {
      dynamicPhase = (dynamicPhase + dt / 22) % dynamicCycleStopPresets.length;
      dynamicTimer += dt;
      // Update vibrant atmosphere once per ~1.1s so sky cubemap rebaking costs zero FPS.
      if (dynamicTimer >= 1.1) {
        dynamicTimer = 0;
        const idxA = Math.floor(dynamicPhase) % dynamicCycleStopPresets.length;
        const idxB = (idxA + 1) % dynamicCycleStopPresets.length;
        const tBlend = dynamicPhase - Math.floor(dynamicPhase);
        const st = tBlend * tBlend * (3 - 2 * tBlend);
        const pA = PRESETS[dynamicCycleStopPresets[idxA]!]!.patch;
        const pB = PRESETS[dynamicCycleStopPresets[idxB]!]!.patch;
        if (pA.sky?.timeOfDay !== undefined && pB.sky?.timeOfDay !== undefined) {
          params.sky.timeOfDay = THREE.MathUtils.lerp(pA.sky.timeOfDay, pB.sky.timeOfDay, st);
        }
        if (pA.sky?.cloudCoverage !== undefined && pB.sky?.cloudCoverage !== undefined) {
          params.sky.cloudCoverage = THREE.MathUtils.lerp(pA.sky.cloudCoverage, pB.sky.cloudCoverage, st);
        }
        if (pA.color?.waterColor && pB.color?.waterColor) {
          params.color.waterColor = `#${dynColA.set(pA.color.waterColor).lerp(dynColB.set(pB.color.waterColor), st).getHexString()}`;
        }
        if (pA.color?.transmissionColor && pB.color?.transmissionColor) {
          params.color.transmissionColor = `#${dynColA.set(pA.color.transmissionColor).lerp(dynColB.set(pB.color.transmissionColor), st).getHexString()}`;
        }
        if (pA.fog?.color && pB.fog?.color) {
          params.fog.color = `#${dynColA.set(pA.fog.color).lerp(dynColB.set(pB.fog.color), st).getHexString()}`;
        }
        if (pA.sss?.intensity !== undefined && pB.sss?.intensity !== undefined) {
          params.sss.intensity = THREE.MathUtils.lerp(pA.sss.intensity, pB.sss.intensity, st);
        }
        ocean.material.setParams(params);
        sceneFog.color.set(params.fog.color);
      }
    }
    watch.mark("ocean simulation");
    ocean.update(rig.camera, simTime, simDt);
    foamTrail.update(simDt, simTime, rig.hull, sim.cascades, params.quality, renderer.domElement.height, boat && !isUnderwater);
    bowSheet.update(rig.hull, rig.lastWaterHeight, simTime, boat && !isUnderwater);
    if (rig.mode === "boat") {
      const h = rig.hull;
      wakeTimer += dt;
      if (wakeTimer >= 1 / 45) {
        const wdt = Math.min(wakeTimer, 0.05);
        wakeTimer = 0;
        watch.mark("wake simulation");
        gpuTimer.begin("wake");
        wake.update(
          wdt,
          { x: h.position.x, z: h.position.z, heading: h.heading, speed: h.speed, length: h.length, beam: h.beam },
          h.position.y,
        );
        gpuTimer.end();
        const [wx, wz] = wake.origin;
        ocean.material.setWake(wake.texture, wx, wz, wake.size);
      }
    }
    if (probes.visible) {
      let i = 0;
      for (let gz = -2; gz <= 2; gz++) {
        for (let gx = -2; gx <= 2; gx++) {
          const x = probeCentre.x + gx * 3;
          const z = probeCentre.z + gz * 3;
          const m = probes.children[i++] as THREE.Object3D;
          m.position.set(x, buoyancy.heightAt(x, z), z);
        }
      }
    }
    // Underwater (spec §1.10): below the local surface height the skybox is
    // swapped for the water volume and the surface shades its underside.
    const cam = rig.camera.position;
    let depthBelow = 0;
    if (!boat && cam.y < 12) {
      watch.mark("camera height readback");
      cameraBuoyancy.update(cam.x, cam.z);
      const sampler = probes.visible && buoyancy.covers(cam.x, cam.z) ? buoyancy : cameraBuoyancy;
      depthBelow = sampler.heightAt(cam.x, cam.z) - cam.y;
      isUnderwater = depthBelow > 0;
    } else {
      isUnderwater = false;
    }
    ocean.material.setUnderwater(isUnderwater);
    watch.mark("spray");
    gpuTimer.begin("spray");
    sprayFrame.dt = simDt;
    sprayFrame.params = params;
    sprayFrame.cascades = sim.cascades;
    sprayFrame.hidden = isUnderwater;
    sprayFrame.bufferHeight = renderer.getContext().drawingBufferHeight;
    if (boat) {
      sprayBow.samples = rig.hull.samples;
      sprayBow.heading = rig.hull.heading;
      sprayBow.speed = rig.hull.speed;
      sprayBow.reference = rig.hull.modelKind === "reference" ? rig.hull : undefined;
      sprayFrame.bow = sprayBow;
    } else {
      sprayFrame.bow = null;
    }
    spray.update(sprayFrame);
    gpuTimer.end();
    // Rain (spec §1.16): skip GPU pass entirely on dry presets for max FPS.
    if (params.weather.rain > 0 && params.weather.rainEnabled) {
      watch.mark("rain");
      gpuTimer.begin("rain");
      rainFrame.dt = simDt;
      rainFrame.t = simTime;
      rainFrame.params = params;
      rainFrame.hidden = isUnderwater;
      rainFrame.bufferHeight = sprayFrame.bufferHeight;
      rain.update(rainFrame);
      const [rx, rz] = rain.fieldOrigin;
      ocean.material.setRain(rain.intensity > 0 ? rain.ripple.texture : null, rx, rz, rain.fieldSize, rain.intensity);
      gpuTimer.end();
    } else if (rain.intensity > 0) {
      rainFrame.params = params;
      rain.update(rainFrame);
      ocean.material.setRain(null, 0, 0, 1, 0);
    }
    watch.mark("underwater, lights");
    ocean.sky.skybox.visible = !isUnderwater;
    underwater.visible = isUnderwater;
    if (isUnderwater) {
      underwater.update(rig.camera, params, ocean.sky, simTime);
      sunShafts.update(rig.camera, ocean.sky, params, depthBelow, underwater.caustics, simTime);
    } else {
      sunShafts.strength = 0;
    }
    const highTier = params.quality === "high" || params.quality === "ultra" || params.quality === "max";
    if (highTier || isUnderwater) {
      reef.visible = true;
      reef.update(rig.camera, ocean.sky, simTime);
    } else {
      reef.visible = false;
    }
    ocean.sky.horizonColor(sceneFog.color);
    sceneFog.color.lerp(tmpColor.set(params.fog.color), 0.45);
    const shadowFocus = boat ? rig.hull.position : rig.camera.position;
    sun.position.copy(ocean.sky.sunDirection).multiplyScalar(100).add(shadowFocus);
    sun.target.position.copy(shadowFocus);
    sun.target.updateMatrixWorld();
    shadowTimer += dt;
    if (boat && highTier && shadowTimer >= 1 / 30) {
      renderer.shadowMap.needsUpdate = true;
      shadowTimer = 0;
    }
    const sunEl = ocean.sky.sunDirection.y;
    sun.intensity = 0.4 + 2.4 * Math.max(0, sunEl);
    hemi.intensity = 0.45 + 1.25 * Math.max(0, tmpDir.copy(ocean.sky.sunDirection).y);
    // Light colours from the sky so the ship sits in the same light as the water.
    ocean.sky.sunColor(sun.color).lerp(tmpColor.setRGB(0.55, 0.65, 0.9), 1 - smoothstep(-0.2, 0.05, sunEl));
    const ambient = ocean.sky.ambient(tmpAmbient);
    hemi.color.copy(ambient.sky).multiplyScalar(2.2).lerp(tmpColor.setRGB(0.8, 0.85, 0.95), 0.35);
    hemi.groundColor.copy(ambient.ground).multiplyScalar(4.0);
    // Gentle daytime exposure lift keeps water & sky crisp and soothing without dullness.
    const night = 1 - smoothstep(-0.32, -0.08, sunEl);
    renderer.toneMappingExposure = 1.12 + 0.25 * night;

    // Scene depth (terrain, reef, ship) for the water's shoreline / shallows / refraction.
    if (highTier || isUnderwater) {
      watch.mark("scene depth pre-pass");
      ocean.renderSceneDepth(scene, rig.camera);
    } else {
      ocean.clearSceneDepth();
    }
    // Above water the reef is drawn through the water refraction pass; keep it
    // hidden in the main pass to avoid duplicate draw calls, showing it directly underwater.
    reef.visible = isUnderwater;
    if (boat && !isUnderwater) {
      watch.mark("cinematic scene and grade");
      gpuTimer.begin("water");
      cinematicPost.render(scene, rig.camera, ocean.sky.sunDirection, simTime, simDt, rig.boosting && !rig.photoMode,
        rig.hull.physics.landingSequence, rig.hull.physics.lastLandingImpact, params.quality, rig.photoMode);
      gpuTimer.end();
    } else if (sunShafts.active) {
      watch.mark("sun shafts + scene render");
      sunShafts.render(scene, rig.camera, gpuTimer);
    } else {
      watch.mark(boat ? "shadow map + scene render" : "scene render");
      gpuTimer.begin("water");
      renderer.render(scene, rig.camera);
      gpuTimer.end();
    }
    reef.visible = false;
    watch.endFrame(dpr);

    if (pendingSnapshot) {
      snapshots.set(pendingSnapshot, readPixels(renderer));
      pendingSnapshot = null;
    }
    if (pendingPixel) {
      const gl = renderer.getContext();
      const px = new Uint8Array(4);
      const x = Math.floor(pendingPixel.u * (gl.drawingBufferWidth - 1));
      const y = Math.floor((1 - pendingPixel.v) * (gl.drawingBufferHeight - 1));
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      pendingPixel.resolve([px[0]!, px[1]!, px[2]!, px[3]!]);
      pendingPixel = null;
    }
    if (pendingColumn) {
      const gl = renderer.getContext();
      const h = gl.drawingBufferHeight;
      const strip = new Uint8Array(h * 4);
      const x = Math.floor(pendingColumn.u * (gl.drawingBufferWidth - 1));
      gl.readPixels(x, 0, 1, h, gl.RGBA, gl.UNSIGNED_BYTE, strip);
      const out = new Array<number>(h);
      // GL rows come back bottom-up; hand them over top-down.
      for (let i = 0; i < h; i++) {
        const j = (h - 1 - i) * 4;
        out[i] = 0.2126 * (strip[j] as number) + 0.7152 * (strip[j + 1] as number) + 0.0722 * (strip[j + 2] as number);
      }
      pendingColumn.resolve(out);
      pendingColumn = null;
    }
    const frameWorkMs = performance.now() - t0;
    const info = renderer.info.render;
    stunts.tickFps();
    hud.frame(intervalMs, info.calls, info.triangles, dpr, gpuTimer.smoothed(), gpuTimer.floor(),
      frameWorkMs, params.quality, budget.scale, renderer.info.memory.textures, fftMiB, budget.benchmarking);

    if (measure && !rebuilding) {
      const wasBenchmarking = budget.benchmarking;
      const previousScale = budget.scale;
      const gpuMs = gpuTimer.enabled ? (gpuTimer.results()?.total ?? null) : null;
      const tier = budget.sample(intervalMs, frameWorkMs, gpuMs, params.quality);
      if (wasBenchmarking && !budget.benchmarking) gpuTimer.enabled = userGpuTiming;
      if (previousScale !== budget.scale) applyRenderScale();
      if (tier) void rebuild(tier);
    }

    const waiters = frameWaiters;
    frameWaiters = [];
    for (const w of waiters) w();
  };

  // The live loop. While a test drives the sim (`step`) the RAF chain is
  // dropped and restarted afterwards, so driven ticks never interleave with
  // wall-clock ones.
  let driving = false;
  let rafScheduled = false;
  const rafTick = (now: number): void => {
    rafScheduled = false;
    if (driving || document.hidden) return;
    if (nextFrameAt && now + 0.5 < nextFrameAt) {
      scheduleRaf();
      return;
    }
    if (!nextFrameAt || now - nextFrameAt > 50) nextFrameAt = now;
    nextFrameAt += FRAME_BUDGET_MS;
    const intervalMs = Math.max(0.25, now - lastNow);
    const dt = Math.min(0.05, intervalMs / 1000);
    lastNow = now;
    tick(dt, intervalMs);
    scheduleRaf();
  };
  const scheduleRaf = (): void => {
    if (rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(rafTick);
  };
  document.addEventListener("visibilitychange", () => {
    lastNow = performance.now();
    nextFrameAt = 0;
    budget.resetTiming();
    rig.clearInput();
    audio.setPaused(document.hidden || rig.photoMode);
    if (!document.hidden) scheduleRaf();
  });
  const frame = (): Promise<void> => new Promise((r) => frameWaiters.push(r));
  const step = async (dt: number, frames = 1): Promise<void> => {
    if (driving) throw new Error("step: already driving");
    if (!(dt > 0) || !(frames >= 0)) throw new Error("step: dt must be > 0 and frames ≥ 0");
    driving = true;
    try {
      for (let i = 0; i < frames; i++) {
        tick(dt, dt * 1000, false);
        await rig.hull.flushPhysics();
      }
    } finally {
      driving = false;
      lastNow = performance.now();
      nextFrameAt = 0;
      scheduleRaf();
    }
    return Promise.resolve();
  };
  const advance = (seconds: number, dt = 1 / 60): Promise<void> => step(dt, Math.round(seconds / dt));

  scheduleRaf();

  // 5. Ready.
  await frame();
  await loading.finish();

  const assetsReady = Promise.resolve();

  window.__app = {
    ...window.__app,
    params: () => cloneParams(params),
    setParam: (path, v) => {
      const cur = getPath(params, path);
      const value = typeof cur === "number" && typeof v === "string" ? Number(v) : v;
      applyParams(setPath(params, path, value));
      return frame();
    },
    setPreset,
    setQuality,
    setBoat: kind => boats.select(kind),
    setFishEnabled: enabled => {
      wildlife.setEnabled(enabled);
      return frame();
    },
    triggerSurfaceJump: () => wildlife.requestJump(),
    setRenderScale: scale => {
      budget.lockScale(scale);
      applyRenderScale();
      return frame();
    },
    setMode: (m) => {
      rig.setMode(m);
      return frame();
    },
    frame,
    step,
    advance,
    simTime: () => simTime,
    stats: () => hud.stats(),
    setGpuTimer: (on) => {
      userGpuTiming = on;
      gui.setGpuTiming(on && gpuTimer.supported, gpuTimer.supported);
      gpuTimer.enabled = on || budget.benchmarking;
      return frame();
    },
    contextLost: () => contextLost,
    gpuWatch: () => ({ stage: watch.stage, frame: watch.frame, mode: watch.mode, lostAt: watch.lostAt, gpu: watch.gpu }),
    camera: () => ({ position: rig.camera.position.toArray() as [number, number, number], mode: rig.mode }),
    setCameraPosition: (p) => {
      rig.setMode("fly");
      rig.camera.position.set(p[0], p[1], p[2]);
      return frame();
    },
    underwater: () => isUnderwater,
    setCameraDirection: (d) => {
      rig.setMode("fly");
      rig.setFlyDirection(new THREE.Vector3(d[0], d[1], d[2]));
      return frame();
    },
    sunShafts: () => ({
      sunUv: [sunShafts.sunUv.x, 1 - sunShafts.sunUv.y],
      strength: sunShafts.strength,
      sunDir: sunShafts.sunDirW.toArray() as [number, number, number],
    }),
    spray: () => ({ ...spray.count(), capacity: spray.capacity }),
    rain: () => ({ streaks: rain.streaks, ripples: rain.ripples, intensity: rain.intensity }),
    hull: () => ({
      position: rig.hull.position.toArray() as [number, number, number],
      waterHeight: rig.lastWaterHeight,
    }),
    ship: () => ({
      speed: rig.hull.speed,
      pitch: rig.hull.pitch,
      roll: rig.hull.roll,
      heading: rig.hull.heading,
      model: rig.hull.modelKind,
    }),
    assetsReady,
    stunts: () => ({ score: stunts.score, count: stunts.stuntsCompleted, ramps: ramps.count }),
    vegetation: () => ({ palms: 0, rocks: 0, model: "procedural" }),
    snapshot: (name) => {
      pendingSnapshot = name;
      return frame();
    },
    diff: (a, b) => {
      const pa = snapshots.get(a);
      const pb = snapshots.get(b);
      if (!pa || !pb || pa.length !== pb.length) throw new Error("diff: missing or mismatched snapshots");
      let sum = 0;
      for (let i = 0; i < pa.length; i += 4) {
        sum += Math.abs((pa[i] as number) - (pb[i] as number));
        sum += Math.abs((pa[i + 1] as number) - (pb[i + 1] as number));
        sum += Math.abs((pa[i + 2] as number) - (pb[i + 2] as number));
      }
      return sum / ((pa.length / 4) * 3);
    },
    pixel: (u, v) => new Promise((resolve) => (pendingPixel = { u, v, resolve })),
    column: (u) => new Promise((resolve) => (pendingColumn = { u, resolve })),
    preset: () => presetName,
    wakeSample: (dx, dz) => wake.sample(dx, dz),
  };
}

/** Estimate only FFT texture storage, excluding mipmaps and other scene assets. */
function estimateFftMiB(cascades: readonly { N: number; foam: unknown }[]): number {
  const sizes = new Set<number>();
  let bytes = 0;
  for (const cascade of cascades) {
    // Spectrum, Gaussian input, four evolve outputs, three unpack outputs, foam pair.
    bytes += cascade.N * cascade.N * 16 * (9 + (cascade.foam ? 2 : 0));
    if (!sizes.has(cascade.N)) {
      sizes.add(cascade.N);
      // Shared FFT ping-pong targets each have four RGBA32F attachments.
      bytes += cascade.N * cascade.N * 16 * 8;
    }
  }
  return bytes / (1024 * 1024);
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function readPixels(renderer: THREE.WebGLRenderer): Uint8Array {
  const gl = renderer.getContext();
  const w = gl.drawingBufferWidth;
  const h = gl.drawingBufferHeight;
  const px = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return px;
}

interface ModeCard {
  fps: HTMLElement;
}

const LEGENDS: Record<CameraMode, [string, string][]> = {
  orbit: [
    ["Orbit", "LMB"],
    ["Pan", "RMB"],
    ["Zoom", "Scroll"],
  ],
  fly: [
    ["Move", "WASD"],
    ["Up / Down", "E / Q"],
    ["Look", "Drag"],
  ],
  boat: [
    ["Throttle", "W / S"],
    ["Rudder", "A / D"],
    ["Hide UI", "H"],
  ],
};

function buildModeCard(parent: HTMLElement, rig: CameraRig): ModeCard {
  const card = document.createElement("div");
  card.className = "card";
  card.dataset.testid = "mode-card";
  card.innerHTML = `
    <div class="fps"><div class="fps-num" data-testid="fps-big">—</div><div class="fps-label">FPS</div></div>
    <div class="modes"></div>
    <dl class="legend" data-testid="legend"></dl>`;
  parent.appendChild(card);
  const modes = card.querySelector(".modes") as HTMLElement;
  const legend = card.querySelector(".legend") as HTMLElement;
  const buttons = new Map<CameraMode, HTMLButtonElement>();
  for (const m of ["orbit", "fly", "boat"] as CameraMode[]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mode";
    b.dataset.testid = `mode-${m}`;
    b.innerHTML = `<span class="mode-key">${MODE_INDEX[m]}</span><span class="mode-name">${m[0]!.toUpperCase()}${m.slice(1)}</span>`;
    b.addEventListener("click", () => rig.setMode(m));
    modes.appendChild(b);
    buttons.set(m, b);
  }
  const paint = (m: CameraMode): void => {
    for (const [k, b] of buttons) b.classList.toggle("is-active", k === m);
    legend.innerHTML = LEGENDS[m]
      .map(([what, key]) => `<div class="legend-row"><dt>${what}</dt><dd><kbd>${key}</kbd></dd></div>`)
      .join("");
  };
  paint(rig.mode);
  rig.onModeChange(paint);
  return { fps: card.querySelector(".fps-num") as HTMLElement };
}

const loadingOverlay = new LoadingOverlay(document.getElementById("app") as HTMLElement);
const ready = boot(loadingOverlay);
window.__app = { ready } as AppApi;
ready.catch((err: unknown) => {
  if (err instanceof UnsupportedError) {
    console.warn(err.message);
    loadingOverlay.fail(err.message);
  } else {
    console.error(err);
    loadingOverlay.fail(`FAILED: ${String(err)}`);
  }
});
