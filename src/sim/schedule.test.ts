import { describe, expect, it } from 'vitest';
import { buildCascadeSpectrum, cascadeSpecs } from '../ocean/cascades';
import { OceanField } from '../ocean/oceanField';
import { SeaMix } from '../ocean/seaMix';
import { resolveSea } from '../ocean/systems';
import {
  ExperimentSchema,
  parseExperiment,
  WeatherSchema,
  type EventAction,
  type ScheduledEvent,
} from '../schema/experiment';
import { env, jonswap, regular } from '../test/fixtures';
import { WeatherField } from '../weather/weather';
import { Ramp, Schedule, scheduledWaves } from './schedule';
import { Simulation, type SimVessel } from './Simulation';

const event = (id: string, time: number, action: EventAction): ScheduledEvent => ({
  id,
  name: id,
  enabled: true,
  time,
  action,
});

const experiment = (events: ScheduledEvent[], waves = [jonswap(2, 7)]) =>
  ExperimentSchema.parse({
    schemaVersion: 1,
    name: 'Schedule',
    environment: env({ windSpeed: 8, windDirectionDeg: 350 }),
    waves,
    vessels: [{ id: 'ship', name: 'Ship', type: 'trawler', x: 0, y: 0, headingDeg: 0, speedKn: 5 }],
    probes: [],
    events,
  });

/** A vessel that only writes down the orders it gets. */
function recorder() {
  const orders: { t: number; cmd: object }[] = [];
  let now = 0;
  const vessel = {
    id: 'ship',
    definition: { draft: 3 },
    step: (dt: number, t: number) => void (now = t + dt),
    command: (cmd: object) => void orders.push({ t: now, cmd }),
    telemetry: () => ({ id: 'ship' }),
  } as unknown as SimVessel;
  return { orders, createVessel: () => vessel };
}

describe('Ramp', () => {
  it('starts each ramp from the value that holds when it begins', () => {
    const r = new Ramp(10);
    r.add(10, 20, 30);
    r.add(20, 10, 0); // half way up, at 20
    expect(r.at(0)).toBe(10);
    expect(r.at(15)).toBe(15);
    expect(r.at(20)).toBe(20);
    expect(r.at(25)).toBe(10);
    expect(r.at(100)).toBe(0);
  });

  it('turns a bearing the short way round, through north', () => {
    const r = new Ramp(350, true);
    r.add(0, 10, 20);
    expect(r.at(5)).toBeCloseTo(5);
    expect(r.at(10)).toBeCloseTo(20);
    r.add(20, 10, 340);
    expect(r.at(25)).toBeCloseTo(0);
  });
});

describe('Schedule', () => {
  it('orders events by time and leaves the disabled ones out', () => {
    const a = event('a', 20, { kind: 'wind', windSpeed: 5, duration: 0 });
    const b = event('b', 10, { kind: 'wind', windSpeed: 15, duration: 0 });
    const s = new Schedule(experiment([a, b, { ...b, id: 'c', enabled: false }]));
    expect(s.events.map((e) => e.id)).toEqual(['b', 'a']);
    expect(s.windAt(15).windSpeed).toBe(15);
    expect(s.windAt(25)).toEqual({ windSpeed: 5, windDirectionDeg: 350 });
  });

  it('only scales waves whose shape does not depend on their height', () => {
    const waves = [jonswap(2, 7), { ...regular(1, 8), id: 'steep', theory: 'stokes5' as const }];
    const grow = (id: string) => event(id, 0, { kind: 'waves', waveId: id, gain: 2, duration: 0 });
    const s = new Schedule(experiment([grow(waves[0]!.id), grow('steep'), grow('gone')], waves));
    expect(s.gains?.ids).toEqual([waves[0]!.id]);
  });

  it('gives a file without a schedule no events, and refuses an id used twice', () => {
    const { events: _, ...old } = experiment([]);
    const parsed = parseExperiment(old);
    expect(parsed.ok && parsed.experiment.events).toEqual([]);
    const e = event('ship', 0, { kind: 'wind', windSpeed: 5, duration: 0 });
    expect(parseExperiment({ ...old, events: [e] }).ok).toBe(false);
  });
});

