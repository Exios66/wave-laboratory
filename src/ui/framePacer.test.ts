import { afterEach, describe, expect, it, vi } from 'vitest';
import { FramePacer, governorTarget, resolveFrameCap, watchBattery } from './framePacer';

/** Frames drawn in one simulated second of refreshes at `hz` under `cap`. */
function drawnPerSecond(hz: number, cap: number): number {
  const pacer = new FramePacer();
  let drawn = 0;
  // Warm up one second so the count is the steady state.
  for (let i = 0; i < hz * 2; i++) {
    const ok = pacer.ready((i * 1000) / hz, cap);
    if (i >= hz && ok) drawn++;
  }
  return drawn;
}

describe('resolveFrameCap', () => {
  it('caps auto to 30 fps only on battery', () => {
    expect(resolveFrameCap('auto', false)).toBe(0);
    expect(resolveFrameCap('auto', true)).toBe(30);
  });
  it('uses explicit limits whatever the power source', () => {
    expect(resolveFrameCap('unlimited', true)).toBe(0);
    expect(resolveFrameCap('60', true)).toBe(60);
    expect(resolveFrameCap('30', false)).toBe(30);
  });
});

describe('governorTarget', () => {
  it('sits just under the cap so a capped frame rate does not lower the resolution', () => {
    expect(governorTarget(55, 30)).toBe(29);
    expect(governorTarget(55, 60)).toBe(55);
    expect(governorTarget(55, 0)).toBe(55);
  });
});

describe('FramePacer', () => {
  it('draws every refresh without a limit', () => {
    expect(drawnPerSecond(60, 0)).toBe(60);
    expect(drawnPerSecond(144, 0)).toBe(144);
  });
  it('halves a 60 Hz display to 30 fps', () => {
    expect(drawnPerSecond(60, 30)).toBe(30);
  });
  it('holds the cap on fast displays instead of rounding down to a divisor', () => {
    expect(drawnPerSecond(144, 60)).toBeGreaterThanOrEqual(58);
    expect(drawnPerSecond(144, 60)).toBeLessThanOrEqual(61);
    expect(drawnPerSecond(120, 30)).toBe(30);
  });
  it('never exceeds the refresh rate of a slower display', () => {
    expect(drawnPerSecond(30, 60)).toBe(30);
  });
  it('tolerates refresh-timestamp jitter', () => {
    const pacer = new FramePacer();
    let drawn = 0;
    let t = 0;
    for (let i = 0; i < 600; i++) {
      t += 1000 / 60 + (i % 2 ? 0.4 : -0.4);
      if (pacer.ready(t, 30)) drawn++;
    }
    expect(drawn).toBeGreaterThanOrEqual(295);
    expect(drawn).toBeLessThanOrEqual(301);
  });
  it('draws at once after a long pause', () => {
    const pacer = new FramePacer();
    expect(pacer.ready(0, 30)).toBe(true);
    expect(pacer.ready(5000, 30)).toBe(true);
    expect(pacer.ready(5010, 30)).toBe(false);
  });
});

describe('watchBattery', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('does nothing where the Battery Status API is missing', () => {
    vi.stubGlobal('navigator', {});
    const seen: boolean[] = [];
    watchBattery((b) => seen.push(b))();
    expect(seen).toEqual([]);
  });

  it('reports the power source and follows the charger until stopped', async () => {
    const battery = Object.assign(new EventTarget(), { charging: true });
    vi.stubGlobal('navigator', { getBattery: () => Promise.resolve(battery) });
    const seen: boolean[] = [];
    const stop = watchBattery((b) => seen.push(b));
    await Promise.resolve();
    await Promise.resolve();
    battery.charging = false;
    battery.dispatchEvent(new Event('chargingchange'));
    stop();
    battery.charging = true;
    battery.dispatchEvent(new Event('chargingchange'));
    expect(seen).toEqual([false, true]);
  });
});
