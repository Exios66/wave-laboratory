import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { SceneryFrame } from '../scenery/types';
import { HOME_REEF, HOME_REEF_CREST, homeReefCrest } from './seafloor';
import { buildPlantGeometry } from './uwGeometry';
import { MarineParticles, particleSparkle } from './uwParticles';
import { backlitGain } from './uwMaterials';
import {
  kelpSwayAngle,
  reefsNear,
  seabedDepthAt,
  SUNKEN_AVENGER_SITE,
  UNDERWATER_BUDGET,
  underwaterAtmosphere,
  underwaterFeaturesInCell,
  underwaterFeaturesNear,
  UnderwaterSceneryLayer,
} from './scenery';

function makeFrame(overrides: Partial<SceneryFrame> = {}): SceneryFrame {
  return {
    t: 25,
    dt: 0.016,
    wallT: 25,
    camera: new THREE.PerspectiveCamera(),
    calm: 1,
    daylight: 0.9,
    timeOfDay: 11,
    sunDir: new THREE.Vector3(0, 1, 0),
    windSpeed: 5,
    windDirectionDeg: 0,
    hs: 1.2,
    vessels: [],
    vesselPositions: [],
    underwater: true,
    cameraDepth: 6,
    waterDepth: 20,
    waterType: 'oceanic-i',
    tier: 'full',
    ...overrides,
  };
}

describe('underwater scenery placement & atmosphere', () => {
  it('places deterministic kelp, coral and the sunken TBM Avenger easter egg', () => {
    const a = underwaterFeaturesNear(0, 0, 300);
    const b = underwaterFeaturesNear(0, 0, 300);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(0);
    const avenger = a.find((f) => f.id === 'wreck:avenger:flight19');
    expect(avenger).toBeDefined();
    expect(avenger?.x).toBe(SUNKEN_AVENGER_SITE.x);
    expect(avenger?.y).toBe(SUNKEN_AVENGER_SITE.y);
  });

  it('guarantees authored features within a short swim anywhere in the grid', () => {
    for (const [x, y] of [
      [0, 0],
      [800, -600],
      [-1500, 1200],
    ] as const) {
      const near = underwaterFeaturesNear(x, y, 220);
      expect(near.length).toBeGreaterThan(0);
    }
    expect(seabedDepthAt(100, -50)).toBeGreaterThanOrEqual(8);
    expect(Math.abs(kelpSwayAngle(3.2, 2.0, 7))).toBeGreaterThan(0);
  });

  it('computes stronger caustics by day in clear water and stronger bioluminescence at night', () => {
    const dayClear = underwaterAtmosphere('oceanic-i', 1, 4);
    const nightTurbid = underwaterAtmosphere('coastal-9', 0, 4);
    expect(dayClear.causticStrength).toBeGreaterThan(nightTurbid.causticStrength);
    expect(nightTurbid.bioStrength).toBeGreaterThan(dayClear.bioStrength);
  });

  it('includes sunken trawlers and avengers across cells', () => {
    let wrecks = 0;
    for (let iy = -20; iy <= 20; iy++) {
      for (let ix = -20; ix <= 20; ix++) {
        for (const f of underwaterFeaturesInCell(ix, iy)) {
          if (f.kind === 'wreck-trawler' || f.kind === 'wreck-avenger') wrecks++;
        }
      }
    }
    expect(wrecks).toBeGreaterThan(2);
  });
});

describe('flora density and depth', () => {
  it('puts seagrass in every cell on a shelf (no empty cells)', () => {
    for (let iy = -8; iy <= 8; iy++) {
      for (let ix = -8; ix <= 8; ix++) {
        const kinds = new Set(underwaterFeaturesInCell(ix, iy, 20).map((f) => f.kind));
        expect(kinds.has('grass')).toBe(true);
      }
    }
  });

  it('stands every feature on the floor that follows env.depth, and none in blue water', () => {
    for (const envDepth of [8, 20, 45]) {
      for (const f of underwaterFeaturesNear(0, 0, 300, envDepth)) {
        expect(f.depth).toBeCloseTo(seabedDepthAt(f.x, f.y, envDepth), 9);
        expect(Math.abs(f.depth - envDepth)).toBeLessThanOrEqual(5.001);
      }
    }
    expect(underwaterFeaturesNear(0, 0, 400, 4000)).toEqual([]);
  });
});

