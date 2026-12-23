/// <reference lib="webworker" />
/** Runs a response sweep off the main thread, beside the live simulation's own worker. */
import type { Experiment } from '../schema/experiment';
import { raoPeriods, raoPoint, sweepLength, type RaoPoint } from './raoSweep';

declare const self: DedicatedWorkerGlobalScope;

export interface RaoRequest {
  experiment: Experiment;
  vesselId: string;
  /** Where the waves come from, off the bow [deg]. */
  fromBow: number;
}
export type RaoReply =
  | { type: 'point'; point: RaoPoint; total: number }
  | { type: 'done' }
  | { type: 'error'; message: string };

const post = (m: RaoReply) => self.postMessage(m);

self.onmessage = (ev: MessageEvent<RaoRequest>) => {
  const { experiment, vesselId, fromBow } = ev.data;
  try {
    const periods = raoPeriods(sweepLength(experiment, vesselId), experiment.environment);
    // Shortest first: those runs are the quickest, so the curve starts at once.
    for (const T of periods) {
      post({
        type: 'point',
        point: raoPoint(experiment, vesselId, fromBow, T),
        total: periods.length,
      });
    }
    post({ type: 'done' });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
