/**
 * Hero water: the High, Ultra and Cinematic look of the sea around the ship (foam relief and
 * sparkle, fine near ripples, a bow-wave crest that catches the light, mist). Every shader change
 * sits behind `HERO_WATER` / `HERO_CINEMATIC`, so Low and Medium compile exactly the programs
 * they always did. The functions here are the CPU mirrors of the GLSL constants.
 */
import type { OceanQuality } from '../../schema/experiment';

/** Shader defines of the ocean material for a quality, with Cinematic resolved on or off. */
export function oceanDefines(quality: OceanQuality, cinematic: boolean): Record<string, string> {
  if (quality !== 'high' && quality !== 'ultra') return {};
  return quality === 'ultra' && cinematic
    ? { HERO_WATER: '', HERO_CINEMATIC: '' }
    : { HERO_WATER: '' };
}

/** Size of the surface-detail (ripple and foam) texture: twice the resolution on Ultra. */
export function foamTextureSize(quality: OceanQuality): 256 | 512 {
  return quality === 'ultra' ? 512 : 256;
}

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Sun elevation (L.y) over which foam sparkle fades in after sunrise. */
export const SPARKLE_SUN = [0, 0.05] as const;
/** Pixel footprint [m] over which a glint (a few cm) blurs away. */
export const SPARKLE_FOOT = [0.03, 0.15] as const;

/**
 * Strength of the wet glints on fresh foam: 0 with the sun below the horizon, and fading out as
 * a pixel (`foot`, its footprint in m) grows too large to resolve a glint. Mirrored in OCEAN_FRAG.
 */
export function sparkleGain(sunElevation: number, foot: number): number {
  return (
    smooth(SPARKLE_SUN[0], SPARKLE_SUN[1], sunElevation) *
    (1 - smooth(SPARKLE_FOOT[0], SPARKLE_FOOT[1], foot))
  );
}

/** Whether two define sets hold the same names and values (a switch needs no recompile). */
export function sameDefines(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => k in b && a[k] === b[k]);
}

const HERO_DEFINES = ['HERO_CINEMATIC', 'HERO_WATER'] as const;

/**
 * Hero defines a compiled program was built with, sorted, read from three's program cache key
 * (shader ids, then each define's name and value, then renderer parameters, comma-joined). The
 * diagnostics use it to show that a quality switch recompiled the sea, not just its material.
 */
export function heroDefinesInProgram(cacheKey: string): string[] {
  const parts = new Set(cacheKey.split(','));
  return HERO_DEFINES.filter((d) => parts.has(d));
}

/** Tile sizes [m] of the fine ripple octaves: C on High and Ultra, D with Cinematic. */
export const FINE_TILE_C = 0.37;
export const FINE_TILE_D = 0.1;
/** Camera distance [m] over which the fine ripples fade out. */
export const FINE_NEAR = [40, 60] as const;
/** Wind [m/s] over which they appear (below it the sea is glassy). */
export const FINE_WIND = [1, 2.5] as const;

/**
 * Weight of the fine ripple octaves at a camera distance [m] and wind [m/s]: 1 on the near water
 * in any real wind, 0 beyond 60 m and in a calm. Mirrored in OCEAN_FRAG.
 */
export function fineRippleWeight(distance: number, wind: number): number {
  return (
    smooth(FINE_WIND[0], FINE_WIND[1], wind) * (1 - smooth(FINE_NEAR[0], FINE_NEAR[1], distance))
  );
}

/**
 * Strength of the sea's own glow on a glow night (`uBloomSea`): the eased glow-night strength on
 * High and Ultra (the hero water program draws it), 0 below and on an ordinary night.
 */
export function seaGlow(quality: OceanQuality, glowNight: number): number {
  if (quality !== 'high' && quality !== 'ultra') return 0;
  return Number.isFinite(glowNight) ? Math.min(1, Math.max(0, glowNight)) : 0;
}
