import { describe, expect, it } from 'vitest';
import { PRESETS, presetExperiment } from '../schema/presets';
import { fitResponse, raoExperiment, raoPeriods, raoPoint } from './raoSweep';

const tank = PRESETS.find((p) => p.id === 'wave-tank-wigley')!.experiment;
const id = tank.vessels[0]!.id;

describe('response sweep', () => {
  it('spans waves from a third to five times the ship’s length, shortest first', () => {
    const T = raoPeriods(100, { depth: 4000, gravity: 9.80665 });
    const lambda = T.map((t) => (9.80665 * t * t) / (2 * Math.PI));
    expect(lambda[0]! / 100).toBeCloseTo(1 / 3, 1);
    expect(lambda.at(-1)! / 100).toBeCloseTo(5, 0);
    for (let i = 1; i < T.length; i++) expect(T[i]!).toBeGreaterThan(T[i - 1]!);
  });

  it('puts one ship alone in one small regular wave, with nothing else acting', () => {
    const e = raoExperiment(
      {
        ...tank,
        vessels: [...tank.vessels, { ...tank.vessels[0]!, id: 'other' }],
        events: presetExperiment('storm-builds').events,
        basin: presetExperiment('dam-break').basin,
      },
      id,
      90,
      8,
    );
    expect(e.vessels.map((v) => v.id)).toEqual([id]);
    expect(e.waves).toHaveLength(1);
    expect(e.events).toEqual([]);
    expect(e.basin).toBeUndefined();
    expect(e.waves[0]).toMatchObject({ kind: 'regular', theory: 'airy', period: 8 });
    expect(e.environment).toMatchObject({ windSpeed: 0, currentSpeed: 0, coast: { kind: 'none' } });
    // Beam seas: the waves come from 90° off the bow.
    const from = e.waves[0]!.directionDeg;
    expect((((from - e.vessels[0]!.headingDeg) % 360) + 360) % 360).toBe(90);
  });

  it('fits the response at the wave’s own phase, whatever the offset', () => {
    const theta = Array.from({ length: 200 }, (_, i) => i * 0.11);
    const y = theta.map((t) => 3 + 1.2 * Math.cos(t) - 0.5 * Math.sin(t));
    expect(fitResponse(theta, y)).toBeCloseTo(1.3, 9);
  });

  it('has a ship follow long waves and ignore short ones (head seas)', () => {
    const T = raoPeriods(60, tank.environment);
    const long = raoPoint(tank, id, 0, T.at(-1)!);
    expect(long.heave).toBeGreaterThan(0.85);
    expect(long.heave).toBeLessThan(1.15);
    expect(long.pitch).toBeGreaterThan(0.8);
    expect(long.pitch).toBeLessThan(1.25);
    const short = raoPoint(tank, id, 0, T[0]!);
    expect(short.heave).toBeLessThan(0.15);
    expect(short.pitch).toBeLessThan(0.15);
    // Head seas on a symmetric hull: no roll.
    expect(long.roll).toBeLessThan(0.05);
  }, 60_000);

  it('has a ship lean with the surface of a long beam wave', () => {
    // The water under her accelerates sideways exactly as she does, so nothing but the tilt of
    // the surface is left to heel her.
    const beam = {
      ...tank,
      vessels: [{ ...tank.vessels[0]!, type: 'lifeboat' as const, speedKn: 4 }],
    };
    const { roll } = raoPoint(beam, id, 90, 11);
    expect(roll).toBeGreaterThan(0.9);
    expect(roll).toBeLessThan(1.15);
  }, 60_000);
});

describe('what a sweep cannot measure', () => {
  it('leaves out a period whose waves the ship keeps pace with', () => {
    const theta = Array.from({ length: 200 }, (_, i) => 1 + 0.001 * i);
    expect(
      fitResponse(
        theta,
        theta.map((t) => Math.cos(t)),
      ),
    ).toBeNaN();
  });

  it('measures a ship with no engine at rest, since there is no wind to drive her', () => {
    const exp = structuredClone(tank);
    exp.vessels = [{ ...exp.vessels[0]!, type: 'pirate-ship', speedKn: 8 }];
    expect(raoExperiment(exp, id, 0, 8).vessels[0]!.speedKn).toBe(0);
    exp.vessels[0]!.type = 'cargo-ship';
    expect(raoExperiment(exp, id, 0, 8).vessels[0]!.speedKn).toBe(8);
  });
});
