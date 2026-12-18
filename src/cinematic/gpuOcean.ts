/// <reference types="@webgpu/types" />
import * as THREE from "three";
import { StorageTexture } from "three/webgpu";
import { cascadeLayout } from "../fft/core/cascades";
import { initialSpectrum } from "../fft/core/oceanCpu";
import type { OceanParams, WaveParams } from "../fft/core/params";
import { EVOLVE, BUTTERFLY, PACK } from "./fftShaders";

/** The narrow interop boundary with Three r186's WebGPU backend. */
export interface GpuTextureBridge {
  initTexture(texture: THREE.Texture): void;
  backend: { device: GPUDevice; get(texture: THREE.Texture): { texture: GPUTexture } };
}

interface Mode {
  kx: number; kz: number; omega: number; pr: number; pi: number; mr: number; mi: number;
  hr: number; hi: number; nx: number; nz: number;
}

/** A sparse CPU copy of the strongest spectral modes for hull buoyancy. */
export class SpectralHeightSampler {
  private modes: Mode[] = [];
  private chop = 1;

  addSpectrum(h0: Float32Array, n: number, size: number, waves: WaveParams): void {
    const dk = 2 * Math.PI / size;
    const candidates: Mode[] = [];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const kx = (x - n / 2) * dk, kz = (y - n / 2) * dk, k = Math.hypot(kx, kz);
      if (!k) continue;
      const i = (y * n + x) * 4;
      candidates.push({ kx, kz, omega: Math.sqrt(waves.gravity * k), pr: h0[i]!, pi: h0[i + 1]!,
        mr: h0[i + 2]!, mi: h0[i + 3]!, hr: 0, hi: 0, nx: kx / k, nz: kz / k });
    }
    const energy = (m: Mode): number => Math.hypot(m.pr, m.pi) + Math.hypot(m.mr, m.mi);
    // Retain a bounded number of modes from each cascade.
    candidates.sort((a, b) => energy(b) - energy(a));
    this.modes.push(...candidates.slice(0, 24));
    this.chop = waves.choppiness;
  }

  update(time: number): void {
    for (const m of this.modes) {
      const c = Math.cos(m.omega * time), s = Math.sin(m.omega * time);
      m.hr = m.pr * c - m.pi * s + m.mr * c - m.mi * s;
      m.hi = m.pr * s + m.pi * c - m.mr * s - m.mi * c;
    }
  }

  heightAt(x: number, z: number): number {
    let px = x, pz = z, h = 0;
    // Invert horizontal displacement before sampling the vertical field.
    for (let iteration = 0; iteration < 3; iteration++) {
      let dx = 0, dz = 0;
      h = 0;
      for (const m of this.modes) {
        const phase = m.kx * px + m.kz * pz;
        const c = Math.cos(phase), s = Math.sin(phase);
        h += m.hr * c - m.hi * s;
        const d = (m.hi * c + m.hr * s) * this.chop;
        dx += d * m.nx;
        dz += d * m.nz;
      }
      px = x - dx;
      pz = z - dz;
    }
    return h;
  }
}

interface Pipelines { evolve: GPUComputePipeline; butterfly: GPUComputePipeline; pack: GPUComputePipeline }
interface Cascade {
  size: number; n: number; bits: number; params: GPUBuffer; buffers: GPUBuffer[];
  displacement: THREE.Texture; normals: [THREE.Texture, THREE.Texture]; current: number;
  evolve: GPUBindGroup; stages: GPUBindGroup[]; packs: [GPUBindGroup, GPUBindGroup];
  data: ArrayBuffer; view: DataView;
}

async function pipeline(device: GPUDevice, source: string, label: string): Promise<GPUComputePipeline> {
  const module = device.createShaderModule({ code: source, label });
  const info = await module.getCompilationInfo();
  const errors = info.messages.filter(m => m.type === "error");
  if (errors.length) throw new Error(label + ": " + errors.map(m => m.message).join("; "));
  return device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint: "main" }, label });
}

function storageTexture(renderer: GpuTextureBridge, n: number, name: string): [THREE.Texture, GPUTexture] {
  const texture = new StorageTexture(n, n);
  texture.name = name;
  texture.type = THREE.HalfFloatType;
  texture.format = THREE.RGBAFormat;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.flipY = false;
  texture.generateMipmaps = false;
  renderer.initTexture(texture);
  const gpu = renderer.backend.get(texture).texture;
  if (!gpu) throw new Error("Three did not initialize " + name);
  return [texture, gpu];
}

/** Native WebGPU spectral evolution, two-axis FFT and foam packing. */
export class GpuFftOcean {
  readonly cascades: Cascade[] = [];
  readonly height = new SpectralHeightSampler();
  private constructor(private readonly device: GPUDevice, private readonly pipes: Pipelines) {}

