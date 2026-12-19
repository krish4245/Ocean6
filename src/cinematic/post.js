import * as THREE from 'three';
import { RenderPipeline } from 'three/webgpu';
import { color, dot, float, floor, fract, length, mix, pass, sin, smoothstep, texture3D, uniform, uv, vec2, vec3, vec4, exp } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import { WaterReflections } from './reflections';
import { makeGradeLut } from '../fft/render/gradeLut';

/** HDR bloom and a restrained, display-independent cinematic grade. */
export class GpuPost {
  constructor(renderer, scene, camera, quality, waterSurface = null, enableSsr = false) {
    this.pipeline = new RenderPipeline(renderer);
    this.boost = uniform(0);
    this.splash = uniform(0);
    this.time = uniform(0);
    this.sunUv = uniform(new THREE.Vector2(0.5, 0.5));
    this.sunVisible = uniform(0);
    this.shaftsEnabled = uniform(1);
    this.gradeLut = makeGradeLut();
    // WebGPU cannot resolve multisampled depth for the refraction copy.
    const scenePass = pass(scene, camera, { samples: 0 });
    this.scenePass = scenePass;
    this.reflections = enableSsr && waterSurface
      ? new WaterReflections(scenePass, waterSurface, camera, quality) : null;
    const source = scenePass.getTextureNode('output');
    const p = uv().sub(0.5);
    const edge = smoothstep(0.22, 0.7, length(p));
    const shift = p.mul(edge).mul(0.002);
    let rgb = vec3(source.sample(uv().add(shift)).r, source.g, source.sample(uv().sub(shift)).b);
    if (this.reflections) rgb = this.reflections.composite(rgb);
    const smear = source.sample(uv().sub(p.mul(edge).mul(0.025))).rgb;
    rgb = mix(rgb, smear, edge.mul(this.boost).mul(0.28));
    // A sparse screen-space lens mask refracts the scene after a hard landing.
    // Cell seeds stay fixed while the falling offset follows the splash decay.
    if (quality !== 'low') {
      const grid = uv().mul(vec2(10, 6));
      const cell = floor(grid);
      const hash = (v, k) => fract(sin(dot(cell, v)).mul(k));
      const seed = hash(vec2(127.1, 311.7), 43758.5453);
      const jitter = vec2(hash(vec2(269.5, 183.3), 24634.6345), hash(vec2(419.2, 371.9), 56445.2341))
        .sub(0.5).mul(0.42);
      const local = fract(grid).sub(0.5).sub(jitter)
        .add(vec2(0, float(1).sub(this.splash).mul(0.1)));
      const radius = length(vec2(local.x, local.y.mul(0.72)));
      const drop = float(1).sub(smoothstep(0.12, 0.17, radius))
        .mul(smoothstep(0.72, 0.85, seed)).mul(this.splash);
      const refracted = source.sample(uv().add(local.mul(drop).mul(0.018))).rgb;
      rgb = mix(rgb, refracted, drop.mul(0.8));
      const glimmer = float(1).sub(smoothstep(0.035, 0.08, length(local.sub(vec2(-0.035, 0.045)))));
      rgb = rgb.add(vec3(0.55, 0.67, 0.72).mul(glimmer).mul(drop).mul(0.28));
    }
    this.bloom = quality === 'low' ? null : bloom(source, 0.08, 0.12, 1.0);
    if (this.bloom) rgb = rgb.add(this.bloom.rgb);
    // Look up the grade in a bounded colour space and apply its delta to HDR.
    // This preserves the bright values that the renderer's tone mapper needs.
    const encoded = rgb.max(0).div(rgb.max(0).add(1));
    const gradedColor = texture3D(this.gradeLut, encoded.mul(15 / 16).add(0.5 / 16)).rgb;
    rgb = rgb.add(gradedColor.sub(encoded));
    // Sample toward the sun in HDR. Bright pixels contribute light shafts while
    // foreground silhouettes occlude them. Low quality uses two taps.
    {
      const taps = quality === 'low' ? 2 : quality === 'medium' ? 3 : 5;
      let shafts = float(0);
      for (let i = 1; i <= taps; i++) {
        const sample = source.sample(mix(uv(), this.sunUv, i / (taps + 1))).rgb;
        const light = dot(sample, vec3(0.2126, 0.7152, 0.0722));
        shafts = shafts.add(smoothstep(1.0, 2.8, light).mul(1 / taps));
      }
      const falloff = exp(length(uv().sub(this.sunUv)).mul(-2.8));
      rgb = rgb.add(color('#ffcf91').mul(shafts).mul(falloff).mul(this.sunVisible).mul(this.shaftsEnabled).mul(0.12));
    }
    const flare = exp(length(uv().sub(this.sunUv)).mul(-24)).mul(this.sunVisible).mul(0.08);
    rgb = rgb.add(color('#ffbd75').mul(flare)).mul(float(1).sub(edge.mul(0.09)));
    const grain = fract(sin(dot(uv().mul(vec2(1920, 1080)).add(this.time), vec2(12.9898, 78.233))).mul(43758.5453))
      .sub(0.5).mul(0.006);
    const graded = vec4(rgb.add(grain), 1);
    this.aa = quality === 'high' || quality === 'ultra' || quality === 'max' ? smaa(graded) : null;
    this.pipeline.outputNode = this.aa || graded;
  }
  render() { this.pipeline.render(); }
  dispose() {
    this.pipeline.dispose();
    this.bloom?.dispose();
    this.aa?.dispose();
    this.reflections?.dispose();
    this.scenePass.dispose();
    this.gradeLut.dispose();
  }
}
