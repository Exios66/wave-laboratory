/**
 * Waterspouts: when one may form, and when, where and for how long it stands. A pure function of
 * (seed, sim time), like the meteors: sim time is cut into ten-minute slots, half of which hold a
 * spout that forms, lives two to five minutes and dissolves inside its slot, so there is never
 * more than one. Whether it is drawn at all is the gate's business: a spout needs a squall
 * blowing, heavy rain and a low, heavy overcast.
 */
import { deriveSeed, mulberry32 } from '../../core/rng';

/** Length of a schedule slot [s]. */
export const SPOUT_SLOT_S = 600;
/** Chance that a slot holds a spout. */
const SLOT_CHANCE = 0.5;

export interface Spout {
  /** Sim time it starts to form [s]. */
  start: number;
  /** From forming to gone [s]. */
  life: number;
  /** Compass bearing from where the camera was when it formed [rad]. */
  bearingRad: number;
  /** Distance from there [m]. */
  distanceM: number;
  /** Spin of the funnel [rad/s]; the sign is the sense of rotation. */
  twist: number;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * How much a squall favours a spout (0–1): the squall itself (from 0.3), rain over 4 mm/h and
 * cloud cover over 0.6, each easing in so the gate never steps.
 */
export function spoutGate(squall: number, rainMmH: number, cloud: number): number {
  return smoothstep(0.3, 0.6, squall) * smoothstep(4, 6, rainMmH) * smoothstep(0.6, 0.75, cloud);
}

/** The gate opens over about 5 s and closes over about 90 s, so a formed spout outlives its squall. */
export const GATE_OPEN_S = 5;
const GATE_CLOSE_S = 90;

/**
 * One step of the eased gate from `eased` toward `target` over `dt` [s]. A step that is not a
 * finite, positive time (the renderer's first frame has no previous frame to measure from) leaves
 * the gate where it is, a gate that is not a number restarts from closed and a target that is not
 * a number counts as calm: a NaN would never close again and would reach the spout's opacity.
 * `closeS` [s] is how long a full gate takes to close (90 s for a squall passing on).
 */
export function easeSpoutGate(
  eased: number,
  target: number,
  dt: number,
  closeS: number = GATE_CLOSE_S,
): number {
  const from = Number.isFinite(eased) ? eased : 0;
  const goal = Number.isFinite(target) ? target : 0;
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const rate = goal > from ? 1 / GATE_OPEN_S : 1 / closeS;
  return from + Math.min(rate * step, Math.max(-rate * step, goal - from));
}

/** The spout standing at sim time `t` [s], or null. */
export function spoutAt(seed: number, t: number): Spout | null {
  const slot = Math.floor(t / SPOUT_SLOT_S);
  const rnd = mulberry32(deriveSeed(seed ^ 0x5b07, slot));
  if (rnd() >= SLOT_CHANCE) return null;
  const life = 120 + 180 * rnd();
  // Anywhere in the slot that leaves room to dissolve inside it.
  const start = slot * SPOUT_SLOT_S + rnd() * (SPOUT_SLOT_S - life - 1);
  if (t < start || t > start + life) return null;
  return {
    start,
    life,
    bearingRad: 2 * Math.PI * rnd(),
    distanceM: 1500 + 2500 * rnd(),
    twist: (rnd() < 0.5 ? -1 : 1) * (0.3 + 0.4 * rnd()),
  };
}

/** How fully formed the spout is at `t`: 0 forming, 1 standing, back to 0 as it dissolves. */
export function spoutPhase(s: Spout, t: number): number {
  const x = (t - s.start) / s.life;
  return smoothstep(0, 0.3, x) * (1 - smoothstep(0.7, 1, x));
}
