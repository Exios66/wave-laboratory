import { describe, expect, it } from 'vitest';
import { ExperimentSchema, SCHEMA_VERSION, type Experiment } from '../schema/experiment';
import { Simulation } from '../sim/Simulation';
import { createSimVessel } from '../sim/vessels';
import { env, jonswap } from '../test/fixtures';
import { keelClearance } from './grounding';

describe('keel clearance', () => {
  it('is the least of keel height above the seabed over the bottom points', () => {
    expect(keelClearance([-7], [6])).toBe(-1);
    expect(keelClearance([-7, -6.5, -7.2], [10, 7, 20])).toBeCloseTo(0.5, 12);
  });
});

/** A 7 m-draft cargo ship (or another type) at (x, y) on a coast, in a calm or a gale. */
function sim(
  kind: 'none' | 'homeReef',
  x: number,
  y: number,
  gale = false,
  type = 'cargo-ship',
): Simulation {
  const exp: Experiment = ExperimentSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    name: 'Grounding',
    environment: env({ windSpeed: gale ? 20 : 0, coast: { kind, version: 1 } }),
    waves: gale ? [jonswap(5.5, 9.7, { directionDeg: 45 })] : [],
    vessels: [
      {
        id: 'ship',
        name: 'ship',
        type,
        scale: 1,
        x,
        y,
        headingDeg: 0,
        speedKn: 0,
        autopilot: true,
        kgFactor: 0.6,
        loadFactor: 1,
      },
    ],
    probes: [],
  });
  return new Simulation(exp, { createVessel: createSimVessel });
}

const steps = (s: Simulation, seconds: number) => Math.round(seconds / s.experiment.timestep);
const ship = (s: Simulation) => s.frame().vessels[0]!;

describe('a ship on the coast', () => {
  it('runs aground on the home reef’s rim and stays there', () => {
    const s = sim('homeReef', 250, 0);
    s.step(steps(s, 1));
    const first = ship(s);
    expect(first.grounded).toBe(true);
    s.step(steps(s, 10));
    const later = ship(s);
    expect(later.grounded).toBe(true);
    const a = first.position;
    const b = later.position;
    expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)).toBeLessThan(0.01);
  });

  it('floats in the lagoon through a gale', () => {
    const s = sim('homeReef', 0, 0, true);
    for (let k = 0; k < 60; k++) {
      s.step(steps(s, 1));
      expect(ship(s).grounded).toBe(false);
    }
  }, 120_000);

  it('never grounds on the open sea', () => {
    const s = sim('none', 250, 0);
    s.step(steps(s, 5));
    expect(ship(s).grounded).toBe(false);
  });
});

describe('a submarine on the coast', () => {
  it('keeps off the lagoon floor when ordered below it, and can rise again', () => {
    const s = sim('homeReef', 0, 0, false, 'submarine');
    const v = s.vessels[0]!;
    const kg = v.definition.kg;
    const keel = () => -ship(s).position.z + kg;
    const floor = s.field.seabedDepth(0, 0);
    s.command('ship', { depthM: 100 });
    let deepest = 0;
    for (let k = 0; k < 300; k++) {
      s.step(steps(s, 5));
      deepest = Math.max(deepest, keel());
    }
    expect(deepest).toBeGreaterThan(floor - 15);
    expect(deepest).toBeLessThan(floor);
    s.command('ship', { depthM: 20 });
    s.step(steps(s, 900));
    expect(ship(s).grounded).toBe(false);
    expect(Math.abs(keel() - 20)).toBeLessThan(2);
  }, 300_000);
});
