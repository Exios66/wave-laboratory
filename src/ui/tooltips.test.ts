import { describe, expect, it } from 'vitest';
import { placeTip, splitShortcut } from './tooltips';

describe('splitShortcut', () => {
  it('takes a shortcut out of the brackets at the end', () => {
    expect(splitShortcut('Undo (Ctrl+Z)')).toEqual({ text: 'Undo', key: 'Ctrl+Z' });
    expect(splitShortcut('Step 0.1 s (.)')).toEqual({ text: 'Step 0.1 s', key: '.' });
    expect(splitShortcut('Help (?)')).toEqual({ text: 'Help', key: '?' });
  });

  it('leaves other brackets in the text', () => {
    for (const text of ['Wind from 270° (at the origin)', 'Zoom in', '(X)', 'A (b) c'])
      expect(splitShortcut(text)).toEqual({ text, key: null });
  });
});

describe('placeTip', () => {
  const view = { width: 1000, height: 600 };
  const tip = { width: 200, height: 40 };

  it('sits centred below the element', () => {
    expect(placeTip({ left: 400, top: 100, width: 100, height: 30 }, tip, view)).toEqual({
      x: 350,
      y: 138,
      above: false,
    });
  });

  it('moves above it at the bottom of the window', () => {
    const at = placeTip({ left: 400, top: 560, width: 100, height: 30 }, tip, view);
    expect(at).toEqual({ x: 350, y: 512, above: true });
  });

  it('never leaves the window', () => {
    expect(placeTip({ left: 0, top: 10, width: 30, height: 30 }, tip, view).x).toBe(8);
    expect(placeTip({ left: 970, top: 10, width: 30, height: 30 }, tip, view).x).toBe(792);
    // An element as tall as the window leaves no room either side.
    const y = placeTip({ left: 300, top: 0, width: 30, height: 600 }, tip, view).y;
    expect(y).toBe(552);
  });
});
