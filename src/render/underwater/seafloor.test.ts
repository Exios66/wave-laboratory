import { describe, expect, it } from 'vitest';
import { WATER_TYPES } from '../../ocean/waterTypes';
import RENDERER_SOURCE from '../LabRenderer.ts?raw';
import MARINE_SOURCE from './marineLife.ts?raw';
import SCENERY_SOURCE from './scenery.ts?raw';
import {
  CAMERA_MAX_DEPTH,
  CAMERA_MIN_DEPTH,
  countDraws,
  deepestDraft,
  realDraft,
  depthGrade,
  floorDepthAt,
  floorModeAt,
  HOME_REEF,
  HOME_REEF_CREST,
  HOME_REEF_SLOPE,
  HOME_REEF_TOP,
  homeReefCrest,
  maxCameraDepth,
  FLOOR_CLEARANCE,
  maxCameraDepthAt,
  REEF_INFLUENCE,
  REEF_LAGOON,
  REEF_SLOPE,
  reefDepthAt,
  refractedSunDirection,
  seafloorMode,
  SHELF_MAX_DEPTH,
  shelfRelief,
  UNDERWATER_BUDGET,
  underwaterDraws,
  underwaterRays,
} from './seafloor';

describe('seafloor follows env.depth', () => {
  it('sits at env.depth plus bounded relief on a shelf', () => {
    for (const envDepth of [3, 10, 25, 60]) {
      const r = shelfRelief(envDepth);
      for (let i = 0; i < 400; i++) {
        const x = Math.sin(i * 12.9) * 900;
        const y = Math.cos(i * 7.7) * 900;
        const d = floorDepthAt(x, y, envDepth)!;
        expect(d).toBeGreaterThanOrEqual(envDepth - r - 1e-9);
        expect(d).toBeLessThanOrEqual(envDepth + r + 1e-9);
      }
    }
  });

  it('is blue water (no floor) beyond the shelf limit', () => {
    expect(seafloorMode(SHELF_MAX_DEPTH)).toBe('shelf');
    expect(seafloorMode(SHELF_MAX_DEPTH + 1)).toBe('blue');
    expect(seafloorMode(4000)).toBe('blue');
    expect(floorDepthAt(10, 20, 4000)).toBeNull();
    expect(floorDepthAt(10, 20, 30)).not.toBeNull();
  });

  it('keeps the camera clamp above the shallowest floor and within view limits', () => {
    for (const envDepth of [2, 5, 12, 20, 40, 60]) {
      const cam = maxCameraDepth(envDepth);
      expect(cam).toBeGreaterThanOrEqual(CAMERA_MIN_DEPTH);
      expect(cam).toBeLessThanOrEqual(CAMERA_MAX_DEPTH);
      if (envDepth >= 5) {
        let shallowest = Infinity;
        for (let i = 0; i < 2000; i++) {
          const d = floorDepthAt(Math.sin(i * 3.1) * 2000, Math.cos(i * 1.7) * 2000, envDepth)!;
          shallowest = Math.min(shallowest, d);
        }
        expect(cam).toBeLessThan(shallowest);
      }
    }
    expect(maxCameraDepth(4000)).toBe(CAMERA_MAX_DEPTH);
  });
});

describe('underwater draw budget', () => {
  it('never exceeds the per-tier cap in either mode', () => {
    for (const tier of ['lite', 'mid', 'full'] as const) {
      for (const mode of ['shelf', 'blue'] as const) {
        const n = countDraws(underwaterDraws(tier, mode));
        expect(n).toBeGreaterThanOrEqual(1);
        expect(n).toBeLessThanOrEqual(UNDERWATER_BUDGET[tier]);
      }
    }
    expect(UNDERWATER_BUDGET).toEqual({ full: 7, mid: 3, lite: 1 });
  });

  it('drops the floor layers in blue water and keeps particulate', () => {
    const d = underwaterDraws('full', 'blue');
    expect(d.seabed || d.plants || d.hard || d.wrecks || d.life).toBe(false);
    expect(d.particles).toBe(true);
    expect(underwaterDraws('lite', 'shelf')).toMatchObject({ seabed: true, particles: false });
    // Seabed life: the full tier's shelf only.
    expect(underwaterDraws('full', 'shelf').life).toBe(true);
    expect(underwaterDraws('mid', 'shelf').life).toBe(false);
    expect(underwaterDraws('lite', 'shelf').life).toBe(false);
  });
});

