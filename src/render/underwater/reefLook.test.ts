import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BLOOM_HUES,
  bloomHue,
  bloomParticles,
  kelpLook,
  nebulaCloud,
  nebulaVeil,
  reefGlow,
  sandPatch,
  shallowCaustic,
  sunlitLevel,
  vividGrade,
  vividGradeFor,
} from './reefLook';
import RENDERER_SOURCE from '../LabRenderer.ts?raw';
import { mulberry32 } from '../../core/rng';
import { UnderwaterPass, type UnderwaterParams } from './UnderwaterPass';
import { createUwUniforms, patchUnderwaterMaterial } from './uwMaterials';

const OCEANIC = [0.245, 0.052, 0.02] as const;

describe('vividGrade', () => {
  it("keeps near reds: a white balance toward the water's tint", () => {
    const g = vividGrade(OCEANIC, 8, 1, 0);
    expect(g.gain[1]).toBe(1);
    expect(g.gain[0]).toBeGreaterThan(1.5);
    for (const v of g.gain) {
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(3);
    }
  });

  it('keeps colour in the deep', () => {
    expect(vividGrade(OCEANIC, 30, 1, 0).saturation).toBeGreaterThanOrEqual(0.85);
  });

  it('fades far water to a saturated blue, not grey', () => {
    expect(vividGrade(OCEANIC, 10, 1, 0).veilSaturation).toBeGreaterThan(1);
  });

  it('turns the sunlit shallows turquoise and leaves the deep alone', () => {
    expect(vividGrade(OCEANIC, 2, 1, 0).shallowMix).toBeGreaterThan(0.25);
    expect(vividGrade(OCEANIC, 30, 1, 0).shallowMix).toBeLessThan(0.05);
    expect(vividGrade(OCEANIC, 2, 0, 0).shallowMix).toBeLessThan(0.05);
    const [r, g, b] = vividGrade(OCEANIC, 2, 1, 0).shallowTint;
    expect(g).toBeGreaterThan(r);
    expect(b).toBeGreaterThan(r);
  });

  it('passes the glow-night strength through', () => {
    expect(vividGrade(OCEANIC, 5, 0, 0.7).glow).toBe(0.7);
  });
});

describe('UnderwaterPass vivid grade', () => {
  it('sets UW_VIVID with a grade and only recompiles on a change', () => {
    const pass = new UnderwaterPass(new THREE.PerspectiveCamera());
    const base: UnderwaterParams = {
      kd: OCEANIC,
      inscatter: [0.01, 0.05, 0.1],
      depth: 6,
      raySteps: 12,
    };
    pass.set(base);
    const v0 = pass.material.version;
    expect('UW_VIVID' in pass.material.defines).toBe(false);
    pass.set({ ...base, vivid: vividGrade(OCEANIC, 6, 1, 0) });
    expect('UW_VIVID' in pass.material.defines).toBe(true);
    const v1 = pass.material.version;
    expect(v1).toBe(v0 + 1);
    pass.set({ ...base, depth: 7, vivid: vividGrade(OCEANIC, 7, 1, 0) });
    expect(pass.material.version).toBe(v1);
    pass.set({ ...base, vivid: null });
    expect('UW_VIVID' in pass.material.defines).toBe(false);
    expect(pass.material.version).toBe(v1 + 1);
  });
});

describe('reefGlow', () => {
  it('never glows by day and fades through dusk', () => {
    for (const d of [0.6, 0.75, 1]) {
      expect(reefGlow(d, 0)).toBe(0);
      expect(reefGlow(d, 1)).toBe(0);
    }
    let prev = 0;
    for (let d = 0.6; d >= -1e-9; d -= 0.02) {
      const g = reefGlow(d, 0);
      expect(g).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = g;
    }
    expect(reefGlow(0, 0)).toBeCloseTo(0.6, 6);
    expect(reefGlow(0, 1)).toBeGreaterThanOrEqual(2);
  });
});

