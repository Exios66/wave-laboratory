import { describe, expect, it } from 'vitest';
import { ExperimentSchema, SCHEMA_VERSION, type Experiment } from '../schema/experiment';
import { Simulation } from '../sim/Simulation';
import { createSimVessel } from '../sim/vessels';
import { env, jonswap } from '../test/fixtures';
import { coastDepthAt } from '../world/coastSeabed';
import { keelClearance } from './grounding';
import type { Vessel } from './vessel';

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
  made?: (v: Vessel) => void,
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
  return new Simulation(exp, {
    createVessel: (...args) => {
      const v = createSimVessel(...args);
      made?.(v as Vessel);
      return v;
    },
  });
}

const steps = (s: Simulation, seconds: number) => Math.round(seconds / s.experiment.timestep);
const ship = (s: Simulation) => s.frame().vessels[0]!;

describe('a ship on the coast', () => {
  it('lies on the lagoon floor as a wreck, not aground, once she founders there', () => {
    let v: Vessel | undefined;
    const s = sim('homeReef', 0, 0, false, 'patrol-boat', (made) => (v = made));
    for (let i = 0; i < v!.flooding.compartments.length; i++)
      v!.flooding.fill(i, v!.flooding.compartments[i]!.capacity);
    s.step(steps(s, 240));
    const wreck = ship(s);
    expect(wreck.flooding.foundered).toBe(true);
    expect(wreck.grounded).toBe(false);
    // Down on the lagoon floor, not through it to the open sea's depth.
    const floor = coastDepthAt(0, 0, 'homeReef', s.experiment.environment.depth, 0);
    expect(wreck.position.z).toBeGreaterThan(-floor);
    expect(wreck.position.z).toBeLessThan(-2);
  }, 120_000);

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

describe('a grounded ship', () => {
  it('rests on the seabed instead of sinking into it', () => {
    let v: Vessel | undefined;
    const s = sim('homeReef', 250, 0, false, 'cargo-ship', (made) => (v = made));
    s.step(steps(s, 2));
    expect(ship(s).grounded).toBe(true);
    const p = ship(s).position;
    const keel = p.z - v!.definition.kg;
    expect(keel).toBeGreaterThan(-s.field.seabedDepth(p.x, p.y) - 0.5);
  });

  it('keeps flooding through a breach, and pumps out again', () => {
    const s = sim('homeReef', 250, 0);
    s.step(steps(s, 1));
    expect(ship(s).grounded).toBe(true);
    s.command('ship', { flood: { compartment: 1 } });
    s.step(steps(s, 60));
    const wet = ship(s).flooding.totalVolume;
    expect(wet).toBeGreaterThan(0);
    expect(ship(s).grounded).toBe(true);
    s.command('ship', { pump: true });
    s.step(steps(s, 60));
    expect(ship(s).flooding.totalVolume).toBeLessThan(wet);
  });
});

describe('a submarine meeting a reef from the deep', () => {
  it('climbs its flank instead of jumping up it', () => {
    // Far enough out to dive to 200 m on the way.
    const s = sim('homeReef', -5200, 0, false, 'submarine');
    s.command('ship', { depthM: 200, headingDeg: 90, speedKn: 8 });
    const out = () => Math.hypot(ship(s).position.x, ship(s).position.y);
    let z = ship(s).position.z;
    let deepest = 0;
    let climb = 0;
    while (out() > 800 && s.time < 1800) {
      s.stepOnce();
      const now = ship(s).position.z;
      deepest = Math.min(deepest, now);
      climb = Math.max(climb, (now - z) / s.clock.dt);
      z = now;
    }
    expect(out()).toBeLessThanOrEqual(800);
    expect(deepest).toBeLessThan(-180);
    // At 4 m/s up a flank that is nowhere steeper than about 1:1 at her depth.
    expect(climb).toBeLessThan(6);
  }, 300_000);
});

describe('a ship held aground', () => {
  it('reads no thrust once she is stopped, and the sea of the moment', () => {
    let v: Vessel | undefined;
    const s = sim('homeReef', 250, 0, true, 'cargo-ship', (made) => (v = made));
    s.command('ship', { speedKn: 12 });
    s.step(steps(s, 1));
    expect(ship(s).grounded).toBe(true);
    s.step(steps(s, 2));
    expect(ship(s).thrust).toBe(0);
    const wet = () => (v as unknown as { hull: { volume: number } }).hull.volume;
    const early = wet();
    s.step(steps(s, 3));
    // The sea goes on rising and falling round her.
    expect(wet()).not.toBe(early);
  });

  it('is not pushed over the reef by another ship', () => {
    let v: Vessel | undefined;
    const s = sim('homeReef', 250, 0, false, 'cargo-ship', (made) => (v = made));
    s.step(steps(s, 1));
    const { x, y } = ship(s).position;
    v!.applyCollision({ x: 1e7, y: 0 }, { x: 2, y: 1 });
    s.step(steps(s, 1));
    expect(ship(s).position.x).toBe(x);
    expect(ship(s).position.y).toBe(y);
  });
});
