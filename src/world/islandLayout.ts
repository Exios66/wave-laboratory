/**
 * Where the world's islands are and the shape of their shores: pure and free of WebGL, so the
 * sim worker can lay out the same coast the renderer draws.
 *
 * Placement is a deterministic hash grid over the infinite plane (`islandsNear`), so the same
 * island is always in the same spot with the same shape. A clear zone around the world origin
 * keeps the area where experiments start open water.
 *
 * Coordinates: world (x east, y north). The island renderer maps them to Three.js as (x, z, −y).
 */

import { mulberry32 } from '../core/rng';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---------------------------------------------------------------------------------------------
// Placement (pure, no WebGL)
// ---------------------------------------------------------------------------------------------

/** Size of one placement cell [m]. At most one island per cell. */
export const ISLAND_CELL = 1500;
/** No part of an island, lagoon included, comes closer than this to the world origin [m]. */
export const ISLAND_CLEAR_RADIUS = 450;
/** Outer edge of the lagoon, as a multiple of the island's nominal radius. */
export const ISLAND_FOOTPRINT = 1.8;
/** Chance that a cell holds an island (before the clear zone removes a few). */
export const ISLAND_OCCUPANCY = 0.36;
/** Chance that a cell without an island holds a chain of keys (small low islets) instead. */
export const KEY_OCCUPANCY = 0.3;
/** Islets in a chain of keys. */
export const KEY_COUNT = [3, 7] as const;

export const WORLD_SALT = 0x5eed1517;

export interface IslandSpec {
  /** Stable id, the grid cell `ix:iy`. */
  key: string;
  /** Centre, world coordinates [m]. */
  x: number;
  y: number;
  /** Nominal shoreline radius [m]. The coast wobbles roughly ±25 % around it. */
  radius: number;
  /** Seed for the island's shape and decoration. */
  seed: number;
  hut: boolean;
  dock: boolean;
  lighthouse: boolean;
  palms: number;
}

