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
  reliefAt,
  reliefNoise,
  type ReefSource,
} from '../render/underwater/seafloor';
import type { CoastKind } from '../schema/experiment';
import { islandShoreRadius, islandsNear } from './islandLayout';

export { HOME_RING };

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
): ReefSource | null {
  if (Math.hypot(x - HOME_REEF.x, y - HOME_REEF.y) >= HOME_REEF.radius + REEF_INFLUENCE + 250) {
    return null;
  }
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

/**
 * The reefs a coast's ships and sea feel near world `(x, y)`: the ring under a home-reef coast,
 * the islands' reefs under an islands coast. The sunk home seamount is scenery only: drawn under
 * `none` and `islands`, never felt.
 */
function feltReefs(
  x: number,
  y: number,
  coast: 'homeReef' | 'islands',
  draft: number,
): ReefSource[] {
  if (coast === 'islands') return islandReefs(x, y);
  const ring = homeReefNear(x, y, coast, draft);
  return ring ? [ring] : [];
}

/**
 * Seabed depth [m, positive down] of a coast at world `(x, y)`. Under `none` it is the scenery's
 * floor. Under a coast it is the felt seabed: exactly `envDepth` on open water (no shelf relief,
 * so a shallow experiment's open sea is untouched), a reef's depth with its relief where the reef
 * rises above that, and 0 on an island's land under an islands coast.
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
  if (coast === 'islands') {
    for (const i of islandsNear(x, y, 0)) {
      const d = Math.hypot(x - i.x, y - i.y);
      if (d <= islandShoreRadius(i, Math.atan2(y - i.y, x - i.x))) return 0;
    }
  }
  let reef = Infinity;
  for (const r of feltReefs(x, y, coast, draft)) {
    const d = reefDepthAt(x, y, r);
    if (d !== null && d < reef) reef = d;
  }
  if (reef >= envDepth) return envDepth;
  return Math.min(envDepth, reef + reliefAt(reef) * reliefNoise(x, y));
}
