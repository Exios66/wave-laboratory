import { describe, expect, it } from 'vitest';
import { SPOUT_SLOT_S, easeSpoutGate, spoutAt, spoutGate, spoutPhase } from './waterspout';

describe('waterspout gate', () => {
  it('needs a squall, heavy rain and a heavy overcast', () => {
    expect(spoutGate(0.2, 10, 0.8)).toBe(0);
    expect(spoutGate(0.8, 4, 0.8)).toBe(0);
    expect(spoutGate(0.8, 10, 0.6)).toBe(0);
    expect(spoutGate(0.8, 10, 0.8)).toBe(1);
  });

  it('opens over about 5 s and closes over about 90 s', () => {
    expect(easeSpoutGate(0, 1, 1)).toBeCloseTo(0.2, 6);
    expect(easeSpoutGate(1, 0, 1)).toBeCloseTo(1 - 1 / 90, 6);
    expect(easeSpoutGate(0.95, 1, 1)).toBe(1);
  });

  it('stays a number through a first frame with no time step', () => {
    // The renderer's first frame has no previous frame, so its time step is NaN (or infinite
    // after a long pause). A NaN gate would never close again and paint NaN into the frame.
    for (const dt of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
      expect(easeSpoutGate(0, 0, dt)).toBe(0);
      expect(easeSpoutGate(0.4, 1, dt)).toBe(0.4);
    }
    expect(easeSpoutGate(Number.NaN, 0, 1)).toBe(0);
    // A target that is not a number closes the gate as a calm would.
    expect(easeSpoutGate(0.5, Number.NaN, 1)).toBeCloseTo(0.5 - 1 / 90, 6);
  });
});

describe('waterspout schedule', () => {
  const seed = 0x5b07;
  const hours = 100;
  const step = 5;
  const starts = new Map<number, { life: number; distanceM: number }>();
  for (let t = 0; t < hours * 3600; t += step) {
    const s = spoutAt(seed, t);
    if (s) starts.set(s.start, { life: s.life, distanceM: s.distanceM });
  }

  it('lives 2–5 minutes, one at a time, at most one a slot', () => {
    expect(starts.size).toBeGreaterThan(50);
    const sorted = [...starts.entries()].sort((a, b) => a[0] - b[0]);
    const slots = new Set<number>();
    let prevEnd = -Infinity;
    for (const [start, { life }] of sorted) {
      expect(life).toBeGreaterThanOrEqual(120);
      expect(life).toBeLessThanOrEqual(300);
      expect(start).toBeGreaterThanOrEqual(prevEnd);
      prevEnd = start + life;
      const slot = Math.floor(start / SPOUT_SLOT_S);
      expect(slots.has(slot)).toBe(false);
      slots.add(slot);
      // It dissolves inside the slot it formed in.
      expect(Math.floor((start + life) / SPOUT_SLOT_S)).toBe(slot);
    }
    expect(starts.size).toBeLessThanOrEqual((hours * 3600) / SPOUT_SLOT_S);
  });

  it('forms 1.5–4 km away', () => {
    for (const { distanceM } of starts.values()) {
      expect(distanceM).toBeGreaterThanOrEqual(1500);
      expect(distanceM).toBeLessThanOrEqual(4000);
    }
  });

  it('is the same for a seed and time, and differs between seeds', () => {
    const t = [...starts.keys()][3]! + 30;
    expect(spoutAt(seed, t)).toEqual(spoutAt(seed, t));
    let differs = false;
    for (let k = 0; k < 20 && !differs; k++) {
      const tk = k * SPOUT_SLOT_S + 300;
      differs = JSON.stringify(spoutAt(seed, tk)) !== JSON.stringify(spoutAt(seed + 1, tk));
    }
    expect(differs).toBe(true);
  });

  it('forms and dissolves rather than popping', () => {
    const [start, { life }] = [...starts.entries()][0]!;
    const s = spoutAt(seed, start + 1)!;
    expect(spoutPhase(s, start)).toBe(0);
    expect(spoutPhase(s, start + life)).toBe(0);
    expect(spoutPhase(s, start + life / 2)).toBe(1);
    for (let t = start; t < start + life; t += 1) {
      expect(Math.abs(spoutPhase(s, t + 1) - spoutPhase(s, t))).toBeLessThan(0.05);
    }
  });
});
