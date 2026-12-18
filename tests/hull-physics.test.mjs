import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import ts from 'typescript';

// Load the same pure TypeScript physics modules used by Vite, without a DOM.
const modules = new Map();
async function load(url) {
  const key = url.href;
  if (modules.has(key)) return modules.get(key);
  let js = ts.transpileModule(await readFile(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const imports = [...js.matchAll(/from ["'](\.[^"']+)["']/g)];
  for (const match of imports) {
    const target = new URL(match[1] + '.ts', url);
    await load(target);
    js = js.replace(match[0], 'from ' + JSON.stringify(modules.get(target.href)));
  }
  const data = 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
  modules.set(key, data);
  return data;
}
const url = pathToFileURL(fileURLToPath(new URL('../src/fft/app/ship/hullPhysics.ts', import.meta.url)));
const { HullPhysics } = await import(await load(url));
const { BOAT_CONFIG } = await import(modules.get(new URL('../src/fft/app/ship/config.ts', import.meta.url).href));
const calm = { heightAt: () => 0 };

test('the center-console hull has 15 samples and a stable rest draft', () => {
  const hull = new HullPhysics(BOAT_CONFIG);
  hull.reset(0, 0, 0);
  for (let i = 0; i < 240; i++) hull.step(1 / 120, calm);
  assert.equal(hull.samples.length, 15);
  assert.ok(Math.abs(hull.body.position.y) < 0.12);
  assert.ok(Number.isFinite(hull.pitch));
});

test('fixed steps give the same motion at different render rates', () => {
  function run(dt) {
    const hull = new HullPhysics(BOAT_CONFIG);
    hull.reset(0, 0, 0);
    hull.throttle = 1;
    hull.rudder = 0.2;
    for (let i = 0; i < Math.round(2 / dt); i++) hull.step(dt, calm);
    return hull;
  }
  const slow = run(1 / 30);
  const fast = run(1 / 120);
  assert.ok(Math.abs(slow.body.position.z - fast.body.position.z) < 0.15);
  assert.ok(Math.abs(slow.heading - fast.heading) < 0.03);
});

test('a water landing records impact and a nose-down speed penalty', () => {
  const hull = new HullPhysics(BOAT_CONFIG);
  hull.reset(0, 10, 0);
  hull.step(1 / 120, calm);
  assert.equal(hull.airborne, true);
  hull.body.position.y = 0;
  hull.body.velocity.y = -8;
  hull.body.velocity.z = -15;
  hull.step(1 / 120, calm);
  assert.equal(hull.landingSequence, 1);
  assert.ok(hull.lastLandingImpact > 7);
  assert.ok(Number.isFinite(hull.body.velocity.y));
});
