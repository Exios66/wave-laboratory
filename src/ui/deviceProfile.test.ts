import { describe, expect, it } from 'vitest';
import {
  cinematicAvailable,
  DEFAULT_DISPLAY,
  effectiveQuality,
  renderScaleFloor,
  scalePinnedFor,
  parsePerformanceMode,
  resolvePostSettings,
  ResolutionGovernor,
  sanitizeDisplay,
  type DeviceProfile,
} from './deviceProfile';

const weak: DeviceProfile = {
  maxQuality: 'low',
  maxPixelRatio: 1,
  description: '',
  gpu: '',
  software: false,
  mobile: false,
};
const strong: DeviceProfile = {
  maxQuality: 'ultra',
  maxPixelRatio: 2,
  description: '',
  gpu: '',
  software: false,
  mobile: false,
};

describe('effectiveQuality', () => {
  it('caps the requested quality by the device in auto mode', () => {
    expect(effectiveQuality('high', 'auto', weak)).toBe('low');
    expect(effectiveQuality('high', 'auto', strong)).toBe('high');
  });
  it('uses an explicit level as chosen, whatever the device or request', () => {
    expect(effectiveQuality('high', 'ultra', weak)).toBe('ultra');
    expect(effectiveQuality('ultra', 'low', strong)).toBe('low');
  });
  it('reads settings saved by earlier versions', () => {
    expect(parsePerformanceMode('saver')).toBe('low');
    expect(parsePerformanceMode('quality')).toBe('ultra');
    expect(parsePerformanceMode('medium')).toBe('medium');
    expect(parsePerformanceMode('bogus')).toBe('auto');
    expect(parsePerformanceMode(null)).toBe('auto');
  });
});

describe('ResolutionGovernor', () => {
  it('drops resolution when slow and recovers with hysteresis', () => {
    const g = new ResolutionGovernor(0.5, 1, 55);
    for (let i = 0; i < 30; i++) g.frame(1 / 30);
    expect(g.scale).toBeLessThan(1);
    const low = g.scale;
    for (let i = 0; i < 60; i++) g.frame(1 / 60); // 1 s good
    expect(g.scale).toBe(low); // needs 3 good windows
    for (let i = 0; i < 180; i++) g.frame(1 / 60);
    expect(g.scale).toBeGreaterThan(low);
  });
  it('never leaves its bounds', () => {
    const g = new ResolutionGovernor(0.5, 1, 55);
    for (let i = 0; i < 2000; i++) g.frame(1 / 10);
    expect(g.scale).toBeCloseTo(0.5, 9);
  });
});

describe('resolvePostSettings', () => {
  const desktop = { software: false, mobile: false };
  it('blooms on auto only from medium quality on a real desktop GPU', () => {
    expect(resolvePostSettings(DEFAULT_DISPLAY, 'low', desktop).bloom).toBe(false);
    expect(resolvePostSettings(DEFAULT_DISPLAY, 'medium', desktop).bloom).toBe(true);
    expect(resolvePostSettings(DEFAULT_DISPLAY, 'high', desktop).bloom).toBe(true);
    expect(resolvePostSettings(DEFAULT_DISPLAY, 'ultra', desktop).bloom).toBe(true);
  });
  it('keeps auto bloom off on phones and software GPUs', () => {
    expect(
      resolvePostSettings(DEFAULT_DISPLAY, 'high', { software: false, mobile: true }).bloom,
    ).toBe(false);
    expect(
      resolvePostSettings(DEFAULT_DISPLAY, 'high', { software: true, mobile: false }).bloom,
    ).toBe(false);
  });
  it('honours an explicit choice whatever the device', () => {
    const slow = { software: true, mobile: true };
    expect(resolvePostSettings({ ...DEFAULT_DISPLAY, bloom: 'on' }, 'low', slow).bloom).toBe(true);
    expect(resolvePostSettings({ ...DEFAULT_DISPLAY, bloom: 'off' }, 'ultra', desktop).bloom).toBe(
      false,
    );
  });
  it('passes grain and vignette through, off by default', () => {
    expect(resolvePostSettings(DEFAULT_DISPLAY, 'high', desktop)).toMatchObject({
      grain: false,
      vignette: false,
    });
    const on = {
      bloom: 'off' as const,
      grain: true,
      vignette: true,
      taa: 'off' as const,
      lensDroplets: false,
      frameCap: '30' as const,
      cinematic: false,
      sunShafts: 'off' as const,
    };
    expect(resolvePostSettings(on, 'low', desktop)).toEqual({
      bloom: false,
      grain: true,
      vignette: true,
      taa: false,
      lens: false,
      cinematic: false,
      shafts: false,
    });
  });
  it('turns temporal antialiasing on in auto exactly where bloom is', () => {
    expect(resolvePostSettings(DEFAULT_DISPLAY, 'high', desktop).taa).toBe(true);
    expect(resolvePostSettings(DEFAULT_DISPLAY, 'medium', desktop).taa).toBe(true);
    expect(resolvePostSettings(DEFAULT_DISPLAY, 'low', desktop).taa).toBe(false);
    expect(
      resolvePostSettings(DEFAULT_DISPLAY, 'high', { software: true, mobile: false }).taa,
    ).toBe(false);
    expect(
      resolvePostSettings(DEFAULT_DISPLAY, 'high', { software: false, mobile: true }).taa,
    ).toBe(false);
    const slow = { software: true, mobile: true };
    expect(resolvePostSettings({ ...DEFAULT_DISPLAY, taa: 'on' }, 'low', slow).taa).toBe(true);
    expect(resolvePostSettings({ ...DEFAULT_DISPLAY, taa: 'off' }, 'ultra', desktop).taa).toBe(
      false,
    );
  });
});

