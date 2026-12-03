import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MIST_BUDGET, mistGlow, mistPuffs, sprayBudget, SprayPool } from './particles';
import type { SprayEmitter } from './particles';

const emitter = (x: number, life = 100): SprayEmitter => ({
  x,
  y: 0,
  z: 0,
  vx: 0,
  vy: 0,
  vz: 0,
  spread: 0,
  size: 1,
  life,
});

function livePositions(pool: SprayPool): number[] {
  const geometry = pool.object.geometry;
  const position = geometry.getAttribute('position');
  return Array.from({ length: geometry.drawRange.count }, (_, i) => position.getX(i));
}

describe('SprayPool', () => {
  it('fills the free slot after compaction without overwriting survivors', () => {
    const pool = new SprayPool(4);
    try {
      pool.emit(emitter(10), 1);
      pool.emit(emitter(20, 0.1), 1);
      pool.emit(emitter(30), 2);
      pool.update(1, new THREE.Vector3(), 1, 400);
      expect(livePositions(pool)).toEqual([10, 30, 30]);

      pool.emit(emitter(40), 1);
      pool.update(0, new THREE.Vector3(), 1, 400);
      expect(livePositions(pool)).toEqual([10, 30, 30, 40]);
    } finally {
      pool.dispose();
    }
  });

  it('preserves the ring cursor across updates when the pool is full', () => {
    const pool = new SprayPool(4);
    try {
      pool.emit(emitter(10), 4);
      pool.emit(emitter(20), 1);
      pool.update(0, new THREE.Vector3(), 1, 400);
      expect(livePositions(pool)).toEqual([20, 10, 10, 10]);

      pool.emit(emitter(30), 1);
      pool.update(0, new THREE.Vector3(), 1, 400);
      expect(livePositions(pool)).toEqual([20, 30, 10, 10]);
    } finally {
      pool.dispose();
    }
  });
});

describe('mist', () => {
  it('is budgeted on High and Ultra only', () => {
    expect(MIST_BUDGET.low).toBe(0);
    expect(MIST_BUDGET.medium).toBe(0);
    expect(MIST_BUDGET.high).toBeGreaterThan(0);
    expect(MIST_BUDGET.ultra).toBeGreaterThanOrEqual(MIST_BUDGET.high);
  });

  it('puffs only after a real burst, a few at a time, most after a slam', () => {
    expect(mistPuffs('bow', 0.1, 1)).toBe(0);
    expect(mistPuffs('slam', 1, 0)).toBe(0);
    expect(mistPuffs('slam', 1, 1)).toBeLessThanOrEqual(6);
    expect(mistPuffs('slam', 1, 1)).toBeGreaterThanOrEqual(mistPuffs('bow', 1, 1));
    expect(mistPuffs('green', 1, 1)).toBeGreaterThan(0);
    expect(Number.isInteger(mistPuffs('bow', 0.7, 1))).toBe(true);
  });

  it('glows toward the sun, never past the bloom threshold, and not at all without a sun', () => {
    expect(mistGlow(1, 1)).toBeLessThanOrEqual(2.4);
    expect(mistGlow(1, 1)).toBeGreaterThan(mistGlow(-1, 1));
    expect(mistGlow(0.3, 0)).toBe(0.8);
  });
});

describe('Cinematic spray budget', () => {
  it('doubles spray and mist on Ultra with Cinematic only', () => {
    expect(sprayBudget(4000, 'ultra', true)).toEqual({ spray: 8000, mist: 480 });
    expect(sprayBudget(4000, 'ultra', false)).toEqual({ spray: 4000, mist: 240 });
    expect(sprayBudget(2600, 'high', true)).toEqual({ spray: 2600, mist: 160 });
    expect(sprayBudget(500, 'low', true).mist).toBe(0);
  });
});
