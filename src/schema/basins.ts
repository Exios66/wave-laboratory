/** Ready-made basins: what the "Add basin" menu offers and the presets are built on. */
import { BasinSchema, type Basin } from './experiment';

export type BasinTemplate = 'dam' | 'beach' | 'shoal' | 'harbour' | 'slosh';

export const BASIN_LABELS: Record<BasinTemplate, string> = {
  dam: 'Dam break',
  beach: 'Solitary wave on a beach',
  shoal: 'Waves over a shoal',
  harbour: 'Harbour entrance',
  slosh: 'Sloshing tank',
};

export function basinOf(kind: BasinTemplate): Basin {
  switch (kind) {
    case 'dam':
      return BasinSchema.parse({
        length: 160,
        width: 50,
        depth: 4,
        model: 'shallow',
        start: { kind: 'dam', at: 0.35, rise: 3, drop: 2.5 },
      });
    case 'beach':
      return BasinSchema.parse({
        length: 260,
        width: 60,
        depth: 5,
        bed: { kind: 'beach', toe: 0.45, slope: 18 },
        start: { kind: 'solitary', height: 1.2 },
      });
    case 'shoal':
      return BasinSchema.parse({
        length: 200,
        width: 120,
        depth: 5,
        bed: { kind: 'shoal', at: 0.35, radius: 32, height: 0.7 },
        waves: { kind: 'maker', height: 0.5, period: 5 },
      });
    case 'harbour':
      return BasinSchema.parse({
        length: 220,
        width: 150,
        depth: 6,
        bed: { kind: 'harbour', at: 0.4, gap: 34 },
        waves: { kind: 'maker', height: 0.9, period: 7 },
      });
    case 'slosh':
      return BasinSchema.parse({
        length: 60,
        width: 24,
        depth: 3,
        start: { kind: 'tilt', height: 0.6 },
      });
  }
}
