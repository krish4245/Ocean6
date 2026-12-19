import type { QualityTier } from "../core/params";

/** The 60 Hz budget is based on observed frame intervals, including GPU stalls. */
export const FRAME_BUDGET_MS = 1000 / 60;
export const MIN_RENDER_SCALE = 0.6;

/**
 * Samples the real scene for a short startup benchmark, then adjusts resolution
 * with hysteresis. GPU timer results are optional and may cover only the timed
 * sections. The CPU measurement includes render submission, not GPU execution.
 */
export class FrameBudget {
  auto = true;
  scale = 0.85;
  frameMs = FRAME_BUDGET_MS;
  cpuMs = 0;
  gpuMs: number | null = null;
  benchmarking = true;
  private scaleLocked = false;
  private elapsed = 0;
  private samples = 0;
  private frameSum = 0;
  private cpuSum = 0;
  private gpuSum = 0;
  private gpuSamples = 0;
  private sinceAdjustment = 0;
  private headroom = 0;
  private overload = 0;
  private lastTierChange = 0;

  setAuto(on: boolean): void {
    this.auto = on;
    if (on) this.scaleLocked = false;
    this.benchmarking = on;
    this.elapsed = this.samples = this.frameSum = this.cpuSum = this.gpuSum = this.gpuSamples = 0;
    this.headroom = this.overload = this.sinceAdjustment = this.lastTierChange = 0;
  }

  /** Fix resolution for captures until automatic quality is enabled again. */
  lockScale(scale: number): void {
    this.scale = Math.min(1, Math.max(0.6, scale));
    this.scaleLocked = true;
  }

  /** Ignore the hidden interval and resume with fresh timing averages. */
  resetTiming(): void {
    this.frameMs = FRAME_BUDGET_MS;
    this.cpuMs = 0;
    this.gpuMs = null;
    this.headroom = this.overload = this.sinceAdjustment = 0;
    if (this.benchmarking) this.setAuto(true);
  }

  /** Returns a tier change only after enough evidence has accumulated. */
  sample(intervalMs: number, cpuMs: number, gpuMs: number | null, tier: QualityTier, holdScale = false): QualityTier | null {
    if (!Number.isFinite(intervalMs) || intervalMs <= 0 || !Number.isFinite(cpuMs) || cpuMs < 0) return null;
    // A long interruption is not evidence of sustained GPU load.
    if (intervalMs > 250) return null;
    this.frameMs += (intervalMs - this.frameMs) * 0.08;
    this.cpuMs += (cpuMs - this.cpuMs) * 0.08;
    this.gpuMs = gpuMs === null ? null : (this.gpuMs === null ? gpuMs : this.gpuMs + (gpuMs - this.gpuMs) * 0.08);
    this.lastTierChange += intervalMs;
    if (this.benchmarking) {
      this.elapsed += intervalMs;
      if (this.elapsed < 600) return null;
      this.samples++;
      this.frameSum += intervalMs;
      this.cpuSum += cpuMs;
      if (gpuMs !== null && Number.isFinite(gpuMs)) {
        this.gpuSum += gpuMs;
        this.gpuSamples++;
      }
      if (this.elapsed < 2600 || this.samples < 8) return null;
      this.benchmarking = false;
      const frame = this.frameSum / this.samples;
      const cpu = this.cpuSum / this.samples;
      const gpu = this.gpuSamples ? this.gpuSum / this.gpuSamples : null;
      const selected = frame > 22 || cpu > 10 ? "low"
        : gpu !== null && frame <= 18 && cpu < 3 && gpu < 6 ? "ultra"
        : gpu !== null && frame <= 18 && cpu < 5 && gpu < 9 ? "high" : "medium";
      this.lastTierChange = 0;
      return selected === tier ? null : selected;
    }

    this.sinceAdjustment += intervalMs;
    if (this.sinceAdjustment < 750) return null;
    const windowMs = this.sinceAdjustment;
    this.sinceAdjustment = 0;
    if (!this.scaleLocked && this.frameMs > 18.5 && !holdScale) {
      this.scale = Math.max(MIN_RENDER_SCALE, this.scale - 0.05);
      this.headroom = 0;
    } else if (!this.scaleLocked && this.frameMs < 17.4 && this.cpuMs < 6 && (this.gpuMs === null || this.gpuMs < 13.5)) {
      this.headroom += windowMs;
      if (this.headroom >= 5000) {
        this.scale = Math.min(1, this.scale + 0.025);
        this.headroom = 0;
      }
    } else this.headroom = 0;

    if (this.scale <= MIN_RENDER_SCALE + 0.001 && (this.frameMs > 22 || this.cpuMs > 10)) this.overload += windowMs;
    else this.overload = 0;
    if (this.auto && this.overload >= 3000 && this.lastTierChange >= 10000) {
      this.overload = this.lastTierChange = 0;
      if (tier === "max" || tier === "ultra") return "high";
      if (tier === "high") return "medium";
      if (tier === "medium") return "low";
    }
    return null;
  }
}
