/**
 * Response sweep: how strongly one ship answers waves of each period (her response amplitude
 * operators, RAOs). For every period she runs alone through small regular waves, with no wind,
 * current, coast or basin, until she has settled; heave, pitch and roll are then fitted at the wave's own
 * phase at the ship, so neither her speed nor its wobble matters.
 *
 * Results are dimensionless: heave over the wave amplitude a, pitch and roll over the wave slope
 * k a. A value of 1 is a ship that follows the water exactly.
 */
import type { Experiment } from '../schema/experiment';
import { createVesselDefinition } from '../vessel/definition';
import { wavenumberOf } from '../ocean/dispersion';
import { Simulation } from './Simulation';
import { createSimVessel } from './vessels';

/** Wavelengths swept, in ship lengths. */
const SHORTEST = 1 / 3;
const LONGEST = 5;
/** Periods in a sweep. */
export const RAO_POINTS = 14;
/** Wave steepness k a: small, because an RAO describes the linear response. */
const STEEPNESS = 0.03;
const MAX_AMPLITUDE = 1;
/** Encounters she settles for, then those that are measured. */
const SETTLE = 8;
const MEASURE = 6;
/** Least settling time [s]: starting transients in roll outlast a few short waves. */
const MIN_SETTLE = 40;

export interface RaoPoint {
  /** Wave period [s] and length [m]. */
  period: number;
  wavelength: number;
  /** Heave, pitch and roll are NaN where they cannot be measured (see {@link fitResponse}). */
  heave: number;
  pitch: number;
  roll: number;
}

/**
 * Speed [kn] the ship is measured at: the one she is set to, but at rest for a ship with no
 * engine, because the sweep has no wind to drive her.
 */
export function sweepSpeedKn(ship: Experiment['vessels'][number]): number {
  return createVesselDefinition(ship.type, ship.scale).propulsion.maxThrust > 0 ? ship.speedKn : 0;
}

type Water = Pick<Experiment['environment'], 'depth' | 'gravity'>;

function wavenumber(period: number, env: Water): number {
  return wavenumberOf((2 * Math.PI) / period, {
    gravity: env.gravity,
    depth: env.depth,
    tensionOverDensity: 0,
  });
}

/** Wave periods [s] for a ship of `length` metres, evenly spaced in the log of wavelength. */
export function raoPeriods(length: number, env: Water, count = RAO_POINTS): number[] {
  return Array.from({ length: count }, (_, i) => {
    const lambda = length * SHORTEST * Math.pow(LONGEST / SHORTEST, i / (count - 1));
    const k = (2 * Math.PI) / lambda;
    const omega = Math.sqrt(env.gravity * k * Math.tanh(Math.min(k * env.depth, 50)));
    return (2 * Math.PI) / omega;
  });
}

/** The tank run for one period: `fromBow` is where the waves come from, off the bow [deg]. */
export function raoExperiment(
  exp: Experiment,
  vesselId: string,
  fromBow: number,
  period: number,
): Experiment {
  const ship = exp.vessels.find((v) => v.id === vesselId);
  if (!ship) throw new Error('The ship is no longer in the experiment.');
  const a = Math.min(STEEPNESS / wavenumber(period, exp.environment), MAX_AMPLITUDE);
  return {
    ...exp,
    damage: false,
    environment: {
      ...exp.environment,
      windSpeed: 0,
      currentSpeed: 0,
      choppiness: 0,
      coast: { kind: 'none', version: 1 },
    },
    weather: {
      ...exp.weather,
      gustiness: 0,
      squalls: { ...exp.weather.squalls, enabled: false },
    },
    waves: [
      {
        id: 'rao-wave',
        name: 'Test wave',
        kind: 'regular',
        enabled: true,
        height: 2 * a,
        period,
        phaseDeg: 0,
        directionDeg: (ship.headingDeg + fromBow) % 360,
        theory: 'airy',
      },
    ],
    // Off her anchor and off a moored ship's chain: only the waves act on her.
    vessels: [
      { ...ship, x: 0, y: 0, speedKn: sweepSpeedKn(ship), autopilot: true, mooring: undefined },
    ],
    probes: [],
    events: [],
    basin: undefined,
  };
}