describe('light', () => {
  it('refracts the sun toward the vertical (Snell)', () => {
    const sun = [Math.sin(1), Math.cos(1), 0] as const; // 57° from vertical
    const dir = refractedSunDirection(sun);
    expect(Math.hypot(...dir)).toBeCloseTo(1, 9);
    const sinW = Math.hypot(dir[0], dir[2]);
    expect(sinW).toBeCloseTo(Math.sin(1) / 1.333, 6);
    // Travels away from the sun horizontally, and downward.
    expect(dir[0]).toBeLessThan(0);
    expect(dir[1]).toBeLessThan(0);
    expect(refractedSunDirection([0, 1, 0])).toEqual([0, -1, 0]);
    expect(refractedSunDirection([1, -0.2, 0])).toEqual([0, -1, 0]);
  });

  it('scales god rays with daylight and sun height, and fades with depth', () => {
    const noon = underwaterRays([0, 1, 0], 1, 3, 0.05);
    const night = underwaterRays([0, 1, 0], 0, 3, 0.05);
    const low = underwaterRays([0.99, 0.1, 0], 1, 3, 0.05);
    const deep = underwaterRays([0, 1, 0], 1, 40, 0.3);
    expect(noon.strength).toBeGreaterThan(0.7);
    expect(night.strength).toBe(0);
    expect(low.strength).toBeLessThan(noon.strength);
    expect(deep.strength).toBeLessThan(noon.strength);
  });

  it('grades toward blue-green and loses saturation with depth', () => {
    const kd = WATER_TYPES['oceanic-i'].attenuation;
    const shallow = depthGrade(kd, 1);
    const deep = depthGrade(kd, 40);
    expect(deep.saturation).toBeLessThan(shallow.saturation);
    expect(deep.saturation).toBeGreaterThanOrEqual(0.6);
    expect(Math.max(...deep.tint)).toBeCloseTo(1, 9);
    expect(deep.tint[0]).toBeLessThan(deep.tint[2]);
    expect(depthGrade(kd, 0).tint).toEqual([1, 1, 1]);
  });
});

describe('island reefs in deep water', () => {
  const reef = { x: 1000, y: 500, radius: 40 };
  const lagoon = reef.radius * REEF_LAGOON;

  it('is shallow in the lagoon and shelves away at the reef slope', () => {
    expect(reefDepthAt(reef.x, reef.y, reef)).toBeCloseTo(1.5, 9);
    expect(reefDepthAt(reef.x + lagoon, reef.y, reef)).toBeCloseTo(4, 9);
    expect(reefDepthAt(reef.x + lagoon + 100, reef.y, reef)).toBeCloseTo(4 + REEF_SLOPE * 100, 9);
    expect(reefDepthAt(reef.x + lagoon + REEF_INFLUENCE + 1, reef.y, reef)).toBeNull();
  });

  it('keeps the open ocean blue and gives a floor only near a reef', () => {
    expect(floorDepthAt(0, 0, 4000, [reef])).toBeNull();
    expect(floorModeAt(0, 0, 4000, [reef])).toBe('blue');
    const near = floorDepthAt(reef.x + lagoon + 50, reef.y, 4000, [reef])!;
    expect(near).toBeGreaterThan(4);
    expect(near).toBeLessThan(15);
    expect(floorModeAt(reef.x + lagoon + 50, reef.y, 4000, [reef])).toBe('shelf');
    // No islands (ambience off): exactly the current blue water.
    expect(floorDepthAt(reef.x + lagoon + 50, reef.y, 4000, [])).toBeNull();
  });

  it('clamps the camera above the reef floor and leaves open water alone', () => {
    const x = reef.x + lagoon + 20;
    const cam = maxCameraDepthAt(x, reef.y, 4000, [reef]);
    expect(cam).toBeGreaterThanOrEqual(CAMERA_MIN_DEPTH);
    expect(cam).toBeLessThan(floorDepthAt(x, reef.y, 4000, [reef])!);
    expect(maxCameraDepthAt(0, 0, 4000, [reef])).toBe(CAMERA_MAX_DEPTH);
  });

  it('keeps the floor clearance over a reef flat shallower than the minimum eye depth', () => {
    for (let r = 0; r < lagoon + 400; r += 7) {
      const x = reef.x + r;
      const floor = floorDepthAt(x, reef.y, 4000, [reef]);
      if (floor === null) continue;
      const cam = maxCameraDepthAt(x, reef.y, 4000, [reef]);
      expect(cam).toBeGreaterThan(0);
      if (floor > 2) expect(cam).toBeLessThanOrEqual(floor - FLOOR_CLEARANCE + 1e-9);
    }
  });
});

