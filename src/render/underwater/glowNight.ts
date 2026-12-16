/**
 * Glow nights: on a rare clear night the reef's biofluorescence and a bloom of bioluminescent
 * plankton light the water. A pure function of the clock, the weather at the camera and a seed;
 * the renderer eases the result so it fades rather than pops.
 *
 * About one clear night in six; one in two on a calm night (wind under 5 m/s) within six clock
 * hours of a squall, as plankton blooms follow mixing and then settle in still water.
 */
import { deriveSeed, mulberry32 } from '../../core/rng';

/** Chance of a glow night on an ordinary clear night. */
const BASE_CHANCE = 1 / 6;
/** Chance on a calm night soon after a squall. */
const AFTER_SQUALL_CHANCE = 0.5;
/** Wind [m/s] under which a night counts as calm. */
const CALM_WIND = 5;
/** Clock hours after a squall during which a calm night is likelier to glow. */
const SQUALL_MEMORY_H = 6;
/** Seconds a glow takes to fade fully in or out. */
const FADE_S = 60;

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * Day count after the shown clock (0–24 h) moves from `lastHour` to `hour`. The clock runs
 * forward in small steps, so only a step over midnight (more than 20 h back) starts the next day,
 * and one more than 20 h forward the day before; setting the clock to another hour of the day
 * (06:00 to 20:00, say) keeps the day, as running there would.
 */
export function countClockDays(day: number, lastHour: number, hour: number): number {
  if (!Number.isFinite(lastHour) || !Number.isFinite(hour)) return day;
  const step = hour - lastHour;
  if (step < -20) return day + 1;
  if (step > 20) return day - 1;
  return day;
}

/** The night a clock time belongs to: nights run noon to noon, night 0 from clock hour 12. */
export function nightNumber(clockHours: number): number {
  return Math.floor((clockHours - 12) / 24);
}

/** Chance that a night glows, by whether it is calm and how long ago [clock h] the last squall was. */
export function glowNightChance(calm: boolean, stormHoursAgo: number | null): number {
  const recent = stormHoursAgo !== null && stormHoursAgo >= 0 && stormHoursAgo <= SQUALL_MEMORY_H;
  return calm && recent ? AFTER_SQUALL_CHANCE : BASE_CHANCE;
}

/** Whether `night` glows for `seed` at `chance` (one fixed draw per night and seed). */
export function isGlowNight(night: number, seed: number, chance: number): boolean {
  return mulberry32(deriveSeed(seed ^ 0x910e, night))() < chance;
}

/** How strongly the glow should show now (0–1): dark, clear and a glow night. */
export function glowNightTarget(i: {
  clockHours: number;
  daylight: number;
  cloud: number;
  windSpeed: number;
  stormHoursAgo: number | null;
  seed: number;
}): number {
  if (!Number.isFinite(i.clockHours)) return 0;
  const dark = 1 - smooth(0, 0.35, Number.isFinite(i.daylight) ? i.daylight : 1);
  const clear = 1 - smooth(0.15, 0.3, Number.isFinite(i.cloud) ? i.cloud : 1);
  if (dark <= 0 || clear <= 0) return 0;
  const chance = glowNightChance(i.windSpeed < CALM_WIND, i.stormHoursAgo);
  return isGlowNight(nightNumber(i.clockHours), i.seed, chance) ? dark * clear : 0;
}

/** Step the shown glow toward `target` at most 1/60 per second; NaN-safe like `easeSpoutGate`. */
export function easeGlow(current: number, target: number, dt: number): number {
  const from = Number.isFinite(current) ? current : 0;
  const goal = Number.isFinite(target) ? target : 0;
  const step = Number.isFinite(dt) && dt > 0 ? dt / FADE_S : 0;
  return from + Math.min(step, Math.max(-step, goal - from));
}

/** What `GlowNightState.step` reads each frame (as for `glowNightTarget`). */
export type GlowNightInput = Parameters<typeof glowNightTarget>[0];

/**
 * The glow as shown, frame by frame. Each night is decided once, the first time it is dark
 * (so a lapsing squall memory or a gust cannot switch it off mid-night); the shown value eases
 * toward its target over about a minute but never exceeds the current darkness, so dawn follows
 * the clock at any clock rate. The first step starts at the target (a page opened mid-night).
 */
export class GlowNightState {
  shown = 0;
  private night = Number.NaN;
  private glows = false;
  private primed = false;

  step(i: GlowNightInput, dt: number): number {
    const dark = Number.isFinite(i.clockHours)
      ? 1 - smooth(0, 0.35, Number.isFinite(i.daylight) ? i.daylight : 1)
      : 0;
    const clear = 1 - smooth(0.15, 0.3, Number.isFinite(i.cloud) ? i.cloud : 1);
    const night = Number.isFinite(i.clockHours) ? nightNumber(i.clockHours) : Number.NaN;
    if (night !== this.night && dark > 0) {
      this.night = night;
      const chance = glowNightChance(i.windSpeed < CALM_WIND, i.stormHoursAgo);
      this.glows = isGlowNight(night, i.seed, chance);
    }
    const target = night === this.night && this.glows ? dark * clear : 0;
    const eased = this.primed ? easeGlow(this.shown, target, dt) : target;
    this.primed = true;
    this.shown = Math.min(eased, dark);
    return this.shown;
  }
}
