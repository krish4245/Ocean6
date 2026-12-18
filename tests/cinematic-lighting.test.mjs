import assert from 'node:assert/strict';
import test from 'node:test';
import { Color, DirectionalLight, HemisphereLight, Vector3 } from 'three';
import { applySunLighting, createSkyEnvironment } from '../src/cinematic/lighting.js';

test('sun lighting accepts a Three Color and handles a dark tint', () => {
  const sun = new DirectionalLight(), hemi = new HemisphereLight();
  const water = { sun: { value: new Vector3(0, 0.5, 1) }, sunColor: { value: new Color(2, 1, 0.5) } };
  assert.doesNotThrow(() => applySunLighting(sun, hemi, water, new Vector3(3, 0, 4)));
  assert.equal(sun.color.r, 1);
  assert.equal(sun.color.g, 0.5);
  assert.equal(sun.intensity, 1.7);
  water.sunColor.value.setRGB(0, 0, 0);
  applySunLighting(sun, hemi, water, new Vector3());
  assert.ok(Number.isFinite(sun.color.r));
});

test('sky capture uses a cube target supported by both modern backends', () => {
  const target = createSkyEnvironment();
  assert.equal(target.isCubeRenderTarget, true);
  assert.equal(target.texture.isCubeTexture, true);
  target.dispose();
});
