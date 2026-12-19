import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { createServer } from 'vite';

test('fish budgets, depth fade, jump arcs, and pooled behavior', async () => {
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
  });
  try {
    const { FishBehavior, FISH_BUDGETS, FISH_CAPACITY, FISH_EVENT_CAPACITY,
      fishDepthFade, fishJumpHeight, fishJumpVelocity } = await server.ssrLoadModule('/src/cinematic/fishBehavior.ts');
    assert.deepEqual(Object.values(FISH_BUDGETS).map(b => b.count), [40, 250, 700, 1400, 1400]);
    assert.deepEqual(Object.values(FISH_BUDGETS).map(b => b.species), [2, 3, 5, 6, 6]);
    assert.equal(fishDepthFade(-1), 1);
    assert.equal(fishDepthFade(2), 1);
    assert.equal(fishDepthFade(6), 0.5);
    assert.equal(fishDepthFade(10), 0);
    assert.equal(fishDepthFade(12), 0);
    assert.equal(fishJumpHeight(0, 1, 1.5), 0);
    assert.equal(fishJumpHeight(0.5, 1, 1.5), 1.5);
    assert.equal(fishJumpHeight(1, 1, 1.5), 0);
    assert.equal(fishJumpVelocity(0, 1, 1.5), 6);
    assert.equal(fishJumpVelocity(1, 1, 1.5), -6);

    const water = { heightAt: (x, z) => Math.sin(x * 0.03) * Math.cos(z * 0.03) };
    const fish = new FishBehavior(23), same = new FishBehavior(23);
    const positions = fish.positions, heading = fish.heading, species = fish.species;
    assert.equal(positions.length, FISH_CAPACITY * 3);
    const obstacles = new Float32Array([30, 15, 4, -20, -15, 3]);
    for (const sim of [fish, same]) {
      sim.setTier('medium');
      for (let frame = 0; frame < 1000; frame++) {
        sim.update(0.05, frame * 0.05, 0, 0, 0, 10, water, obstacles);
      }
    }
    assert.deepEqual(fish.positions, same.positions);
    assert.deepEqual(fish.state, same.state);
    assert.equal(fish.positions, positions);
    assert.equal(fish.heading, heading);
    assert.equal(fish.species, species);
    assert.ok(fish.eventSerial >= 2);
    assert.ok(fish.eventSerial <= FISH_EVENT_CAPACITY);
    assert.equal(fish.eventKind[0], 1);
    assert.equal(fish.eventKind[1], 2);
    for (let i = 0; i < fish.count; i++) {
      const x = positions[i * 3], z = positions[i * 3 + 2];
      assert.ok(Number.isFinite(heading[i]));
      assert.ok(species[i] < fish.speciesCount);
      assert.ok(Math.hypot(x, z) >= 3.49);
      assert.ok(Math.hypot(x - 30, z - 15) >= 4.59);
      assert.ok(Math.hypot(x + 20, z + 15) >= 3.59);
    }
    fish.setTier('low');
    const serial = fish.eventSerial;
    for (let frame = 0; frame < 1000; frame++) fish.update(0.05, frame * 0.05, 0, 0, 0, 0, water);
    assert.equal(fish.count, 40);
    assert.equal(fish.eventSerial, serial);
    assert.equal(fish.positions, positions);
    assert.equal(fish.triggerJumpNear(55, 0, 0, 0, water), false);
    fish.setTier('high');
    fish.update(1 / 60, 55, 0, 0, 0, 0, water);
    const focus = new Float32Array(3);
    assert.equal(fish.triggerJumpNear(55, 0, 0, 0, water), true);
    assert.equal(fish.eventKind[(fish.eventSerial - 1) % FISH_EVENT_CAPACITY], 1);
    assert.equal(fish.focus(focus, 0, 0, 0), true);
    assert.ok(focus.every(Number.isFinite));
    assert.equal(fish.triggerJumpNear(55, 0, 0, 0, water, new Float32Array([0, -30, 100])), false);
  } finally {
    await server.close();
  }
});

test('fish update and its helper methods contain no allocation expressions', async () => {
  const source = await readFile(new URL('../src/cinematic/fishBehavior.ts', import.meta.url), 'utf8');
  const tree = ts.createSourceFile('fishBehavior.ts', source, ts.ScriptTarget.Latest, true);
  const hotMethods = new Set(['update', 'initialize', 'placeSchool', 'placeFish', 'startJump',
    'beginJump', 'event', 'random', 'clearOfObstacles']);
  const violations = [];
  function visit(node) {
    if (ts.isMethodDeclaration(node) && hotMethods.has(node.name.getText(tree))) {
      function check(child) {
        if (ts.isNewExpression(child) || ts.isArrayLiteralExpression(child) ||
            ts.isObjectLiteralExpression(child) || ts.isArrowFunction(child) ||
            ts.isFunctionExpression(child) || ts.isSpreadElement(child)) {
          violations.push(child.getText(tree).slice(0, 60));
        }
        ts.forEachChild(child, check);
      }
      if (node.body) check(node.body);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.deepEqual(violations, []);
});
