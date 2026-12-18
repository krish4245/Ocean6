import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadPureModule(path) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
}

const { GerstnerHeight } = await loadPureModule('../src/cinematic/gerstner.ts');
const { DEFAULT_PARAMS } = await loadPureModule('../src/fft/core/params.ts');

test('Gerstner fallback has 16 deterministic, seeded directional waves', () => {
  const waves = DEFAULT_PARAMS.waves;
  const a = new GerstnerHeight(waves), b = new GerstnerHeight(waves);
  const other = new GerstnerHeight({ ...waves, seed: waves.seed + 1 });
  assert.equal(a.gerstner.length, 16);
  assert.deepEqual(a.gerstner, b.gerstner);
  assert.notDeepEqual(a.gerstner, other.gerstner);
  for (const wave of a.gerstner) {
    assert.ok(Math.abs(Math.hypot(wave.x, wave.z) - 1) < 1e-10);
    assert.ok(wave.k > 0 && wave.omega > 0 && wave.chop >= 0);
  }
});

test('Gerstner height is finite, spatially varying and uses the render clock', () => {
  const wave = new GerstnerHeight(DEFAULT_PARAMS.waves);
  const x = 13.2, z = -7.8;
  wave.update(2, 0.5);
  const h = wave.heightAt(x, z);
  assert.ok(Number.isFinite(h));
  assert.notEqual(h, wave.heightAt(x + 5, z));
  wave.update(1, 1);
  assert.equal(h, wave.heightAt(x, z));
  wave.update(2, 1);
  assert.notEqual(h, wave.heightAt(x, z));
  const calm = new GerstnerHeight({ ...DEFAULT_PARAMS.waves, amplitude: 0 });
  assert.equal(calm.heightAt(x, z), 0);
});