describe('UnderwaterSceneryLayer', () => {
  it('costs 0 draw calls above water and respects tier draw-call caps when submerged', () => {
    const layer = new UnderwaterSceneryLayer();
    layer.update(makeFrame({ underwater: false }));
    expect(layer.activeDrawCalls).toBe(0);

    for (const waterDepth of [20, 4000]) {
      for (const tier of ['lite', 'mid', 'full'] as const) {
        layer.update(makeFrame({ underwater: true, tier, waterDepth }));
        expect(layer.activeDrawCalls).toBeGreaterThanOrEqual(1);
        expect(layer.activeDrawCalls).toBeLessThanOrEqual(UNDERWATER_BUDGET[tier]);
      }
    }
    // Back at the surface: nothing drawn again.
    layer.update(makeFrame({ underwater: false }));
    expect(layer.activeDrawCalls).toBe(0);
    layer.dispose();
  });

  it('draws the full shelf set on full, and only particulate in blue water on lite', () => {
    const layer = new UnderwaterSceneryLayer();
    layer.update(makeFrame({ tier: 'full', waterDepth: 20 }));
    expect(layer.activeDrawCalls).toBeGreaterThanOrEqual(4);
    layer.update(makeFrame({ tier: 'lite', waterDepth: 4000 }));
    expect(layer.activeDrawCalls).toBe(1);
    layer.dispose();
  });

  it('fades anemone tentacles as they shrink below a pixel, sized from the screen', () => {
    const layer = new UnderwaterSceneryLayer();
    let life: THREE.Mesh | undefined;
    layer.object.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m?.defines && 'SEABED_LIFE' in m.defines) life = o as THREE.Mesh;
    });
    const mat = life!.material as THREE.MeshStandardMaterial;
    const shader = {
      uniforms: {} as Record<string, { value: number }>,
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    };
    mat.onBeforeCompile(shader as never, null as never);
    expect(shader.vertexShader).toContain('tentacleFade(');
    expect(shader.fragmentShader).toMatch(/>= vLifeFade\) discard;/);
    // Pixels per metre at unit distance: half the screen height over tan(half the fov).
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1000);
    layer.update(makeFrame({ camera, heightPx: 720 }));
    expect(shader.uniforms.uLifePx!.value).toBeCloseTo(360 / Math.tan((25 * Math.PI) / 180), 3);
    // With no screen size known nothing fades.
    layer.update(makeFrame({ camera }));
    expect(shader.uniforms.uLifePx!.value).toBeGreaterThan(1e5);
    layer.dispose();
  });
});

describe('island reef shelves in deep water', () => {
  it('puts flora, rocks and coral on the shelf around an island and nothing in open sea', () => {
    const reefs = reefsNear(500, 800, { home: false });
    expect(reefs.length).toBeGreaterThan(0);
    const here = underwaterFeaturesNear(reefs[0]!.x, reefs[0]!.y, 200, 4000, reefs);
    expect(here.length).toBeGreaterThan(5);
    expect(here.some((f) => f.kind === 'coral' || f.kind === 'rock')).toBe(true);
    for (const f of here) expect(f.depth).toBeLessThanOrEqual(60);
    // Far from every island and the home reef the deep sea stays blue water.
    let open = 0;
    for (let a = 0; a < 360; a += 3) {
      const x = 3000 * Math.cos(a);
      const y = 3000 * Math.sin(a);
      const near = reefsNear(x, y);
      if (near.length > 0) continue;
      open++;
      expect(underwaterFeaturesNear(x, y, 130, 4000, near)).toEqual([]);
    }
    expect(open).toBeGreaterThan(0);
    // Islands off: no reefs, so no features even beside an island.
    expect(underwaterFeaturesNear(reefs[0]!.x, reefs[0]!.y, 200, 4000, [])).toEqual([]);
  });

  it('draws the floor layers near a reef when islands are on, and only particulate otherwise', () => {
    const reefs = reefsNear(500, 800, { home: false });
    const r = reefs[0]!;
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(r.x + r.radius * 1.8 + 40, -3, -r.y);
    const layer = new UnderwaterSceneryLayer();
    layer.update(makeFrame({ camera: cam, waterDepth: 4000, islands: true, tier: 'full' }));
    expect(layer.activeDrawCalls).toBeGreaterThanOrEqual(4);
    expect(layer.activeDrawCalls).toBeLessThanOrEqual(UNDERWATER_BUDGET.full);
    layer.update(makeFrame({ camera: cam, waterDepth: 4000, islands: false, tier: 'full' }));
    expect(layer.activeDrawCalls).toBe(1);
    layer.dispose();
  });
});

