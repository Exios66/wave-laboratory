import type { CoastKind } from '../schema/experiment';

/** The experiment's coast (ocean/coast): none, the home reef's ring, or the islands. */
export const COAST_OPTIONS: { value: CoastKind; label: string }[] = [
  { value: 'none', label: 'None (open sea)' },
  { value: 'homeReef', label: 'Home reef' },
  { value: 'islands', label: 'Islands' },
];

/** The coast's name for the scene tree, or null for the open sea. */
export function coastLabel(kind: CoastKind): string | null {
  return kind === 'none' ? null : COAST_OPTIONS.find((o) => o.value === kind)!.label;
}
