import { describe, expect, it } from 'vitest';
import { parseExperiment } from '../schema/experiment';
import { presetExperiment, PRESETS } from '../schema/presets';
import { firstVariant, variantById, VARIANTS } from './variants';

describe('split screen versions', () => {
  it('are valid scenes that differ from the open one wherever they are offered', () => {
    for (const { id } of PRESETS) {
      const open = presetExperiment(id);
      const copy = structuredClone(open);
      for (const v of VARIANTS) {
        if (v.id === 'pinned' || !v.fits(open)) continue;
        const other = v.apply(open, null);
        expect(parseExperiment(other).ok, `${id} ${v.id}`).toBe(true);
        expect(other, `${id} ${v.id}`).not.toEqual(open);
      }
      expect(open).toEqual(copy);
      expect(variantById(firstVariant(open)).fits(open)).toBe(true);
    }
  });

  it('offers what the scene is about first', () => {
    expect(firstVariant(presetExperiment('dam-break'))).toBe('model');
    expect(firstVariant(presetExperiment('second-order-storm'))).toBe('linear');
    expect(firstVariant(presetExperiment('moderate-sea'))).toBe('light');
  });

  it('keeps the pinned scene as it was, and a turned ship turned', () => {
    const pinned = presetExperiment('moderate-sea');
    const now = presetExperiment('dam-break');
    expect(variantById('pinned').apply(now, pinned)).toBe(pinned);
    expect(variantById('pinned').order!({ speedKn: 4 })).toBeNull();
    const turned = variantById('turned');
    expect(turned.order!({ headingDeg: 300, speedKn: 4 })).toEqual({ headingDeg: 30, speedKn: 4 });
    expect(turned.order!({ speedKn: 4 })).toEqual({ speedKn: 4 });
  });
});