describe('home reef under the default start', () => {
  it('lowers the home reef under the deepest hull in the experiment', () => {
    const shallow = reefsNear(0, 0, { islands: false, draft: 7 }).find(
      (r) => r.kind === 'seamount',
    )!;
    const deep = reefsNear(0, 0, { islands: false, draft: 21 }).find((r) => r.kind === 'seamount')!;
    expect(shallow.crest).toEqual(homeReefCrest(7));
    // Sunk to the deepest crest that still keeps its life, more than a draft under the VLCC.
    expect(deep.crest).toEqual(homeReefCrest(21));
    expect(deep.crest![0]).toBeGreaterThanOrEqual(2 * 21);
  });

  it('has flora, rocks, coral and the Avenger site on the seamount in the default 4000 m sea', () => {
    const reefs = reefsNear(0, 0, { islands: false });
    expect(reefs).toContainEqual({ ...HOME_REEF, crest: HOME_REEF_CREST });
    const near = underwaterFeaturesNear(0, 0, 200, 4000, reefs);
    const kinds = new Set(near.map((f) => f.kind));
    for (const k of ['kelp', 'grass', 'rock', 'coral', 'wreck-avenger'] as const) {
      expect(kinds.has(k)).toBe(true);
    }
    for (const f of near) expect(f.depth).toBeLessThanOrEqual(HOME_REEF_CREST[1] + 3);
  });

  it('lights the reef at night and never by day', () => {
    const layer = new UnderwaterSceneryLayer();
    layer.update(makeFrame({ waterDepth: 4000, islands: false, tier: 'full', daylight: 0.9 }));
    expect(layer.lifeGlow).toBe(0);
    layer.update(makeFrame({ waterDepth: 4000, islands: false, tier: 'full', daylight: 0 }));
    expect(layer.lifeGlow).toBeCloseTo(0.6, 6);
    layer.dispose();
  });

  it('fills the water with the starfield on a glow night over blue water, in the same draws', () => {
    const layer = new UnderwaterSceneryLayer();
    const blue = (glowNight: number) => {
      const f = makeFrame({
        waterDepth: 4000,
        islands: false,
        tier: 'full',
        daylight: 0,
        glowNight,
      });
      f.camera.position.set(5000, -8, -5000);
      layer.update(f);
      return { specks: layer.speckCount, calls: layer.activeDrawCalls, life: layer.lifeCount };
    };
    const plain = blue(0);
    const glow = blue(1);
    expect(plain.specks).toBe(1500);
    expect(glow.specks).toBe(1500);
    expect(glow.calls).toBe(plain.calls);
    expect(glow.life).toBe(0);
    // On the shelf the bloom fills the pool from the base 600.
    const shelf = (glowNight: number) => {
      layer.update(
        makeFrame({ waterDepth: 4000, islands: false, tier: 'full', daylight: 0, glowNight }),
      );
      return { specks: layer.speckCount, calls: layer.activeDrawCalls };
    };
    const shelfPlain = shelf(0);
    const shelfGlow = shelf(1);
    expect(shelfPlain.specks).toBe(600);
    expect(shelfGlow.specks).toBe(1500);
    expect(shelfGlow.calls).toBe(shelfPlain.calls);
    layer.dispose();
  });

  it('counts the reef pieces it draws on the full tier, and none below', () => {
    const layer = new UnderwaterSceneryLayer();
    layer.update(makeFrame({ waterDepth: 4000, islands: false, tier: 'full' }));
    expect(layer.reefLifeCount).toBeGreaterThan(0);
    expect(layer.reefLifeCount).toBeLessThan(layer.lifeCount);
    layer.update(makeFrame({ waterDepth: 4000, islands: false, tier: 'mid' }));
    expect(layer.reefLifeCount).toBe(0);
    expect(layer.lifeCount).toBe(0);
    layer.dispose();
  });

  it('glows brighter on a glow night', () => {
    const layer = new UnderwaterSceneryLayer();
    layer.update(
      makeFrame({ waterDepth: 4000, islands: false, tier: 'full', daylight: 0, glowNight: 1 }),
    );
    expect(layer.lifeGlow).toBeCloseTo(2.2, 6);
    layer.update(
      makeFrame({ waterDepth: 4000, islands: false, tier: 'full', daylight: 1, glowNight: 1 }),
    );
    expect(layer.lifeGlow).toBe(0);
    layer.dispose();
  });

  it('redraws the floor deeper when a deeper-draft ship joins the experiment', () => {
    const layer = new UnderwaterSceneryLayer();
    const floorY = () => {
      const mesh = layer.object.getObjectByName('underwater-seabed') as THREE.Mesh;
      const p = mesh.geometry.getAttribute('position');
      let sum = 0;
      for (let i = 0; i < p.count; i++) sum += p.getY(i);
      return sum / p.count;
    };
    layer.update(makeFrame({ waterDepth: 4000, islands: false, tier: 'full', deepestDraft: 7 }));
    const feeder = floorY();
    expect(feeder).toBeLessThan(-HOME_REEF_CREST[0] + 3);
    layer.update(makeFrame({ waterDepth: 4000, islands: false, tier: 'full', deepestDraft: 21 }));
    expect(floorY()).toBeLessThan(feeder - 20);
    layer.dispose();
  });

  it('keeps the floor it built when the draft is not a number, instead of rebuilding it every frame', () => {
    const layer = new UnderwaterSceneryLayer();
    const written = () =>
      (
        (layer.object.getObjectByName('underwater-seabed') as THREE.Mesh).geometry.getAttribute(
          'position',
        ) as THREE.BufferAttribute
      ).version;
    layer.update(
      makeFrame({ waterDepth: 4000, islands: false, tier: 'full', deepestDraft: Number.NaN }),
    );
    const first = written();
    layer.update(
      makeFrame({ waterDepth: 4000, islands: false, tier: 'full', deepestDraft: Number.NaN }),
    );
    expect(written()).toBe(first);
    layer.dispose();
  });

  it('leaves the plankton bloom off below High, even on a glow night', () => {
    const bloomOn = (tier: 'full' | 'mid') => {
      const layer = new UnderwaterSceneryLayer();
      layer.update(makeFrame({ tier, daylight: 0, timeOfDay: 3, glowNight: 1, waterDepth: 4000 }));
      let bloom = -1;
      layer.object.traverse((o) => {
        const u = ((o as THREE.Points).material as THREE.ShaderMaterial | undefined)?.uniforms;
        if ((o as THREE.Points).isPoints && u?.uBloom) bloom = u.uBloom.value as number;
      });
      layer.dispose();
      return bloom;
    };
    expect(bloomOn('mid')).toBe(0);
    expect(bloomOn('full')).toBe(1);
  });

  it('draws the floor layers at the default start with islands off, within budget', () => {
    const layer = new UnderwaterSceneryLayer();
    for (const tier of ['full', 'mid', 'lite'] as const) {
      layer.update(makeFrame({ waterDepth: 4000, islands: false, tier }));
      expect(layer.activeDrawCalls).toBeGreaterThanOrEqual(1);
      expect(layer.activeDrawCalls).toBeLessThanOrEqual(UNDERWATER_BUDGET[tier]);
    }
    layer.update(makeFrame({ waterDepth: 4000, islands: false, tier: 'full' }));
    expect(layer.activeDrawCalls).toBeGreaterThanOrEqual(4);
    layer.dispose();
  });
});

