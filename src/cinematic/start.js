import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { GpuFftOcean } from './gpuOcean';
import { GerstnerHeight } from './gerstner';
import { OceanPhotography } from './photography';
import { CinematicOcean, GpuFoamTrail, GpuSpray, GpuSmoke } from './scene';
import { GpuPost } from './post';
import { GpuRain } from './rain';
import { FishLife } from './fishLife';
import { SurfaceWildlife } from '../fft/app/fx/surfaceWildlife';
import { applySunLighting, createSkyEnvironment } from './lighting';
import { CameraRig } from '../fft/app/cameras';
import { WaterRamps } from '../fft/app/ramps';
import { OceanActivities } from '../fft/app/activities';
import { StuntTracker } from '../fft/app/stunts';
import { BoatAudio } from '../fft/app/audio';
import { DistantCoast } from '../fft/app/fx/coast';
import { BoatSelection } from '../fft/app/assets/boatSelection';
import { Gui } from '../fft/app/gui';
import { Hud } from '../fft/app/hud';
import { LoadingOverlay } from '../fft/app/loading';
import { FrameBudget, FRAME_BUDGET_MS } from '../fft/app/performance';
import { DEFAULT_PARAMS, cloneParams, tierConfig } from '../fft/core/params';
import { INITIAL_PRESET, PRESETS, presetParams, setPath } from '../fft/app/presets';
import { HelmReadout, initialDrivingStyle, mountDrivingStyleButton } from '../fft/app/drivingStyle';
import '../fft/app/styles.css';

function gerstner(params, realistic = false) {
  const height = new GerstnerHeight(params.waves, realistic ? 8 : 16, realistic ? 2 : 3);
  return {
    cascades: [], gerstner: height.gerstner, height,
    update(time, _dt, waves) { height.update(time, waves.animationSpeed); },
    dispose() {},
  };
}

