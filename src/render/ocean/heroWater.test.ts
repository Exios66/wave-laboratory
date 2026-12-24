import { describe, expect, it } from 'vitest';
import {
  FINE_TILE_C,
  FINE_TILE_D,
  fineRippleWeight,
  foamTextureSize,
  heroDefinesInProgram,
  oceanDefines,
  sameDefines,
  seaGlow,
  sparkleGain,
} from './heroWater';
import { resolveIfdefs } from './glslPreprocess';
import { GPU_SPRAY_FRAG, GPU_SPRAY_VERT, OCEAN_FRAG, OCEAN_VERT, SKY_FRAG } from './shaders';
import * as THREE from 'three';
import { SkyLighting } from '../scenery/lighting';

// COAST, SECTION and BASIN are resolved too (off): with none, the programs must be the whole open
// sea's, byte for byte.
const HERO = new Set([
  'HERO_WATER',
  'HERO_CINEMATIC',
  'MIST',
  'COAST',
  'SECTION',
  'BASIN',
  'SPRITE',
]);

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('Low and Medium programs', () => {
  // The source each program compiles to with no hero define, pinned to main with the scientific
  // overlays (#84) and the underwater work (#85) merged, before hero water (first pinned at
  // c6e09eb): Low and Medium must not change at all. Re-pinned for the open-sea physics work,
  // whose only changes to these programs are the calibrated, clamped breaking gate with its
  // whitecap onset and stretch floor (foamGate.ts) and the glassy-calm ripple and slope-variance
  // terms (calmWater.ts). Re-pinned again for the nonlinear waves (Stokes 5, cnoidal, solitary)
  // and the per-quality whitecap calibration, a uniform in place of a constant; and for the
  // Peregrine breather, one more kind of nonlinear wave.
  it('keeps the Low and Medium ocean programs byte-identical to main before hero water', async () => {
    const plain = (src: string) => sha256(resolveIfdefs(src, new Set(), HERO));
    expect({
      oceanVert: await plain(OCEAN_VERT),
      oceanFrag: await plain(OCEAN_FRAG),
      sprayVert: await plain(GPU_SPRAY_VERT),
      sprayFrag: await plain(GPU_SPRAY_FRAG),
    }).toEqual({
      oceanVert: 'c83c9fd113731d5f29c12dfa60f5b09c767a7383d53685923515f5b4297486fb',
      oceanFrag: '90ce484fbd7464262d745941667b81a23d6d921e8191575d273aba46a38bdf53',
      sprayVert: 'dc86f314467a8306c3d0cce20720f980184a6b9c9e5410930d449109ad57159f',
      sprayFrag: '8b49d2c26e3ba041ff2aa5738af75afbeb75ce2267f7f7ec5a8318af79ba4673',
    });
  });
});

describe('resolveIfdefs', () => {
  const src = [
    'a',
    '#ifdef HERO_WATER',
    'hero',
    '#else',
    'plain',
    '#endif',
    '#ifdef USE_FOO',
    'foo',
    '#endif',
    'z',
  ].join('\n');

  it('resolves only the named directives', () => {
    const names = new Set(['HERO_WATER']);
    expect(resolveIfdefs(src, new Set(), names)).toBe(
      ['a', 'plain', '#ifdef USE_FOO', 'foo', '#endif', 'z'].join('\n'),
    );
    expect(resolveIfdefs(src, new Set(['HERO_WATER']), names)).toBe(
      ['a', 'hero', '#ifdef USE_FOO', 'foo', '#endif', 'z'].join('\n'),
    );
  });

  it('handles #ifndef and nesting inside unnamed blocks', () => {
    const nested = [
      '#ifdef USE_FOO',
      '#ifndef MIST',
      'dry',
      '#else',
      'wet',
      '#endif',
      '#else',
      'nofoo',
      '#endif',
    ].join('\n');
    expect(resolveIfdefs(nested, new Set(), new Set(['MIST']))).toBe(
      ['#ifdef USE_FOO', 'dry', '#else', 'nofoo', '#endif'].join('\n'),
    );
    expect(resolveIfdefs(nested, new Set(['MIST']), new Set(['MIST']))).toBe(
      ['#ifdef USE_FOO', 'wet', '#else', 'nofoo', '#endif'].join('\n'),
    );
  });
});

