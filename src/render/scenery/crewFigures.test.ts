import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  braced,
  CrewFigures,
  dress,
  hipDrop,
  JOINTS,
  leftGrip,
  standing,
  walking,
} from './crewFigures';
import type { SpritePack } from './sprites';

/** How far below the hip a foot is, and how far ahead. */
const foot = (swing: number, knee: number): [number, number] => [
  0.43 * Math.sin(swing) + 0.5 * Math.sin(swing - knee),
  0.43 * Math.cos(swing) + 0.5 * Math.cos(swing - knee),
];

describe('crew poses', () => {
  it('stand with straight legs and the feet on the deck', () => {
    expect(hipDrop(standing())).toBeCloseTo(0, 2);
  });

  it('walk with one foot always reaching the deck and the legs taking turns', () => {
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * 2 * Math.PI;
      const p = walking(a);
      const reach = Math.max(foot(p.legRSwing, p.legRKnee)[1], foot(p.legLSwing, p.legLKnee)[1]);
      expect(reach + hipDrop(p)).toBeCloseTo(0.93, 6);
      expect(hipDrop(p)).toBeLessThan(0.12);
      // Half a cycle later the other leg does the same.
      const q = walking(a + Math.PI);
      expect(q.legLSwing).toBeCloseTo(p.legRSwing, 9);
      expect(q.legLKnee).toBeCloseTo(p.legRKnee, 9);
      // Arms swing against the legs; knees only bend backward.
      expect(p.armRSwing * p.legRSwing).toBeLessThanOrEqual(1e-9);
      expect(Math.min(p.legRKnee, p.legLKnee)).toBeGreaterThan(0);
    }
  });

  it('brace lower than they stand', () => {
    expect(hipDrop(braced(0))).toBeGreaterThan(0.03);
  });

  it('put the lantern in the left hand', () => {
    const v = new THREE.Vector3();
    const still = leftGrip(standing({ armLSwing: 0, armLSpread: 0, armLElbow: 0 }), v).clone();
    expect(still.x).toBeCloseTo(0.022);
    expect(still.y).toBeCloseTo(0.79);
    expect(still.z).toBeCloseTo(-0.231);
    // Forward swing takes the hand ahead and up; spread takes it out to the left.
    const ahead = leftGrip(standing({ armLSwing: 0.8, armLSpread: 0, armLElbow: 0 }), v).clone();
    expect(ahead.x).toBeGreaterThan(0.4);
    expect(ahead.y).toBeGreaterThan(still.y);
    const out = leftGrip(standing({ armLSwing: 0, armLSpread: 0.8, armLElbow: 0 }), v).clone();
    expect(out.z).toBeLessThan(-0.6);
    expect(out.x).toBeCloseTo(still.x);
  });

  it('describe every joint', () => {
    expect(Object.keys(standing()).sort()).toEqual([...JOINTS].sort());
  });
});

describe('CrewFigures', () => {
  it('keeps a mesh for each look aboard and frees those of ships that left', () => {
    const shape = () => {
      const g = new THREE.BoxGeometry(1, 1, 1);
      g.setAttribute('aRig', new THREE.BufferAttribute(new Float32Array(3 * 24), 3));
      return g;
    };
    const pack: SpritePack = {
      models: new Map([
        ['body', shape()],
        ['lantern', shape()],
      ]),
      map: null,
      normalMap: null,
    };
    const look = () => ({ parts: ['body'], skin: '', hair: '', top: '', legs: '', hat: '' });
    const crew = new CrewFigures(pack);
    const people = () =>
      crew.object.children.filter((o): o is THREE.InstancedMesh => o.name === 'crew-figure');
    crew.cast(
      new Map([
        ['a', look],
        ['b', look],
      ]),
    );
    const [a, b] = people();
    const freed: string[] = [];
    a!.geometry.addEventListener('dispose', () => freed.push('a'));
    b!.geometry.addEventListener('dispose', () => freed.push('b'));
    crew.cast(
      new Map([
        ['b', look],
        ['c', look],
      ]),
    );
    expect(freed).toEqual(['a']);
    expect(people()).toHaveLength(2);
    expect(people()).toContain(b);
    crew.dispose();
  });
});

describe('dress', () => {
  it('writes the colour of each tint slot into the vertices', () => {
    const part = (slot: number): THREE.BufferGeometry => {
      const g = new THREE.BoxGeometry(1, 1, 1);
      const rig = new Float32Array(3 * 24);
      for (let i = 0; i < 24; i++) rig[3 * i + 2] = slot / 5;
      g.setAttribute('aRig', new THREE.BufferAttribute(rig, 3));
      return g;
    };
    const pack: SpritePack = {
      models: new Map([
        ['plain', part(0)],
        ['face', part(1)],
        ['hat', part(5)],
      ]),
      map: null,
      normalMap: null,
    };
    const g = dress(pack, {
      parts: ['plain', 'face', 'hat'],
      skin: '#ff0000',
      hair: '#000000',
      top: '#000000',
      legs: '#000000',
      hat: '#0000ff',
    });
    const c = g.getAttribute('color');
    expect(c.count).toBe(72);
    expect([c.getX(0), c.getY(0), c.getZ(0)]).toEqual([1, 1, 1]);
    expect([c.getX(24), c.getY(24), c.getZ(24)]).toEqual([1, 0, 0]);
    expect([c.getX(48), c.getY(48), c.getZ(48)]).toEqual([0, 0, 1]);
  });
});
