import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Basin } from '../../ocean/basin/basin';
import { BasinSchema } from '../../schema/experiment';
import { BasinView, packWater, ruling } from './BasinView';

const E = { gravity: 9.81, waterDensity: 1025 };
const basin = (o: object = {}) =>
  new Basin(BasinSchema.parse({ length: 60, width: 20, depth: 2, ...o }), E);

describe('BasinView', () => {
  it('stands where the physics has it, whichever way it points', () => {
    for (const headingDeg of [0, 90, 215]) {
      const { info } = basin({ x: 30, y: -12, headingDeg });
      const view = new BasinView();
      view.set(info);
      view.object.updateMatrixWorld(true);
      // Child space runs along +x and across −z from the near corner; y' = 0 is on the right.
      const at = (along: number, across: number) =>
        view.object.localToWorld(new THREE.Vector3(along, 0, -across));
      const centre = at(30, 10);
      expect(centre.x).toBeCloseTo(30);
      expect(-centre.z).toBeCloseTo(-12);
      const far = at(60, 10);
      expect(far.x).toBeCloseTo(30 + 30 * info.dirX);
      expect(-far.z).toBeCloseTo(-12 + 30 * info.dirY);
      const left = at(30, 20);
      expect(left.x).toBeCloseTo(30 - 10 * info.dirY);
      expect(-left.z).toBeCloseTo(-12 + 10 * info.dirX);
      view.dispose();
    }
  });

  it('knows which points of the world lie in it', () => {
    const { info } = basin({ x: 30, y: -12, headingDeg: 0 }); // 60 m north–south, 20 m across
    const view = new BasinView();
    expect(view.at(30, -12)).toBeNull();
    view.set(info);
    expect(view.at(30, 17)).toBe(info);
    expect(view.at(39, -12)).toBe(info);
    expect(view.at(30, 19)).toBeNull();
    expect(view.at(41, -12)).toBeNull();
    view.dispose();
  });

  it('leaves the ocean whole without a basin', () => {
    const view = new BasinView();
    view.set(basin().info);
    expect(view.on).toBe(true);
    view.set(null);
    expect(view.on).toBe(false);
    expect(view.object.children).toHaveLength(0);
    expect(view.half.x).toBeLessThan(0);
  });

  it('packs elevation, white water and bed for the shader', () => {
    const out = new Float32Array(8);
    packWater(
      { t: 0, water: new Float32Array([1, 0.5, 2, 0.25]) },
      new Float32Array([-3, -4]),
      out,
    );
    expect([...out]).toEqual([1, 0.5, -3, 0, 2, 0.25, -4, 0]);
  });

  it('rules the bed in round lengths', () => {
    expect(ruling(160)).toBe(10);
    expect(ruling(260)).toBe(20);
    expect(ruling(12)).toBe(1);
  });
});
