import { chromium } from 'playwright';
import sharp from 'sharp';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const option = (name, fallback) => process.argv.find(a => a.startsWith('--' + name + '='))?.split('=').slice(1).join('=') ?? fallback;
const channel = option('channel', 'chrome');
const url = option('url', 'http://localhost:5173');
const tiers = option('tiers', 'high,medium,low').split(',');
const output = resolve('artifacts/boat-capture');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  channel: channel === 'chromium' ? undefined : channel,
  headless: false,
  args: ['--enable-unsafe-webgpu'],
});

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}
function summarize(values) {
  return { samples: values.length, p50: percentile(values, 0.5), p95: percentile(values, 0.95) };
}
function difference(a, b) { return a == null || b == null ? null : a - b; }

try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => typeof window.__app?.setBoat === 'function', null, { timeout: 120000 });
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
  const report = { url, viewport: '1920x1080', device, softwareRenderer: software, hardwareReported,
    note: 'Scene timings; GPU timestamps depend on browser support. Compare on a hardware GPU.', tiers: {} };
  for (const tier of tiers) {
    if (!['low', 'medium', 'high', 'ultra', 'max'].includes(tier)) throw new Error('Invalid tier: ' + tier);
    await page.evaluate(async tier => {
      const app = window.__app;
      await app.setQuality(tier); await app.setRenderScale(1); await app.setPreset('midday');
      await app.setMode('boat'); await app.setGpuTimer(true);
    }, tier);
    const boats = {};
    for (const boat of ['gltf', 'reference']) {
      await page.evaluate(async boat => {
        const app = window.__app;
        await app.setBoat(boat);
        for (let i = 0; i < 120; i++) await app.frame();
      }, boat);
      await page.locator('#canvas').screenshot({ path: resolve(output, tier + '-' + boat + '.png'), timeout: 120000 });
      const data = await page.evaluate(async () => {
        const app = window.__app;
        const intervals = [], cpu = [], gpu = [];
        let previous = performance.now(), lastGpu = null;
        for (let i = 0; i < 600; i++) {
          await app.frame();
          const now = performance.now(), stats = app.stats();
          intervals.push(now - previous); previous = now;
          if (Number.isFinite(stats.cpuMs)) cpu.push(stats.cpuMs);
          if (stats.gpu?.supported && Number.isFinite(stats.gpu.total) && stats.gpu.total > 0 && stats.gpu.total !== lastGpu) {
            gpu.push(stats.gpu.total); lastGpu = stats.gpu.total;
          }
        }
        return { intervals, cpu, gpu, scene: app.stats(), ship: app.ship() };
      });
      boats[boat] = { frameMs: summarize(data.intervals), cpuMs: summarize(data.cpu),
        gpuMs: summarize(data.gpu), scene: data.scene, ship: data.ship };
    }
    await sharp({ create: { width: 3840, height: 1080, channels: 3, background: '#000' } })
      .composite([{ input: resolve(output, tier + '-gltf.png'), left: 0, top: 0 },
        { input: resolve(output, tier + '-reference.png'), left: 1920, top: 0 }])
      .png().toFile(resolve(output, tier + '-side-by-side.png'));
    const a = boats.gltf, b = boats.reference;
    const delta = { frameP95: difference(b.frameMs.p95, a.frameMs.p95),
      cpuP50: difference(b.cpuMs.p50, a.cpuMs.p50), gpuP50: difference(b.gpuMs.p50, a.gpuMs.p50) };
    report.tiers[tier] = { boats, delta, gates: {
      frameP95: !hardwareReported || delta.frameP95 === null ? null : delta.frameP95 <= 0.5,
      cpu: !hardwareReported || delta.cpuP50 === null ? null : delta.cpuP50 <= 1,
      gpu: !hardwareReported || a.gpuMs.samples < 3 || b.gpuMs.samples < 3 || delta.gpuP50 === null ? null : delta.gpuP50 <= 0.5,
    } };
  }
  await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report.tiers, null, 2));
  console.log('Screenshots and report: ' + output);
} finally {
  await browser.close();
}