describe('sand, shallows and kelp', () => {
  it('patches the sand pale pink, green and dark rubble, within a quarter either way', () => {
    let pink = false;
    let green = false;
    let rubble = false;
    for (let x = 0; x <= 200; x += 2) {
      for (let y = 0; y <= 200; y += 2) {
        const m = sandPatch(x, y);
        for (const c of m) {
          expect(c).toBeGreaterThanOrEqual(0.75);
          expect(c).toBeLessThanOrEqual(1.25);
        }
        if (m[0] > 1.08 && m[0] >= m[1]) pink = true;
        if (m[1] > 1.06 && m[1] > m[0]) green = true;
        if (m.every((c) => c < 0.95)) rubble = true;
      }
    }
    expect({ pink, green, rubble }).toEqual({ pink: true, green: true, rubble: true });
  });

  it('brightens caustics in the shallows, fading to normal by 30 m', () => {
    expect(shallowCaustic(0)).toBeCloseTo(1.6, 6);
    expect(shallowCaustic(4)).toBeGreaterThan(1.3);
    expect(shallowCaustic(30)).toBeCloseTo(1, 6);
    expect(shallowCaustic(80)).toBeCloseTo(1, 6);
  });

  it('grows tall golden-olive kelp on rock and leaves it unchanged on sand', () => {
    const rock = kelpLook(true);
    expect(rock.scale).toBeGreaterThanOrEqual(1.4);
    expect(rock.rgb[0]).toBeGreaterThan(rock.rgb[2]);
    expect(rock.rgb[1]).toBeGreaterThan(rock.rgb[2]);
    expect(kelpLook(false)).toEqual({ scale: 1, rgb: [1, 1, 1] });
  });
});