describe('SeaMix', () => {
  const wave = { ...jonswap(2, 7), id: 'grows' };
  const steady = { ...jonswap(2, 7), id: 'steady', seed: 99 };
  const sea = resolveSea([wave, steady], env());
  const specs = cascadeSpecs().filter((s) => s.physics);
  const gains = {
    ids: ['grows'],
    has: (id: string) => id === 'grows',
    at: (_: string, t: number) => t / 10,
    peak: () => 2,
  };

  it('is the plain sum of the systems at height 1 and scales one of them alone', () => {
    const mix = new SeaMix(specs, 32, sea.spectral, sea.dispersion, gains);
    mix.setTime(10);
    const all = specs.map((s) => buildCascadeSpectrum(s, 32, sea.spectral, sea.dispersion));
    const rest = specs.map((s) => buildCascadeSpectrum(s, 32, [sea.spectral[1]!], sea.dispersion));
    const worst = (a: ArrayLike<number>, b: ArrayLike<number>) =>
      Math.max(...Array.from(a, (v, i) => Math.abs(v - b[i]!)));
    mix.cascades.forEach((c, i) => expect(worst(c.h0, all[i]!.h0)).toBeLessThan(1e-12));
    expect(mix.setTime(0)).toBe(true);
    mix.cascades.forEach((c, i) => expect(worst(c.h0, rest[i]!.h0)).toBeLessThan(1e-12));
    expect(mix.setTime(0)).toBe(false);
  });
});

describe('a scheduled sea', () => {
  const waves = [jonswap(2, 7), { ...regular(1, 8), id: 'reg' }];
  const both = (gain: number, time = 0, duration = 0) =>
    waves.map((w) =>
      event(`e-${w.id}-${time}`, time, { kind: 'waves', waveId: w.id, gain, duration }),
    );
  const field = (events: ScheduledEvent[]) => {
    const exp = experiment(events, waves);
    return new OceanField(exp.waves, exp.environment, {
      gains: new Schedule(exp).gains,
      physicsGrid: 32,
    });
  };

  it('halves the waves without moving them', () => {
    // Without the choppy displacement and Stokes harmonic the surface is linear in the heights.
    const flat = waves.map((w) => (w.kind === 'regular' ? { ...w, theory: 'airy' as const } : w));
    const e = env({ choppiness: 0 });
    const exp = { ...experiment(both(0.5), flat), environment: e };
    const full = new OceanField(flat, e, { physicsGrid: 32 });
    const half = new OceanField(flat, e, { gains: new Schedule(exp).gains, physicsGrid: 32 });
    for (const t of [0, 7.3]) {
      full.prepare(t);
      half.prepare(t);
      for (const x of [0, 31, 250]) {
        expect(half.surface(x, 5, t).eta).toBeCloseTo(0.5 * full.surface(x, 5, t).eta, 6);
      }
    }
  });

  it('dies down to a flat sea and comes back', () => {
    const f = field([...both(0, 10, 5), ...both(1, 20, 5)]);
    const rough = (t: number) => {
      f.prepare(t);
      return Math.max(...[0, 40, 90, 200].map((x) => Math.abs(f.surface(x, 0, t).eta)));
    };
    expect(rough(5)).toBeGreaterThan(0.1);
    expect(rough(17)).toBeLessThan(1e-9);
    expect(rough(30)).toBeGreaterThan(0.1);
  });
});

