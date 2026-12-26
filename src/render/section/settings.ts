/** How the cross-section view is set up (viewer state, shared by the interface and renderer). */

/** What the slice is lined up with. */
export type SectionAlign = 'waves' | 'ship' | 'view';
/** What the cut face is coloured by. */
export type SectionField = 'pressure' | 'speed';

export interface SectionSettings {
  on: boolean;
  align: SectionAlign;
  field: SectionField;
  /** Tracer particles with trails. */
  orbits: boolean;
}

export const DEFAULT_SECTION: SectionSettings = {
  on: false,
  align: 'waves',
  field: 'pressure',
  orbits: true,
};
