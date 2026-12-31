import { useSyncExternalStore } from 'react';

const query = window.matchMedia('(prefers-color-scheme: light)');
/**
 * The last answer, kept from the event. Reading `query.matches` again would swallow the change:
 * in Chromium a read that comes before the event stops the event from being sent to anyone.
 */
let light = query.matches;
const listeners = new Set<() => void>();

query.addEventListener('change', (e) => {
  light = e.matches;
  for (const tell of listeners) tell();
});

function subscribe(tell: () => void): () => void {
  listeners.add(tell);
  return () => listeners.delete(tell);
}

/** Whether the system asks for a light theme. Systems change it by themselves, often at sunset. */
export function useSystemLight(): boolean {
  return useSyncExternalStore(subscribe, () => light);
}