describe('plant detail', () => {
  it('marks each vertex with its position across the blade, from -1 to 1', () => {
    const geo = buildPlantGeometry();
    const across = geo.getAttribute('aAcross');
    expect(across).toBeDefined();
    expect(across.itemSize).toBe(1);
    expect(across.count).toBe(geo.getAttribute('position').count);
    const v = Array.from(across.array as Float32Array);
    expect(Math.min(...v)).toBe(-1);
    expect(Math.max(...v)).toBe(1);
  });

  it('lights blades from behind only in daylight, toward the sun', () => {
    expect(backlitGain(0, 1)).toBe(0);
    expect(backlitGain(1, 0)).toBe(0);
    expect(backlitGain(1, 1)).toBeGreaterThan(0);
    expect(backlitGain(1, 1)).toBeLessThanOrEqual(1);
    expect(backlitGain(0.5, 1)).toBeLessThan(backlitGain(1, 1));
  });
});

describe('shared underwater uniforms', () => {
  it('zeroes the caustic light when the camera surfaces, so hulls show none from above', () => {
    const layer = new UnderwaterSceneryLayer();
    layer.setEnabled(true);
    layer.update(makeFrame({ underwater: true }));
    expect(layer.uniforms.uUwCaustic.value).toBeGreaterThan(0);
    layer.update(makeFrame({ underwater: false }));
    expect(layer.uniforms.uUwCaustic.value).toBe(0);
    layer.update(makeFrame({ underwater: true }));
    layer.setEnabled(false);
    layer.update(makeFrame({ underwater: true }));
    expect(layer.uniforms.uUwCaustic.value).toBe(0);
    layer.dispose();
  });
});

