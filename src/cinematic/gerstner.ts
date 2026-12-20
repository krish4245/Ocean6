import type { WaveParams } from "../fft/core/params";

export interface GerstnerWave {
  x: number; z: number; k: number; omega: number; amplitude: number; phase: number; chop: number;
}

/** Deterministic waves shared by the WebGL2 vertex shader and the hull solver. */
export class GerstnerHeight {
  readonly cascades: never[] = [];
  readonly gerstner: GerstnerWave[] = [];
  private time = 0;

  constructor(p: WaveParams, waveCount = 16, private readonly iterations = 3) {
    let seed = p.seed >>> 0;
    const random = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < Math.min(16, Math.max(1, Math.floor(waveCount))); i++) {
      const wavelength = p.peakWavelength * Math.pow(0.79, i) * (0.92 + random() * 0.16);
      const angle = p.windDirection + (random() - 0.5) * (0.7 + i * 0.055);
      const k = 2 * Math.PI / wavelength;
      const amplitude = 0.22 * Math.pow(wavelength / 50, 0.8) * p.amplitude * Math.min(2.5, p.windSpeed / 6.2);
      this.gerstner.push({ x: Math.cos(angle), z: Math.sin(angle), k, omega: Math.sqrt(p.gravity * k),
        amplitude, phase: random() * Math.PI * 2, chop: Math.min(p.choppiness, 0.75 / (k * amplitude + 1e-5)) });
    }
    this.update(0, p.animationSpeed);
  }

  update(time: number, animationSpeed: number): void { this.time = time * animationSpeed; }

  heightAt(x: number, z: number): number {
    let px = x, pz = z, h = 0;
    for (let j = 0; j < this.iterations; j++) {
      let dx = 0, dz = 0;
      h = 0;
      for (const w of this.gerstner) {
        const phase = (px * w.x + pz * w.z) * w.k - this.time * w.omega + w.phase;
        h += w.amplitude * Math.sin(phase);
        const d = w.chop * w.amplitude * Math.cos(phase);
        dx += d * w.x; dz += d * w.z;
      }
      px = x - dx; pz = z - dz;
    }
    return h;
  }
}
