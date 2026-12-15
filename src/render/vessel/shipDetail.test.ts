import { describe, expect, it } from 'vitest';
import { bevelRadius, holdShadowSpan, shadowSpan, shipAoMode, shipDetailOn } from './shipDetail';

describe('ship detail tiers', () => {
  it('turns ship detail on for High and Ultra only', () => {
    expect(shipDetailOn('low')).toBe(false);
    expect(shipDetailOn('medium')).toBe(false);
    expect(shipDetailOn('high')).toBe(true);
    expect(shipDetailOn('ultra')).toBe(true);
  });

  it('bevels containers and unmodelled deckhouse boxes only', () => {
    expect(bevelRadius('cargo', false, false)).toBe(0.02);
    expect(bevelRadius('superstructure', false, false)).toBe(0.04);
    expect(bevelRadius('accent', false, false)).toBe(0.04);
    expect(bevelRadius('superstructure', true, false)).toBe(0);
    expect(bevelRadius('cargo', false, true)).toBe(0);
    expect(bevelRadius('glass', false, false)).toBe(0);
  });

  it('runs the ship ambient occlusion on Ultra only, at full size with Cinematic', () => {
    for (const q of ['low', 'medium', 'high'] as const) {
      expect(shipAoMode(q, false)).toBe('off');
      expect(shipAoMode(q, true)).toBe('off');
    }
    expect(shipAoMode('ultra', false)).toBe('half');
    expect(shipAoMode('ultra', true)).toBe('full');
  });

  it('fits the sun shadow to the ship near the camera', () => {
    expect(shadowSpan(400, 118, false)).toBe(260);
    expect(shadowSpan(30, 118, false)).toBe(158);
    expect(shadowSpan(30, 118, true)).toBe(138);
    expect(shadowSpan(5, 8, false)).toBe(48);
    expect(shadowSpan(30, null, false)).toBe(260);
  });

  it('holds the shadow span while the camera distance wavers near a step', () => {
    // A ship heaving a metre near a 10 m step must not flip the texel grid back and forth.
    let span = holdShadowSpan(200.5, null);
    expect(span).toBe(210);
    for (const raw of [199.5, 200.5, 199.2, 201, 198]) {
      span = holdShadowSpan(raw, span);
      expect(span).toBe(210);
    }
    // It grows at once (the ship must stay inside the map) and shrinks once clearly smaller.
    expect(holdShadowSpan(211, 210)).toBe(220);
    expect(holdShadowSpan(190, 210)).toBe(190);
    expect(holdShadowSpan(400, 210)).toBe(260);
  });
});
