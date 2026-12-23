/** Most the coast window leads the camera toward what it looks at [m]. */
export const COAST_LEAD = 500;

interface Point {
  x: number;
  y: number;
}

/**
 * World-plane point (x east, y north) the coast window is centred on: the point below the camera,
 * moved toward what it looks at. The window is finite, so from high up most of a window centred
 * under the camera would lie behind the view; the lead is capped to keep the water below the
 * camera inside it.
 */
export function coastFocus(camera: Point, lookAt: Point): Point {
  const dx = lookAt.x - camera.x;
  const dy = lookAt.y - camera.y;
  const d = Math.hypot(dx, dy);
  if (!Number.isFinite(d) || d === 0) return { x: camera.x, y: camera.y };
  const lead = Math.min(d, COAST_LEAD) / d;
  return { x: camera.x + dx * lead, y: camera.y + dy * lead };
}
