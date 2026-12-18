import { performance } from 'node:perf_hooks';
import { createServer } from 'vite';

// CPU-only timing. This does not measure browser frames, GPU work or worker messaging.
const server = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
});
try {
  const { HullPhysics } = await server.ssrLoadModule('/src/fft/app/ship/hullPhysics.ts');
  const { BOAT_CONFIG } = await server.ssrLoadModule('/src/fft/app/ship/config.ts');
  const { DEFAULT_PARAMS } = await server.ssrLoadModule('/src/fft/core/params.ts');
  const { cascadeLayout } = await server.ssrLoadModule('/src/fft/core/cascades.ts');
  const { initialSpectrum } = await server.ssrLoadModule('/src/fft/core/oceanCpu.ts');
  const { SpectralHeightSampler } = await server.ssrLoadModule('/src/cinematic/gpuOcean.ts');
  const { GerstnerHeight } = await server.ssrLoadModule('/src/cinematic/gerstner.ts');
  const waves = DEFAULT_PARAMS.waves;
  const spectral = new SpectralHeightSampler();
  for (const entry of cascadeLayout(DEFAULT_PARAMS.maxScale, 'high', [128, 128, 128])) {
    spectral.addSpectrum(initialSpectrum(waves, 128, entry), 128, entry.size, waves);
  }
  const gerstner = new GerstnerHeight(waves);
  function measure(name, update, water) {
    const hull = new HullPhysics(BOAT_CONFIG);
    hull.reset(0, 0, 0);
    hull.throttle = 1;
    hull.rudder = 0.15;
    const samples = [];
    for (let i = 0; i < 720; i++) {
      const start = performance.now();
      update(i / 60);
      hull.step(1 / 60, water);
      const elapsed = performance.now() - start;
      if (i >= 120) samples.push(elapsed);
    }
    samples.sort((a, b) => a - b);
    const quantile = q => samples[Math.min(samples.length - 1, Math.floor(samples.length * q))].toFixed(3);
    console.log(name + '  p50=' + quantile(0.5) + ' ms  p95=' + quantile(0.95) + ' ms');
  }
  console.log('Node ' + process.version + ' · 600 measured 60 Hz ticks · CPU only');
  measure('Calm water + hull', () => {}, { heightAt: () => 0 });
  measure('16-wave Gerstner + hull', t => gerstner.update(t, waves.animationSpeed), gerstner);
  measure('3-cascade spectral sampler + hull', t => spectral.update(t * waves.animationSpeed), spectral);
} finally {
  await server.close();
}
