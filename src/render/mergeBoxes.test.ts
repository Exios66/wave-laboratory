import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { describe, expect, it } from 'vitest';
import { mergeBoxes } from './LabRenderer';

describe('mergeBoxes', () => {
  it('returns a lone box unchanged', () => {
    const g = new THREE.BoxGeometry(1, 1, 1);
    expect(mergeBoxes([g])).toBe(g);
  });

  it('keeps every triangle of plain boxes and stays indexed', () => {
    const a = new THREE.BoxGeometry(1, 2, 3).translate(5, 0, 0);
    const b = new THREE.BoxGeometry(1, 2, 3).translate(-5, 0, 0);
    const triangles = (a.index!.count + b.index!.count) / 3;
    const m = mergeBoxes([a, b]);
    expect(m.index).not.toBeNull();
    expect(m.index!.count / 3).toBe(triangles);
    m.computeBoundingBox();
    expect(m.boundingBox!.min.x).toBeCloseTo(-5.5);
    expect(m.boundingBox!.max.x).toBeCloseTo(5.5);
    expect(m.groups).toEqual([]);
  });

  it('merges rounded and plain boxes, colours included', () => {
    const plain = new THREE.BoxGeometry(6, 2.6, 2.4);
    const round = new RoundedBoxGeometry(4, 3, 4, 2, 0.2);
    for (const g of [plain, round]) {
      const n = g.getAttribute('position').count;
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(0.5), 3));
    }
    const count = (g: THREE.BufferGeometry) =>
      g.index ? g.index.count : g.getAttribute('position').count;
    const triangles = (count(plain) + count(round)) / 3;
    const m = mergeBoxes([plain, round]);
    expect(count(m) / 3).toBe(triangles);
    expect(m.getAttribute('color')).toBeDefined();
    expect(m.getAttribute('uv')).toBeDefined();
    expect(m.getAttribute('normal')).toBeDefined();
  });
});
