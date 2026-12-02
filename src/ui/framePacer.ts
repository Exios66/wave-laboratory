/**
 * Frame-rate limiting for laptops and phones: drawing faster than the eye needs (or faster than
 * a battery can afford) only turns power into heat. The pacer decides, per animation frame,
 * whether this one should be drawn; skipped frames cost neither the worker nor the GPU anything.
 */

/** Frame-rate limit preference: `auto` caps to 30 fps while running on battery. */
export type FrameCap = 'auto' | 'unlimited' | '60' | '30';

export const FRAME_CAPS: readonly FrameCap[] = ['auto', 'unlimited', '60', '30'];

/** Frame-rate limit [fps] for a preference; 0 means no limit. */
export function resolveFrameCap(cap: FrameCap, onBattery: boolean): number {
  switch (cap) {
    case '60':
      return 60;
    case '30':
      return 30;
    case 'unlimited':
      return 0;
    default:
      return onBattery ? 30 : 0;
  }
}

/**
 * Frame-rate target for the dynamic-resolution governor under a limit: just below the cap, so a
 * capped 30 fps does not read as "too slow" and drag the resolution down.
 */
export function governorTarget(budgetFps: number, capFps: number): number {
  return capFps > 0 ? Math.min(budgetFps, capFps - 1) : budgetFps;
}

/**
 * Decides which display refreshes to draw under a limit. Keeps the phase of the cap's interval,
 * so a 60 fps cap on a 144 Hz screen averages 60 fps instead of falling to 48.
 */
export class FramePacer {
  private last = -Infinity;

  /** Whether to draw at time `now` [ms] under `capFps` (0 = every frame). */
  ready(now: number, capFps: number): boolean {
    if (!(capFps > 0)) {
      this.last = now;
      return true;
    }
    const interval = 1000 / capFps;
    const elapsed = now - this.last;
    // 1 ms of slack: refresh timestamps jitter around the exact interval.
    if (elapsed < interval - 1) return false;
    // Carry the overshoot past one interval into the next (never a frame that came early,
    // which would make the next refresh look overdue and draw two in a row).
    this.last =
      elapsed > 2 * interval ? now : now - Math.min(Math.max(elapsed - interval, 0), interval);
    return true;
  }

  reset(): void {
    this.last = -Infinity;
  }
}

interface BatteryLike extends EventTarget {
  charging: boolean;
}

/**
 * Calls `onChange(onBattery)` now (if the Battery Status API exists) and whenever the charger is
 * plugged in or out. Returns an unsubscribe function. Browsers without the API never report
 * battery, so `auto` leaves them uncapped.
 */
export function watchBattery(onChange: (onBattery: boolean) => void): () => void {
  const nav = typeof navigator === 'undefined' ? null : navigator;
  const get = (nav as (Navigator & { getBattery?: () => Promise<BatteryLike> }) | null)?.getBattery;
  if (!nav || typeof get !== 'function') return () => {};
  let battery: BatteryLike | null = null;
  let stopped = false;
  const update = () => {
    if (battery && !stopped) onChange(!battery.charging);
  };
  get
    .call(nav)
    .then((b) => {
      if (stopped) return;
      battery = b;
      b.addEventListener('chargingchange', update);
      update();
    })
    .catch(() => {});
  return () => {
    stopped = true;
    battery?.removeEventListener('chargingchange', update);
  };
}
