import { describe, expect, it } from 'vitest';
import { MAX_WAVE_SYSTEMS } from '../schema/experiment';
import { jonswap } from '../test/fixtures';
import { presetExperiment } from '../schema/presets';
import { seaNotice } from './seaNotice';

describe('the sea-and-wind notice', () => {
  it('offers a weather sea when the wind sea is too low', () => {
    const n = seaNotice({ kind: 'sea-too-low', expectedHs: 3.07, seaHs: 0.4 }, [], 12);
    expect(n.text).toBe(
      'A Bf 6 wind raises about 3.1 m of wind sea here; the wind sea is 0.4 m. Add a sea that follows the weather to match it.',
    );
    expect(n.action).toEqual({ kind: 'add-weather-sea', label: 'Add a weather sea' });
  });

  it('names the wind sea driven under a near calm and offers to show it', () => {
    const x = presetExperiment('moderate-sea');
    const w = x.waves[0]!;
    const n = seaNotice({ kind: 'wind-too-low', systemId: w.id }, x.waves, 2);
    expect(n.text).toBe(
      `“${w.name}” is driven by its own wind while the weather is near calm (Bf 2). ` +
        'Turn on “Follow the weather wind” or lower its wind speed.',
    );
    expect(n.action).toEqual({ kind: 'select', label: 'Show it', systemId: w.id });
  });
});

describe('the notice when every wave slot is used', () => {
  it('asks for a system to be removed instead of offering one that cannot be added', () => {
    const waves = Array.from({ length: MAX_WAVE_SYSTEMS }, (_, i) =>
      jonswap(1, 14, { id: `s${i}` }),
    );
    const n = seaNotice({ kind: 'sea-too-low', expectedHs: 3.07, seaHs: 0.4 }, waves, 12);
    expect(n.text).toMatch(/Remove a wave system/);
    expect(n.action).toBeNull();
  });
});
