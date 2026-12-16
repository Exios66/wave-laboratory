/**
 * Sun and moon. With the day:night cycle off it reproduces the experiment's fixed sun; with it
 * on, the clock time moves the sun (and a roughly opposite moon) across the sky.
 *
 * LabRenderer.updateWeather() owns fog, clear colour, hemisphere intensity and exposure; it
 * multiplies in `exposureScale`, takes `hemiSky`/`hemiGround` and passes `night`/`dusk` to its
 * horizon colour. The sun intensity set here is the clear-sky value that the weather dims.
 *
 * Shader uniforms added here (shared by the sky dome and the ocean, all 0 = plain daytime):
 *   uNight   0 day … 1 night (night sky gradient, moonlight floor, moon, moon glint)
 *   uDusk    0 … 1 golden-hour tint around sunrise and sunset
 *   uStars   0 … 1 star visibility (the sky dome, and the ocean's view of the sky from below)
 *   uMoonDir unit vector toward the moon, Three.js axes
 * and, on the sky dome and the ocean, the turning star frame for the stars and the Milky Way:
 *   uCelestial  sky direction → star frame (see celestial.ts)
 *   uGalPole, uGalCentre  the galactic plane's normal and core, star frame
 */
import * as THREE from 'three';
import { smoothstep } from '../../core/mathUtil';
import { GALACTIC_CENTRE, GALACTIC_POLE, skyToStars } from './celestial';
import type { Environment } from '../../schema/experiment';
import {
  buildSkyTable,
  sampleSkyTable,
  SKY_LUT_H,
  SKY_LUT_W,
  type SkyTable,
  sunTransmittance,
} from '../sky/atmosphere';

export interface LightingParts {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  skyMaterial: THREE.ShaderMaterial;
  /** The GPU ocean's uniforms (uSunDir, uFogColor, uFogDensity, …), shared with the sky. */
  oceanUniforms: Record<string, THREE.IUniform>;
}

export interface LightingInput {
  env: Environment;
  /** Clock time [h], or null to use the experiment's fixed sun elevation and azimuth. */
  timeOfDay: number | null;
  /** 0 = storm, 1 = fair and calm. */
  calm: number;
  dt: number;
}

export interface LightingState {
  /** Unit vector toward the sun, Three.js axes. */
  sunDir: THREE.Vector3;
  /** 0 = deep night, 1 = full daylight (for the scenery layers). */
  daylight: number;
  /** Sky brightness as `daylight()` in the sky shader computes it (for the weather's lights). */
  skyLight: number;
  /** Clock time [h]; derived from the fixed sun when the cycle is off. */
  timeOfDay: number;
  /** 0 day … 1 night; same as the uNight uniform. */
  night: number;
  /** 0 … 1 golden-hour strength; same as the uDusk uniform. */
  dusk: number;
  /** Multiplies the weather's tone-mapping exposure (lifts the night so it stays readable). */
  exposureScale: number;
  /** Hemisphere light colours for the time of day (the weather sets the intensity). */
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  /** The clear-sky table the sky dome and the ocean read (see sky/atmosphere.ts). */
  skyTable: SkyTable;
  /** The directional (shadow-casting) light is the moon, not the sun. */
  lightIsMoon: boolean;
  /**
   * The sun's own daylight 0 … 1 (the `skyMood` curve, none once it is 9° down), with no
   * moonlight floor: under a fixed sun `daylight` is the sky-light level, which keeps one.
   */
  sunlight: number;
  /** Star visibility 0 … 1; same as the uStars uniform (0 under a fixed sun, which has no stars). */
  stars: number;
}

/**
 * Clear horizon colour (linear RGB, the table's units) looking along the three.js direction
 * `dir`, for a sun along `sunDir`: what the fog fades to in that direction.
 */
export function clearHorizonToward(
  table: SkyTable,
  dir: THREE.Vector3,
  sunDir: THREE.Vector3,
  out: number[] = [0, 0, 0],
): number[] {
  const a = Math.atan2(dir.z, dir.x) - Math.atan2(sunDir.z, sunDir.x);
  return sampleSkyTable(table, 0, a, out);
}

/**
 * Sunlight colour after the air, relative to noon and normalised to a peak channel of 1, eased a
 * little toward white (a sun just above the sea is orange-red, not pure red).
 */