/** Start either the native WebGPU renderer or the WebGL2 Gerstner fallback. */
export async function startCinematic(backend) {
  const root = document.getElementById('app');
  const ui = document.getElementById('ui');
  const loading = new LoadingOverlay(root);
  let renderer, sim, water, rig, ramps, activities, post, foam, spray, smoke, rain, environment, fish, wildlife, photography;
  let device, scope = false;
  try {
    await loading.next();
    const initialStyle = initialDrivingStyle(location.search);
    renderer = new WebGPURenderer({ forceWebGL: backend === 'webgl', antialias: initialStyle !== 'realistic', trackTimestamp: backend === 'webgpu' });
    await renderer.init();
    if (backend === 'webgpu' && !renderer.backend.isWebGPUBackend) throw new Error('WebGPU adapter unavailable');
    if (backend === 'webgl' && !renderer.backend.isWebGLBackend) throw new Error('WebGL2 unavailable');
    device = backend === 'webgpu' ? renderer.backend.device : null;
    if (device) { device.pushErrorScope('validation'); scope = true; }
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.info.autoReset = false;
    renderer.domElement.id = 'canvas';
    root.insertBefore(renderer.domElement, loading.el);
    const budget = new FrameBudget();
    let params = presetParams(INITIAL_PRESET, DEFAULT_PARAMS);
    let drivingStyle = initialStyle;
    if (drivingStyle === 'realistic') {
      params.sky.timeOfDay = 13.04;
      params.color.waterColor = '#194366';
      params.color.transmissionColor = '#348c91';
    }
    params.fresnel.ssr = tierConfig(params.quality).ssr && params.fresnel.ssr;
    let presetName = INITIAL_PRESET;
    let userDpr = Infinity;
    let appliedDpr = 0;
    const dpr = () => Math.min(window.devicePixelRatio || 1, tierConfig(params.quality).dprCap, userDpr, drivingStyle === 'realistic' ? 1 : Infinity) * budget.scale;
    const updateDpr = () => {
      const ratio = dpr();
      if (Math.abs(ratio - appliedDpr) > 0.001) { renderer.setPixelRatio(ratio); appliedDpr = ratio; }
    };
    const resize = () => {
      updateDpr();
      renderer.setSize(window.innerWidth, window.innerHeight);
      if (rig) {
        rig.camera.aspect = window.innerWidth / window.innerHeight;
        rig.camera.updateProjectionMatrix();
      }
    };
    resize();
    photography = await OceanPhotography.load();
    const makeSim = (p, style = drivingStyle) => style === 'realistic' ? Promise.resolve(gerstner(p, true))
      : backend === 'webgpu' ? GpuFftOcean.create(renderer, p) : Promise.resolve(gerstner(p));
    sim = await makeSim(params);
    water = new CinematicOcean(sim, params.quality, drivingStyle, photography);
    water.setLook(params);
    await loading.next();
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(params.fog.color, params.fog.near, params.fog.far);
    scene.add(water.group);
    ramps = new WaterRamps();
    activities = new OceanActivities();
    const coast = new DistantCoast();
    // The original smoke uses GLSL. The node-based plume works on both backends.
    coast.traverse(o => { if (o.material?.isShaderMaterial) o.visible = false; });
    smoke = new GpuSmoke();
    foam = new GpuFoamTrail(backend === 'webgpu' ? 1800 : 900);
    spray = new GpuSpray(256);
    rain = new GpuRain();
    fish = new FishLife(params.quality, ramps);
    wildlife = new SurfaceWildlife(ramps);
    scene.add(ramps, activities, coast, smoke.mesh, foam.mesh, foam.debug, foam.ripples, spray.mesh, rain.mesh, fish.group, wildlife.group);
    const sampler = { heightAt: (x, z) => sim.height.heightAt(x, z) };
    rig = new CameraRig(renderer.domElement, window.innerWidth / window.innerHeight, sampler, ramps);
    rig.setDrivingStyle(drivingStyle);
    rig.setMode('boat');
    scene.add(rig.hull, rig.hull.probes);
    const sun = new THREE.DirectionalLight(0xffffff, 2.5);
    const hemi = new THREE.HemisphereLight(0xc5dcf5, 0x284658, 1.2);
    sun.shadow.camera.left = sun.shadow.camera.bottom = -10;
    sun.shadow.camera.right = sun.shadow.camera.top = 10;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 220;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    scene.add(sun, sun.target, hemi);
    environment = createSkyEnvironment();
    const cube = new THREE.CubeCamera(1, 25000, environment);
    const skyScene = new THREE.Scene();
    const canEnvironment = backend === 'webgpu' || !!renderer.backend.gl?.getExtension('EXT_color_buffer_float');
    const capture = () => {
      if (!canEnvironment) return;
      skyScene.clear();
      const captureSky = water.activeSky.clone();
      captureSky.position.set(0, 0, 0);
      skyScene.add(captureSky);
      cube.update(renderer, skyScene);
      scene.environment = environment.texture;
      scene.environmentIntensity = 0.85;
    };
    const applyLook = () => {
      water.setLook(params);
      scene.fog.color.set(params.fog.color).lerp(water.horizon.value, 0.45);
      scene.fog.near = params.fog.near;
      scene.fog.far = params.fog.far;
      const shadows = params.quality !== 'low';
      renderer.shadowMap.enabled = shadows;
      sun.castShadow = shadows;
      const size = drivingStyle === 'realistic' || params.quality === 'medium' ? 512 : params.quality === 'high' ? 1024 : 2048;
      sun.shadow.mapSize.set(size, size);
      applySunLighting(sun, hemi, water, rig.hull.position);
    };
    applyLook();
    await loading.next();
    capture();
    water.update(rig.camera, 0);
    sim.update(0, 0, params.waves);
    const wantsPost = () => canEnvironment && drivingStyle === 'cinematic';
    const makePost = () => {
      const p = new GpuPost(renderer, scene, rig.camera, params.quality, water.surface, params.fresnel.ssr);
      p.shaftsEnabled.value = Number(params.underwater.sunShafts);
      return p;
    };
    const wantsSsr = () => wantsPost() && params.fresnel.ssr;
    if (wantsPost()) post = makePost();
    await loading.next();
    rain.mesh.visible = true;
    rain.mesh.geometry.instanceCount = 1;
    await renderer.compileAsync(scene, rig.camera);
    await fish.warmup(renderer, rig.camera, scene);
    rain.update(rig.camera, 0, params.weather, params.quality);
    if (post) post.render(); else renderer.render(scene, rig.camera);
    if (device) {
      await device.queue.onSubmittedWorkDone();
      const error = await device.popErrorScope();
      scope = false;
      if (error) throw new Error(error.message);
    }

    const audio = new BoatAudio();
    const stunts = new StuntTracker(root, () => audio.playStuntChime());
    const helm = new HelmReadout(root);
    const hud = new Hud(root, null, backend === 'webgpu' ? 'GPU WebGPU' : 'GPU WebGL2');
    const gui = new Gui(ui, params, presetName, dpr(), backend === 'webgpu');
    fish.mountPanel(gui);
    wildlife.mountControls(gui.el.querySelector('.panel-body'), false);
    const boats = new BoatSelection(rig.hull, renderer, root);
    if (drivingStyle === 'realistic') void boats.select('reference').catch(error => console.warn('Reference boat unavailable', error));
    let probesOn = false;
    const label = gui.el.querySelector('.tagline');
    const paintStyle = mountDrivingStyleButton(root, drivingStyle, style => { void setDrivingStyle(style); });
    const syncStyle = () => {
      rig.setDrivingStyle(drivingStyle);
      ramps.visible = activities.visible = coast.visible = smoke.mesh.visible = drivingStyle === 'cinematic';
      stunts.setVisible(drivingStyle === 'cinematic');
      helm.setVisible(drivingStyle === 'realistic' && rig.mode === 'boat');
      paintStyle(drivingStyle);
      if (label) label.textContent = `${backend === 'webgpu' ? 'WebGPU' : 'WebGL2'} · ${drivingStyle === 'realistic' ? 'Photographic Gerstner' : backend === 'webgpu' ? 'FFT ocean' : 'Gerstner ocean'}`;
    };
    syncStyle();
    rig.onModeChange(mode => helm.setVisible(drivingStyle === 'realistic' && mode === 'boat'));
    const syncCapabilities = () => {
      for (const id of ['buoyancyProbes', 'wakeProbes', 'spray', 'rain', 'ssr', 'sunShafts']) {
        const el = gui.el.querySelector('[data-testid="' + id + '"]');
        if (el) el.disabled = (id === 'ssr' || id === 'sunShafts') && !wantsPost();
      }
    };
    syncCapabilities();
    const toggle = document.createElement('button');
    toggle.className = 'performance-toggle'; toggle.textContent = 'F3 · Performance';
    toggle.type = 'button'; root.appendChild(toggle);
    const togglePanel = () => {
      const open = ui.classList.toggle('is-open');
      toggle.textContent = open ? 'F3 · Close performance' : 'F3 · Performance';
    };
    toggle.addEventListener('click', togglePanel);
    const sunPoint = new THREE.Vector3();
    let time = 0, lastLanding = 0, lastDraw = 0, nextDraw = 0, raf = 0;
    let generation = 0, rebuildTimer = 0, auto = true, gpuMs = null, gpuPending = false, frameCount = 0;
    let waiters = [], driving = false;
    const frame = () => new Promise(resolve => waiters.push(resolve));
    const timestampSupported = !!(device && device.features.has('timestamp-query'));
    if (device) renderer.backend.trackTimestamp = false;
    gui.setGpuTiming(false, timestampSupported);
    const rebuild = async () => {
      const version = ++generation;
      const snapshot = cloneParams(params);
      const style = drivingStyle;
      gui.setRebuilding(true);
      let next;
      try {
        next = await makeSim(snapshot, style);
        if (version !== generation) { next.dispose(); return; }
        const nextWater = new CinematicOcean(next, snapshot.quality, style, photography);
        nextWater.setLook(params);
        const oldSim = sim, oldWater = water;
        scene.remove(oldWater.group);
        sim = next; water = nextWater;
        scene.add(water.group);
        post?.reflections?.setWater(water.surface);
        applyLook();
        capture();
        oldWater.dispose(); oldSim.dispose();
      } catch (error) {
        next?.dispose();
        console.warn('Ocean rebuild failed', error);
        if (version === generation && water.realistic !== (drivingStyle === 'realistic')) {
          drivingStyle = water.realistic ? 'realistic' : 'cinematic';
          syncStyle();
          post?.dispose(); post = wantsPost() ? makePost() : null;
        }
      } finally {
        if (version === generation) { gui.setRebuilding(false); syncCapabilities(); }
      }
    };
    const queueRebuild = () => {
      clearTimeout(rebuildTimer);
      generation++;
      rebuildTimer = window.setTimeout(() => { void rebuild(); }, 250);
    };
    const setDrivingStyle = async style => {
      if (style !== 'realistic' && style !== 'cinematic') throw new Error('Unknown driving style');
      if (style === drivingStyle) return;
      clearTimeout(rebuildTimer);
      drivingStyle = style;
      syncStyle();
      resize();
      post?.dispose(); post = wantsPost() ? makePost() : null;
      applyLook(); syncCapabilities();
      await rebuild();
      await frame();
    };
    const apply = (next, rebuildWaves = false, newSky = false) => {
      const previousQuality = params.quality;
      params = next;
      applyLook();
      gui.sync(params); syncCapabilities();
      resize();
      if (wantsPost() && (previousQuality !== params.quality || Boolean(post?.reflections) !== wantsSsr())) {
        post?.dispose();
        post = makePost();
      }
      if (post) post.shaftsEnabled.value = Number(params.underwater.sunShafts);
      if (newSky) capture();
      if (rebuildWaves || previousQuality !== params.quality) queueRebuild();
    };
    const setPreset = name => {
      presetName = name; gui.setPreset(name);
      const next = presetParams(name, params);
      next.fresnel.ssr = params.fresnel.ssr;
      next.spray.enabled = params.spray.enabled;
      next.weather.rainEnabled = params.weather.rainEnabled;
      next.underwater.sunShafts = params.underwater.sunShafts;
      apply(next, true, true);
      return frame();
    };
    const setQuality = tier => {
      auto = false; budget.setAuto(false); gui.setAutoQuality(false);
      apply({ ...params, quality: tier }, true);
      return frame();
    };
    gui.onChange(e => {
      if (e.kind === 'quality') void setQuality(e.tier);
      else if (e.kind === 'preset') void setPreset(e.name);
      else if (e.kind === 'param') {
        const next = setPath(params, e.path, e.value);
        if (e.path === 'weather.rainEnabled' && e.value && next.weather.rain === 0) next.weather.rain = 0.45;
        apply(next, e.path.startsWith('waves.'), e.path.startsWith('sky.'));
      }
      else if (e.kind === 'sunShafts') apply(setPath(params, 'underwater.sunShafts', e.value));
      else if (e.kind === 'toggle' && e.id === 'buoyancyProbes') probesOn = e.value;
      else if (e.kind === 'toggle' && e.id === 'wakeProbes') foam.setDebug(e.value);
      else if (e.kind === 'pixelRatio') { userDpr = e.value; resize(); }
      else if (e.kind === 'autoQuality') { auto = e.value; budget.setAuto(auto); }
      else if (e.kind === 'gpuTiming' && device) renderer.backend.trackTimestamp = e.value && timestampSupported;
    });
    window.addEventListener('keydown', e => {
      if (e.repeat || e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLInputElement && !['checkbox', 'range', 'button'].includes(e.target.type))) return;
      const key = e.key.toLowerCase();
      if (e.code === 'F3') { e.preventDefault(); togglePanel(); }
      else if (key === 't') void setPreset(presetName === 'sunset' ? 'midday' : 'sunset');
      else if (key === 'v') {
        const names = Object.keys(PRESETS);
        void setPreset(names[(names.indexOf(presetName) + 1) % names.length]);
      } else if (key === 'm') audio.toggleMute();
      else if (key === 'r') void setDrivingStyle(drivingStyle === 'realistic' ? 'cinematic' : 'realistic');
      else if (key === 'b') boats.cycle();
      else if (key === 'p') audio.setPaused(document.hidden || rig.photoMode);
      else if (key === '1') rig.setMode('orbit');
      else if (key === '2') rig.setMode('fly');
      else if (key === '3') rig.setMode('boat');
    });
    window.addEventListener('resize', resize);
    const tick = (dt, interval, measure = true) => {
      const begin = performance.now();
      renderer.info.reset();
      const simDt = rig.photoMode ? 0 : dt;
      time += simDt;
      sim.update(time, simDt, params.waves);
      rig.hull.probes.visible = probesOn && rig.mode === 'boat';
      rig.update(dt);
      if (drivingStyle === 'realistic' && rig.mode === 'boat') {
        const h = rig.hull;
        helm.update(dt, h.speed, h.heading, h.physics.throttle);
      }
      fish.update(simDt, time, rig.hull, sim.height, water, params.quality, interval);
      wildlife.enabled = fish.enabled;
      wildlife.update(simDt, rig.hull, sim.height, params.quality);
      fish.paintPanel();
      if (rig.hull.probes.visible) rig.hull.probes.update();
      boats.update(params.quality, rig.camera);
      if (!rig.photoMode && rig.mode === 'boat' && drivingStyle === 'cinematic') {
        const h = rig.hull;
        const a = activities.update(dt, time, h.position.x, h.position.y, h.position.z);
        if (a.ringsHit) {
          rig.triggerBoost(0.38, 6.5);
          stunts.awardBonus(a.aerialRingsHit ? 'AERIAL RING!' : 'RING COLLECTED!', 100 * a.ringsHit, 'NITRO +38% · SPEED SURGE', true);
        }
        if (a.padsHit) { rig.triggerBoost(1, 9.5); stunts.awardBonus('TURBO BOOST PAD!', 50, 'NITRO FULL', false); }
        let angle = Math.atan2(-a.nearestDx, -a.nearestDz) - h.heading;
        while (angle > Math.PI) angle -= Math.PI * 2;
        while (angle < -Math.PI) angle += Math.PI * 2;
        stunts.updateHudState(rig.nitro, -angle, a.nearestDist, a.nearestLabel);
        stunts.update(dt, h.physics, rig.lastWaterHeight);
        audio.update(dt, h.speed, h.physics.throttle, h.physics.body.angularVelocity.x, rig.boosting);
        if (lastLanding !== h.physics.landingSequence) {
          lastLanding = h.physics.landingSequence;
          audio.playLanding(Math.min(1, h.physics.lastLandingImpact / 12));
          if (post) post.splash.value = Math.min(1, h.physics.lastLandingImpact / 10);
        }
      } else if (!rig.photoMode && rig.mode === 'boat') {
        const h = rig.hull;
        audio.update(dt, h.speed, h.physics.throttle, h.physics.body.angularVelocity.x, false);
        if (lastLanding !== h.physics.landingSequence) {
          lastLanding = h.physics.landingSequence;
          audio.playLanding(Math.min(1, h.physics.lastLandingImpact / 12));
        }
      } else if (!rig.photoMode) {
        activities.update(dt, time, rig.camera.position.x, rig.camera.position.y, rig.camera.position.z);
        stunts.updateHudState(1, 0, 0, '');
      }
      water.update(rig.camera, sim.gerstner ? time * params.waves.animationSpeed : time);
      foam.update(simDt, time, rig.hull, sim.height, rig.mode === 'boat', params.quality);
      spray.update(simDt, time, rig.hull, sim.height, params.spray.enabled && (rig.mode === 'boat' || fish.recentSplash(time)),
        params.quality, params.spray, rig.mode === 'boat');
      fish.consumeSplashes(params.spray.enabled ? spray : null, foam);
      rain.update(rig.camera, time, params.weather, params.quality);
      smoke.update(time);
      sun.position.copy(water.sun.value).multiplyScalar(100).add(rig.hull.position);
      sun.target.position.copy(rig.hull.position);
      rig.camera.updateMatrixWorld();
      sunPoint.copy(rig.camera.position).addScaledVector(water.sun.value, 1000).project(rig.camera);
      if (post) {
        post.splash.value *= Math.exp(-dt * 0.9);
        post.boost.value = rig.boosting && !rig.photoMode ? 1 : 0;
        post.time.value = rig.photoMode ? 0 : time;
        post.sunUv.value.set(sunPoint.x * 0.5 + 0.5, sunPoint.y * 0.5 + 0.5);
        post.sunVisible.value = sunPoint.z > -1 && sunPoint.z < 1 ? Math.max(0, Math.min(1, water.sun.value.y * 8)) : 0;
        post.render();
      } else renderer.render(scene, rig.camera);
      const cpu = performance.now() - begin;
      const info = renderer.info.render;
      stunts.tickFps();
      hud.frame(interval, info.drawCalls ?? info.calls, info.triangles, dpr(),
        gpuMs === null ? null : { render: gpuMs }, 0, cpu, params.quality, budget.scale,
        renderer.info.memory?.textures ?? 0, sim.cascades.reduce((n, c) => n + c.n * c.n * 36 / 1048576, 0), budget.benchmarking);
      if (measure) {
        const tier = budget.sample(interval, cpu, gpuMs, params.quality, fish.canShed());
        if (tier && auto) apply({ ...params, quality: tier }, true);
        updateDpr();
        if (timestampSupported && renderer.backend.trackTimestamp && ++frameCount % 30 === 0 && !gpuPending) {
          gpuPending = true;
          void renderer.resolveTimestampsAsync('render').then(ms => { if (Number.isFinite(ms)) gpuMs = ms; })
            .catch(() => {}).finally(() => { gpuPending = false; });
        }
      }
      const pending = waiters; waiters = []; for (const resolve of pending) resolve();
    };
    const schedule = () => { if (!raf && !document.hidden && !driving) raf = requestAnimationFrame(loop); };
    const loop = now => {
      raf = 0;
      if (document.hidden || driving) return;
      if (nextDraw && now + 0.5 < nextDraw) { schedule(); return; }
      if (!nextDraw || now - nextDraw > 50) nextDraw = now;
      nextDraw += FRAME_BUDGET_MS;
      const interval = lastDraw ? Math.max(0.25, now - lastDraw) : FRAME_BUDGET_MS;
      lastDraw = now;
      tick(Math.min(0.05, interval / 1000), interval);
      schedule();
    };
    document.addEventListener('visibilitychange', () => {
      lastDraw = nextDraw = 0; budget.resetTiming(); rig.clearInput();
      audio.setPaused(document.hidden || rig.photoMode);
      if (document.hidden && raf) { cancelAnimationFrame(raf); raf = 0; }
      if (!document.hidden) schedule();
    });
    window.__app = {
      ready: Promise.resolve(), assetsReady: Promise.resolve(),
      params: () => cloneParams(params), setPreset, setQuality, frame,
      setDrivingStyle, drivingStyle: () => drivingStyle,
      setBoat: kind => boats.select(kind),
      setFishEnabled: on => { fish.setEnabled(on); return frame(); },
      fish: () => fish.stats(),
      triggerFishJump: () => fish.triggerJump(),
      triggerSurfaceJump: () => { wildlife.enabled = fish.enabled; return wildlife.requestJump(); },
      setRenderScale: scale => {
        budget.lockScale(scale);
        resize();
        return frame();
      },
      setGpuTimer: on => {
        if (device) renderer.backend.trackTimestamp = on && timestampSupported;
        gui.setGpuTiming(on && timestampSupported, timestampSupported);
        return frame();
      },
      setParam: (path, value) => { apply(setPath(params, path, value), path.startsWith('waves.'), path.startsWith('sky.')); return frame(); },
      setMode: mode => { rig.setMode(mode); return frame(); },
      stats: () => hud.stats(), simTime: () => time, preset: () => presetName,
      camera: () => ({ position: rig.camera.position.toArray(), mode: rig.mode }),
      hull: () => ({ position: rig.hull.position.toArray(), waterHeight: rig.lastWaterHeight }),
      ship: () => ({ speed: rig.hull.speed, pitch: rig.hull.pitch, roll: rig.hull.roll, heading: rig.hull.heading, model: rig.hull.modelKind }),
      stunts: () => ({ score: stunts.score, count: stunts.stuntsCompleted, ramps: ramps.count }),
      setCameraPosition: p => { rig.setMode('fly'); rig.camera.position.fromArray(p); return frame(); },
      setCameraDirection: d => { rig.setMode('fly'); rig.setFlyDirection(new THREE.Vector3(...d)); return frame(); },
      step: async (dt, count = 1) => {
        if (!(dt > 0) || !(count >= 0) || driving) throw new Error('Invalid step');
        driving = true;
        try {
          for (let i = 0; i < count; i++) {
            tick(dt, dt * 1000, false);
            await rig.hull.flushPhysics();
          }
        }
        finally { driving = false; lastDraw = nextDraw = 0; schedule(); }
      },
      advance: (seconds, dt = 1 / 60) => window.__app.step(dt, Math.round(seconds / dt)),
    };
    if (device) device.lost.then(info => {
      if (info.reason === 'destroyed') return;
      const url = new URL(location.href); url.searchParams.set('renderer', 'webgl'); location.replace(url);
    });
    schedule();
    await frame();
    await loading.finish();
    fish.startLoading(renderer);
  } catch (error) {
    if (scope && device) { try { await device.popErrorScope(); } catch {} }
    try { rig?.dispose(); } catch {}
    try { water?.dispose(); sim?.dispose(); post?.dispose(); foam?.dispose(); spray?.dispose(); smoke?.dispose(); rain?.dispose(); fish?.dispose(); wildlife?.dispose(); environment?.dispose(); photography?.dispose(); } catch {}
    try { renderer?.dispose(); } catch {}
    renderer?.domElement.remove();
    loading.el.remove();
    throw error;
  }
}
