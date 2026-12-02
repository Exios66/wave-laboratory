import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { VesselTypeSchema } from '../../schema/experiment';
import { createVesselDefinition } from '../../vessel/definition';
import {
  bridgeHouse,
  containerColor,
  containerGrid,
  CONTAINER_COLORS,
  paintBox,
  WALL_UV,
  WINDOW_TILES,
  deckRing,
  detailKit,
  glowData,
  plateNormalData,
  railGeometry,
  railHeight,
  setVesselNight,
  VesselDetail,
  windowLight,
  windowTextureData,
  worldUvs,
} from './detail';

const TYPES = VesselTypeSchema.options;

describe('vessel detail', () => {
  it('weathers deckhouse walls below the windows only', () => {
    const size = 256;
    const { color } = windowTextureData(size);
    const tile = size / WINDOW_TILES;
    const at = (u: number, v: number, t = 0) => {
      const x = Math.floor(t * tile + u * tile);
      const y = Math.floor(t * tile + v * tile);
      return color[(y * size + x) * 4]!;
    };
    // Under the panes some columns carry grime; between the panes the wall stays clean.
    let dirty = 0;
    for (let t = 0; t < WINDOW_TILES; t++) {
      for (let k = 0; k < 18; k++) if (at(0.14 + k * 0.015, 0.38, t) < 236) dirty++;
    }
    expect(dirty).toBeGreaterThan(8);
    for (let t = 0; t < WINDOW_TILES; t++) expect(at(0.5, 0.3, t)).toBeGreaterThanOrEqual(236);
    // The plain-wall texel that funnels and roofs sample is plain wall, not glass or grime.
    const [wu, wv] = WALL_UV;
    const plain = color[(Math.floor(wv * size) * size + Math.floor(wu * size)) * 4]!;
    expect(plain).toBeGreaterThanOrEqual(236);
  });

  it('the deck ring follows the deck edge inside the beam', () => {
    const def = createVesselDefinition('cargo-ship');
    const ring = deckRing(def, 0.3);
    expect(ring.length).toBeGreaterThan(10);
    const xs = ring.map((q) => q[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(def.length * 0.8);
    for (const q of ring) expect(Math.abs(q[1])).toBeLessThanOrEqual(def.beam / 2 - 0.3 + 1e-6);
    // Starboard first (y ≤ 0), then port (y ≥ 0): one crossing at the bow, one at the stern.
    let crossings = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]![1];
      const b = ring[(i + 1) % ring.length]![1];
      if (Math.sign(a) !== Math.sign(b) && a !== 0 && b !== 0) crossings++;
    }
    expect(crossings).toBeLessThanOrEqual(2);
  });

  it('builds railings of sensible height', () => {
    const def = createVesselDefinition('trawler');
    const geo = railGeometry(deckRing(def, 0.3), railHeight(def.length), 1.6)!;
    expect(geo).not.toBeNull();
    geo.computeBoundingBox();
    const top = Math.max(...deckRing(def, 0.3).map((q) => q[2]));
    expect(geo.boundingBox!.max.y).toBeGreaterThan(top + 0.5);
    expect(geo.boundingBox!.max.y).toBeLessThan(top + 1.3);
    expect(railHeight(8)).toBeGreaterThanOrEqual(0.6);
    expect(railHeight(300)).toBeLessThanOrEqual(1.1);
  });

  it('colours containers deterministically and with variety', () => {
    const c = { x: 10, y: 2.9, z: 12 };
    expect(containerColor('a', c)).toBe(containerColor('a', c));
    const seen = new Set<number>();
    for (let i = 0; i < 40; i++) seen.add(containerColor('ship', { x: i * 6.1, y: 0, z: 10 }));
    expect(seen.size).toBeGreaterThan(4);
    for (const s of seen) expect(CONTAINER_COLORS).toContain(s);
  });

  it('spreads every livery across a shipload of containers', () => {
    const count = new Map<number, number>();
    for (let i = 0; i < 12; i++) {
      for (let j = 0; j < 7; j++) {
        for (let k = 0; k < 3; k++) {
          const c = containerColor('vessel-1', { x: i * 6.1, y: j * 2.44, z: 12 + k * 2.6 });
          count.set(c, (count.get(c) ?? 0) + 1);
        }
      }
    }
    expect(count.size).toBe(CONTAINER_COLORS.length);
    for (const n of count.values()) expect(n).toBeLessThan(252 * 0.25);
  });

  it('splits a cargo block into a grid of containers', () => {
    const block = { center: { x: 10, y: 0, z: 13 }, size: { x: 12.2, y: 17.1, z: 7.8 } };
    const boxes = containerGrid('ship', block);
    // 2 × 7 × 3 slots, a few top-tier ones left empty.
    expect(boxes.length).toBeLessThanOrEqual(42);
    expect(boxes.length).toBeGreaterThan(36);
    const lower = boxes.filter((b) => b.center.z < 15);
    expect(lower.length).toBe(28);
    for (const b of boxes) {
      expect(b.size.x).toBeGreaterThan(5.9);
      expect(b.size.x).toBeLessThan(6.1);
      expect(b.size.y).toBeLessThan(2.44);
      expect(Math.abs(b.center.x - 10) + b.size.x / 2).toBeLessThanOrEqual(6.1 + 1e-9);
      expect(Math.abs(b.center.y) + b.size.y / 2).toBeLessThanOrEqual(8.55 + 1e-9);
      expect(b.shade).toBeGreaterThanOrEqual(0.82);
      expect(b.shade).toBeLessThanOrEqual(1.08);
      expect(b.fade).toBeGreaterThanOrEqual(0);
      expect(b.fade).toBeLessThan(0.5);
    }
    expect(containerGrid('ship', block)).toEqual(boxes);
  });

  it('keeps a single container whole', () => {
    const block = { center: { x: 1, y: 2, z: 3 }, size: { x: 6.06, y: 2.44, z: 2.59 } };
    const [only, ...rest] = containerGrid('barge', block);
    expect(rest).toEqual([]);
    expect(only!.center).toEqual(block.center);
    expect(only!.size).toEqual(block.size);
  });

  it('shades a painted box darker toward its foot', () => {
    const geo = new THREE.BoxGeometry(6, 2.6, 2.4);
    paintBox(geo, 0xffffff, { ao: 0.3 });
    const pos = geo.getAttribute('position');
    const col = geo.getAttribute('color');
    for (let i = 0; i < pos.count; i++) {
      expect(col.getX(i)).toBeCloseTo(pos.getY(i) > 0 ? 1 : 0.7);
    }
  });

  it('maps box UVs in metres and puts roofs on plain wall', () => {
    const geo = new THREE.BoxGeometry(11.2, 5.6, 4);
    worldUvs(geo, 2.8, 2.8, [0.1, 0.2]);
    const uv = geo.getAttribute('uv');
    const nor = geo.getAttribute('normal');
    let maxV = 0;
    for (let i = 0; i < uv.count; i++) {
      if (Math.abs(nor.getY(i)) > 0.9) {
        expect(uv.getX(i)).toBeCloseTo(0.1);
        expect(uv.getY(i)).toBeCloseTo(0.2);
      } else {
        maxV = Math.max(maxV, uv.getY(i));
      }
    }
    expect(maxV).toBeCloseTo(2);
  });

  it('gives each type the kit that suits it, within a few draw calls', () => {
    for (const type of TYPES) {
      const def = createVesselDefinition(type);
      const detail = new VesselDetail(def, `v-${type}`, { rail: 0xffffff });
      let draws = 0;
      detail.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh || (o as THREE.Sprite).isSprite) draws++;
      });
      expect(draws, type).toBeLessThanOrEqual(11);
      const kit = detailKit(type);
      if (!kit.rails && !kit.radar) expect(detail.materials, type).toHaveLength(0);
      detail.update(1);
    }
    expect(detailKit('submarine').rails).toBeNull();
    expect(detailKit('sloop-yacht').rails).toBeNull();
    expect(detailKit('pirate-ship').rails).toBe('wood');
    expect(bridgeHouse(createVesselDefinition('cargo-ship'))).not.toBeNull();
  });

  it('builds tiling textures of the right size, with lit windows only at night', () => {
    const win = windowTextureData(64);
    expect(win.color.length).toBe(64 * 64 * 4);
    let lit = 0;
    for (let i = 0; i < win.glow.length; i += 4) if (win.glow[i]! > 0) lit++;
    expect(lit).toBeGreaterThan(0);
    expect(plateNormalData(32).length).toBe(32 * 32 * 4);
    expect(glowData(16)[(8 * 16 + 8) * 4 + 3]).toBeGreaterThan(200);
    setVesselNight(0, 0);
    expect(windowLight.value).toBe(0);
    setVesselNight(1, 0);
    expect(windowLight.value).toBeGreaterThan(1);
  });
});