describe('sun shafts', () => {
  const desktop = { software: false, mobile: false };
  it('turn on in auto exactly where bloom does, and follow an explicit choice', () => {
    expect(resolvePostSettings(DEFAULT_DISPLAY, 'high', desktop).shafts).toBe(true);
    expect(resolvePostSettings(DEFAULT_DISPLAY, 'low', desktop).shafts).toBe(false);
    expect(
      resolvePostSettings(DEFAULT_DISPLAY, 'high', { software: true, mobile: false }).shafts,
    ).toBe(false);
    const slow = { software: true, mobile: true };
    expect(resolvePostSettings({ ...DEFAULT_DISPLAY, sunShafts: 'on' }, 'low', slow).shafts).toBe(
      true,
    );
    expect(
      resolvePostSettings({ ...DEFAULT_DISPLAY, sunShafts: 'off' }, 'ultra', desktop).shafts,
    ).toBe(false);
  });
  it('read settings saved before they existed as auto', () => {
    expect(sanitizeDisplay({}).sunShafts).toBe('auto');
    expect(sanitizeDisplay({ bloom: 'on', taa: 'off', lensDroplets: false }).sunShafts).toBe(
      'auto',
    );
    expect(sanitizeDisplay({ sunShafts: 'bright' }).sunShafts).toBe('auto');
    expect(sanitizeDisplay({ sunShafts: 'off' }).sunShafts).toBe('off');
  });
});

describe('sanitizeDisplay', () => {
  it('falls back to defaults for missing or invalid input', () => {
    expect(sanitizeDisplay(null)).toEqual(DEFAULT_DISPLAY);
    expect(sanitizeDisplay('nope')).toEqual(DEFAULT_DISPLAY);
    expect(sanitizeDisplay({ bloom: 'maybe', grain: 'yes', vignette: 1 })).toEqual(DEFAULT_DISPLAY);
  });
  it('keeps valid values', () => {
    expect(
      sanitizeDisplay({
        bloom: 'off',
        grain: true,
        vignette: true,
        taa: 'off',
        lensDroplets: false,
        frameCap: '60',
        cinematic: true,
        sunShafts: 'on',
      }),
    ).toEqual({
      bloom: 'off',
      grain: true,
      vignette: true,
      taa: 'off',
      lensDroplets: false,
      frameCap: '60',
      cinematic: true,
      sunShafts: 'on',
    });
  });
  it('reads settings saved before temporal antialiasing existed as auto', () => {
    expect(sanitizeDisplay({}).taa).toBe('auto');
    expect(sanitizeDisplay({ bloom: 'on', grain: false, vignette: true }).taa).toBe('auto');
    expect(sanitizeDisplay({ taa: 'sometimes' }).taa).toBe('auto');
  });
  it('reads settings saved before the wet lens existed as on', () => {
    expect(sanitizeDisplay({}).lensDroplets).toBe(true);
    expect(sanitizeDisplay({ bloom: 'on', taa: 'off' }).lensDroplets).toBe(true);
    expect(sanitizeDisplay({ lensDroplets: 'no' }).lensDroplets).toBe(true);
  });
  it('reads settings saved before the frame limiter existed as auto', () => {
    expect(sanitizeDisplay({ bloom: 'on' }).frameCap).toBe('auto');
    expect(sanitizeDisplay({ frameCap: 45 }).frameCap).toBe('auto');
    expect(sanitizeDisplay({ frameCap: 'unlimited' }).frameCap).toBe('unlimited');
  });
});

describe('wet lens setting', () => {
  it('passes the wet lens through on every device', () => {
    const slow = { software: true, mobile: true };
    expect(resolvePostSettings(DEFAULT_DISPLAY, 'low', slow).lens).toBe(true);
    expect(
      resolvePostSettings({ ...DEFAULT_DISPLAY, lensDroplets: false }, 'ultra', {
        software: false,
        mobile: false,
      }).lens,
    ).toBe(false);
  });
});

describe('cinematic setting', () => {
  it('reads old display settings as not cinematic', () => {
    expect(sanitizeDisplay({ bloom: 'on' }).cinematic).toBe(false);
    expect(sanitizeDisplay({ cinematic: 'yes' }).cinematic).toBe(false);
    expect(sanitizeDisplay({ cinematic: true }).cinematic).toBe(true);
    expect(DEFAULT_DISPLAY.cinematic).toBe(false);
  });

  it('resolves cinematic only at ultra', () => {
    const d = { ...DEFAULT_DISPLAY, cinematic: true };
    const gpu = { software: false, mobile: false };
    expect(resolvePostSettings(d, 'ultra', gpu).cinematic).toBe(true);
    expect(resolvePostSettings(d, 'high', gpu).cinematic).toBe(false);
    expect(resolvePostSettings(DEFAULT_DISPLAY, 'ultra', gpu).cinematic).toBe(false);
    expect(cinematicAvailable('ultra')).toBe(true);
    expect(cinematicAvailable('high')).toBe(false);
    expect(cinematicAvailable('medium')).toBe(false);
  });

  it('pins the render scale to full while Cinematic is on, above water or below', () => {
    expect(renderScaleFloor(0.5, true)).toBe(1);
    expect(renderScaleFloor(0.5, false)).toBe(0.5);
    expect(scalePinnedFor(true, false)).toBe(true);
    expect(scalePinnedFor(true, true)).toBe(true);
    expect(scalePinnedFor(false, true)).toBe(false);
    expect(scalePinnedFor(false, false)).toBe(false);
  });
});
