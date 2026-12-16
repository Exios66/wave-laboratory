/**
 * Running aground on a coast's seabed (ocean/coast): the keel meets the bottom when a point of
 * the hull's bottom is lower than the seabed under it. A grounded ship stops dead and stays put
 * for the rest of the run (no sliding, refloating or damage is modelled).
 */

/**
 * Least clearance [m] of the hull's bottom points over the seabed: `bottomZ` are their heights
 * (world z, up, 0 at the mean surface) and `seabed` the water depth under each (positive down).
 * Negative: the keel is in the seabed.
 */
export function keelClearance(bottomZ: readonly number[], seabed: readonly number[]): number {
  let least = Infinity;
  for (let i = 0; i < bottomZ.length; i++) least = Math.min(least, bottomZ[i]! + seabed[i]!);
  return least;
}

/** Body-frame x stations along the keel line (fractions from stern to stem) that are checked. */
export const KEEL_STATIONS = [0.05, 0.3, 0.5, 0.7, 0.95] as const;
