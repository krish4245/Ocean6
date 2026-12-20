/**
 * GTA-style water stunt, ring combo, nitro bar, and target-compass HUD:
 * awards +100 POINTS for ramp stunts and glowing rings, tracks combo chains,
 * and shows live FPS.
 */
import { vec3 } from "../core/rigidbody";
import type { HullPhysics } from "./ship/hullPhysics";

const RAD2DEG = 180 / Math.PI;
const STUNT_POINTS = 100;
const COMBO_WINDOW_SEC = 12;

export interface StuntResult {
  title: string;
  points: number;
  distance: number;
  peakHeight: number;
  airTime: number;
  spinDeg: number;
  flipDeg: number;
  rollDeg: number;
}

export class StuntTracker {
  score = 0;
  stuntsCompleted = 0;
  combo = 1;

  private armedFromRamp = false;
  private rampGraceTimer = 0;
  private airborne = false;
  private airTime = 0;
  private peakHeight = 0;
  private startX = 0;
  private startZ = 0;
  private spinDeg = 0;
  private flipDeg = 0;
  private rollDeg = 0;
  private popupTimer = 0;
  private comboTimer = 0;

  private readonly scoreBox: HTMLElement;
  private readonly scoreVal: HTMLElement;
  private readonly comboVal: HTMLElement;
  private readonly nitroFill: HTMLElement;
  private readonly fpsVal: HTMLElement;
  private readonly compassBox: HTMLElement;
  private readonly compassArrow: HTMLElement;
  private readonly compassText: HTMLElement;
  private readonly livePill: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly bannerTitle: HTMLElement;
  private readonly bannerPts: HTMLElement;
  private readonly bannerMeta: HTMLElement;
  private lastFpsUpdate = 0;
  private fpsFrames = 0;
  private lastShownFps = -1;
  private lastNitroPct = -1;

  constructor(root: HTMLElement, private readonly onAward?: (points: number) => void) {
    // Top-right compact GTA score, combo, nitro bar, and live FPS HUD
    this.scoreBox = document.createElement("div");
    this.scoreBox.style.cssText =
      "position:fixed;top:16px;right:18px;z-index:35;display:flex;flex-direction:column;gap:6px;padding:8px 15px;border-radius:10px;background:rgba(8,14,20,0.68);border:1px solid rgba(255,255,255,0.14);backdrop-filter:blur(8px);pointer-events:none;font-family:Impact,'Arial Black',system-ui,sans-serif;letter-spacing:0.05em;user-select:none;";

    const topRow = document.createElement("div");
    topRow.style.cssText = "display:flex;align-items:center;gap:12px;";

    const scoreWrap = document.createElement("div");
    scoreWrap.style.cssText = "display:flex;align-items:baseline;gap:7px;";
    const scoreLbl = document.createElement("span");
    scoreLbl.textContent = "SCORE";
    scoreLbl.style.cssText = "color:#d6e4e0;font-size:12px;letter-spacing:0.12em;";
    this.scoreVal = document.createElement("span");
    this.scoreVal.dataset.testid = "stunt-score";
    this.scoreVal.textContent = "0";
    this.scoreVal.style.cssText =
      "color:#f9c73d;font-size:24px;line-height:1;-webkit-text-stroke:1px #000;text-shadow:0 2px 6px rgba(0,0,0,0.85);transition:transform 0.18s ease;";
    scoreWrap.append(scoreLbl, this.scoreVal);

    this.comboVal = document.createElement("span");
    this.comboVal.textContent = "";
    this.comboVal.style.cssText =
      "color:#00f6ff;font-size:15px;line-height:1;letter-spacing:0.08em;display:none;";

    const sep = document.createElement("span");
    sep.style.cssText = "width:1px;height:18px;background:rgba(255,255,255,0.2);";

    this.fpsVal = document.createElement("span");
    this.fpsVal.dataset.testid = "live-fps";
    this.fpsVal.textContent = "— FPS";
    this.fpsVal.style.cssText =
      "color:#5de3a8;font-size:13px;font-weight:700;font-family:ui-monospace,Consolas,monospace;";

    topRow.append(scoreWrap, this.comboVal, sep, this.fpsVal);

    const nitroRow = document.createElement("div");
    nitroRow.style.cssText = "display:flex;align-items:center;gap:8px;";
    const nitroLbl = document.createElement("span");
    nitroLbl.textContent = "NITRO";
    nitroLbl.style.cssText =
      "font:700 10px/1 system-ui,sans-serif;color:#9cc7d8;letter-spacing:0.14em;";
    const nitroTrack = document.createElement("div");
    nitroTrack.style.cssText =
      "flex:1;height:5px;border-radius:999px;background:rgba(255,255,255,0.14);overflow:hidden;";
    this.nitroFill = document.createElement("div");
    this.nitroFill.style.cssText =
      "height:100%;width:100%;background:linear-gradient(90deg,#00f6ff,#ff3bc8);border-radius:999px;";
    nitroTrack.append(this.nitroFill);
    nitroRow.append(nitroLbl, nitroTrack);

    this.scoreBox.append(topRow, nitroRow);
    root.appendChild(this.scoreBox);

    // Sleek top-center nearest objective compass
    this.compassBox = document.createElement("div");
    this.compassBox.style.cssText =
      "position:fixed;top:52px;left:50%;transform:translateX(-50%);z-index:34;display:flex;align-items:center;gap:8px;padding:4px 12px;border-radius:999px;background:rgba(8,14,20,0.58);border:1px solid rgba(0,246,255,0.28);color:#d7f9ff;font:700 11px/1.2 system-ui,sans-serif;letter-spacing:0.11em;text-transform:uppercase;pointer-events:none;user-select:none;";
    this.compassArrow = document.createElement("span");
    this.compassArrow.textContent = "▲";
    this.compassArrow.style.cssText = "display:inline-block;color:#00f6ff;font-size:12px;";
    this.compassText = document.createElement("span");
    this.compassText.textContent = "RING 42M";
    this.compassBox.append(this.compassArrow, this.compassText);
    root.appendChild(this.compassBox);

    // Subtle live airborne counter
    this.livePill = document.createElement("div");
    this.livePill.style.cssText =
      "position:fixed;top:86px;left:50%;transform:translateX(-50%);z-index:35;padding:4px 14px;border-radius:999px;background:rgba(10,16,22,0.74);color:#ffda5c;font:700 13px/1.2 system-ui,sans-serif;letter-spacing:0.1em;text-transform:uppercase;pointer-events:none;opacity:0;transition:opacity 0.12s ease;";
    root.appendChild(this.livePill);

    // Classic GTA-style center-upper stunt/activity award popup
    this.banner = document.createElement("div");
    this.banner.dataset.testid = "stunt-banner";
    this.banner.style.cssText =
      "position:fixed;top:18%;left:50%;transform:translate(-50%,-8px) scale(0.92);z-index:40;text-align:center;pointer-events:none;opacity:0;transition:opacity 0.22s ease,transform 0.24s cubic-bezier(0.2,1.15,0.35,1);user-select:none;";

    this.bannerTitle = document.createElement("div");
    this.bannerTitle.style.cssText =
      "font-family:Impact,'Arial Black',system-ui,sans-serif;font-size:38px;line-height:1.05;color:#ffffff;letter-spacing:0.04em;text-transform:uppercase;-webkit-text-stroke:1.8px #000;text-shadow:0 4px 12px rgba(0,0,0,0.85);";

    this.bannerPts = document.createElement("div");
    this.bannerPts.style.cssText =
      "font-family:Impact,'Arial Black',system-ui,sans-serif;font-size:44px;line-height:1.05;color:#f9c73d;letter-spacing:0.05em;-webkit-text-stroke:1.8px #000;text-shadow:0 4px 14px rgba(0,0,0,0.9);margin-top:2px;";

    this.bannerMeta = document.createElement("div");
    this.bannerMeta.style.cssText =
      "margin-top:6px;font:700 13px/1.2 system-ui,sans-serif;color:#e7f3ef;letter-spacing:0.14em;text-transform:uppercase;text-shadow:0 2px 6px rgba(0,0,0,0.95);";

    this.banner.append(this.bannerTitle, this.bannerPts, this.bannerMeta);
    root.appendChild(this.banner);
  }