export function hash2(ix: number, iy: number, salt: number): number {
  let h = Math.imul((salt ^ ix) | 0, 0x9e3779b1);
  h ^= h >>> 16;
  h = Math.imul(h ^ (iy | 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** The island in grid cell (ix, iy), or null when the cell is open sea. */
export function islandInCell(ix: number, iy: number): IslandSpec | null {
  const seed = hash2(ix, iy, WORLD_SALT);
  const rnd = mulberry32(seed);
  if (rnd() >= ISLAND_OCCUPANCY) return null;
  const large = rnd() < 0.07;
  const diameter = large ? 300 + 160 * rnd() : 40 + 210 * rnd() ** 1.7;
  const radius = diameter / 2;
  // Keep the whole footprint inside the cell so neighbouring islands never overlap.
  const margin = radius * ISLAND_FOOTPRINT + 10;
  const span = ISLAND_CELL - 2 * margin;
  const x = ix * ISLAND_CELL + margin + rnd() * span;
  const y = iy * ISLAND_CELL + margin + rnd() * span;
  if (Math.hypot(x, y) - radius * ISLAND_FOOTPRINT < ISLAND_CLEAR_RADIUS) return null;
  const hut = radius > 22 && rnd() < 0.5;
  const dock = radius > 28 && rnd() < (hut ? 0.6 : 0.2);
  const lighthouse = radius > 40 && rnd() < 0.16;
  const palms =
    radius < 30
      ? 1 + Math.floor(rnd() * 3)
      : Math.min(MAX_PALMS, Math.round(2 + radius / 16 + rnd() * 3));
  return { key: `${ix}:${iy}`, x, y, radius, seed, hut, dock, lighthouse, palms };
}

/**
 * A chain of keys in grid cell (ix, iy): small low islets strung along a gently curving reef
 * line, like the Florida Keys or the Exumas. Empty when the cell holds none (or holds an island).
 */
export function keysInCell(ix: number, iy: number): IslandSpec[] {
  if (islandInCell(ix, iy)) return [];
  const rnd = mulberry32(hash2(ix, iy, WORLD_SALT ^ 0x6b657973));
  if (rnd() >= KEY_OCCUPANCY) return [];
  const n = KEY_COUNT[0] + Math.floor(rnd() * (KEY_COUNT[1] - KEY_COUNT[0] + 1));
  const radii = Array.from({ length: n }, () => 10 + 34 * rnd() ** 1.4);
  const gaps = radii.slice(1).map((r, k) => (r + radii[k]!) * ISLAND_FOOTPRINT + 12 + 70 * rnd());
  // Lay the chain out from its first islet, turning a little at each step.
  let heading = rnd() * Math.PI * 2;
  const bend = (rnd() - 0.5) * 0.5;
  const pts = [{ x: 0, y: 0 }];
  for (const g of gaps) {
    heading += bend + (rnd() - 0.5) * 0.3;
    const last = pts[pts.length - 1]!;
    pts.push({ x: last.x + g * Math.cos(heading), y: last.y + g * Math.sin(heading) });
  }
  // Centre it in the cell, then keep only islets whose whole lagoon stays inside the cell
  // and clear of the origin, and that keep clear of every other islet (a tight bend).
  const cx = pts.reduce((a, p) => a + p.x, 0) / n;
  const cy = pts.reduce((a, p) => a + p.y, 0) / n;
  const ox = (ix + 0.5) * ISLAND_CELL + (rnd() - 0.5) * 200 - cx;
  const oy = (iy + 0.5) * ISLAND_CELL + (rnd() - 0.5) * 200 - cy;
  const out: IslandSpec[] = [];
  for (let k = 0; k < n; k++) {
    const radius = radii[k]!;
    const x = pts[k]!.x + ox;
    const y = pts[k]!.y + oy;
    const m = radius * ISLAND_FOOTPRINT + 10;
    if (x - m < ix * ISLAND_CELL || x + m > (ix + 1) * ISLAND_CELL) continue;
    if (y - m < iy * ISLAND_CELL || y + m > (iy + 1) * ISLAND_CELL) continue;
    if (Math.hypot(x, y) - radius * ISLAND_FOOTPRINT < ISLAND_CLEAR_RADIUS) continue;
    const clash = out.some(
      (o) => Math.hypot(o.x - x, o.y - y) - (o.radius + radius) * ISLAND_FOOTPRINT <= 1,
    );
    if (clash) continue;
    const seed = hash2(ix * 8 + k, iy, WORLD_SALT ^ 0x6b6579);
    const r = mulberry32(seed);
    out.push({
      key: `${ix}:${iy}:${k}`,
      x,
      y,
      radius,
      seed,
      hut: radius > 24 && r() < 0.35,
      dock: false,
      lighthouse: k === 0 && radius > 18 && r() < 0.35,
      palms: radius < 16 ? 1 + Math.floor(r() * 2) : 2 + Math.floor(r() * 4),
    });
  }
  return out;
}

/** Everything in grid cell (ix, iy): one island, a chain of keys, or nothing. */
export function islandsInCell(ix: number, iy: number): IslandSpec[] {
  const one = islandInCell(ix, iy);
  return one ? [one] : keysInCell(ix, iy);
}

/**
 * Islands any part of which (lagoon included) lies within `radius` of world point (x, y),
 * nearest first. Deterministic: the same island always comes back identical.
 */
export function islandsNear(x: number, y: number, radius: number): IslandSpec[] {
  const reach = radius + 240 * ISLAND_FOOTPRINT;
  const ix0 = Math.floor((x - reach) / ISLAND_CELL);
  const ix1 = Math.floor((x + reach) / ISLAND_CELL);
  const iy0 = Math.floor((y - reach) / ISLAND_CELL);
  const iy1 = Math.floor((y + reach) / ISLAND_CELL);
  const found: { spec: IslandSpec; d: number }[] = [];
  for (let iy = iy0; iy <= iy1; iy++) {
    for (let ix = ix0; ix <= ix1; ix++) {
      for (const spec of islandsInCell(ix, iy)) {
        const d = Math.hypot(spec.x - x, spec.y - y);
        if (d - spec.radius * ISLAND_FOOTPRINT <= radius) found.push({ spec, d });
      }
    }
  }
  found.sort((a, b) => a.d - b.d);
  return found.map((f) => f.spec);
}

// ---------------------------------------------------------------------------------------------
// Island shape (pure)
// ---------------------------------------------------------------------------------------------

/** Most palms one island carries (the renderer sizes its instanced pool by it). */
export const MAX_PALMS = 16;

export interface IslandShape {
  r0: number;
  /** Coast harmonics: amplitude and phase of cos(kθ + p) for k = 1, 2, 3. */
  a: [number, number, number];
  p: [number, number, number];
  /** Normalised radius where the sand meets the grass. */
  sb: number;
  /** Height of the beach crest [m]. */
  hb: number;
  /** Hill height above the beach crest [m]. */
  hill: number;
  seed: number;
}

export function makeShape(spec: IslandSpec, rnd: () => number): IslandShape {
  const r0 = spec.radius;
  const beachWidth = clamp(0.24 * r0, 6, 28);
  return {
    r0,
    a: [0.12 * rnd(), 0.1 * rnd(), 0.05 * rnd()],
    p: [rnd() * 6.283, rnd() * 6.283, rnd() * 6.283],
    sb: 1 - beachWidth / r0,
    hb: clamp(0.012 * r0, 0.7, 2.2),
    hill: clamp(0.1 * r0 + 4, 5, 34) * (0.75 + 0.5 * rnd()),
    seed: (spec.seed ^ 0x9e3779b9) >>> 0,
  };
}

/** Shoreline radius [m] in direction θ (Three.js local xz angle, atan2(z, x)). */
export function coastRadius(sh: IslandShape, theta: number): number {
  return (
    sh.r0 *
    (1 +
      sh.a[0] * Math.cos(theta + sh.p[0]) +
      sh.a[1] * Math.cos(2 * theta + sh.p[1]) +
      sh.a[2] * Math.cos(3 * theta + sh.p[2]))
  );
}

/** Salt of the random stream an island's shape (and, after it, its decoration) is drawn from. */
export const ISLAND_SHAPE_SALT = 0x51ab0b5;

/**
 * Shoreline radius [m] of `spec` towards world bearing `theta` [rad], measured from east
 * towards north (atan2(dy, dx) in world coordinates): the shore the renderer draws there.
 */
export function islandShoreRadius(spec: IslandSpec, theta: number): number {
  const shape = makeShape(spec, mulberry32(spec.seed ^ ISLAND_SHAPE_SALT));
  // The renderer's angle is the Three.js local one, atan2(z, x) with z = −y: the bearing negated.
  return coastRadius(shape, -theta);
}
