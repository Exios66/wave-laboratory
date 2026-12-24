import { describe, expect, it } from 'vitest';
import { floorDepthAt, homeReefCrest } from '../render/underwater/seafloor';
import { reefsNear } from '../render/underwater/scenery';
import { coastDepthAt, coastReefs, HOME_RING } from './coastSeabed';
import { islandsNear } from './islandLayout';

const DEEP = 4000;
/** World point at `r` metres from the origin on compass bearing `deg` (0 north, 90 east). */
function onBearing(deg: number, r: number): [number, number] {
  const b = (deg * Math.PI) / 180;
  return [r * Math.sin(b), r * Math.cos(b)];
}

describe('the home reef as a ring', () => {
  for (const draft of [7, 21]) {
    const top = homeReefCrest(draft)[0];

    it(`keeps the lagoon at the sunk crest for a ${draft} m draft`, () => {
      expect(top).toBeGreaterThanOrEqual(Math.max(21, Math.min(3 * draft, 48)));
      expect(coastDepthAt(0, 0, 'homeReef', DEEP, draft)).toBeGreaterThanOrEqual(top);
    });

    it(`raises the rim to 4 m away from the pass for a ${draft} m draft`, () => {
      for (const deg of [0, 90, 180]) {
        let shallowest = Infinity;
        for (let r = 230; r <= 270; r += 1) {
          shallowest = Math.min(
            shallowest,
            coastDepthAt(...onBearing(deg, r), 'homeReef', DEEP, draft),
          );
        }
        expect(Math.abs(shallowest - HOME_RING.crest)).toBeLessThanOrEqual(0.5);
      }
    });

    it(`opens a pass to the south-west as deep as the lagoon for a ${draft} m draft`, () => {
      for (let r = 0; r <= 400; r += 2) {
        expect(coastDepthAt(...onBearing(225, r), 'homeReef', DEEP, draft)).toBeGreaterThanOrEqual(
          top,
        );
      }
    });
  }

  it('builds the ring only for a home-reef coast', () => {
    expect(coastReefs(0, 0, 'homeReef', 7).map((r) => r.kind)).toEqual(['ring']);
    expect(coastReefs(0, 0, 'none', 7).some((r) => r.kind === 'ring')).toBe(false);
    expect(coastReefs(0, 0, 'islands', 7).some((r) => r.kind === 'ring')).toBe(false);
  });

  it('draws the ring in the scenery under a home-reef coast', () => {
    const ring = reefsNear(0, 0, { islands: false, draft: 7, coast: 'homeReef' });
    expect(ring.map((r) => r.kind)).toEqual(['ring']);
  });
});

describe('the seabed with no coast', () => {
  it('is today’s scenery floor, with the home reef still sinking', () => {
    for (const draft of [7, 21]) {
      for (let j = 0; j < 32; j++) {
        for (let i = 0; i < 32; i++) {
          const x = -1200 + (i * 2400) / 31;
          const y = -1200 + (j * 2400) / 31;
          const today = floorDepthAt(x, y, DEEP, reefsNear(x, y, { draft })) ?? DEEP;
          expect(coastDepthAt(x, y, 'none', DEEP, draft)).toBe(today);
        }
      }
    }
  });
});

describe('the seabed of an islands coast', () => {
  it('is dry land inside an island’s shore', () => {
    const first = islandsNear(0, 0, 6000)[0]!;
    expect(coastDepthAt(first.x, first.y, 'islands', DEEP, 7)).toBe(0);
  });

  it('is the open sea 2 km from every island', () => {
    let found: [number, number] | null = null;
    for (let k = 0; k < 400 && !found; k++) {
      const x = 3000 + 997 * (k % 20);
      const y = 3000 + 991 * Math.floor(k / 20);
      if (islandsNear(x, y, 2000).length === 0) found = [x, y];
    }
    expect(found).not.toBeNull();
    expect(coastDepthAt(...found!, 'islands', DEEP, 7)).toBe(DEEP);
  });
});

describe('the felt seabed of a coast', () => {
  it('is exactly the experiment’s depth on open water in a shallow sea', () => {
    for (const coast of ['homeReef', 'islands'] as const) {
      for (let k = 0; k < 60; k++) {
        const r = 1000 + 2000 * (k / 59);
        const b = k * 2.399;
        const x = r * Math.cos(b);
        const y = r * Math.sin(b);
        if (coast === 'islands' && islandsNear(x, y, 600).length > 0) continue;
        expect(coastDepthAt(x, y, coast, 12, 7)).toBe(12);
      }
    }
  });

  it('does not feel the sunk home seamount under an islands coast', () => {
    for (const draft of [7, 16]) {
      for (let y = -400; y <= 400; y += 50) {
        for (let x = -400; x <= 400; x += 50) {
          // An island's flank may reach here, but nothing as shallow as the seamount.
          if (islandsNear(x, y, 600).length > 0) continue;
          const felt = coastDepthAt(x, y, 'islands', DEEP, draft);
          expect(felt).toBe(coastDepthAt(x, y, 'islands', DEEP, 0));
          expect(felt).toBeGreaterThan(75);
        }
      }
    }
  });
});

describe('the flank below a reef', () => {
  const env = 4000;
  /** Largest rise or fall of the floor per metre, relative to its depth, walking east. */
  const steepest = (y: number, from: number, to: number, kind: 'homeReef' | 'islands') => {
    let most = 0;
    let before = coastDepthAt(from, y, kind, env, 7);
    for (let x = from + 1; x <= to; x++) {
      const d = coastDepthAt(x, y, kind, env, 7);
      most = Math.max(most, Math.abs(d - before) / Math.max(d, before, 20));
      before = d;
    }
    return most;
  };

  it('falls to the open sea without a cliff', () => {
    expect(steepest(0, 300, 3000, 'homeReef')).toBeLessThan(0.05);
    expect(coastDepthAt(3000, 0, 'homeReef', env, 7)).toBe(env);
    const island = islandsNear(0, 0, 6000)[0]!;
    const edge = island.x + 2 * island.radius;
    expect(steepest(island.y, edge, edge + 700, 'islands')).toBeLessThan(0.05);
  });
});