  setVisible(visible: boolean): void {
    for (const el of [this.scoreBox, this.compassBox, this.livePill, this.banner]) el.hidden = !visible;
  }

  tickFps(): void {
    this.fpsFrames++;
    const now = performance.now();
    if (this.lastFpsUpdate === 0) {
      this.lastFpsUpdate = now;
      return;
    }
    const elapsed = now - this.lastFpsUpdate;
    if (elapsed >= 250) {
      const fps = Math.round((this.fpsFrames * 1000) / elapsed);
      if (fps !== this.lastShownFps) {
        this.lastShownFps = fps;
        this.fpsVal.textContent = `${fps} FPS`;
      }
      this.fpsFrames = 0;
      this.lastFpsUpdate = now;
    }
  }

  updateHudState(nitro: number, relAngleRad: number, targetDist: number, targetLabel: string): void {
    const pct = Math.round(nitro * 100);
    if (pct !== this.lastNitroPct) {
      this.lastNitroPct = pct;
      this.nitroFill.style.width = `${pct}%`;
    }
    if (targetDist > 0) {
      this.compassBox.style.display = "flex";
      const deg = Math.round(relAngleRad * RAD2DEG);
      this.compassArrow.style.transform = `rotate(${deg}deg)`;
      this.compassText.textContent = `${targetLabel} ${Math.round(targetDist)}M`;
    } else {
      this.compassBox.style.display = "none";
    }
  }

