import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

// Compile the pure TypeScript modules in memory so tests also run on Node 20.
async function compileModule(path) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
  return js;
}

const dataUrl = js => `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`;
async function loadModule(path) { return import(dataUrl(await compileModule(path))); }

const { FrameBudget, FRAME_BUDGET_MS, MIN_RENDER_SCALE } = await loadModule('../src/fft/app/performance.ts');
const { tierConfig } = await loadModule('../src/fft/core/params.ts');
const paramsUrl = dataUrl(await compileModule('../src/fft/core/params.ts'));
const layoutJs = (await compileModule('../src/fft/core/cascades.ts')).replace('"./params"', JSON.stringify(paramsUrl));
const { cascadeLayout } = await import(dataUrl(layoutJs));

test('quality tiers define increasing cascade counts and bounded display budgets', () => {
  const tiers = ['low', 'medium', 'high', 'ultra'].map(tierConfig);
  assert.deepEqual(tiers.map(t => t.cascades), [1, 2, 3, 4]);
  assert.deepEqual(tiers.map(t => t.shadowSize), [0, 0, 512, 1024]);
  assert.ok(tiers.every(t => t.dprCap >= 1 && t.dprCap <= 1.5));
  assert.equal(tierConfig('max').cascades, 3);
});

test('cascade bands meet and FFT sizes remain powers of two', () => {
  for (const tier of ['low', 'medium', 'high', 'ultra', 'max']) {
    const layout = cascadeLayout(1024, tier);
    assert.equal(layout.length, tierConfig(tier).cascades);
    assert.equal(layout[0].kMin, 0);
    assert.equal(layout.at(-1).kMax, Infinity);
    for (let i = 0; i < layout.length; i++) {
      const c = layout[i];
      assert.ok(Number.isInteger(Math.log2(c.N)));
      assert.ok(Math.PI * c.N / c.size > c.kMin);
      if (i > 0) assert.equal(layout[i - 1].kMax, c.kMin);
    }
  }
});

test('startup chooses conservatively without GPU timings', () => {
  const budget = new FrameBudget();
  let tier = null;
  for (let i = 0; i < 180; i++) tier = budget.sample(FRAME_BUDGET_MS, 5, null, 'low') ?? tier;
  assert.equal(tier, 'medium');
  assert.equal(budget.benchmarking, false);
});

test('startup can choose Ultra with measured headroom or Low under load', () => {
  for (const [frame, cpu, gpu, expected] of [[16.67, 2, 5, 'ultra'], [30, 12, 25, 'low']]) {
    const budget = new FrameBudget();
    let tier = null;
    for (let i = 0; i < 180; i++) tier = budget.sample(frame, cpu, gpu, 'medium') ?? tier;
    assert.equal(tier, expected);
  }
});

test('resolution falls to its floor and manual quality remains selected', () => {
  const budget = new FrameBudget();
  budget.setAuto(false);
  for (let i = 0; i < 800; i++) assert.equal(budget.sample(30, 12, null, 'high'), null);
  assert.equal(budget.scale, MIN_RENDER_SCALE);
});

test('sustained load lowers automatic quality after the benchmark', () => {
  const budget = new FrameBudget();
  for (let i = 0; i < 180; i++) budget.sample(16.67, 4, 8, 'medium');
  let tier = null;
  for (let i = 0; i < 800; i++) tier = budget.sample(30, 12, null, 'high') ?? tier;
  assert.equal(tier, 'medium');
});

test('hidden intervals and invalid samples do not affect the benchmark', () => {
  const budget = new FrameBudget();
  for (let i = 0; i < 200; i++) {
    assert.equal(budget.sample(5000, 1, null, 'medium'), null);
    assert.equal(budget.sample(NaN, 1, null, 'medium'), null);
  }
  budget.resetTiming();
  assert.equal(budget.benchmarking, true);
});
