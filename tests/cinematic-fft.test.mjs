import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { WgslExec, WgslParser, WgslReflect } from 'wgsl_reflect/wgsl_reflect.module.js';

// Load the exact shader strings shipped by Vite, without a GPU or a DOM.
const source = await readFile(new URL('../src/cinematic/fftShaders.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const shaders = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

test('ocean kernels expose the expected compute entry points and bindings', () => {
  const layouts = {
    EVOLVE: ['p', 'initial', 'result'],
    BUTTERFLY: ['p', 'src', 'dst'],
    PACK: ['p', 'src', 'displacement', 'previous', 'normalFoam'],
  };
  for (const [name, bindings] of Object.entries(layouts)) {
    const reflection = new WgslReflect(shaders[name]);
    assert.deepEqual(reflection.entry.compute.map(fn => fn.name), ['main'], name);
    const groups = reflection.getBindGroups();
    assert.equal(groups.length, 1, name);
    assert.deepEqual(groups[0].map(binding => binding.name), bindings, name);
    assert.deepEqual(groups[0].map(binding => binding.binding), bindings.map((_, i) => i), name);
  }
});

test('two-axis butterfly agrees with a direct complex inverse DFT', () => {
  const n = 4;
  const components = 8;
  const input = new Float32Array(n * n * components);
  for (let i = 0; i < input.length; i++) {
    input[i] = Math.sin(i * 1.37) * 0.6 + Math.cos(i * 0.41) * 0.3;
  }
  const reverse = i => ((i & 1) << 1) | ((i >> 1) & 1);
  let src = new Float32Array(input.length);
  let dst = new Float32Array(input.length);
  // EVOLVE writes the frequency bins in bit-reversed order on both axes.
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * components;
    const j = (reverse(y) * n + reverse(x)) * components;
    src.set(input.subarray(i, i + components), j);
  }
  // The interpreter reads a single multi-digit workgroup size as separate
  // dimensions. An 8-thread group executes the same kernel with 2 dispatches.
  const code = shaders.BUTTERFLY.replace('@workgroup_size(64)', '@workgroup_size(8)');
  const executor = new WgslExec(WgslParser.Parse(code));
  for (let axis = 0; axis < 2; axis++) for (let span = 2; span <= n; span *= 2) {
    executor.dispatchWorkgroups('main', 2, {
      0: { 0: new Uint32Array([n, span, axis, 0]), 1: src, 2: dst },
    });
    [src, dst] = [dst, src];
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    for (let channel = 0; channel < components; channel += 2) {
      let re = 0, im = 0;
      for (let ky = 0; ky < n; ky++) for (let kx = 0; kx < n; kx++) {
        const i = (ky * n + kx) * components + channel;
        const angle = 2 * Math.PI * (kx * x + ky * y) / n;
        const c = Math.cos(angle), s = Math.sin(angle);
        re += input[i] * c - input[i + 1] * s;
        im += input[i] * s + input[i + 1] * c;
      }
      const i = (y * n + x) * components + channel;
      assert.ok(Math.abs(src[i] - re) < 1e-5, `real component at ${x},${y},${channel}`);
      assert.ok(Math.abs(src[i + 1] - im) < 1e-5, `imaginary component at ${x},${y},${channel}`);
    }
  }
});