  awardBonus(title: string, points: number, meta: string, extendCombo = true): void {
    if (extendCombo) {
      this.combo = this.comboTimer > 0 ? Math.min(5, this.combo + 1) : 1;
      this.comboTimer = COMBO_WINDOW_SEC;
    }
    const totalPts = points * (extendCombo ? this.combo : 1);
    this.score += totalPts;
    this.scoreVal.textContent = String(this.score);
    this.scoreVal.style.transform = "scale(1.25)";
    window.setTimeout(() => {
      this.scoreVal.style.transform = "scale(1)";
    }, 180);

    if (this.combo > 1) {
      this.comboVal.textContent = `x${this.combo}`;
      this.comboVal.style.display = "inline";
    } else {
      this.comboVal.style.display = "none";
    }

    this.bannerTitle.textContent = title;
    this.bannerPts.textContent = `+${totalPts} POINTS`;
    this.bannerMeta.textContent = this.combo > 1 ? `${meta} · COMBO x${this.combo}` : meta;
    this.banner.style.opacity = "1";
    this.banner.style.transform = "translate(-50%,0) scale(1)";
    this.popupTimer = 2.8;
    this.onAward?.(totalPts);
  }

  update(dt: number, physics: HullPhysics, waterY: number): void {
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.combo = 1;
        this.comboVal.style.display = "none";
      }
    }

    if (this.popupTimer > 0) {
      this.popupTimer -= dt;
      if (this.popupTimer <= 0) {
        this.banner.style.opacity = "0";
        this.banner.style.transform = "translate(-50%,-14px) scale(0.95)";
      }
    }

    const pos = physics.body.position;
    if (physics.onRamp) {
      this.armedFromRamp = true;
      this.rampGraceTimer = 0.9;
    } else if (this.rampGraceTimer > 0) {
      this.rampGraceTimer -= dt;
      if (this.rampGraceTimer <= 0 && !this.airborne) this.armedFromRamp = false;
    }

    const highClearance = this.armedFromRamp && pos.y - waterY > 1.05 && physics.inWaterCount === 0;
    const isAir = physics.airborne || highClearance;

    if (isAir) {
      if (!this.airborne) {
        this.airborne = true;
        this.airTime = 0;
        this.peakHeight = Math.max(0, pos.y - waterY);
        this.startX = pos.x;
        this.startZ = pos.z;
        this.spinDeg = 0;
        this.flipDeg = 0;
        this.rollDeg = 0;
      }
      this.airTime += dt;
      this.peakHeight = Math.max(this.peakHeight, pos.y - waterY);
      const wb = physics.body.worldToLocalDir(physics.body.angularVelocity);
      this.spinDeg += physics.body.angularVelocity.y * RAD2DEG * dt;
      this.flipDeg += wb.x * RAD2DEG * dt;
      this.rollDeg += wb.z * RAD2DEG * dt;

      if (this.airTime >= 0.3) {
        const spinPart = Math.abs(this.spinDeg) >= 90 ? ` · ${Math.round(Math.abs(this.spinDeg))}° SPIN` : "";
        const flipPart = Math.abs(this.flipDeg) >= 90 ? ` · FLIP` : "";
        this.livePill.textContent = `AIRBORNE ${this.airTime.toFixed(1)}S${spinPart}${flipPart}`;
        this.livePill.style.opacity = "1";
      }
      return;
    }

    if (this.airborne) {
      this.livePill.style.opacity = "0";
      const dist = Math.hypot(pos.x - this.startX, pos.z - this.startZ);
      const absSpin = Math.abs(this.spinDeg);
      const absFlip = Math.abs(this.flipDeg);
      const absRoll = Math.abs(this.rollDeg);
      const up = physics.body.localToWorldDir(vec3(0, 1, 0));

      const qualified =
        up.y > -0.35 &&
        ((this.armedFromRamp && this.airTime >= 0.3 && dist >= 7) ||
          (this.airTime >= 0.65 && (this.peakHeight >= 1.5 || absSpin >= 140 || absFlip >= 150 || absRoll >= 150)));

      if (qualified) {
        const title = classifyStunt(this.airTime, dist, this.peakHeight, absSpin, absFlip, absRoll, this.flipDeg);
        this.stuntsCompleted += 1;
        const parts = [`DISTANCE ${Math.round(dist)}M`, `HEIGHT ${this.peakHeight.toFixed(1)}M`, `AIR ${this.airTime.toFixed(1)}S`];
        if (absSpin >= 150) parts.push(`${Math.round(absSpin / 90) * 90}° SPIN`);
        this.awardBonus(title, STUNT_POINTS, parts.join(" · "), true);
      }
      this.airborne = false;
      this.armedFromRamp = false;
    }
  }

  reset(): void {
    this.airborne = false;
    this.armedFromRamp = false;
    this.livePill.style.opacity = "0";
  }
}

function classifyStunt(
  airTime: number,
  dist: number,
  peakHeight: number,
  absSpin: number,
  absFlip: number,
  absRoll: number,
  signedFlip: number,
): string {
  if (absFlip >= 230) return signedFlip > 0 ? "BACKFLIP STUNT!" : "FRONTFLIP STUNT!";
  if (absRoll >= 230) return "BARREL ROLL STUNT!";
  if (absSpin >= 540) return "720° INSANE SPIN!";
  if (absSpin >= 280) return "360° SPIN STUNT!";
  if (absSpin >= 150) return "180° WHIP STUNT!";
  if (peakHeight >= 4.4 || dist >= 40 || airTime >= 1.8) return "INSANE STUNT BONUS!";
  return "STUNT JUMP COMPLETED!";
}