describe('scheduled wind', () => {
  it('changes the strength and bearing of the wind, not the pattern of its gusts', () => {
    const e = env({ windSpeed: 10, windDirectionDeg: 270 });
    const w = WeatherSchema.parse({ gustiness: 0.15 });
    const f = new WeatherField(w, e);
    const s = () => f.windAt(30, 40, 12, { u: 0, v: 0, speed: 0, squall: 0 });
    const before = { ...s() };
    f.setMeanWind(20, 270);
    expect(s().speed).toBeCloseTo(2 * before.speed, 9);
    f.setMeanWind(10, 0); // from the west to from the north: a quarter turn clockwise
    expect(s().u).toBeCloseTo(before.v, 9);
    expect(s().v).toBeCloseTo(-before.u, 9);
  });
});

describe('Simulation with a schedule', () => {
  it('gives each order once, at its time, and tells of every event in order', () => {
    const { orders, createVessel } = recorder();
    const sim = new Simulation(
      experiment([
        event('turn', 0.5, { kind: 'order', vesselId: 'ship', headingDeg: 90 }),
        event('anchor', 0.2, { kind: 'order', vesselId: 'ship', anchor: 'drop' }),
        event('blow', 0.3, { kind: 'wind', windSpeed: 18, duration: 1 }),
      ]),
      { createVessel },
    );
    expect(sim.frame().events).toBeUndefined();
    sim.step(120);
    expect(orders.map((o) => o.cmd)).toEqual([
      { anchor: 'drop' },
      { headingDeg: 90, autopilot: true },
    ]);
    expect(orders[0]!.t).toBeCloseTo(0.2, 6);
    expect(orders[1]!.t).toBeCloseTo(0.5, 6);
    const frame = sim.frame();
    expect(frame.events?.map((e) => e.id)).toEqual(['anchor', 'blow', 'turn']);
    expect(frame.conditions?.windSpeed).toBeCloseTo(15, 6);
    expect(sim.frame().events).toBeUndefined();
  });

  it('sends the view a new sea only while its heights change', () => {
    const waves = [jonswap(2, 7)];
    const sim = new Simulation(
      experiment(
        [event('grow', 0.5, { kind: 'waves', waveId: waves[0]!.id, gain: 2, duration: 0.5 })],
        waves,
      ),
      { createVessel: recorder().createVessel },
    );
    const start = sim.gpuData('low').hs;
    expect(sim.seaUpdate('low')).toBeUndefined();
    sim.step(180);
    const grown = sim.seaUpdate('low');
    expect(grown?.ramp).toBe(true);
    expect(grown!.hs).toBeCloseTo(2 * start, 6);
    sim.step(12);
    expect(sim.seaUpdate('low')).toBeUndefined();
  });

  it('raises a rogue crest at its place and time', () => {
    const exp = experiment(
      [
        event('rogue', 40, {
          kind: 'rogue',
          crestHeight: 6,
          tp: 9,
          directionDeg: 270,
          x: 50,
          y: -20,
        }),
      ],
      [],
    );
    expect(scheduledWaves(exp)).toHaveLength(1);
    const f = new OceanField(scheduledWaves(exp), exp.environment);
    f.prepare(40);
    expect(f.surface(50, -20, 40).eta).toBeGreaterThan(5.5);
    f.prepare(0);
    expect(Math.abs(f.surface(50, -20, 0).eta)).toBeLessThan(2);
  });

  it('starts scheduled weather from an edit made during the run', () => {
    const rain = { kind: 'weather' as const, cloudCover: 1, visibilityKm: 5, lightning: true };
    const exp = experiment([event('rain', 1, { ...rain, rainMmH: 20, duration: 1 })], []);
    const sim = new Simulation(exp, { createVessel: recorder().createVessel });
    sim.setWeather({ ...exp.weather, rainMmH: 10 });
    expect(sim.frame().conditions?.rainMmH).toBe(10);
    sim.step(1.5 * 120);
    expect(sim.frame().conditions?.rainMmH).toBeCloseTo(15, 6);
    expect(sim.frame().conditions?.lightning).toBe(true);
  });
});
