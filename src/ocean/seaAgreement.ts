/**
 * Whether the sea agrees with the wind (docs/superpowers/specs/2026-12-15-open-sea-physics-design.md,
 * "The mismatch rule"). A strong wind over swell alone, or a hard-driven wind sea under a near
 * calm, is flagged so the inspector can offer the one fix that never retunes a person's system:
 * adding a sea that follows the weather.
 */
import {
  MAX_WAVE_SYSTEMS,
  newId,
  type Environment,
  type Experiment,
  type WaveSystem,
  type WindSeaSystem,
} from '../schema/experiment';
import type { WeatherPreset } from '../weather/presets';
import { windSeaParameters } from './spectra';
import { DEEP_WATER_DEPTH } from './systems';

/** Fetch of the weather-following sea a preset or the fix adds [km]. */
export const WEATHER_SEA_FETCH_KM = 200;
/** The mean wind from which a swell-only sea is flagged [m/s] (Beaufort 5). */
const SEA_CHECK_WIND = 8;
/** Below this mean wind [m/s] a wind sea driven past {@link SEA_CHECK_WIND} is flagged. */
const NEAR_CALM_WIND = 3;
/** The wind sea is too low when under this share of the Hs the wind raises. */
const LOW_SEA_SHARE = 0.5;

export type SeaMismatch =
  | { kind: 'sea-too-low'; expectedHs: number; seaHs: number }
  | { kind: 'wind-too-low'; systemId: string };

const tmaDepth = (env: Environment): number | undefined =>
  env.depth < DEEP_WATER_DEPTH ? env.depth : undefined;

/** A wind sea that follows the weather's mean wind over {@link WEATHER_SEA_FETCH_KM}. */
export function weatherFollowingSea(): WindSeaSystem {
  return {
    id: newId('wave'),
    name: 'Weather sea',
    kind: 'wind',
    enabled: true,
    directionDeg: 270,
    followWeather: true,
    windSpeed: 12,
    fetchKm: WEATHER_SEA_FETCH_KM,
    spreading: { model: 'mitsuyasu', s: 10 },
    seed: Math.floor(Math.random() * 0xffffffff),
  };
}

/** Hs [m] the mean wind raises over {@link WEATHER_SEA_FETCH_KM}. */
export function expectedWindSeaHs(env: Environment): number {
  return windSeaParameters(env.windSpeed, WEATHER_SEA_FETCH_KM * 1000, env.gravity, tmaDepth(env))
    .hs;
}

/** Hs [m] of a system if it is wind sea (a wind system, or a spectrum not marked swell). */
function windSeaHs(w: WaveSystem, env: Environment): number | null {
  if (!w.enabled) return null;
  if (w.kind === 'spectrum') return w.swell ? null : w.hs;
  if (w.kind !== 'wind') return null;
  const u = w.followWeather ? env.windSpeed : w.windSpeed;
  return windSeaParameters(u, w.fetchKm * 1000, env.gravity, tmaDepth(env)).hs;
}

export function seaMismatch(waves: readonly WaveSystem[], env: Environment): SeaMismatch | null {
  if (env.windSpeed < NEAR_CALM_WIND) {
    const driven = waves.find(
      (w) => w.enabled && w.kind === 'wind' && !w.followWeather && w.windSpeed > SEA_CHECK_WIND,
    );
    return driven ? { kind: 'wind-too-low', systemId: driven.id } : null;
  }
  if (env.windSpeed < SEA_CHECK_WIND) return null;
  // A sea that follows the weather is the sea this wind raises over the fetch the person chose
  // (a sheltered anchorage, a strait); it agrees with the wind by construction.
  if (waves.some((w) => w.enabled && w.kind === 'wind' && w.followWeather)) return null;
  const expectedHs = expectedWindSeaHs(env);
  let seaHs = 0;
  for (const w of waves) seaHs = Math.max(seaHs, windSeaHs(w, env) ?? 0);
  return seaHs < LOW_SEA_SHARE * expectedHs ? { kind: 'sea-too-low', expectedHs, seaHs } : null;
}

/**
 * Apply a weather preset: its mean wind, sun and weather, plus a weather-following sea when the
 * experiment has no wind sea yet (only swell, or nothing). Existing systems are never changed; a
 * hand-built wind sea that is now too low for the wind is left to the sea notice to offer one.
 */
export function applyWeatherPreset(draft: Experiment, preset: WeatherPreset): void {
  draft.environment.windSpeed = preset.wind.windSpeed;
  if (preset.wind.sunElevationDeg !== undefined)
    draft.environment.sunElevationDeg = preset.wind.sunElevationDeg;
  draft.weather = structuredClone(preset.weather);
  const windSea = draft.waves.some(
    (w) => w.enabled && (w.kind === 'wind' || (w.kind === 'spectrum' && !w.swell)),
  );
  // A full experiment still takes the wind and the weather; the notice says how to make room.
  if (!windSea && draft.waves.length < MAX_WAVE_SYSTEMS) draft.waves.push(weatherFollowingSea());
}
