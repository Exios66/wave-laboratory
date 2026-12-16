/**
 * High points of the sea round the camera's focus, from the same surface the ships float on, so
 * the renderer's crest spray and spindrift leave real crests instead of random spots.
 */
import { deriveSeed, mulberry32 } from '../core/rng';

/** A crest near the focus (world: x east, y north; η up) [m]. */
export interface CrestSpot {
  x: number;
  y: number;
  eta: number;
}

/** Candidates sampled per time slot. */
export const CREST_SPOT_CANDIDATES = 64;
/** A candidate is a crest when its elevation reaches this share of Hs. */
export const CREST_SPOT_SHARE = 0.35;
/** Length of a time slot [s]: the spots are re-drawn this often. */
export const CREST_SPOT_SLOT = 0.25;
const RING_INNER = 14;
const RING_OUTER = 200;

/**
 * Sample `count` points on a seeded ring 14–200 m round (cx, cy), the squared radius draw
 * favouring the near field as the spray proxy always has, and keep those at least
 * {@link CREST_SPOT_SHARE} Hs above the mean surface. `slot` (the time slot index) seeds the
 * draw, so the spots hold still within a slot.
 */
export function crestSpots(
  surface: (x: number, y: number) => { eta: number },
  cx: number,
  cy: number,
  hs: number,
  slot: number,
  count = CREST_SPOT_CANDIDATES,
): CrestSpot[] {
  if (!(hs > 0)) return [];
  const rng = mulberry32(deriveSeed(Math.floor(slot) | 0, 0xc4e57));
  const threshold = CREST_SPOT_SHARE * hs;
  const spots: CrestSpot[] = [];
  for (let i = 0; i < count; i++) {
    const u = rng();
    const r = RING_INNER + (RING_OUTER - RING_INNER) * u * u;
    const a = rng() * 2 * Math.PI;
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    const eta = surface(x, y).eta;
    if (eta >= threshold) spots.push({ x, y, eta });
  }
  return spots;
}
