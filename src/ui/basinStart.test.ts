import { describe, expect, it } from 'vitest';
import { BasinSchema } from '../schema/experiment';
import { basinStarts } from './basinStart';

describe('ways a basin can start', () => {
  it('can be chosen at every depth the basin may have', () => {
    for (const depth of [0.2, 1, 5, 40, 50]) {
      for (const start of Object.values(basinStarts(depth))) {
        const r = BasinSchema.safeParse({ length: 100, width: 20, depth, start });
        expect(r.success, `${start.kind} at ${depth} m`).toBe(true);
      }
    }
  });

  it('lets a dam hold half the depth of water, up to the most the scene takes', () => {
    expect(basinStarts(4).dam).toMatchObject({ rise: 2, drop: 2 });
    expect(basinStarts(50).dam).toMatchObject({ rise: 20, drop: 25 });
  });
});
