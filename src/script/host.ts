/// <reference lib="webworker" />
/**
 * The worker side of the Script tab. The tab starts a module worker from a blob whose first line
 * imports this file and calls `__wavelab.begin`, and whose other lines are the user's script. A worker
 * started that way is under the page's own Content-Security-Policy (core/csp.ts), so a script
 * cannot evaluate text as code, load code from other sites or send anything to them; and it has
 * no page, no storage of the app and no way to touch the open experiment.
 */
import type { Experiment } from '../schema/experiment';
import { install, show, type ScriptEvent } from './lab';
import { scriptLine } from './wrap';

declare const self: DedicatedWorkerGlobalScope;

export type HostMessage =
  ScriptEvent | { type: 'done' } | { type: 'error'; message: string; line: number | null };

/** Shortest time between progress messages [ms]. */
const PROGRESS_EVERY = 100;

function begin(scene: Experiment): void {
  let last = 0;
  const post = (m: HostMessage) => self.postMessage(m);
  install(self, scene, (e) => {
    if (e.type === 'progress') {
      const now = performance.now();
      if (now - last < PROGRESS_EVERY) return;
      last = now;
    }
    post(e);
  });
  const print = (self as unknown as { print: (...a: unknown[]) => void }).print;
  const fail = (err: unknown) => post({ type: 'error', message: show(err), line: scriptLine(err) });
  self.addEventListener('error', (ev) => {
    ev.preventDefault();
    fail(ev.error ?? ev.message);
  });
  self.addEventListener('unhandledrejection', (ev) => {
    ev.preventDefault();
    fail(ev.reason);
  });
  Object.assign(console, { log: print, info: print });
}

/** Called by the last line of the blob. */
function end(): void {
  self.postMessage({ type: 'done' } satisfies HostMessage);
}

// On the global object, not exported: the build drops the exports of a worker's entry file.
Object.assign(self, { __wavelab: { begin, end } });
