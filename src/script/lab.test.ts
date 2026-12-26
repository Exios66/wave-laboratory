import { describe, expect, it } from 'vitest';
import { presetExperiment } from '../schema/presets';
import { EXAMPLES } from './examples';
import { helpers, install, Lab, show, type ScriptEvent } from './lab';

const { jonswap, range, regular } = helpers;

function fresh(): { lab: Lab; events: ScriptEvent[] } {
  const events: ScriptEvent[] = [];
  return { lab: new Lab(presetExperiment('wave-tank-wigley'), (e) => events.push(e)), events };
}

describe('scripting API', () => {
  it('measures the sea it was asked to make', () => {
    const { lab } = fresh();
    lab.clear();
    lab.ocean.add(regular({ height: 2, period: 8 }));
    const g = lab.gauges.add();
    lab.run({ seconds: 80 });
    const s = g.stats;
    expect(s.values).toHaveLength(801);
    expect(s.tz).toBeCloseTo(8, 1);
    expect(s.hmax).toBeCloseTo(2, 1);
    expect(g.spectrum().tp).toBeGreaterThan(7);
    expect(lab.time).toBeCloseTo(80, 6);
  });

  it('goes on from run to run, and leaves the settling time out of the statistics', () => {
    const { lab, events } = fresh();
    lab.clear();
    lab.ocean.add(regular({ height: 2, period: 8 }));
    const g = lab.gauges.add();
    lab.run({ seconds: 4, settle: 1 });
    expect(g.stats.values).toHaveLength(31);
    lab.run(2);
    expect(g.stats.values).toHaveLength(20);
    expect(lab.time).toBeCloseTo(6, 6);
    lab.run({ seconds: 60, until: () => lab.time > 7.9 });
    expect(lab.time).toBeCloseTo(8, 6);
    expect(events.at(-1)).toMatchObject({ type: 'progress', of: 60 });
  });

  it('gives the same numbers every time, and other ones for another heading', () => {
    const roll = (heading: number) => {
      const { lab } = fresh();
      lab.clear();
      lab.ocean.add(jonswap({ hs: 2, tp: 7, dir: 0 }));
      const ship = lab.ships.spawn('lifeboat', { heading });
      lab.run({ seconds: 0.5 });
      return ship.stats.roll.rms;
    };
    const beam = roll(90);
    expect(roll(90)).toBe(beam);
    expect(roll(0)).not.toBe(beam);
  });

  it('sets a ship up before a run and gives her orders during one', () => {
    const { lab } = fresh();
    lab.clear();
    const ship = lab.ships.spawn('lifeboat', { heading: 10, speed: 5, name: 'Boat' });
    ship.setHeading(-90).setSpeed(4);
    expect(ship.config).toMatchObject({ headingDeg: 270, speedKn: 4, name: 'Boat', scale: 1 });
    lab.run(2);
    ship.setHeading(200);
    expect(ship.config.headingDeg).toBe(270);
    lab.run(20);
    expect(ship.now.headingDeg).toBeLessThan(265);
    lab.reset();
    expect(ship.now.headingDeg).toBeCloseTo(270);
    expect(lab.ships.get('Boat').id).toBe(ship.id);
  });

  it('starts from the scene as last set, whatever was read before the run', () => {
    const start = (read: (lab: Lab, id: string) => unknown = () => 0) => {
      const { lab } = fresh();
      lab.clear();
      lab.ocean.add(regular({ height: 1, period: 6 }));
      const ship = lab.ships.spawn('trawler');
      read(lab, ship.id);
      ship.setHeading(90).setSpeed(6);
      expect(ship.config).toMatchObject({ headingDeg: 90, speedKn: 6 });
      expect(ship.now.headingDeg).toBeCloseTo(90);
      const g = lab.gauges.add({ x: 5 });
      expect(g.eta).toBeTypeOf('number');
      expect(lab.running).toBe(false);
      lab.run(3);
      expect(lab.running).toBe(true);
      return [ship.now.headingDeg, ship.now.rollDeg, g.stats.rms];
    };
    const plain = start();
    expect(start((lab) => lab.diagnostics.hs)).toEqual(plain);
    expect(start((lab, id) => lab.ships.get(id).now)).toEqual(plain);
    expect(start((lab) => lab.surface(0, 0))).toEqual(plain);
  });

  it('keeps an order given before the run when the scene changes after it', () => {
    const turned = (later: boolean) => {
      const { lab } = fresh();
      lab.clear();
      const ship = lab.ships.spawn('lifeboat', { heading: 0, speed: 5 });
      if (!later) lab.gauges.add();
      ship.command({ headingDeg: 90, autopilot: true });
      if (later) lab.gauges.add();
      lab.run(10);
      return ship.now.headingDeg;
    };
    expect(turned(true)).toBeGreaterThan(3);
    expect(turned(true)).toBe(turned(false));
  });

  it('says what is wrong instead of running something else', () => {
    const { lab } = fresh();
    expect(() => lab.load('nope')).toThrow(/There are: moderate-sea/);
    expect(() => lab.run(-1)).toThrow(/between 0 and/);
    expect(() => lab.run({ seconds: 5, settle: 9 })).toThrow(/settling/);
    lab.scene.environment.depth = -4;
    expect(() => lab.run(1)).toThrow(/environment\.depth/);
    lab.scene = lab.copy(lab.opened);
    lab.run(0.5);
    expect(() => lab.ocean.add(regular({ height: 1, period: 5 }))).toThrow(/lab\.reset/);
    lab.scene.environment.depth = 50;
    expect(() => lab.run(1)).toThrow(/changed during a run/);
  });

  it('counts ranges with both ends and shows values briefly', () => {
    expect(range(0, 180, 45)).toEqual([0, 45, 90, 135, 180]);
    expect(range(3, 1, -1)).toEqual([3, 2, 1]);
    expect(range(0, 0.3, 0.1)).toHaveLength(4);
    expect(() => range(0, 5, 0)).toThrow();
    expect(show(1 / 3)).toBe('0.333333');
    expect(show({ a: 1 / 3, b: 'x' })).toBe('{"a":0.333333,"b":"x"}');
  });

  it.each(EXAMPLES)('runs the example "$title" to the end, with a short clock', ({ code }) => {
    const events: ScriptEvent[] = [];
    const scope: Record<string, unknown> = {};
    const lab = install(scope, presetExperiment('wave-tank-wigley'), (e) => events.push(e));
    // The examples' own runs take minutes: the API is the same with a hundredth of the time.
    const run = lab.run.bind(lab);
    lab.run = (o) => {
      const { seconds, settle = 0 } = typeof o === 'number' ? { seconds: o } : o;
      return run({ seconds: Math.max(0.2, seconds / 200), settle: settle / 200 });
    };
    new Function(...Object.keys(scope), code)(...Object.values(scope));
    expect(events.filter((e) => e.type === 'row').length).toBeGreaterThan(2);
  });
});