/**
 * Amplitude of the part of `y` that goes as cos θ and sin θ, by least squares (mean removed).
 * NaN when θ covers less than one wave: a ship keeping pace with the waves meets no response.
 */
export function fitResponse(theta: readonly number[], y: readonly number[]): number {
  let first = Infinity;
  let last = -Infinity;
  for (const t of theta) {
    first = Math.min(first, t);
    last = Math.max(last, t);
  }
  if (!(last - first >= 2 * Math.PI)) return Number.NaN;
  // Normal equations for y ≈ m + p cos θ + q sin θ.
  const s = Array.from({ length: 3 }, () => [0, 0, 0, 0]);
  for (let i = 0; i < theta.length; i++) {
    const row = [1, Math.cos(theta[i]!), Math.sin(theta[i]!)];
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) s[a]![b]! += row[a]! * row[b]!;
      s[a]![3]! += row[a]! * y[i]!;
    }
  }
  for (let c = 0; c < 3; c++) {
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = s[r]![c]! / s[c]![c]!;
      for (let j = c; j < 4; j++) s[r]![j]! -= f * s[c]![j]!;
    }
  }
  return Math.hypot(s[1]![3]! / s[1]![1]!, s[2]![3]! / s[2]![2]!);
}

/** Run one period of the sweep. */
export function raoPoint(
  exp: Experiment,
  vesselId: string,
  fromBow: number,
  period: number,
): RaoPoint {
  const run = raoExperiment(exp, vesselId, fromBow, period);
  const wave = run.waves[0]!;
  if (wave.kind !== 'regular') throw new Error('unreachable');
  const sim = new Simulation(run, { createVessel: createSimVessel });
  const ship = sim.vessels[0]!;
  const r = sim.field.regularWaves[0]!;
  const omega = r.omega;
  // Time between crests met at her speed; bounded for a following sea she nearly keeps up with.
  const U = run.vessels[0]!.speedKn * 0.514444;
  const encounter = Math.abs(omega + r.k * U * Math.cos((fromBow * Math.PI) / 180));
  const Te = Math.min((2 * Math.PI) / Math.max(encounter, 1e-3), 4 * period);
  const settle = Math.max(SETTLE * Te, MIN_SETTLE);
  const dt = sim.clock.dt;
  const every = Math.max(1, Math.round(Te / 40 / dt));
  const total = Math.round((settle + MEASURE * Te) / dt);
  const theta: number[] = [];
  const heave: number[] = [];
  const pitch: number[] = [];
  const roll: number[] = [];
  for (let i = 0; i < total; i++) {
    sim.stepOnce();
    if (sim.time < settle || i % every !== 0) continue;
    const t = ship.telemetry();
    theta.push(r.k * (r.dirX * t.position.x + r.dirY * t.position.y) - omega * sim.time);
    heave.push(t.heave);
    pitch.push(t.pitchDeg);
    roll.push(t.rollDeg);
  }
  const a = r.amplitude;
  const slopeDeg = (r.k * a * 180) / Math.PI;
  return {
    period,
    wavelength: (2 * Math.PI) / r.k,
    heave: fitResponse(theta, heave) / a,
    pitch: fitResponse(theta, pitch) / slopeDeg,
    roll: fitResponse(theta, roll) / slopeDeg,
  };
}

/** Length the sweep's periods are scaled to: the ship's own. */
export function sweepLength(exp: Experiment, vesselId: string): number {
  const ship = exp.vessels.find((v) => v.id === vesselId);
  if (!ship) throw new Error('The ship is no longer in the experiment.');
  return createVesselDefinition(ship.type, ship.scale).length;
}