export function sunTint(elevationRad: number, out: THREE.Color): THREE.Color {
  const t = sunTransmittance(Math.max(elevationRad, 0.2 * (Math.PI / 180)), 1, tintScratch);
  const r = t[0]! / NOON_T[0]!;
  const g = t[1]! / NOON_T[1]!;
  const b = t[2]! / NOON_T[2]!;
  const m = Math.max(r, g, b, 1e-6);
  const ease = 0.8;
  return out.setRGB(1 + (r / m - 1) * ease, 1 + (g / m - 1) * ease, 1 + (b / m - 1) * ease);
}
const tintScratch = [0, 0, 0];
const NOON_T = sunTransmittance((60 * Math.PI) / 180);

/** Peak solar elevation at noon [deg] (a mid-latitude summer-ish day). */
export const NOON_ELEVATION_DEG = 60;

export interface SunPosition {
  /** Degrees above the horizon (negative below). */
  elevationDeg: number;
  /** Compass bearing toward the body: 0 north, 90 east, clockwise [0, 360). */
  azimuthDeg: number;
}

/**
 * Sun position for a clock time [h]. The sun runs on a great circle tilted so that it rises due
 * east at 06:00, culminates at {@link NOON_ELEVATION_DEG} due south at 12:00, sets due west at
 * 18:00 and is lowest (due north) at midnight.
 */
export function sunPositionAt(hours: number): SunPosition {
  const h = ((((hours % 24) + 24) % 24) - 12) * (Math.PI / 12); // hour angle, 0 at noon
  const tilt = THREE.MathUtils.degToRad(NOON_ELEVATION_DEG);
  const east = -Math.sin(h);
  const up = Math.sin(tilt) * Math.cos(h);
  const north = -Math.cos(tilt) * Math.cos(h);
  const elevationDeg = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(up, -1, 1)));
  let azimuthDeg = THREE.MathUtils.radToDeg(Math.atan2(east, north));
  if (azimuthDeg < 0) azimuthDeg += 360;
  if (azimuthDeg >= 360) azimuthDeg -= 360;
  return { elevationDeg, azimuthDeg };
}

/** The moon sits roughly opposite the sun (a little behind it, so dawn and dusk differ). */
export function moonPositionAt(hours: number): SunPosition {
  return sunPositionAt(hours + 11.4);
}

/** Unit vector toward a body at (elevation, compass azimuth), written in Three.js axes. */
export function directionFromAngles(
  elevationDeg: number,
  azimuthDeg: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const elev = THREE.MathUtils.degToRad(elevationDeg);
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const horiz = Math.cos(elev);
  // Azimuth is a compass bearing toward the body: 0 north (+world y = three −z), clockwise.
  out.set(Math.sin(az) * horiz, Math.sin(elev), -Math.cos(az) * horiz);
  if (out.lengthSq() < 1e-6) out.set(0, 1, 0);
  return out.normalize();
}

/** Look of the sky for a sun elevation. All outputs are 0–1. */
export interface SkyMood {
  /** 0 = deep night, 1 = full daylight (reported to the other layers). */
  daylight: number;
  /** Darkness of the sky gradient: stays near 0 through sunset glow, 1 in full night. */
  night: number;
  /** Golden-hour strength. */
  dusk: number;
  /** Star visibility (before cloud, which the shader applies). */
  stars: number;
}

export function skyMood(sunElevationDeg: number): SkyMood {
  const e = sunElevationDeg;
  return {
    daylight: smoothstep(-9, 6, e),
    night: 1 - smoothstep(-16, 1, e),
    dusk: smoothstep(-10, -1, e) * (1 - smoothstep(4, 22, e)),
    stars: smoothstep(-6, -16, e),
  };
}

/**
 * Mirror of `daylight()` in the sky shader: the weather's clear-sky curve, brightened a little
 * through the golden hour and with a moonlight floor at night.
 */
export function skyLightLevel(sunY: number, night: number, dusk: number): number {
  const base = THREE.MathUtils.clamp(sunY * 4 + 0.25, 0.08 + 0.14 * night, 1);
  return Math.min(1, base + dusk * 0.25);
}

