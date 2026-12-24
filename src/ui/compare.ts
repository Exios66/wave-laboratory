/** The split screen's second runtime: which version of the scene it runs, and what it reports. */
import { create } from 'zustand';
import type { Experiment } from '../schema/experiment';
import type { SimFrame } from '../sim/types';
import { getRuntime, LabRuntime } from './runtime';
import { useLab } from './store';
import { TelemetryHistory } from './telemetry';
import { firstVariant, variantById, type VariantId } from './variants';

interface CompareState {
  variant: VariantId;
  /** The scene kept aside by "As it was when pinned". */
  pinned: Experiment | null;
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  frame: SimFrame | null;
  hs: number;
}

export const useCompare = create<CompareState>(() => ({
  variant: 'pinned',
  pinned: null,
  status: 'loading',
  error: null,
  frame: null,
  hs: 0,
}));

export const compareTelemetry = new TelemetryHistory();

let runtime: LabRuntime | null = null;

/** Start the second runtime for the open scene (both views start again from 0). */
export function startCompare(id: VariantId): LabRuntime {
  stopCompare();
  const pinned = useCompare.getState().pinned;
  const set = useCompare.setState;
  set({ variant: id, status: 'loading', error: null, frame: null });
  runtime = new LabRuntime({
    lead: getRuntime(),
    variant: (open) => variantById(id).apply(open, pinned),
    order: variantById(id).order ?? ((cmd) => cmd),
    output: {
      telemetry: compareTelemetry,
      loaded: () => set({ status: 'ready', error: null, frame: null }),
      oceanHs: (hs) => set({ hs }),
      frame: (frame) => set({ frame }),
      error: (error) => set({ status: 'error', error }),
      unsupported: (error) => set({ status: 'error', error }),
      renderScale: () => {},
      ready: () => useCompare.getState().status === 'ready',
      lastFrame: () => useCompare.getState().frame,
    },
  });
  return runtime;
}

export function stopCompare(): void {
  runtime?.dispose();
  runtime = null;
}

/** What to show first: keep the last choice while it still differs from the scene. */
export function openingVariant(open: Experiment): VariantId {
  const { variant, pinned } = useCompare.getState();
  if (variant === 'pinned' ? pinned !== null : variantById(variant).fits(open)) return variant;
  return firstVariant(open);
}

/** Keep the open scene aside, to compare it with what is edited from now on. */
export function pinScene(): void {
  useCompare.setState({ pinned: structuredClone(useLab.getState().experiment) });
}
