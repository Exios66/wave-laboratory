/**
 * The seabed a coast brings, pure and worker-safe: the sim worker feels it (shoaling, breaking,
 * grounding) and the underwater scenery draws the same floor.
 *
 * - `none`: the open sea. The scenery floor is today's: island reefs and the home seamount,
 *   which sinks below the deepest hull so it never touches a ship.
 * - `homeReef`: the home reef becomes a ring ({@link HOME_RING}) whose 4 m rim breaks the sea,
 *   with the ships' start in its lagoon and one pass out to the south-west.
 * - `islands`: the islands' reefs and land shape the floor; land reads depth 0.
 */
import {
  floorDepthAt,
  HOME_REEF,
  HOME_RING,
  homeReefCrest,
  reefDepthAt,
  REEF_INFLUENCE,
  REEF_LAGOON,
  reliefAt,
  reliefNoise,
  type ReefSource,
} from '../render/underwater/seafloor';
import type { CoastKind } from '../schema/experiment';
import { ISLAND_FOOTPRINT, islandShoreRadius, islandsNear, type IslandSpec } from './islandLayout';

export { HOME_RING };

/**
 * Past a reef's influence its flank steepens toward the deep: the felt depth grows by a factor e
 * every this many metres, so 100 m of water becomes 4000 m within a kilometre, with no cliff for
 * a submarine or a long swell to meet.
 */
const FLANK_LENGTH = 250;
/** How far past its influence a reef's flank is followed [m]: to the deepest sea allowed. */
const FLANK_REACH = 1300;

/** Depth [m] of a reef and the flank below it at world `(x, y)`, or null beyond both. */
function feltReefDepth(x: number, y: number, r: ReefSource): number | null {
  const d = Math.hypot(x - r.x, y - r.y);
  const edge = REEF_INFLUENCE + (r.kind === 'ring' ? r.radius : r.radius * REEF_LAGOON);
  if (d <= edge) return reefDepthAt(x, y, r);
  if (d > edge + FLANK_REACH) return null;
  // Just inside the edge along the same bearing, so the flank starts where the reef ends.
  const k = (edge * (1 - 1e-9)) / d;
  const foot = reefDepthAt(r.x + (x - r.x) * k, r.y + (y - r.y) * k, r);
  return foot === null ? null : foot * Math.exp((d - edge) / FLANK_LENGTH);
}

/** The islands' reefs that can shape the floor at world `(x, y)`, nearest first. */
export function islandReefs(x: number, y: number): ReefSource[] {
  return islandsNear(x, y, REEF_INFLUENCE + 200).map((i) => ({ x: i.x, y: i.y, radius: i.radius }));
}

/**
 * The home reef as it shapes the floor at world `(x, y)` for a coast, or null out of its reach:
 * a ring under a home-reef coast, otherwise the seamount, its crest sunk below `draft` [m].
 */
export function homeReefNear(
  x: number,
  y: number,
  coast: CoastKind,
  draft: number,
  reach = REEF_INFLUENCE + 250,
): ReefSource | null {
  if (Math.hypot(x - HOME_REEF.x, y - HOME_REEF.y) >= HOME_REEF.radius + reach) return null;
  const crest = homeReefCrest(draft);
  return coast === 'homeReef'
    ? { x: HOME_REEF.x, y: HOME_REEF.y, radius: HOME_RING.radius, kind: 'ring', crest }
    : { ...HOME_REEF, crest };
}

/**
 * The reefs that shape the seabed of a coast near world `(x, y)`, for the deepest hull's
 * `draft` [m]. `none` gives the scenery's full list (islands and the sinking seamount);
 * `homeReef` the ring alone (its islands, if drawn, are scenery); `islands` both.
 */
export function coastReefs(x: number, y: number, coast: CoastKind, draft: number): ReefSource[] {
  const out = coast === 'homeReef' ? [] : islandReefs(x, y);
  const home = homeReefNear(x, y, coast, draft);
  if (home) out.push(home);
  return out;
}

/** Side of the squares islands are looked up by [m]. */
const LOOKUP = 256;
let lookupX = Number.NaN;
let lookupY = Number.NaN;
let lookup: IslandSpec[] = [];

/**
 * Every island whose land, reef or flank may reach world `(x, y)`: the islands near the square it
 * lies in. The last square is kept, because the coast field asks for its cells side by side.
 */
function feltIslands(x: number, y: number): readonly IslandSpec[] {
  const i = Math.floor(x / LOOKUP);
  const j = Math.floor(y / LOOKUP);
  if (i !== lookupX || j !== lookupY) {
    const reach = REEF_INFLUENCE + FLANK_REACH + LOOKUP * Math.SQRT1_2;
    lookup = islandsNear((i + 0.5) * LOOKUP, (j + 0.5) * LOOKUP, reach);
    lookupX = i;
    lookupY = j;
  }
  return lookup;
}

/**
 * Seabed depth [m, positive down] of a coast at world `(x, y)`. Under `none` it is the scenery's
 * floor. Under a coast it is the felt seabed: exactly `envDepth` on open water (no shelf relief,
 * so a shallow experiment's open sea is untouched), a reef's depth with its relief, and the flank
 * below it, where they rise above that, and 0 on an island's land under an islands coast.
 */
export function coastDepthAt(
  x: number,
  y: number,
  coast: CoastKind,
  envDepth: number,
  draft: number,
): number {
  if (coast === 'none') {
    return floorDepthAt(x, y, envDepth, coastReefs(x, y, coast, draft)) ?? envDepth;
  }
  let reef = Infinity;
  if (coast === 'islands') {
    // The sunk home seamount is scenery only: drawn here, never felt.
    for (const i of feltIslands(x, y)) {
      const d = Math.hypot(x - i.x, y - i.y);
      const near = d <= i.radius * ISLAND_FOOTPRINT;
      if (near && d <= islandShoreRadius(i, Math.atan2(y - i.y, x - i.x))) return 0;
      reef = Math.min(reef, feltReefDepth(x, y, i) ?? Infinity);
    }
  } else {
    const ring = homeReefNear(x, y, coast, draft, REEF_INFLUENCE + FLANK_REACH);
    if (ring) reef = feltReefDepth(x, y, ring) ?? Infinity;
  }
  if (reef >= envDepth) return envDepth;
  return Math.min(envDepth, reef + reliefAt(reef) * reliefNoise(x, y));
}