const lin = (hex: number) => new THREE.Color(hex);
const SUN_WHITE = lin(0xfff4e0);
const MOON_LIGHT = lin(0x9db4e0);
const HEMI_SKY_DAY = lin(0xc5ddf2);
const HEMI_SKY_DUSK = lin(0xf2c9a8);
const HEMI_SKY_NIGHT = lin(0x5a78a8);
const HEMI_GROUND_DAY = lin(0x1c3344);
const HEMI_GROUND_NIGHT = lin(0x0a1420);
const NIGHT_EXPOSURE_SCALE = 1.7;

export class SkyLighting {
  private readonly state: LightingState = {
    skyTable: undefined as unknown as SkyTable,
    sunDir: new THREE.Vector3(0, 1, 0),
    daylight: 1,
    skyLight: 1,
    timeOfDay: 12,
    night: 0,
    dusk: 0,
    exposureScale: 1,
    lightIsMoon: false,
    sunlight: 1,
    stars: 0,
    hemiSky: HEMI_SKY_DAY.clone(),
    hemiGround: HEMI_GROUND_DAY.clone(),
  };
  private readonly moonDir = new THREE.Vector3(0, -1, 0);
  private readonly lut: THREE.DataTexture;
  private readonly tint = new THREE.Color(1, 1, 1);
  /** Sun elevation [rad] and sky level the table was last built for. */
  private builtFor = { el: Number.NaN, level: Number.NaN };
  private readonly u: Record<'uNight' | 'uDusk' | 'uStars', THREE.IUniform<number>>;
  private readonly celestial = new THREE.Matrix3();

  constructor(private readonly parts: LightingParts) {
    this.u = { uNight: { value: 0 }, uDusk: { value: 0 }, uStars: { value: 0 } };
    this.state.skyTable = buildSkyTable(Math.PI / 3, 1);
    this.lut = new THREE.DataTexture(
      new Uint16Array(SKY_LUT_W * SKY_LUT_H * 4),
      SKY_LUT_W,
      SKY_LUT_H,
      THREE.RGBAFormat,
      THREE.HalfFloatType,
    );
    this.lut.magFilter = THREE.LinearFilter;
    this.lut.minFilter = THREE.LinearFilter;
    this.lut.wrapS = THREE.ClampToEdgeWrapping;
    this.lut.wrapT = THREE.ClampToEdgeWrapping;
    this.lut.colorSpace = THREE.NoColorSpace;
    this.upload();
    const shared: Record<string, THREE.IUniform> = {
      ...this.u,
      uMoonDir: { value: this.moonDir },
      uSkyLut: { value: this.lut },
      uSkyHorizon: { value: new THREE.Vector3() },
      uSkyZenith: { value: new THREE.Vector3() },
      uSunTint: { value: new THREE.Vector3(1, 1, 1) },
    };
    // The star frame: the sky dome's stars, and on High and Ultra the ocean's view of them from
    // below (through Snell's window).
    const stars: Record<string, THREE.IUniform> = {
      uCelestial: { value: this.celestial },
      uGalPole: { value: GALACTIC_POLE },
      uGalCentre: { value: GALACTIC_CENTRE },
    };
    // The ocean ShaderMaterial uses `oceanUniforms` directly, so adding keys here reaches it.
    Object.assign(parts.oceanUniforms, shared, stars);
    Object.assign(parts.skyMaterial.uniforms, shared, stars);
  }

