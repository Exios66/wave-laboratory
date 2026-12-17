import { describe, expect, it } from 'vitest';
import { floorDepthAt } from '../render/underwater/seafloor';
import { reefsNear } from '../render/underwater/scenery';
import { islandShoreRadius, islandsNear } from './islandLayout';
import layoutSource from './islandLayout.ts?raw';

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Pins taken from islands.ts before the layout moved out of it (design Q6): the
// world's islands, their shorelines and the seabed round them must not change.
describe('island layout without Three.js', () => {
  it('imports neither three nor the models', () => {
    expect(layoutSource).not.toMatch(/from 'three'|models/);
  });

  it('lays out the same islands as before', async () => {
    expect(await sha256(JSON.stringify(islandsNear(0, 0, 6000)))).toBe(
      '620bc059716a43751e921dc817fb25128eee6cc4e177d465ad515e92d7bf75c8',
    );
  });

  it('draws the same shorelines as before', async () => {
    const radii: string[] = [];
    for (const spec of islandsNear(0, 0, 6000).slice(0, 8)) {
      for (let k = 0; k < 8; k++) radii.push(islandShoreRadius(spec, (k * Math.PI) / 4).toFixed(6));
    }
    expect(await sha256(radii.join(','))).toBe(
      'dbca773fe23963ef97ed2b6902abc8caa421e2719a9d6386dae2aa9d51ab0929',
    );
  });

  it('keeps the seabed round the first island', async () => {
    const first = islandsNear(0, 0, 6000)[0]!;
    const reefs = reefsNear(first.x, first.y);
    const depths: string[] = [];
    for (let j = 0; j < 64; j++) {
      for (let i = 0; i < 64; i++) {
        const x = first.x - 1500 + (i * 3000) / 63;
        const y = first.y - 1500 + (j * 3000) / 63;
        const d = floorDepthAt(x, y, 4000, reefs);
        depths.push(d === null ? 'n' : d.toFixed(6));
      }
    }
    expect(await sha256(depths.join(','))).toBe(
      'e54c2c3baf74bf271eb263b4d71eaa47643244faf9108d96e3c7ade89fa82b04',
    );
  });
});