describe('home reef (submerged seamount at the origin)', () => {
  it('gives a floor at the origin in the default 4000 m sea, with a crest of 21 to 27 m', () => {
    const centre = floorDepthAt(0, 0, 4000, [HOME_REEF])!;
    expect(centre).toBeGreaterThanOrEqual(HOME_REEF_CREST[0] - 1);
    expect(centre).toBeLessThanOrEqual(HOME_REEF_CREST[0] + 1);
    let min = Infinity;
    let max = -Infinity;
    for (let a = 0; a < 360; a += 5) {
      for (const r of [0, 60, 120, 180, 240]) {
        const d = floorDepthAt(r * Math.cos(a), r * Math.sin(a), 4000, [HOME_REEF])!;
        min = Math.min(min, d);
        max = Math.max(max, d);
      }
    }
    expect(min).toBeGreaterThanOrEqual(HOME_REEF_CREST[0] - 2);
    expect(max).toBeLessThanOrEqual(HOME_REEF_CREST[1] + 2);
    expect(floorModeAt(0, 0, 4000, [HOME_REEF])).toBe('shelf');
  });

  it('shelves at 1:6 and is blue water beyond about 700 m', () => {
    const rim = HOME_REEF.radius;
    expect(reefDepthAt(rim + 60, 0, HOME_REEF)).toBeCloseTo(
      HOME_REEF_CREST[1] + 60 * HOME_REEF_SLOPE,
      9,
    );
    expect(reefDepthAt(rim + REEF_INFLUENCE + 1, 0, HOME_REEF)).toBeNull();
    expect(floorDepthAt(900, 0, 4000, [HOME_REEF])).toBeNull();
    expect(floorModeAt(900, 0, 4000, [HOME_REEF])).toBe('blue');
  });

  it('clamps the camera above the crest', () => {
    const cam = maxCameraDepthAt(0, 0, 4000, [HOME_REEF]);
    expect(cam).toBeLessThan(floorDepthAt(0, 0, 4000, [HOME_REEF])!);
    expect(cam).toBeGreaterThanOrEqual(CAMERA_MIN_DEPTH);
    expect(cam).toBeLessThan(HOME_REEF_CREST[0]);
  });
});

describe('room under the keel', () => {
  /** The shallowest floor over the home reef's crest for a deepest draft [m]. */
  const shallowest = (draft: number) => {
    const reef = { ...HOME_REEF, crest: homeReefCrest(draft) };
    let min = Infinity;
    for (let a = 0; a < 360; a += 3)
      for (let r = 0; r <= HOME_REEF.radius; r += 10)
        min = Math.min(min, floorDepthAt(r * Math.cos(a), r * Math.sin(a), 4000, [reef])!);
    return min;
  };

  it('keeps the default feeder container ship (7 m draft) well clear of the reef', () => {
    expect(HOME_REEF_TOP).toBeGreaterThanOrEqual(20);
    expect(HOME_REEF_CREST[0]).toBe(HOME_REEF_TOP);
    // Twice the draft or more of clear water under the keel, wherever the crest's relief peaks.
    expect(shallowest(7)).toBeGreaterThanOrEqual(7 + 1.5 * 7);
  });

  it('sinks the crest under a deeper ship, keeping at least 1.5 drafts of water under the keel', () => {
    for (const draft of [0, 3, 7, 11.3]) {
      const [top, rim] = homeReefCrest(draft);
      expect(top).toBeGreaterThanOrEqual(3 * draft);
      expect(rim - top).toBe(HOME_REEF_CREST[1] - HOME_REEF_CREST[0]);
      expect(shallowest(draft)).toBeGreaterThanOrEqual(2.5 * draft);
    }
    expect(homeReefCrest(0)).toEqual(HOME_REEF_CREST);
    expect(homeReefCrest(Number.NaN)).toEqual(HOME_REEF_CREST);
  });

  it('stops sinking where the reef would leave the shelf: a VLCC (21 m) keeps a draft clear', () => {
    const [top, rim] = homeReefCrest(21);
    expect(rim).toBeLessThanOrEqual(SHELF_MAX_DEPTH - 6);
    expect(top).toBeGreaterThanOrEqual(2 * 21);
    expect(shallowest(21)).toBeGreaterThanOrEqual(2 * 21);
    expect(homeReefCrest(40)).toEqual(homeReefCrest(21));
  });
});

describe('deepestDraft', () => {
  it('takes the deepest real draft and ignores drafts that are not a depth', () => {
    expect(deepestDraft([5, 12, 7])).toBe(12);
    expect(deepestDraft([5, Number.NaN, 12, Number.POSITIVE_INFINITY, -3])).toBe(12);
    expect(deepestDraft([Number.NaN])).toBe(0);
    expect(deepestDraft([])).toBe(0);
  });
});

describe('realDraft', () => {
  it('keeps a real draft and reads anything that is not a depth as no draft', () => {
    expect(realDraft(12)).toBe(12);
    expect(realDraft(0)).toBe(0);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -3]) {
      expect(realDraft(bad)).toBe(0);
    }
  });

  it('is read every frame without building an array of drafts', () => {
    for (const source of [SCENERY_SOURCE, MARINE_SOURCE]) {
      expect(source).not.toMatch(/deepestDraft\(\[/);
      expect(source).toMatch(/realDraft\(frame\.deepestDraft \?\? 0\)/);
    }
    const renderer = RENDERER_SOURCE.slice(RENDERER_SOURCE.indexOf('private deepestDraft()'));
    expect(renderer.slice(0, renderer.indexOf('\n  }'))).not.toMatch(/\[\]|push\(/);
  });
});
