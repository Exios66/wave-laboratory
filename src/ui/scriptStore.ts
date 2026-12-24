/** The script in the Script tab, and its running or last run. Survives switching tabs. */
import { create } from 'zustand';
import type { Experiment } from '../schema/experiment';
import { EXAMPLES } from '../script/examples';
import type { HostMessage } from '../script/host';
import hostUrl from '../script/host?worker&url';
import type { Plot, Row } from '../script/lab';
import { wrapScript } from '../script/wrap';

const KEY = 'wave-lab:script';
/** Lines and rows kept at most: a loop that prints for ever must not fill the memory. */
const MAX_LOG = 500;
const MAX_ROWS = 5000;

export interface ScriptProblem {
  message: string;
  /** Line of the script, when the browser says so. */
  line: number | null;
}

interface ScriptState {
  code: string;
  status: 'idle' | 'running' | 'done' | 'stopped' | 'error';
  log: string[];
  rows: Row[];
  plot: Plot | null;
  problem: ScriptProblem | null;
  /** Simulated seconds so far, and per second of the clock on the wall. */
  simulated: number;
  speed: number;
  setCode(code: string): void;
  run(scene: Experiment): void;
  stop(): void;
}

let worker: Worker | null = null;
let url = '';
function drop(): void {
  worker?.terminate();
  worker = null;
  if (url) URL.revokeObjectURL(url);
  url = '';
}

export const startScript = {
  worker(source: string): Worker {
    url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    return new Worker(url, { type: 'module' });
  },
};

function savedCode(): string {
  try {
    return localStorage.getItem(KEY) ?? EXAMPLES[0]!.code;
  } catch {
    return EXAMPLES[0]!.code;
  }
}

export const useScript = create<ScriptState>((set) => ({
  code: savedCode(),
  status: 'idle',
  log: [],
  rows: [],
  plot: null,
  problem: null,
  simulated: 0,
  speed: 0,
  setCode(code) {
    set({ code });
    try {
      localStorage.setItem(KEY, code);
    } catch {
      // Private windows may refuse storage; the script then lasts as long as the page.
    }
  },
  run(scene) {
    drop();
    set({
      status: 'running',
      log: [],
      rows: [],
      plot: null,
      problem: null,
      simulated: 0,
      speed: 0,
    });
    const startedAt = performance.now();
    const host = new URL(hostUrl, window.location.href).href;
    const w = startScript.worker(wrapScript(useScript.getState().code, scene, host));
    worker = w;
    const fail = (message: string, line: number | null) => {
      if (worker !== w) return;
      drop();
      set({ status: 'error', problem: { message, line } });
    };
    w.onmessage = (ev: MessageEvent<HostMessage>) => {
      if (worker !== w) return;
      const m = ev.data;
      switch (m.type) {
        case 'log':
          set((s) => ({ log: [...s.log.slice(1 - MAX_LOG), m.text] }));
          return;
        case 'row':
          set((s) => (s.rows.length < MAX_ROWS ? { rows: [...s.rows, m.row] } : {}));
          return;
        case 'plot':
          set({ plot: m.plot });
          return;
        case 'progress':
          set({
            simulated: m.done,
            speed: (1000 * m.done) / (performance.now() - startedAt),
          });
          return;
        case 'error':
          fail(m.message, m.line);
          return;
        case 'done':
          drop();
          set({ status: 'done' });
      }
    };
    // Errors while it runs come as messages; this one is a script that never started.
    w.onerror = (ev) => {
      ev.preventDefault();
      fail(
        ev.message || 'The script has a syntax error, such as a missing bracket, comma or quote.',
        ev.lineno > 0 ? ev.lineno : null,
      );
    };
  },
  stop() {
    drop();
    set({ status: 'stopped' });
  },
}));
