import { describe, expect, it } from 'vitest';
import { METEOR_SLOT_S, meteorAt, meteorsAllowed, type Meteor } from './meteors';

/** Every meteor starting in [t0, t0 + span) of wall time at a fixed clock hour. */
function meteors(seed: number, hours: number, t0: number, span: number): Meteor[] {
  const out: Meteor[] = [];
  let last = -1;
  for (let t = t0; t < t0 + span; t += 0.25) {
    const m = meteorAt(seed, t, hours);
    if (m && m.start !== last) {
      out.push(m);
      last = m.start;
    }
  }
  return out;
}

const deg = (a: readonly number[], b: readonly number[]) =>
  (Math.acos(Math.min(1, a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!)) * 180) / Math.PI;
const elevation = (v: readonly number[]) => (Math.asin(v[1]!) * 180) / Math.PI;

describe('meteor schedule', () => {
  it('streaks every 20–60 s on average and more before dawn', () => {
    const late = meteors(1, 22, 0, 6 * 3600);
    const gap = (6 * 3600) / late.length;
    expect(gap).toBeGreaterThan(20);
    expect(gap).toBeLessThan(60);
    const dawn = meteors(1, 4, 0, 6 * 3600).length;
    const evening = meteors(1, 21, 0, 6 * 3600).length;
    expect(dawn).toBeGreaterThan(1.3 * evening);
  });

  it('makes about one in twelve a fireball', () => {
    const all = meteors(7, 23, 0, 40 * 3600);
    expect(all.length).toBeGreaterThan(2000);
    const share = all.filter((m) => m.fireball).length / all.length;
    expect(share).toBeGreaterThan(1 / 20);
    expect(share).toBeLessThan(1 / 7);
  });

  it('is the same for a seed and time, and differs between seeds', () => {
    for (const t of [12.5, 400, 9999.75]) {
      expect(meteorAt(3, t, 23)).toEqual(meteorAt(3, t, 23));
    }
    const a = meteors(3, 23, 0, 3600).map((m) => m.start);
    const b = meteors(4, 23, 0, 3600).map((m) => m.start);
    expect(a).not.toEqual(b);
  });

  it('runs each path high in the sky over 8°–40°, one meteor at a time', () => {
    const all = meteors(11, 2, 0, 10 * 3600);
    for (const m of all) {
      expect(elevation(m.from)).toBeGreaterThan(20);
      expect(elevation(m.to)).toBeGreaterThan(5);
      const span = deg(m.from, m.to);
      expect(span).toBeGreaterThanOrEqual(8);
      expect(span).toBeLessThanOrEqual(40);
      // Each meteor (and a fireball's train) ends inside its own slot.
      const slot = Math.floor(m.start / METEOR_SLOT_S);
      expect(m.start + m.duration + m.train).toBeLessThan((slot + 1) * METEOR_SLOT_S);
    }
  });
});

describe('meteor visibility', () => {
  it('needs a dark, clear sky with the stars in view', () => {
    expect(meteorsAllowed(-3, 0, 20)).toBe(0);
    expect(meteorsAllowed(-12, 0.6, 20)).toBe(0);
    expect(meteorsAllowed(-12, 0.2, 5)).toBe(0);
    expect(meteorsAllowed(-12, 0.2, 20)).toBe(1);
  });
});