describe('sand and shallows in the full-tier shader', () => {
  it('colours the sand and brightens shallow caustics only under UW_DETAIL', () => {
    const mat = new THREE.MeshStandardMaterial();
    patchUnderwaterMaterial(mat, createUwUniforms(), { surface: 'seabed' });
    const lib = THREE.ShaderLib.standard;
    const shader = {
      uniforms: {},
      vertexShader: lib.vertexShader,
      fragmentShader: lib.fragmentShader,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    mat.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
    const frag = shader.fragmentShader;
    const sand = frag.indexOf('diffuseColor.rgb *= uwSandPatch(');
    const shallow = frag.indexOf('uwC *= uwShallowCaustic(uwDepth)');
    expect(sand).toBeGreaterThan(0);
    expect(shallow).toBeGreaterThan(0);
    // Both sit inside a UW_DETAIL block: the nearest preceding #if names it.
    for (const at of [sand, shallow]) {
      const before = frag.slice(0, at);
      const opener = before.lastIndexOf('#if');
      expect(before.slice(opener, before.indexOf('\n', opener))).toContain('UW_DETAIL');
      expect(before.lastIndexOf('#endif')).toBeLessThan(opener);
    }
  });
});

describe('the bloom: starfield and nebula', () => {
  it('fills the particle pool on a glow night without a new draw', () => {
    expect(bloomParticles(false, 0)).toBe(600);
    expect(bloomParticles(true, 0)).toBe(1500);
    expect(bloomParticles(false, 1)).toBe(1500);
    expect(bloomParticles(true, 1)).toBe(1500);
    expect(bloomParticles(false, 0.5)).toBeGreaterThan(600);
    expect(bloomParticles(false, 0.5)).toBeLessThan(1500);
    expect(bloomParticles(false, NaN)).toBe(600);
  });

  it('colours the starfield cyan, teal, violet and magenta in about equal shares', () => {
    const rnd = mulberry32(99);
    const counts = BLOOM_HUES.map(() => 0);
    for (let i = 0; i < 1000; i++) {
      const rgb = bloomHue(rnd());
      const k = BLOOM_HUES.findIndex((h) => h.every((c, j) => c === rgb[j]));
      expect(k).toBeGreaterThanOrEqual(0);
      counts[k]!++;
    }
    expect(BLOOM_HUES).toHaveLength(4);
    for (const n of counts) {
      expect(n / 1000).toBeGreaterThanOrEqual(0.15);
      expect(n / 1000).toBeLessThanOrEqual(0.35);
    }
    const [cyan, teal, violet, magenta] = BLOOM_HUES;
    expect(cyan![2]).toBeGreaterThan(cyan![0]!); // blue-green, no red
    expect(teal![1]).toBeGreaterThan(teal![0]!);
    expect(violet![2]).toBeGreaterThan(violet![0]!); // more blue than red
    expect(magenta![0]).toBeGreaterThan(magenta![1]!); // red and blue over green
  });

  it('turns the far water indigo on a glow night and leaves it alone otherwise', () => {
    const [r, g, b] = nebulaVeil(1);
    expect(b).toBeGreaterThan(r);
    expect(r).toBeGreaterThan(g);
    expect(nebulaVeil(0)).toEqual([0, 0, 0]);
  });
});

/** Three's ACESFilmicToneMapping (r186) at an exposure: linear scene colour to linear display. */
function displayed(c: readonly number[], exposure: number): [number, number, number] {
  const [r, g, b] = c.map((v) => (v * exposure) / 0.6) as [number, number, number];
  const fit = (v: number) =>
    (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
  const i = [
    fit(0.59719 * r + 0.35458 * g + 0.04823 * b),
    fit(0.076 * r + 0.90834 * g + 0.01566 * b),
    fit(0.0284 * r + 0.13383 * g + 0.83777 * b),
  ] as const;
  const o = [
    1.60475 * i[0] - 0.53108 * i[1] - 0.07367 * i[2],
    -0.10208 * i[0] + 1.10813 * i[1] - 0.00605 * i[2],
    -0.00327 * i[0] - 0.07276 * i[1] + 1.07602 * i[2],
  ];
  return o.map((v) => Math.min(1, Math.max(0, v))) as [number, number, number];
}

describe('the glow-night water on screen', () => {
  /** Clear-night exposure: 1.05 × the night boost (1.7). */
  const NIGHT = 1.05 * 1.7;
  const add = (a: readonly number[], b: readonly number[]) => a.map((v, i) => v + b[i]!);

  it('shows deep indigo, not black and not royal blue, through the tone curve', () => {
    const [r, g, b] = displayed(nebulaVeil(1), NIGHT);
    expect(b).toBeGreaterThan(0.02);
    expect(b).toBeLessThan(0.05);
    expect(b).toBeGreaterThan(r);
    expect(r).toBeGreaterThan(g);
  });

  it('keeps the densest cloud, violet or teal, a dim blue-led wisp', () => {
    for (const hue of [0, 1]) {
      const [r, g, b] = displayed(add(nebulaVeil(1), nebulaCloud(hue, 1, 1)), NIGHT);
      expect(b).toBeLessThan(0.12);
      expect(b).toBeGreaterThan(Math.max(r, g));
    }
    expect(nebulaCloud(0.5, 1, 0)).toEqual([0, 0, 0]);
    expect(nebulaCloud(0.5, 0, 1)).toEqual([0, 0, 0]);
  });
});

describe('sunlitLevel', () => {
  it('is the sun on the water, dimmed by cloud, with no moonlight floor', () => {
    expect(sunlitLevel(1, 0)).toBe(1);
    expect(sunlitLevel(1, 1)).toBeCloseTo(0.45, 6);
    expect(sunlitLevel(0, 0)).toBe(0);
    expect(sunlitLevel(Number.NaN, 0)).toBe(0);
  });

  it('leaves the shallows untinted at night', () => {
    expect(vividGrade(OCEANIC, 3, sunlitLevel(0, 0.1), 0).shallowMix).toBe(0);
    expect(vividGrade(OCEANIC, 3, sunlitLevel(1, 0.1), 0).shallowMix).toBeGreaterThan(0.2);
  });

  it('is what the renderer grades the water with, not the light level and its moonlight floor', () => {
    const call =
      /vividGradeFor\(\s*this\.quality,\s*optics\.attenuation,\s*this\.stats\.cameraDepth,\s*([\w.]+),/.exec(
        RENDERER_SOURCE,
      );
    expect(call?.[1]).toBe('this.sunlit');
    // From the sun's own curve, which a fixed sun's sky-light level (with its floor) is not.
    expect(RENDERER_SOURCE).toMatch(
      /this\.sunlit = sunlitLevel\(\s*this\.lightState\?\.sunlight \?\? /,
    );
  });
});

describe('vividGradeFor', () => {
  it('grades the water on High and Ultra only; Low and Medium keep the base grade', () => {
    for (const q of ['low', 'medium'] as const)
      expect(vividGradeFor(q, OCEANIC, 6, 1, 1), q).toBeNull();
    for (const q of ['high', 'ultra'] as const)
      expect(vividGradeFor(q, OCEANIC, 6, 1, 1), q).toEqual(vividGrade(OCEANIC, 6, 1, 1));
  });

  it('is what the renderer grades the water with', () => {
    expect(RENDERER_SOURCE).toMatch(/vivid: vividGradeFor\(\s*this\.quality,/);
  });
});