describe('hero tiers', () => {
  it('defines HERO_WATER on High and Ultra, HERO_CINEMATIC on Ultra with Cinematic only', () => {
    expect(oceanDefines('low', true)).toEqual({});
    expect(oceanDefines('medium', true)).toEqual({});
    expect(oceanDefines('high', true)).toEqual({ HERO_WATER: '' });
    expect(oceanDefines('ultra', false)).toEqual({ HERO_WATER: '' });
    expect(oceanDefines('ultra', true)).toEqual({ HERO_WATER: '', HERO_CINEMATIC: '' });
  });

  it('recompiles only on a switch that changes the define set', () => {
    // Medium → High → Low → Ultra, Cinematic on, then off, then a repeat of the same state.
    const steps: [Parameters<typeof oceanDefines>[0], boolean][] = [
      ['medium', false],
      ['high', false],
      ['high', true],
      ['low', false],
      ['ultra', false],
      ['ultra', true],
      ['ultra', false],
      ['ultra', false],
    ];
    let current: Record<string, string> = {};
    const recompiles: boolean[] = [];
    for (const [q, cine] of steps) {
      const next = oceanDefines(q, cine);
      recompiles.push(!sameDefines(current, next));
      current = next;
    }
    expect(recompiles).toEqual([false, true, false, true, true, true, true, false]);
    expect(sameDefines({ A: '' }, { A: '', B: '' })).toBe(false);
    expect(sameDefines({ A: '', B: '' }, { B: '', A: '' })).toBe(true);
  });

  it('doubles the foam texture on Ultra only', () => {
    expect(foamTextureSize('low')).toBe(256);
    expect(foamTextureSize('medium')).toBe(256);
    expect(foamTextureSize('high')).toBe(256);
    expect(foamTextureSize('ultra')).toBe(512);
  });

  it('sparkles only under a risen sun and where a pixel can resolve a glint', () => {
    expect(sparkleGain(-0.01, 0.01)).toBe(0);
    expect(sparkleGain(0.3, 0.01)).toBeGreaterThan(0.9);
    expect(sparkleGain(0.3, 0.2)).toBe(0);
    let prev = Infinity;
    for (let foot = 0; foot <= 0.3; foot += 0.01) {
      const g = sparkleGain(0.3, foot);
      expect(g).toBeLessThanOrEqual(prev);
      prev = g;
    }
  });
});

describe('fine ripples', () => {
  it('cover the near water in a wind, and nothing far off or in a calm', () => {
    expect(fineRippleWeight(10, 11)).toBe(1);
    expect(fineRippleWeight(70, 11)).toBe(0);
    expect(fineRippleWeight(10, 1)).toBe(0);
    const mid = fineRippleWeight(50, 11);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    let prev = Infinity;
    for (let d = 0; d <= 80; d += 2) {
      const w = fineRippleWeight(d, 11);
      expect(w).toBeLessThanOrEqual(prev);
      prev = w;
    }
  });

  it('use tiles finer than the existing octaves', () => {
    expect(FINE_TILE_C).toBe(0.37);
    expect(FINE_TILE_D).toBe(0.1);
  });
});

describe('hero defines in a compiled program', () => {
  // three's program cache key for a ShaderMaterial: shader ids, then each define's name and
  // value, then the renderer parameters (precision, colour space, flags …).
  const key = (defines: Record<string, string>) =>
    ['3', '4', ...Object.entries(defines).flat(), 'highp', 'srgb', 'false', '1'].join();

  it('reads the hero defines a program was compiled with, sorted', () => {
    expect(heroDefinesInProgram(key(oceanDefines('ultra', true)))).toEqual([
      'HERO_CINEMATIC',
      'HERO_WATER',
    ]);
    expect(heroDefinesInProgram(key(oceanDefines('high', false)))).toEqual(['HERO_WATER']);
  });

  it('finds none in a Low or Medium program, nor in names that only contain them', () => {
    expect(heroDefinesInProgram(key(oceanDefines('medium', false)))).toEqual([]);
    expect(heroDefinesInProgram(key({ NOT_HERO_WATER: '', HERO_WATER_X: '1' }))).toEqual([]);
  });
});