  static async create(renderer: GpuTextureBridge, params: OceanParams): Promise<GpuFftOcean> {
    const device = renderer.backend.device;
    const [evolve, butterfly, pack] = await Promise.all([
      pipeline(device, EVOLVE, "Ocean spectrum"), pipeline(device, BUTTERFLY, "Ocean FFT"), pipeline(device, PACK, "Ocean surfaces"),
    ]);
    const ocean = new GpuFftOcean(device, { evolve, butterfly, pack });
    try {
      const tier = params.quality === "max" ? "high" : params.quality;
      const count = { low: 1, medium: 2, high: 3, ultra: 4 }[tier];
      const n = tier === "high" || tier === "ultra" ? 128 : 64;
      const layout = cascadeLayout(params.maxScale, tier, Array(count).fill(n));
      for (const entry of layout) {
        const h0 = initialSpectrum(params.waves, n, entry);
        ocean.height.addSpectrum(h0, n, entry.size, params.waves);
        ocean.cascades.push(ocean.makeCascade(renderer, n, entry.size, h0));
      }
      ocean.update(0, 0, params.waves);
      return ocean;
    } catch (error) {
      ocean.dispose();
      throw error;
    }
  }

  private makeCascade(renderer: GpuTextureBridge, n: number, size: number, h0: Float32Array): Cascade {
    const d = this.device, bits = Math.log2(n);
    const buffers: GPUBuffer[] = [];
    const buffer = (bytes: number, usage: GPUBufferUsageFlags): GPUBuffer => {
      const b = d.createBuffer({ size: bytes, usage });
      buffers.push(b);
      return b;
    };
    const params = buffer(32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const initial = buffer(h0.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    d.queue.writeBuffer(initial, 0, new Float32Array(h0));
    const a = buffer(n * n * 32, GPUBufferUsage.STORAGE);
    const b = buffer(n * n * 32, GPUBufferUsage.STORAGE);
    const group = (pipe: GPUComputePipeline, resources: GPUBindingResource[]): GPUBindGroup =>
      d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: resources.map((resource, binding) => ({ binding, resource })) });
    const evolve = group(this.pipes.evolve, [{ buffer: params }, { buffer: initial }, { buffer: a }]);
    const stages: GPUBindGroup[] = [];
    let src = a, dst = b;
    for (let axis = 0; axis < 2; axis++) for (let stage = 1; stage <= bits; stage++) {
      const uniform = buffer(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      d.queue.writeBuffer(uniform, 0, new Uint32Array([n, 2 ** stage, axis, 0]));
      stages.push(group(this.pipes.butterfly, [{ buffer: uniform }, { buffer: src }, { buffer: dst }]));
      [src, dst] = [dst, src];
    }
    const [displacement, dispGpu] = storageTexture(renderer, n, "Ocean displacement");
    const [normal0, normGpu0] = storageTexture(renderer, n, "Ocean slopes A");
    const [normal1, normGpu1] = storageTexture(renderer, n, "Ocean slopes B");
    // An even number of butterfly passes leaves the result in buffer A.
    const packs: [GPUBindGroup, GPUBindGroup] = [
      group(this.pipes.pack, [{ buffer: params }, { buffer: src }, dispGpu.createView(), normGpu0.createView(), normGpu1.createView()]),
      group(this.pipes.pack, [{ buffer: params }, { buffer: src }, dispGpu.createView(), normGpu1.createView(), normGpu0.createView()]),
    ];
    const data = new ArrayBuffer(32);
    const view = new DataView(data);
    view.setUint32(0, n, true); view.setUint32(4, bits, true); view.setFloat32(8, size, true);
    return { size, n, bits, params, buffers, displacement, normals: [normal0, normal1], current: 0,
      evolve, stages, packs, data, view };
  }

  update(time: number, dt: number, waves: WaveParams): void {
    this.height.update(time * waves.animationSpeed);
    const encoder = this.device.createCommandEncoder({ label: "Ocean update" });
    const pass = encoder.beginComputePass();
    for (const c of this.cascades) {
      c.view.setFloat32(12, time * waves.animationSpeed, true);
      c.view.setFloat32(16, waves.gravity, true);
      c.view.setFloat32(20, waves.choppiness, true);
      c.view.setFloat32(24, Math.min(dt, 0.1), true);
      this.device.queue.writeBuffer(c.params, 0, c.data);
      pass.setPipeline(this.pipes.evolve);
      pass.setBindGroup(0, c.evolve);
      pass.dispatchWorkgroups(c.n / 8, c.n / 8);
      pass.setPipeline(this.pipes.butterfly);
      for (const stage of c.stages) {
        pass.setBindGroup(0, stage);
        pass.dispatchWorkgroups(Math.ceil(c.n * c.n / 64));
      }
      pass.setPipeline(this.pipes.pack);
      pass.setBindGroup(0, c.packs[c.current]!);
      pass.dispatchWorkgroups(c.n / 8, c.n / 8);
      c.current = 1 - c.current;
    }
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  dispose(): void {
    for (const c of this.cascades) {
      for (const b of c.buffers) b.destroy();
      c.displacement.dispose();
      for (const n of c.normals) n.dispose();
    }
    this.cascades.length = 0;
  }
}
