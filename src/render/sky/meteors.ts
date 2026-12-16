/**
 * Shooting stars: when and where a meteor crosses the night sky. A pure function of (seed, wall
 * time, clock hour), like the lightning in weather/weather.ts: wall time is cut into slots, and a
 * hash of each slot decides whether it holds a meteor, when in the slot it starts, its path and
 * whether it is a fireball. A meteor (and a fireball's train) ends inside its own slot, so at
 * most one is in the sky at a time.
 */
import { deriveSeed, mulberry32 } from '../../core/rng';

/** Length of a schedule slot [s]. */
export const METEOR_SLOT_S = 10;
/** Chance that a slot holds a meteor at the reference hour (a mean gap of 40 s). */
const SLOT_CHANCE = 0.25;
/** Share of meteors that are fireballs. */
const FIREBALL_SHARE = 1 / 12;

export interface Meteor {
  /** Wall time the meteor appears [s]. */
  start: number;
  /** Time the head takes to cross its path [s]. */
  duration: number;
  /** How long a glowing train lingers after the head burns out [s]; 0 for most meteors. */
  train: number;
  /** Unit sky directions (Three axes, y up) where the path starts and ends. */
  from: [number, number, number];
  to: [number, number, number];
  /** Peak brightness, about 0.4–1, and up to 2 for a fireball. */
  brightness: number;
  fireball: boolean;
}

/**
 * The hour's weight on the meteor rate: more after midnight, when the observer's side of the
 * Earth faces the way it is moving, peaking near 04:00 at 1.6 and lowest near 16:00.
 */
function hourWeight(hours: number): number {
  return 1 + 0.6 * Math.cos((2 * Math.PI * (hours - 4)) / 24);
}

function direction(elevationDeg: number, azimuthDeg: number): [number, number, number] {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  // Compass azimuth: 0 north (−z), 90 east (+x).
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
}

/** The meteor in the sky at `wallT` [s], or null. `hours` is the clock time, for the rate. */
export function meteorAt(seed: number, wallT: number, hours: number): Meteor | null {
  const slot = Math.floor(wallT / METEOR_SLOT_S);
  const rnd = mulberry32(deriveSeed(seed ^ 0x5707, slot));
  if (rnd() >= SLOT_CHANCE * hourWeight(hours)) return null;
  const fireball = rnd() < FIREBALL_SHARE;
  const duration = fireball ? 2 + rnd() : 0.4 + 0.8 * rnd();
  const train = fireball ? 4 : 0;
  // Start anywhere in the slot that leaves room to finish inside it.
  const room = METEOR_SLOT_S - duration - train - 0.05;
  const start = slot * METEOR_SLOT_S + rnd() * room;
  if (wallT < start || wallT > start + duration + train) return null;
  const length = fireball ? 18 + 14 * rnd() : 10 + 20 * rnd();
  const el0 = 30 + 40 * rnd();
  const az0 = 360 * rnd();
  // Mostly downward, at 15°–75° below the horizontal on the sky.
  const dip = ((15 + 60 * rnd()) * Math.PI) / 180;
  const sign = rnd() < 0.5 ? -1 : 1;
  const el1 = Math.max(8, el0 - length * Math.sin(dip));
  const az1 = az0 + (sign * length * Math.cos(dip)) / Math.cos((el0 * Math.PI) / 180);
  return {
    start,
    duration,
    train,
    from: direction(el0, az0),
    to: direction(el1, az1),
    brightness: fireball ? 1.5 + 0.5 * rnd() : 0.4 + 0.6 * rnd(),
    fireball,
  };
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * How visible meteors are (0–1): the sun well below the horizon (fully from −10°), a clear sky
 * (gone by 0.5 cloud cover) and the air clear enough to show the stars (from 10 km).
 */
export function meteorsAllowed(
  sunElevationDeg: number,
  cloud: number,
  visibilityKm: number,
): number {
  return (
    (1 - smoothstep(-10, -6, sunElevationDeg)) *
    (1 - smoothstep(0.4, 0.5, cloud)) *
    smoothstep(8, 10, visibilityKm)
  );
}