  update(input: LightingInput): LightingState {
    const { env } = input;
    const sunLight = this.parts.sun;
    const st = this.state;
    const sun = st.sunDir;
    // Whether the directional light is the sun (else the moon); the sun takes the air's tint.
    let lightIsSun = false;

    if (input.timeOfDay === null) {
      // Fixed sun from the experiment: the original behaviour.
      directionFromAngles(env.sunElevationDeg, env.sunAzimuthDeg, sun);
      sunLight.position.copy(sun).multiplyScalar(2000);
      sunLight.intensity = THREE.MathUtils.clamp(0.35 + env.sunElevationDeg / 28, 0.25, 2.6);
      lightIsSun = true;
      this.moonDir.set(0, -1, 0);
      st.night = 0;
      st.dusk = 0;
      this.u.uStars.value = 0;
      st.stars = 0;
      st.skyLight = skyLightLevel(sun.y, 0, 0);
      st.daylight = st.skyLight;
      st.sunlight = skyMood(env.sunElevationDeg).daylight;
      st.timeOfDay = 12;
      st.exposureScale = 1;
      st.hemiSky.copy(HEMI_SKY_DAY);
      st.hemiGround.copy(HEMI_GROUND_DAY);
    } else {
      const hours = ((input.timeOfDay % 24) + 24) % 24;
      const sp = sunPositionAt(hours);
      const mp = moonPositionAt(hours);
      directionFromAngles(sp.elevationDeg, sp.azimuthDeg, sun);
      directionFromAngles(mp.elevationDeg, mp.azimuthDeg, this.moonDir);
      const mood = skyMood(sp.elevationDeg);
      st.night = mood.night;
      st.dusk = mood.dusk;
      this.u.uStars.value = mood.stars;
      st.stars = mood.stars;
      st.skyLight = skyLightLevel(sun.y, mood.night, mood.dusk);
      st.daylight = mood.daylight;
      st.sunlight = mood.daylight;
      st.timeOfDay = hours;
      skyToStars(hours, this.celestial);

      // Direct light: the sun by day, swapped to the moon once the sun is well down.
      const sunUp = smoothstep(-4, 3, sp.elevationDeg);
      if (sunUp > 0.02 || mp.elevationDeg < 2) {
        sunLight.position.copy(sun).multiplyScalar(2000);
        sunLight.intensity =
          THREE.MathUtils.clamp(0.35 + sp.elevationDeg / 28, 0.25, 2.6) * sunUp +
          (1 - sunUp) * 0.25;
        lightIsSun = true;
      } else {
        sunLight.position.copy(this.moonDir).multiplyScalar(2000);
        sunLight.intensity = 0.7 * smoothstep(2, 20, mp.elevationDeg) + 0.25;
        sunLight.color.copy(MOON_LIGHT);
      }
      st.exposureScale = THREE.MathUtils.lerp(1, NIGHT_EXPOSURE_SCALE, mood.night);
      st.hemiSky
        .copy(HEMI_SKY_DAY)
        .lerp(HEMI_SKY_DUSK, mood.dusk * 0.6)
        .lerp(HEMI_SKY_NIGHT, mood.night);
      st.hemiGround.copy(HEMI_GROUND_DAY).lerp(HEMI_GROUND_NIGHT, mood.night);
    }

    this.u.uNight.value = st.night;
    this.u.uDusk.value = st.dusk;
    (this.parts.oceanUniforms.uSunDir!.value as THREE.Vector3).copy(sun);

    // Clear-sky table: rebuilt only when the sun has moved a quarter degree or the level changed.
    const el = Math.asin(THREE.MathUtils.clamp(sun.y, -1, 1));
    if (
      !(Math.abs(el - this.builtFor.el) < 0.25 * (Math.PI / 180)) ||
      !(Math.abs(st.skyLight - this.builtFor.level) < 0.01)
    ) {
      buildSkyTable(el, st.skyLight, 1, st.skyTable);
      this.builtFor.el = el;
      this.builtFor.level = st.skyLight;
      this.upload();
      const u = this.parts.oceanUniforms;
      (u.uSkyHorizon!.value as THREE.Vector3).fromArray(st.skyTable.horizonMean);
      (u.uSkyZenith!.value as THREE.Vector3).fromArray(st.skyTable.zenith);
      sunTint(el, this.tint);
      (u.uSunTint!.value as THREE.Vector3).set(this.tint.r, this.tint.g, this.tint.b);
    }
    // Sunlight on the scene carries the same colour as the sun's glint on the water.
    if (lightIsSun) sunLight.color.copy(SUN_WHITE).multiply(this.tint);
    st.lightIsMoon = !lightIsSun;
    return st;
  }

  private upload(): void {
    const src = this.state.skyTable.data;
    const dst = this.lut.image.data as Uint16Array;
    for (let i = 0; i < src.length; i++) dst[i] = THREE.DataUtils.toHalfFloat(src[i]!);
    this.lut.needsUpdate = true;
  }

  dispose(): void {
    this.lut.dispose();
  }
}
