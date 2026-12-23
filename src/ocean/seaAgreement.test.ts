import { describe, expect, it } from 'vitest';
import {
  ExperimentSchema,
  MAX_WAVE_SYSTEMS,
  type Experiment,
  type WaveSystem,
} from '../schema/experiment';
import { presetExperiment } from '../schema/presets';
import { env, jonswap } from '../test/fixtures';
import { WEATHER_PRESETS } from '../weather/presets';
import {
  applyWeatherPreset,
  expectedWindSeaHs,
  seaMismatch,
  WEATHER_SEA_FETCH_KM,
  weatherFollowingSea,
} from './seaAgreement';

const ownWind = (windSpeed: number): WaveSystem => ({
  id: 'own',
  name: 'Own wind sea',
  kind: 'wind',
  enabled: true,
  directionDeg: 270,
  followWeather: false,
  windSpeed,
  fetchKm: 100,
  spreading: { model: 'mitsuyasu', s: 10 },
  seed: 3,
});

/** The scenarios as they are on main, before Task 6 gives two of them a wind sea. */
function withoutWeatherSea(id: string): Experiment {
  const x = presetExperiment(id);
  x.waves = x.waves.filter((w) => !(w.kind === 'wind' && w.followWeather));
  return x;
}

describe('wind and sea agree', () => {
  it('the weather sea is a follower over 200 km', () => {
    expect(WEATHER_SEA_FETCH_KM).toBe(200);
    const sea = weatherFollowingSea();
    expect(sea).toMatchObject({
      kind: 'wind',
      name: 'Weather sea',
      followWeather: true,
      fetchKm: 200,
      enabled: true,
    });
  });

  it('expects the sea the mean wind raises over 200 km', () => {
    expect(expectedWindSeaHs(env({ windSpeed: 0 }))).toBeLessThan(0.05);
    expect(expectedWindSeaHs(env({ windSpeed: 12 }))).toBeGreaterThan(2);
  });

  it('flags swell alone under a strong wind', () => {
    for (const id of ['agulhas-current', 'at-anchor']) {
      const x = withoutWeatherSea(id);
      const m = seaMismatch(x.waves, x.environment);
      expect(m?.kind, id).toBe('sea-too-low');
    }
  });

  it('leaves seas that match their wind alone', () => {
    for (const id of ['moderate-sea', 'hurricane', 'north-sea-storm']) {
      const x = presetExperiment(id);
      expect(seaMismatch(x.waves, x.environment), id).toBeNull();
    }
  });

  it('trusts a sea that follows the weather, whatever its fetch', () => {
    const e = env({ windSpeed: 14, depth: 28 });
    const sheltered = { ...weatherFollowingSea(), fetchKm: 20 };
    expect(seaMismatch([sheltered], e)).toBeNull();
    expect(seaMismatch([{ ...sheltered, enabled: false }], e)?.kind).toBe('sea-too-low');
  });

  it('flags a wind sea driven hard under a near calm', () => {
    expect(seaMismatch([ownWind(12)], env({ windSpeed: 2 }))).toEqual({
      kind: 'wind-too-low',
      systemId: 'own',
    });
    expect(seaMismatch([ownWind(7)], env({ windSpeed: 2 }))).toBeNull();
  });

  it('counts unmarked spectrum seas as wind sea, and swells not', () => {
    const e = env({ windSpeed: 14 });
    const expected = expectedWindSeaHs(e);
    const swell = jonswap(expected, 12, { swell: true });
    const windSea = jonswap(expected, 8, { swell: false });
    expect(seaMismatch([swell], e)?.kind).toBe('sea-too-low');
    expect(seaMismatch([windSea], e)).toBeNull();
  });
});

describe('applying a weather preset', () => {
  const gale = WEATHER_PRESETS.find((p) => p.id === 'gale')!;

  it('brings a weather sea once, and never retunes a system', () => {
    const x = withoutWeatherSea('agulhas-current');
    const before = structuredClone(x.waves);
    applyWeatherPreset(x, gale);
    expect(x.environment.windSpeed).toBe(gale.wind.windSpeed);
    expect(x.waves.slice(0, before.length)).toEqual(before);
    const followers = x.waves.filter((w) => w.kind === 'wind' && w.followWeather);
    expect(followers).toHaveLength(1);
    expect(x.waves).toHaveLength(before.length + 1);

    applyWeatherPreset(x, gale);
    expect(x.waves).toHaveLength(before.length + 1);
  });

  it('adds no second wind sea on top of a hand-built one', () => {
    const x = presetExperiment('moderate-sea');
    expect(x.waves.some((w) => w.kind === 'spectrum' && w.enabled && !w.swell)).toBe(true);
    const before = structuredClone(x.waves);
    applyWeatherPreset(x, gale);
    expect(x.waves).toEqual(before);
    // The sea notice then offers the weather sea, if the hand-built one is too low for the wind.
    expect(seaMismatch(x.waves, x.environment)?.kind).toBe('sea-too-low');
  });

  it('adds nothing when a system already follows the weather', () => {
    const x = presetExperiment('moderate-sea');
    x.waves.push(weatherFollowingSea());
    const n = x.waves.length;
    applyWeatherPreset(x, gale);
    expect(x.waves).toHaveLength(n);
  });
});

describe('a full experiment', () => {
  const full = () => {
    const x = presetExperiment('moderate-sea');
    x.waves = Array.from({ length: MAX_WAVE_SYSTEMS }, (_, i) =>
      jonswap(1, 14, { id: `s${i}`, swell: true }),
    );
    return x;
  };
  it('takes a weather preset’s wind and weather without a ninth wave system', () => {
    const x = full();
    const gale = WEATHER_PRESETS.find((p) => p.wind.windSpeed > 15)!;
    applyWeatherPreset(x, gale);
    expect(x.environment.windSpeed).toBe(gale.wind.windSpeed);
    expect(x.waves).toHaveLength(MAX_WAVE_SYSTEMS);
    expect(ExperimentSchema.safeParse(x).success).toBe(true);
  });
});
