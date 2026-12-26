import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { SpriteLibrary, SpritePack } from '../scenery/sprites';
import type { SceneryFrame } from '../scenery/types';
import { buildLifeModels, LIFE_LOOKS, LIFE_NEAR } from './lifeModels';
import { SEABED_LOOKS, UNDERWATER_SPRITE_BUDGET, UnderwaterSceneryLayer } from './scenery';
import { LIFE_CODE, LIFE_VERTEX_BUDGET, type LifeKind, type LifeSpec } from './seabedLife';

const names = [
  ...Object.values(SEABED_LOOKS).flat(),
  ...Object.values(LIFE_LOOKS)
    .flat()
    .map((l) => l.model),
].flatMap((n) => [n, `${n}-far`]);

/** A stand-in pack: full models are finer boxes than far ones; the rig sways and dyes the top. */
function fakePack(): SpritePack {
  const models = new Map<string, THREE.BufferGeometry>();
  for (const n of names) {
    const k = n.endsWith('-far') ? 1 : 3;
    const g = new THREE.BoxGeometry(1, 1, 1, k, k, k).translate(0, 0.5, 0);
    const p = g.getAttribute('position');
    const rig = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) rig.fill(p.getY(i), i * 3, i * 3 + 2);
    g.setAttribute('aRig', new THREE.BufferAttribute(rig, 3));
    models.set(n, g);
  }
  return { models, map: new THREE.Texture(), normalMap: null };
}

const spec = (kind: LifeKind, x = 0, phase = 0.3): LifeSpec => ({
  kind,
  x,
  y: 0,
  yaw: 0.4,
  scale: 1,
  phase,
});
const flat = () => 20;

describe('seabed life models', () => {
  const pack = fakePack();

  it('stands every kind on the floor with its animation code and home', () => {
    for (const kind of Object.keys(LIFE_LOOKS) as LifeKind[]) {
      const geo = buildLifeModels([spec(kind, 5)], flat, pack, 0, 0);
      geo.computeBoundingBox();
      expect(geo.boundingBox!.min.y, kind).toBeCloseTo(-20.01, 3);
      const anim = geo.getAttribute('aAnim');
      for (let i = 0; i < anim.count; i++) {
        expect(Math.floor(anim.getX(i) + 1e-3), kind).toBe(LIFE_CODE[kind]);
        expect(anim.getZ(i)).toBe(5);
      }
      const max = Math.max(...geo.index!.array);
      expect(max).toBe(geo.getAttribute('position').count - 1);
    }
  });

  it('dyes only the tinted parts and lights only swaying tips', () => {
    const geo = buildLifeModels([spec('anemone')], flat, pack, 0, 0);
    const pos = geo.getAttribute('position');
    const col = geo.getAttribute('color');
    const glow = geo.getAttribute('aGlow');
    for (let i = 0; i < pos.count; i++) {
      const top = pos.getY(i) > -19.5;
      const spread = Math.abs(col.getX(i) - col.getY(i)) + Math.abs(col.getY(i) - col.getZ(i));
      if (!top && pos.getY(i) < -20) {
        expect(spread).toBeCloseTo(0, 5);
        expect(glow.getX(i) + glow.getY(i) + glow.getZ(i)).toBe(0);
      } else if (pos.getY(i) > -19.2) {
        expect(spread).toBeGreaterThan(0.05);
        expect(glow.getX(i) + glow.getY(i) + glow.getZ(i)).toBeGreaterThan(0);
      }
    }
  });

  it('uses the far model beyond the near range', () => {
    const count = (x: number) =>
      buildLifeModels([spec('brain', x)], flat, pack, 0, 0).getAttribute('position').count;
    expect(count(LIFE_NEAR + 1)).toBeLessThan(count(LIFE_NEAR - 1));
  });

  it('keeps the nearest pieces that fit the vertex budget', () => {
    const many = Array.from({ length: 12_000 }, (_, i) => spec('tube', 30 + i * 0.001, i / 12_000));
    const geo = buildLifeModels(many, flat, pack, 0, 0);
    expect(geo.getAttribute('position').count).toBeLessThanOrEqual(LIFE_VERTEX_BUDGET);
    expect(geo.userData.pieces).toBeGreaterThan(1000);
    expect(geo.userData.pieces).toBeLessThan(many.length);
    expect(geo.userData.reefPieces).toBe(geo.userData.pieces);
  });
});

describe('the seabed drawn from the pack', () => {
  const frame = (over: Partial<SceneryFrame>): SceneryFrame => {
    const camera = new THREE.PerspectiveCamera(50, 1.6, 0.1, 5000);
    camera.position.set(60, -12, 50);
    return {
      t: 1,
      wallT: 1,
      camera,
      daylight: 1,
      sunDir: new THREE.Vector3(0.3, 0.8, 0.2),
      windSpeed: 6,
      windDirectionDeg: 30,
      hs: 1,
      underwater: true,
      waterDepth: 20,
      tier: 'full',
      ...over,
    } as SceneryFrame;
  };

  it('swaps the simple shapes for the models, keeps the counts and stays within budget', () => {
    let ready = false;
    const pack = fakePack();
    const layer = new UnderwaterSceneryLayer();
    layer.setSprites({ get: () => (ready ? pack : null) } as unknown as SpriteLibrary);
    layer.update(frame({}));
    const plants = layer.plantCount;
    const life = layer.lifeCount;
    expect(plants).toBeGreaterThan(100);
    expect(layer.object.getObjectByName('underwater-plants')).toBeDefined();

    ready = true;
    layer.setShadow({ texture: new THREE.Texture(), matrix: new THREE.Matrix4() });
    layer.update(frame({}));
    expect(layer.object.getObjectByName('underwater-plants')).toBeUndefined();
    expect(layer.object.getObjectByName('underwater-seagrass')).toBeDefined();
    expect(layer.plantCount).toBe(plants);
    expect(layer.lifeCount).toBe(life);
    expect(layer.activeDrawCalls).toBeGreaterThan(7);
    expect(layer.activeDrawCalls).toBeLessThanOrEqual(UNDERWATER_SPRITE_BUDGET.full);
    layer.object.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if ((o as THREE.Mesh).isMesh) expect(m!.defines).toHaveProperty('UW_SHADOW');
    });

    // Mid tier: only the far models, none of the merged life.
    layer.update(frame({ tier: 'mid' }));
    expect(layer.activeDrawCalls).toBeLessThanOrEqual(UNDERWATER_SPRITE_BUDGET.mid);
    for (const o of layer.object.children as THREE.InstancedMesh[])
      if (o.isInstancedMesh && o.visible && o.count > 0) expect(o.name).toMatch(/-far$/);

    // The pack's geometries are the library's to dispose of.
    let disposed = false;
    pack.models.get('rock-a')!.addEventListener('dispose', () => (disposed = true));
    layer.dispose();
    expect(disposed).toBe(false);
  });
});
