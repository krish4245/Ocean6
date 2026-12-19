import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const option = (name, fallback) => process.argv.find(a => a.startsWith('--' + name + '='))?.split('=').slice(1).join('=') ?? fallback;
const channel = option('channel', 'chrome');
const url = option('url', 'http://localhost:5173');
const tiers = option('tiers', 'high').split(',');
const presets = option('presets', 'midday,sunset').split(',');
const frames = Number(option('frames', '600'));
const warmup = Number(option('warmup', '120'));
const speedFrames = Number(option('speed-frames', '180'));
const output = resolve(option('output', 'artifacts/fish-capture'));
if (![frames, warmup, speedFrames].every(n => Number.isInteger(n) && n > 0)) {
  throw new Error('frames, warmup and speed-frames must be positive integers');
}
if (tiers.some(t => !['low', 'medium', 'high', 'ultra', 'max'].includes(t))) throw new Error('Invalid tier');
if (presets.some(p => !['midday', 'sunset'].includes(p))) throw new Error('Invalid preset');

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}
function summarize(values) {
  return { samples: values.length, p50: percentile(values, 0.5), p95: percentile(values, 0.95) };
}
function difference(a, b) { return a == null || b == null ? null : a - b; }

await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  channel: channel === 'chromium' ? undefined : channel,
  headless: false,
  args: ['--enable-unsafe-webgpu'],
});

