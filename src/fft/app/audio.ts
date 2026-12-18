/**
 * Procedural Web Audio soundscape. All buffers are generated locally on the
 * first gesture, so the game ships without audio downloads or unknown licenses.
 */
interface LoopTrack {
  source: AudioBufferSourceNode;
  gain: GainNode;
  filter: BiquadFilterNode;
}

export class BoatAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private engine: LoopTrack | null = null;
  private rush: LoopTrack | null = null;
  private wind: LoopTrack | null = null;
  private nitro: LoopTrack | null = null;
  private slapBuffer: AudioBuffer | null = null;
  private muted = false;
  private slapCooldown = 0;
  private gullTimer = 8;
  private unlocking = false;

  constructor() {
    const start = (): void => { void this.unlock(); };
    window.addEventListener("keydown", start, { passive: true });
    window.addEventListener("pointerdown", start, { passive: true });
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.65, this.ctx.currentTime, 0.08);
    return this.muted;
  }

  setPaused(paused: boolean): void {
    if (!this.ctx || this.ctx.state === "closed") return;
    void (paused ? this.ctx.suspend() : this.ctx.resume()).catch(() => {});
  }

  private async unlock(): Promise<void> {
    if (this.ctx || this.unlocking) return;
    this.unlocking = true;
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;
      if (ctx.state === "suspended") await ctx.resume();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.65;
      master.connect(ctx.destination);
      this.master = master;

      // Integer harmonics keep the engine loop continuous at its boundary.
      const rate = ctx.sampleRate;
      const engineBuffer = ctx.createBuffer(1, rate * 2, rate);
      const e = engineBuffer.getChannelData(0);
      const noiseBuffer = ctx.createBuffer(1, rate * 3, rate);
      const n = noiseBuffer.getChannelData(0);
      let seed = 0x37a91, brown = 0;
      for (let i = 0; i < n.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const white = seed / 2147483648 - 1;
        brown = (brown + white * 0.025) / 1.025;
        n[i] = white * 0.52 + brown * 2.5;
        if (i < e.length) {
          const p = 2 * Math.PI * 55 * i / rate;
          e[i] = Math.sin(p) * 0.48 + Math.sin(p * 2) * 0.25 + Math.sin(p * 3) * 0.12 +
            Math.sin(p * 6) * 0.05 + white * 0.035;
        }
      }
      const slap = ctx.createBuffer(1, Math.floor(rate * 0.65), rate);
      const s = slap.getChannelData(0);
      for (let i = 0; i < s.length; i++) s[i] = n[i]! * Math.exp(-i / rate * 8);
      this.slapBuffer = slap;

      const loop = (buffer: AudioBuffer, type: BiquadFilterType, hz: number, volume: number): LoopTrack => {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        const filter = ctx.createBiquadFilter();
        filter.type = type;
        filter.frequency.value = hz;
        const gain = ctx.createGain();
        gain.gain.value = volume;
        source.connect(filter).connect(gain).connect(master);
        source.start();
        return { source, filter, gain };
      };
      this.engine = loop(engineBuffer, "lowpass", 850, 0.08);
      this.rush = loop(noiseBuffer, "bandpass", 1400, 0);
      this.wind = loop(noiseBuffer, "lowpass", 420, 0.055);
      this.nitro = loop(noiseBuffer, "highpass", 2200, 0);
    } catch {
      if (this.ctx) void this.ctx.close().catch(() => {});
      this.ctx = null;
    } finally {
      this.unlocking = false;
    }
  }

  update(dt: number, speed: number, throttle: number, pitchRate: number, boosting = false): void {
    if (!this.ctx || !this.engine || !this.rush || !this.wind || !this.nitro) return;
    const now = this.ctx.currentTime;
    const norm = Math.min(1, Math.abs(speed) / 24);
    const load = Math.min(1.4, Math.max(Math.abs(throttle), norm));
    this.engine.source.playbackRate.setTargetAtTime(0.75 + 0.85 * load + 0.2 * norm, now, 0.12);
    this.engine.filter.frequency.setTargetAtTime(500 + 1100 * load, now, 0.15);
    this.engine.gain.gain.setTargetAtTime(0.08 + 0.24 * load, now, 0.12);
    this.rush.filter.frequency.setTargetAtTime(700 + 1700 * norm, now, 0.16);
    this.rush.gain.gain.setTargetAtTime(Math.max(0, norm - 0.08) * 0.48, now, 0.15);
    this.wind.gain.gain.setTargetAtTime(0.055 + 0.16 * norm, now, 0.2);
    this.nitro.gain.gain.setTargetAtTime(boosting ? 0.16 : 0, now, 0.12);
    this.slapCooldown = Math.max(0, this.slapCooldown - dt);
    if (Math.abs(speed) > 8 && Math.abs(pitchRate) > 0.32 && this.slapCooldown <= 0) {
      this.playLanding(Math.min(1, Math.abs(pitchRate) * norm));
      this.slapCooldown = 0.85;
    }
    this.gullTimer -= dt;
    if (this.gullTimer <= 0) {
      this.gullTimer = 9 + Math.random() * 13;
      this.gull();
    }
  }

  playLanding(impact: number): void {
    if (!this.ctx || !this.master || !this.slapBuffer || this.muted) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.slapBuffer;
    const gain = this.ctx.createGain();
    gain.gain.value = Math.min(0.55, Math.max(0.04, impact * 0.55));
    src.connect(gain).connect(this.master);
    src.onended = () => { src.disconnect(); gain.disconnect(); };
    src.start();
  }

  private gull(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx, now = ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      const start = now + i * 0.23;
      osc.type = "sine";
      osc.frequency.setValueAtTime(1050 - i * 80, start);
      osc.frequency.exponentialRampToValueAtTime(1480 - i * 80, start + 0.07);
      osc.frequency.exponentialRampToValueAtTime(760, start + 0.19);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.012, start + 0.035);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.2);
      osc.connect(gain).connect(this.master);
      osc.onended = () => { osc.disconnect(); gain.disconnect(); };
      osc.start(start); osc.stop(start + 0.21);
    }
  }

  playStuntChime(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx, now = ctx.currentTime;
    for (const [i, freq] of [587.33, 880].entries()) {
      const osc = ctx.createOscillator(), gain = ctx.createGain(), t = now + i * 0.085;
      osc.type = "triangle";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      osc.connect(gain).connect(this.master);
      osc.onended = () => { osc.disconnect(); gain.disconnect(); };
      osc.start(t); osc.stop(t + 0.36);
    }
  }

  dispose(): void { if (this.ctx) void this.ctx.close(); }
}
