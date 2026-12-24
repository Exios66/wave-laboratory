/// <reference lib="webworker" />
/**
 * Simulation Web Worker. Keeps the physics (ocean FFTs, vessel dynamics, instruments) off the
 * main thread so the UI and renderer stay responsive.
 */
import type { GpuOceanData } from '../ocean/gpuData';
import { parseExperiment, type OceanQuality } from '../schema/experiment';
import { createSimVessel } from './vessels';
import { Simulation } from './Simulation';
import type { FromWorker, SimFrame, ToWorker } from './types';

declare const self: DedicatedWorkerGlobalScope;

let sim: Simulation | null = null;
let visualQuality: OceanQuality | undefined;

function post(msg: FromWorker, transfer: Transferable[] = []): void {
  self.postMessage(msg, transfer);
}

/** Longest stretch of simulated time one advance message may cover [s]. */
const MAX_ADVANCE = 0.5;

let coastTimer: ReturnType<typeof setTimeout> | undefined;

/** Post the coast window round the camera when it changed (see Simulation.coastUpdate). */
function postCoast(focus: { x: number; y: number } | undefined, budgetMs?: number): void {
  clearTimeout(coastTimer);
  if (!sim) return;
  const window = sim.coastUpdate(focus ?? { x: 0, y: 0 }, budgetMs);
  // A window the time budget cut short is finished here: a paused view may never ask again.
  if (sim.coastPending) coastTimer = setTimeout(() => postCoast(focus, budgetMs), 0);
  if (window === undefined) return;
  post(
    { type: 'coast', window },
    window ? [window.factors.buffer as ArrayBuffer, window.aux.buffer as ArrayBuffer] : [],
  );
}

function postFrame(frame: SimFrame): void {
  post({ type: 'frame', frame }, frame.basin ? [frame.basin.water.buffer as ArrayBuffer] : []);
}

function postOcean(ocean: GpuOceanData): void {
  post(
    { type: 'ocean', ocean },
    ocean.cascades.map((c) => c.h0.buffer as ArrayBuffer),
  );
}

/** Shortest time between two seas sent to the view while a scheduled change runs [ms]. */
const SEA_INTERVAL = 250;
let seaPosted = 0;

/** Send the view the sea again while scheduled events change its heights. */
function postSea(now = performance.now()): void {
  if (!sim || now - seaPosted < SEA_INTERVAL) return;
  const ocean = sim.seaUpdate(visualQuality);
  if (!ocean) return;
  seaPosted = now;
  postOcean(ocean);
}

function noSimulation(): void {
  post({ type: 'error', message: 'No experiment is loaded.' });
}

function handle(msg: ToWorker): void {
  switch (msg.type) {
    case 'load': {
      const parsed = parseExperiment(msg.experiment);
      if (!parsed.ok) {
        // Drop the previous simulation too, so nothing keeps running an experiment the UI no
        // longer shows.
        sim = null;
        post({ type: 'error', message: `Invalid experiment: ${parsed.errors.join('; ')}` });
        return;
      }
      if (msg.visualQuality) visualQuality = msg.visualQuality;
      sim = new Simulation(parsed.experiment, { createVessel: createSimVessel });
      const ocean = sim.gpuData(visualQuality);
      // The whole first window, at once and with the sea: the view never draws a coast's sea
      // without its field, nor the last experiment's field on this one's sea.
      const coast = sim.coastUpdate({ x: 0, y: 0 }, Infinity) ?? null;
      post(
        {
          type: 'loaded',
          ocean,
          vessels: sim.vessels.map((v) => ({ id: v.id, definition: v.definition })),
          diagnostics: sim.diagnostics(),
          coast,
          basin: sim.field.basin?.info ?? null,
        },
        [
          ...ocean.cascades.map((c) => c.h0.buffer as ArrayBuffer),
          ...(coast ? [coast.factors.buffer as ArrayBuffer, coast.aux.buffer as ArrayBuffer] : []),
        ],
      );
      postFrame(sim.frame());
      return;
    }
    case 'visual': {
      visualQuality = msg.quality;
      if (sim) postOcean(sim.gpuData(visualQuality));
      return;
    }
    case 'weather': {
      sim?.setWeather(msg.weather);
      return;
    }
    case 'advance': {
      // The client waits for a reply to every advance and step, so never stay silent.
      if (!sim) return noSimulation();
      const dt = Math.max(msg.dt, 0);
      sim.advance(Math.min(dt, MAX_ADVANCE));
      const frame = sim.frame(msg.cameraProbe);
      // Time beyond the cap is dropped: the run is slower than requested, so say so.
      if (dt > MAX_ADVANCE) frame.lagging = true;
      postSea();
      postFrame(frame);
      postCoast(msg.cameraProbe?.coast ?? msg.cameraProbe);
      return;
    }
    case 'step': {
      if (!sim) return noSimulation();
      sim.step(Math.max(0, Math.min(msg.count, 10_000)));
      seaPosted = 0;
      postSea();
      postFrame(sim.frame(msg.cameraProbe));
      postCoast(msg.cameraProbe?.coast ?? msg.cameraProbe);
      return;
    }
    case 'command': {
      if (!sim) return;
      sim.command(msg.vesselId, msg.command);
      return;
    }
  }
}

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  try {
    handle(ev.data);
  } catch (err) {
    const message = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
    post({ type: 'error', message });
  }
};
