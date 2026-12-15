/**
 * Close-up ship detail (High, Ultra and Cinematic): which tiers get it, and the numbers the
 * renderer and the box shader share. Pure, so the tiers are tested without WebGL.
 */
import type { OceanQuality } from '../../schema/experiment';
import type { VisualMaterial } from '../../vessel/api';

/** Above-water ambient occlusion on the ships: none, at half resolution, or at full resolution. */
export type ShipAoMode = 'off' | 'half' | 'full';

/** Ship detail (bevels, wear, contact darkening, the dressed cargo ship): High and Ultra. */
export function shipDetailOn(quality: OceanQuality): boolean {
  return quality === 'high' || quality === 'ultra';
}

/**
 * Radius of the rounded edge the box shader draws [m]. Containers get a narrow one, plain
 * deckhouse boxes a wider one. Boxes that already have a modelled bevel (`RoundedBoxGeometry`),
 * boxes turned about the vertical (their local axes are not the mesh's) and every other material
 * get none.
 */
export function bevelRadius(material: VisualMaterial, modelled: boolean, yawed: boolean): number {
  if (modelled || yawed) return 0;
  if (material === 'cargo') return 0.02;
  if (material === 'superstructure' || material === 'accent') return 0.04;
  return 0;
}

/**
 * Ambient occlusion over the ships above water: Ultra draws it at half size, Ultra with
 * Cinematic at full size. Lower tiers rely on the foot darkening drawn in the box shader.
 */
export function shipAoMode(quality: OceanQuality, cinematic: boolean): ShipAoMode {
  if (quality !== 'ultra') return 'off';
  return cinematic ? 'full' : 'half';
}

/** Widest the sun's shadow map ever spans [m] (the whole near field, seen from afar). */
export const MAX_SHADOW_SPAN = 260;

/**
 * Width of the sun's shadow map [m] on High and Ultra. Up close it shrinks to the ship near the
 * camera with a margin (or three camera distances, if more), so the same map has finer texels
 * where they are seen; from afar, or with no ship near, it keeps the whole near field.
 */
export function shadowSpan(
  camDistance: number,
  shipLength: number | null,
  cinematic: boolean,
): number {
  if (shipLength === null) return MAX_SHADOW_SPAN;
  const fit = shipLength + (cinematic ? 20 : 40);
  const view = (cinematic ? 2.5 : 3) * camDistance;
  return Math.min(MAX_SHADOW_SPAN, Math.max(fit, view));
}
