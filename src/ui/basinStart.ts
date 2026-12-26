import type { Basin } from '../schema/experiment';

type Start = Basin['start'];

const within = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

/** What each way to start looks like when it is first chosen, for a basin `depth` metres deep. */
export function basinStarts(depth: number): { [K in Start['kind']]: Extract<Start, { kind: K }> } {
  // Within the limits of the schema (`BasinSchema`), which refuses the whole edit otherwise.
  const low = within(0.2 * depth, 0.01, 20);
  return {
    still: { kind: 'still' },
    dam: { kind: 'dam', at: 0.4, rise: within(0.5 * depth, 0, 20), drop: 0.5 * depth },
    solitary: { kind: 'solitary', height: low },
    hump: {
      kind: 'hump',
      at: 0.3,
      across: 0.5,
      radius: within(2 * depth, 0.5, 500),
      height: low,
    },
    tilt: { kind: 'tilt', height: low },
  };
}