describe('hull shadow on the scenery', () => {
  it('switches the shadow test on every scenery material and back off', () => {
    const layer = new UnderwaterSceneryLayer();
    const texture = new THREE.Texture();
    const matrix = new THREE.Matrix4().makeTranslation(1, 2, 3);
    const mats = () => {
      const out = new Set<THREE.Material>();
      layer.object.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (m && (o as THREE.Mesh).isMesh) out.add(m as THREE.Material);
      });
      return [...out];
    };
    layer.setShadow({ texture, matrix });
    expect(layer.uniforms.uUwShadow.value).toBe(texture);
    expect(layer.uniforms.uUwShadowMatrix.value.equals(matrix)).toBe(true);
    for (const m of mats()) expect(m.defines).toHaveProperty('UW_SHADOW');
    layer.setShadow(null);
    for (const m of mats()) expect(m.defines ?? {}).not.toHaveProperty('UW_SHADOW');
    layer.dispose();
  });
});

describe('lit particles', () => {
  it('adds particle detail only when asked, and removes it again', () => {
    const p = new MarineParticles(16);
    const defines = () => (p.points.material as THREE.ShaderMaterial).defines ?? {};
    expect(defines()).not.toHaveProperty('UW_PARTICLE_DETAIL');
    p.setDetail(true);
    expect(defines()).toHaveProperty('UW_PARTICLE_DETAIL');
    p.setDetail(false);
    expect(defines()).not.toHaveProperty('UW_PARTICLE_DETAIL');
    p.dispose();
  });

  it('sparkles only in daylight, never while the plankton glows, and at most fully', () => {
    expect(particleSparkle(0, 1, false)).toBe(0);
    expect(particleSparkle(1, 0.8, true)).toBe(0);
    expect(particleSparkle(1, 0.8, false)).toBeCloseTo(0.8, 9);
    expect(particleSparkle(2, 2, false)).toBe(1);
  });
});

describe('reef reach', () => {
  it('fades the life mesh out short of its reach, discarding faded pieces by dither', () => {
    const layer = new UnderwaterSceneryLayer();
    layer.update(makeFrame({ waterDepth: 4000, islands: false, tier: 'full', daylight: 0.9 }));
    expect(layer.lifeFar).toBeGreaterThan(20);
    expect(layer.lifeFar).toBeLessThanOrEqual(70);
    const mesh = layer.object.getObjectByName('underwater-life') as THREE.Mesh;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    const shader = {
      uniforms: {},
      defines: {},
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect((shader.uniforms as Record<string, { value: number }>).uLifeFar!.value).toBe(
      layer.lifeFar,
    );
    expect(shader.vertexShader).toContain('vLifeFade = lifeFade(');
    expect(shader.fragmentShader).toMatch(/if \(.*vLifeFade.*\) discard;/);
    layer.dispose();
  });
});
