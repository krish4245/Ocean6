/**
 * Web Audio engine for the boat experience using the CC0 clips in
 * `public/audio/`. Starts seamlessly on first user gesture and modulates
 * engine RPM, hull water rush, wind, and wave slap splashes with boat speed.
 */

interface LoopTrack {
  buffer: AudioBuffer;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export class BoatAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private engine: LoopTrack | null = null;
  private rush: LoopTrack | null = null;
  private wind: LoopTrack | null = null;
  private slapBuffer: AudioBuffer | null = null;
  private started = false;
  private loading = false;
  private muted = false;
  private slapCooldown = 0;

  constructor() {
    const start = (): void => {
      void this.unlock();
    };
    window.addEventListener("keydown", start, { passive: true });
    window.addEventListener("pointerdown", start, { passive: true });
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.7, this.ctx.currentTime, 0.08);
    }
    return this.muted;
  }

  setPaused(paused: boolean): void {
    if (!this.ctx || this.ctx.state === "closed") return;
    const operation = paused ? this.ctx.suspend() : this.ctx.resume();
    void operation.catch(() => {});
  }

  private async unlock(): Promise<void> {
    if (this.started || this.loading) return;
    this.loading = true;
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      if (ctx.state === "suspended") await ctx.resume();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.7;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;

      const load = async (url: string): Promise<AudioBuffer> => {
        const res = await fetch(url);
        const arr = await res.arrayBuffer();
        return ctx.decodeAudioData(arr);
      };

      const [engBuf, rushBuf, windBuf, slapBuf] = await Promise.all([
        load("/audio/boat_engine.ogg"),
        load("/audio/boat_rush.ogg"),
        load("/audio/wind.ogg"),
        load("/audio/hull_slap.ogg"),
      ]);

      const makeLoop = (buffer: AudioBuffer, initialGain: number): LoopTrack => {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        const gain = ctx.createGain();
        gain.gain.value = initialGain;
        source.connect(gain);
        gain.connect(master);
        source.start();
        return { buffer, source, gain };
      };

      this.engine = makeLoop(engBuf, 0.08);
      this.rush = makeLoop(rushBuf, 0.0);
      this.wind = makeLoop(windBuf, 0.06);
      this.slapBuffer = slapBuf;
      this.started = true;
    } catch {
      // Audio is optional; ignore decode or fetch issues offline.
    } finally {
      this.loading = false;
    }
  }

  update(dt: number, speed: number, throttle: number, pitchRate: number): void {
    if (!this.started || !this.ctx || !this.engine || !this.rush || !this.wind) return;
    const now = this.ctx.currentTime;
    const absSpeed = Math.abs(speed);
    const normSpeed = Math.min(1, absSpeed / 24);
    const loadFactor = Math.max(Math.abs(throttle), normSpeed);

    // Engine pitch & volume follow throttle load and hull speed.
    this.engine.source.playbackRate.setTargetAtTime(0.75 + 0.85 * loadFactor + 0.2 * normSpeed, now, 0.12);
    this.engine.gain.gain.setTargetAtTime(0.08 + 0.24 * loadFactor, now, 0.12);

    // Hull water rush rises smoothly once planing past ~3 m/s.
    const rushVol = Math.max(0, (absSpeed - 2.5) / 22) * 0.38;
    this.rush.source.playbackRate.setTargetAtTime(0.85 + 0.45 * normSpeed, now, 0.15);
    this.rush.gain.gain.setTargetAtTime(rushVol, now, 0.15);

    // Ocean breeze rises with apparent wind speed.
    this.wind.gain.gain.setTargetAtTime(0.05 + 0.18 * normSpeed, now, 0.2);

    // Occasional hull wave slap when slamming crests at speed.
    this.slapCooldown = Math.max(0, this.slapCooldown - dt);
    if (this.slapBuffer && absSpeed > 8 && Math.abs(pitchRate) > 0.32 && this.slapCooldown <= 0 && this.master) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.slapBuffer;
      src.playbackRate.value = 0.9 + Math.random() * 0.2;
      const g = this.ctx.createGain();
      g.gain.value = Math.min(0.28, Math.abs(pitchRate) * 0.35 * normSpeed);
      src.connect(g);
      g.connect(this.master);
      src.start();
      this.slapCooldown = 0.85;
    }
  }

  /** Crisp 2-tone GTA-style completion chime when a boat stunt lands. */
  playStuntChime(): void {
    if (!this.started || !this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    const freqs = [587.33, 880]; // D5 -> A5 bright fifth
    for (let i = 0; i < freqs.length; i++) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "triangle";
      const t0 = now + i * 0.085;
      osc.frequency.setValueAtTime(freqs[i]!, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.exponentialRampToValueAtTime(0.22, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.34);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(t0);
      osc.stop(t0 + 0.36);
    }
  }

  dispose(): void {
    if (this.ctx) void this.ctx.close();
  }
}
