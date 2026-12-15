/**
 * Wave-formed sand ripples on the seabed. Oscillating bottom currents under a swell raise crests
 * that run across the direction the waves travel, a few centimetres to a few decimetres apart,
 * longer under longer-period waves. `SceneryFrame` carries no wave direction, so the wind (which
 * drives the sea) stands in for it.
 */

export interface SandRipple {
  /** Unit direction across the crests (the way the waves travel), Three.js x and z. */
  dirX: number;
  dirZ: number;
  /** Crest spacing [m]. */
  wavelength: number;
}

/** Ripple field for wind blowing FROM `windFromDeg` (compass) over waves of mean period [s]. */
export function sandRipple(windFromDeg: number, wavePeriod: number | undefined): SandRipple {
  const a = (windFromDeg * Math.PI) / 180;
  // Travel is toward the opposite bearing: east = −sin, north = −cos; Three.js z = −north.
  const dirX = -Math.sin(a);
  const dirZ = Math.cos(a);
  const t = wavePeriod !== undefined && Number.isFinite(wavePeriod) ? wavePeriod : null;
  const wavelength = t === null ? 0.12 : Math.min(0.3, Math.max(0.08, 0.04 + 0.016 * t));
  return { dirX, dirZ, wavelength };
}
