/**
 * The sky's colour constants, once. `sky.ts` reads them for the CPU-side
 * sun / ambient colours handed to spray, terrain and the sun shafts;
 * `withCommon` turns them into `#define`s ahead of `common.glsl`, whose
 * `sunTint` / `skyRadiance` / `nightFactor` use the same names — so the
 * water's sun highlight and the spray's sun colour cannot drift apart.
 */
export type Rgb = readonly [number, number, number];

export const SKY = {
  /** Sun colour (linear) high in the sky ... */
  sunTintHigh: [1, 0.96, 0.88] as Rgb,
  /** ... and on the horizon. */
  sunTintLow: [1, 0.44, 0.08] as Rgb,
  /** Elevation (sin) above which the sun is fully white. */
  sunWarmEl: 0.38,
  /** Elevation below which the sun's light is gone (afterglow fades over fadeEl..0). */
  sunFadeEl: -0.2,
  /** Elevation band over which the sky gradient goes night → day. */
  dayElLo: -0.3,
  dayElHi: 0.15,
  /**
   * Vibrant tropical daytime gradient: rich cobalt zenith fading smoothly
   * into luminous sunlit sky-aqua at the horizon.
   */
  zenithDay: [0.045, 0.23, 0.68] as Rgb,
  horizonDay: [0.24, 0.54, 0.86] as Rgb,
  zenithNight: [0.022, 0.032, 0.06] as Rgb,
  horizonNight: [0.045, 0.06, 0.09] as Rgb,
  /** Sun elevation band over which the moon rises / moonlight fades in (≈19:20–20:30). */
  moonRiseEl: -0.35,
  moonFullEl: -0.6,
  /** Moonlight colour (linear, cool) at full strength. */
  moonTint: [0.62, 0.7, 0.9] as Rgb,
} as const;

const glslFloat = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : String(x));
const glsl = (v: number | Rgb): string => (typeof v === "number" ? glslFloat(v) : `vec3(${v.map(glslFloat).join(", ")})`);
const snake = (s: string): string => s.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase();

/** `#define SKY_… value` for every entry of `SKY`, one per line. */
export function skyDefines(): string {
  return (Object.keys(SKY) as (keyof typeof SKY)[]).map((k) => `#define SKY_${snake(k)} ${glsl(SKY[k])}`).join("\n") + "\n";
}