describe('the night sky from below', () => {
  it("shows the night sky through Snell's window on High and Ultra", () => {
    const hero = resolveIfdefs(OCEAN_FRAG, new Set(['HERO_WATER']), HERO);
    const start = hero.indexOf('vec3 underwaterSurface(');
    const body = hero.slice(start, hero.indexOf('\n}\n', start));
    expect(body).toContain('uwNightSky(');
    expect(resolveIfdefs(OCEAN_FRAG, new Set(), HERO)).not.toContain('uwNightSky');
  });

  it('skips the star and Milky Way noise when cloud hides them', () => {
    const hero = resolveIfdefs(OCEAN_FRAG, new Set(['HERO_WATER']), HERO);
    const start = hero.indexOf('vec3 uwNightSky(');
    const body = hero.slice(start, hero.indexOf('\n}\n', start));
    const exit = body.search(/if \(seen < [0-9.e-]+\) return vec3\(0\.0\);/);
    expect(exit).toBeGreaterThan(0);
    expect(exit).toBeLessThan(body.indexOf('milkyWay('));
  });

  it('leaves the sky dome program unchanged', async () => {
    // Pinned before the star chunk was shared with the ocean (reef plan Task 8); re-pinned when
    // the chunk's two reversed smoothsteps became 1 − smoothstep, the same curves written the way
    // GLSL defines (glslEdges.test.ts).
    expect(await sha256(SKY_FRAG)).toBe(
      '021ef59da03680dbdab2d497afca5399781ba1023f0ccda2ad4757b865c4e2b9',
    );
  });

  it('gives the ocean the same star frame as the sky dome', () => {
    const sky = new THREE.ShaderMaterial({ uniforms: {} });
    const ocean: Record<string, THREE.IUniform> = {};
    new SkyLighting({
      renderer: {} as THREE.WebGLRenderer,
      scene: new THREE.Scene(),
      sun: new THREE.DirectionalLight(),
      hemi: new THREE.HemisphereLight(),
      skyMaterial: sky,
      oceanUniforms: ocean,
    });
    for (const k of ['uStars', 'uCelestial', 'uGalPole', 'uGalCentre']) {
      expect(ocean[k], k).toBeDefined();
      expect(ocean[k]).toBe(sky.uniforms[k]);
    }
  });
});

describe('the glowing sea from above', () => {
  it('lights the foam and the sea body with uBloomSea on High and Ultra only', () => {
    const hero = resolveIfdefs(OCEAN_FRAG, new Set(['HERO_WATER']), HERO);
    expect(hero).toContain('uniform float uBloomSea;');
    expect(hero).toMatch(/col \+= uBloomSea \* \(0\.02 \* SEA_GLOW_CYAN \+ 0\.6 \* foam \* /);
    expect(resolveIfdefs(OCEAN_FRAG, new Set(), HERO)).not.toContain('uBloomSea');
  });

  it('adds the glow before the data overlays, which replace the colour and keep their ramps', () => {
    const hero = resolveIfdefs(OCEAN_FRAG, new Set(['HERO_WATER']), HERO);
    const glow = hero.indexOf('col += uBloomSea');
    expect(glow).toBeGreaterThan(0);
    expect(glow).toBeLessThan(hero.indexOf('if (uOverlay > 0.5 && uOverlay < 1.5)'));
  });

  it('is zero unless a glow night is on, and below High', () => {
    expect(seaGlow('ultra', 0)).toBe(0);
    expect(seaGlow('high', 0)).toBe(0);
    expect(seaGlow('high', 0.8)).toBeCloseTo(0.8, 6);
    expect(seaGlow('ultra', 1)).toBe(1);
    expect(seaGlow('medium', 1)).toBe(0);
    expect(seaGlow('low', 1)).toBe(0);
    expect(seaGlow('ultra', NaN)).toBe(0);
  });
});
