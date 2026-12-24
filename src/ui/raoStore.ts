/** The running or last response sweep. Kept outside the tab, so it survives switching tabs. */
import { create } from 'zustand';
import type { Experiment } from '../schema/experiment';
import type { RaoPoint } from '../sim/raoSweep';
import type { RaoReply, RaoRequest } from '../sim/raoWorker';

export interface RaoRun {
  shipName: string;
  /** The speed she is set to, and the one she is measured at (0 with no engine) [kn]. */
  setSpeedKn: number;
  speedKn: number;
  fromBow: number;
}

interface RaoState {
  status: 'idle' | 'running' | 'done' | 'error';
  run: RaoRun | null;
  points: RaoPoint[];
  total: number;
  error: string | null;
  start(experiment: Experiment, vesselId: string, fromBow: number): void;
  cancel(): void;
}

let worker: Worker | null = null;
function stop(): void {
  worker?.terminate();
  worker = null;
}

export const createRaoWorker = {
  make: (): Worker =>
    new Worker(new URL('../sim/raoWorker.ts', import.meta.url), { type: 'module' }),
};

export const useRao = create<RaoState>((set) => ({
  status: 'idle',
  run: null,
  points: [],
  total: 0,
  error: null,
  start(experiment, vesselId, fromBow) {
    const ship = experiment.vessels.find((v) => v.id === vesselId);
    if (!ship) return;
    stop();
    set({
      status: 'running',
      run: { shipName: ship.name, setSpeedKn: ship.speedKn, speedKn: ship.speedKn, fromBow },
      points: [],
      total: 0,
      error: null,
    });
    const w = createRaoWorker.make();
    worker = w;
    w.onmessage = (ev: MessageEvent<RaoReply>) => {
      if (worker !== w) return;
      const m = ev.data;
      if (m.type === 'point') {
        set((s) => ({
          points: [...s.points, m.point],
          total: m.total,
          run: s.run && { ...s.run, speedKn: m.speedKn },
        }));
        return;
      }
      stop();
      set(m.type === 'done' ? { status: 'done' } : { status: 'error', error: m.message });
    };
    w.onerror = (ev) => {
      ev.preventDefault();
      if (worker !== w) return;
      stop();
      set({ status: 'error', error: ev.message || 'The sweep stopped unexpectedly.' });
    };
    w.postMessage({ experiment, vesselId, fromBow } satisfies RaoRequest);
  },
  cancel() {
    stop();
    set((s) => ({ status: s.points.length > 0 ? 'done' : 'idle' }));
  },
}));