try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: 'networkidle', timeout: 120000 });
  await page.waitForFunction(() => typeof window.__app?.setFishEnabled === 'function' &&
    typeof window.__app?.triggerFishJump === 'function', null, { timeout: 120000 });
  await page.evaluate(() => window.__app.ready);
  await page.addStyleTag({ content: '#ui,.hud,.performance-toggle,.boat-toggle { display:none !important; }' });
  const device = await page.evaluate(async () => {
    let adapter = null, webglRenderer = null;
    try {
      const a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
      if (a) adapter = { vendor: a.info?.vendor, architecture: a.info?.architecture,
        description: a.info?.description, fallback: a.info?.isFallbackAdapter ?? a.isFallbackAdapter ?? null };
    } catch {}
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      if (info) webglRenderer = gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    return { adapter, webglRenderer, renderer: document.querySelector('[data-testid="hud-gpu"]')?.textContent,
      userAgent: navigator.userAgent };
  });
  const webgpu = device.renderer?.includes('WebGPU') === true;
  const activeDevice = webgpu ? JSON.stringify(device.adapter) : (device.webglRenderer ?? '');
  const software = (webgpu && device.adapter?.fallback === true) ||
    /swiftshader|llvmpipe|software raster|softpipe|microsoft basic render/i.test(activeDevice);
  const hardwareReported = !software && (webgpu
    ? device.adapter?.fallback === false && Boolean(device.adapter?.vendor)
    : /nvidia|geforce|radeon|amd|intel|apple|adreno|qualcomm|mali/i.test(activeDevice));
  const targetGpuConfirmed = hardwareReported && /RTX[ ]*3050/i.test(activeDevice);
  const report = {
    url, viewport: '1920x1080', frames, warmup, speedFrames, device, softwareRenderer: software,
    hardwareReported, targetGpuConfirmed,
    note: 'Timings cover the whole scene. GPU timings depend on browser timestamp support. Check the actual adapter and repeat on the target laptop.',
    tiers: {},
  };

  const waitFrames = async count => page.evaluate(async count => {
    for (let i = 0; i < count; i++) await window.__app.frame();
  }, count);
  const resetBoat = async () => page.evaluate(async () => {
    const app = window.__app;
    await app.setMode('orbit');
    await app.setMode('boat');
  });
  const shot = async name => page.locator('#canvas').screenshot({ path: resolve(output, name + '.png'), timeout: 120000 });
  const measure = async () => {
    const data = await page.evaluate(async count => {
      const app = window.__app;
      const intervals = [], cpu = [], gpu = [];
      let previous = performance.now(), lastGpu = null;
      for (let i = 0; i < count; i++) {
        await app.frame();
        const now = performance.now(), stats = app.stats();
        intervals.push(now - previous); previous = now;
        if (Number.isFinite(stats.cpuMs)) cpu.push(stats.cpuMs);
        if (stats.gpu?.supported && Number.isFinite(stats.gpu.total) && stats.gpu.total > 0 && stats.gpu.total !== lastGpu) {
          gpu.push(stats.gpu.total); lastGpu = stats.gpu.total;
        }
      }
      return { intervals, cpu, gpu, scene: app.stats(), fish: app.fish(), ship: app.ship() };
    }, frames);
    return { frameMs: summarize(data.intervals), cpuMs: summarize(data.cpu), gpuMs: summarize(data.gpu),
      scene: data.scene, fish: data.fish, ship: data.ship };
  };
  const focusCamera = async target => page.evaluate(async target => {
    const app = window.__app;
    const eye = [target[0] + 4, target[1] + 1.2, target[2] + 6];
    await app.setCameraPosition(eye);
    await app.setCameraDirection([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]);
  }, target);

  for (const tier of tiers) {
    report.tiers[tier] = {};
    for (const preset of presets) {
      await page.evaluate(async ({ tier, preset }) => {
        const app = window.__app;
        await app.setQuality(tier); await app.setRenderScale(1); await app.setPreset(preset);
        await app.setGpuTimer(true);
      }, { tier, preset });
      const scenarios = {};
      for (const scenario of ['stopped', 'speed']) {
        const results = {};
        for (const enabled of [false, true]) {
          await page.evaluate(async enabled => { await window.__app.setFishEnabled(enabled); }, enabled);
          await resetBoat();
          if (scenario === 'speed') await page.keyboard.down('w');
          try {
            await waitFrames(scenario === 'speed' ? Math.max(warmup, speedFrames) : warmup);
            if (enabled) {
              await shot(tier + '-' + preset + '-' + scenario);
              await waitFrames(10);
            }
            results[enabled ? 'on' : 'off'] = await measure();
          } finally {
            if (scenario === 'speed') await page.keyboard.up('w');
          }
        }
        const a = results.off, b = results.on;
        const delta = { frameP95: difference(b.frameMs.p95, a.frameMs.p95),
          cpuP50: difference(b.cpuMs.p50, a.cpuMs.p50), gpuP50: difference(b.gpuMs.p50, a.gpuMs.p50) };
        const draws = b.fish?.drawCalls ?? b.fish?.draws ?? null;
        const canAssess = hardwareReported;
        scenarios[scenario] = { ...results, delta, gates: {
          cpu: canAssess && delta.cpuP50 !== null ? delta.cpuP50 <= 0.5 : null,
          gpu: canAssess && b.gpuMs.samples >= 3 && a.gpuMs.samples >= 3 && delta.gpuP50 !== null ? delta.gpuP50 <= 0.8 : null,
          draws: canAssess && Number.isFinite(draws) ? draws <= 4 : null,
        } };
      }
      await resetBoat();
      await waitFrames(warmup);
      const focus = await page.evaluate(() => window.__app.fish()?.focus ?? null);
      if (Array.isArray(focus) && focus.length === 3 && focus.every(Number.isFinite)) {
        await focusCamera(focus);
        await shot(tier + '-' + preset + '-school');
      }
      // Trigger the jump after the school screenshot. Capture early in the arc.
      await resetBoat();
      const jump = await page.evaluate(async () => {
        const app = window.__app;
        return await app.triggerFishJump();
      });
      const target = Array.isArray(jump) ? jump : jump?.position;
      if (Array.isArray(target) && target.length === 3 && target.every(Number.isFinite)) {
        await focusCamera(target);
      }
      if (jump != null && jump !== false) {
        await waitFrames(10);
        await shot(tier + '-' + preset + '-jump');
      }
      report.tiers[tier][preset] = { scenarios, schoolFocusAvailable: Array.isArray(focus),
        jumpFocusAvailable: Array.isArray(target), jumpTriggered: jump != null && jump !== false };
    }
    await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2));
  }
  console.log('Fish screenshots and report: ' + output);
  console.log(JSON.stringify(report.tiers, null, 2));
} finally {
  await browser.close();
}
