/** The versions of a scene the split screen can run beside the open one. */
import type { Experiment, WaveSystem } from '../schema/experiment';
import type { VesselCommand } from '../vessel/api';

export type VariantId =
  | 'linear'
  | 'second-order'
  | 'light'
  | 'deep'
  | 'turned'
  | 'higher'
  | 'no-coast'
  | 'model'
  | 'pinned';

export interface Variant {
  id: VariantId;
  label: string;
  /** Whether it would differ from this scene. */
  fits: (e: Experiment) => boolean;
  apply: (e: Experiment, pinned: Experiment | null) => Experiment;
  /** An order given to a ship during the run, as this version takes it (default: as given). */
  order?: (cmd: VesselCommand) => VesselCommand | null;
}

/** Whether some ship is not loaded like that already. */
const reloadable = (loadFactor: number) => (e: Experiment) =>
  e.vessels.some((v) => v.type !== 'submarine' && v.loadFactor !== loadFactor);

const loaded =
  (loadFactor: number) =>
  (e: Experiment): Experiment => ({
    ...e,
    // A submarine always trims to neutral buoyancy.
    vessels: e.vessels.map((v) => (v.type === 'submarine' ? v : { ...v, loadFactor })),
  });

function turned<T extends { headingDeg?: number | undefined }>(ship: T): T {
  return ship.headingDeg === undefined
    ? ship
    : { ...ship, headingDeg: (ship.headingDeg + 90) % 360 };
}

function raised(w: WaveSystem, k: number): WaveSystem {
  switch (w.kind) {
    case 'spectrum':
      return { ...w, hs: Math.min(30, k * w.hs) };
    case 'regular':
    case 'solitary':
      return { ...w, height: Math.min(30, k * w.height) };
    case 'breather':
      return { ...w, height: Math.min(20, k * w.height) };
    case 'focused':
      return { ...w, crestHeight: Math.min(30, k * w.crestHeight) };
    case 'wind':
      // Its height follows from the wind and the fetch: Hs grows about as √fetch.
      return { ...w, fetchKm: Math.min(5000, k * k * w.fetchKm) };
  }
}

const irregular = (e: Experiment) =>
  e.waves.some((w) => w.enabled && (w.kind === 'spectrum' || w.kind === 'wind'));

export const VARIANTS: readonly Variant[] = [
  {
    id: 'pinned',
    label: 'As it was when pinned',
    fits: () => true,
    apply: (e, pinned) => pinned ?? e,
    order: () => null,
  },
  {
    id: 'light',
    label: 'Ships lightly loaded (60 %)',
    fits: reloadable(0.6),
    apply: loaded(0.6),
  },
  { id: 'deep', label: 'Ships overloaded (120 %)', fits: reloadable(1.2), apply: loaded(1.2) },
  {
    id: 'turned',
    label: 'Ships turned by 90°',
    fits: (e) => e.vessels.length > 0,
    apply: (e) => ({
      ...e,
      vessels: e.vessels.map(turned),
      events: e.events.map((x) =>
        x.action.kind === 'order' ? { ...x, action: turned(x.action) } : x,
      ),
    }),
    order: turned,
  },
  {
    id: 'higher',
    label: 'Waves half as high again',
    fits: (e) => e.waves.some((w) => w.enabled && w.kind !== 'wind'),
    apply: (e) => ({ ...e, waves: e.waves.map((w) => raised(w, 1.5)) }),
  },
  {
    id: 'linear',
    label: 'Linear waves only',
    fits: (e) =>
      (!!e.environment.secondOrder && irregular(e)) ||
      e.waves.some((w) => w.enabled && w.kind === 'regular' && w.theory !== 'airy'),
    apply: (e) => ({
      ...e,
      environment: { ...e.environment, secondOrder: false },
      waves: e.waves.map((w) => (w.kind === 'regular' ? { ...w, theory: 'airy' as const } : w)),
    }),
  },
  {
    id: 'second-order',
    label: 'With second-order waves',
    fits: (e) => !e.environment.secondOrder && irregular(e),
    apply: (e) => ({ ...e, environment: { ...e.environment, secondOrder: true } }),
  },
  {
    id: 'no-coast',
    label: 'Without the coast',
    fits: (e) => e.environment.coast.kind !== 'none',
    apply: (e) => ({
      ...e,
      environment: { ...e.environment, coast: { ...e.environment.coast, kind: 'none' as const } },
    }),
  },
  {
    id: 'model',
    label: 'Basin with the other water model',
    fits: (e) => !!e.basin,
    apply: (e) =>
      e.basin
        ? {
            ...e,
            basin: { ...e.basin, model: e.basin.model === 'shallow' ? 'dispersive' : 'shallow' },
          }
        : e,
  },
];

export function variantById(id: VariantId): Variant {
  return VARIANTS.find((v) => v.id === id)!;
}

/** The first version worth showing beside a scene. */
export function firstVariant(e: Experiment): VariantId {
  const order: VariantId[] = ['model', 'linear', 'light', 'higher'];
  return order.find((id) => variantById(id).fits(e)) ?? 'pinned';
}
