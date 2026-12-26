/**
 * The scripting API: what `lab` and the helper functions do in the Script tab and in
 * `pnpm lab file.js`. It drives the same simulation kernel as the app, without a picture, as
 * fast as the machine goes. Runs are deterministic: the same script gives the same numbers.
 *
 * Angles are compass bearings in degrees, speeds of ships knots, everything else SI.
 */
import {
  motionSicknessIncidence,
  rms,
  spectralParameters,
  welchPsd,
  zeroCrossingStatistics,
  type Psd,
  type WaveStatistics,
} from '../instruments/analysis';
import {
  EnvironmentSchema,
  parseExperiment,
  SCHEMA_VERSION,
  WaveSystemSchema,
  type Experiment,
  type VesselConfig,
  type VesselType,
  type WaveSystem,
} from '../schema/experiment';
import { PRESETS, presetExperiment } from '../schema/presets';
import { Simulation } from '../sim/Simulation';
import type { SeaDiagnostics } from '../sim/types';
import { createSimVessel } from '../sim/vessels';
import type { VesselCommand, VesselTelemetry } from '../vessel/api';

export type Cell = number | string | boolean | null;
export type Row = Record<string, Cell>;
export interface Plot {
  x: string;
  y: string[];
}

/** What a script tells its host while it runs. */
export type ScriptEvent =
  | { type: 'log'; text: string }
  | { type: 'row'; row: Row }
  | { type: 'plot'; plot: Plot }
  /** Simulated seconds done in this script, and those of the current run. */
  | { type: 'progress'; done: number; run: number; of: number };

export interface RunOptions {
  /** Simulated time to run [s]. */
  seconds: number;
  /** Seconds at the start of this run that the statistics leave out. */
  settle?: number;
  /** Stop early when this returns true (asked twice per simulated second). */
  until?: () => boolean;
}

export interface Channel {
  /** Samples of the last run after settling, `rate` per second. */
  values: number[];
  rate: number;
  mean: number;
  /** Root mean square about the mean. */
  rms: number;
  min: number;
  max: number;
}

/** Steps between checks of `until` and progress reports [simulated s]. */
const CHUNK = 0.5;
const RATE = 10;
/** Longest single run [s]: ten hours, so that a slip of the keyboard ends. */
const MAX_RUN = 36_000;

function channel(values: number[]): Channel {
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    sum += v;
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  const n = values.length;
  const none = Number.NaN;
  return {
    values,
    rate: RATE,
    mean: n > 0 ? sum / n : none,
    rms: n > 0 ? rms(values) : none,
    min: n > 0 ? min : none,
    max: n > 0 ? max : none,
  };
}

/** A ship of the scene. */
export class Ship {
  constructor(
    private readonly lab: Lab,
    readonly id: string,
  ) {}

  /** Her entry in the scene: change it before a run (type, scale, loadFactor, x, y, …). */
  get config(): VesselConfig {
    const c = this.lab.scene.vessels.find((v) => v.id === this.id);
    if (!c) throw new Error(`The ship "${this.id}" is no longer in the scene.`);
    return c;
  }

  get name(): string {
    return this.config.name;
  }

  /** Before a run: the heading she starts on. During one: the autopilot's new heading. */
  setHeading(headingDeg: number): this {
    const h = ((headingDeg % 360) + 360) % 360;
    if (this.lab.running) this.command({ headingDeg: h, autopilot: true });
    else this.config.headingDeg = h;
    return this;
  }

  /** Before a run: the speed she starts at. During one: the autopilot's new speed [kn]. */
  setSpeed(speedKn: number): this {
    if (this.lab.running) this.command({ speedKn, autopilot: true });
    else this.config.speedKn = speedKn;
    return this;
  }

  /** Any order the app can give: rudder, throttle, anchor, flooding, pumps, depth… */
  command(order: VesselCommand): this {
    this.lab.order(this.id, order);
    return this;
  }

  /** How she is now. */
  get now(): VesselTelemetry {
    const v = this.lab.simulation().vessels.find((x) => x.id === this.id);
    if (!v) throw new Error(`The ship "${this.id}" is no longer in the scene.`);
    return v.telemetry();
  }

  /** Roll, pitch, heave, speed and accelerations over the last run, after settling. */
  get stats() {
    const c = (name: string) => channel(this.lab.record(`${this.id}:${name}`));
    return {
      /** [deg], + starboard down */
      roll: c('roll'),
      /** [deg], + bow down */
      pitch: c('pitch'),
      /** [m] */
      heave: c('heave'),
      /** [kn] */
      speed: c('speed'),
      /** [deg] */
      heading: c('heading'),
      /** Vertical [m/s²] */
      bowAccel: c('bowAccel'),
      bridgeAccel: c('bridgeAccel'),
      /** 0–1 */
      health: c('health'),
    };
  }

  /** Share of people sick on the bridge after two hours of the last run [%]. */
  get seasickness(): number {
    const { values, rms: a } = this.stats.bridgeAccel;
    const tz = zeroCrossingStatistics(values, RATE).tz;
    return tz > 0 ? motionSicknessIncidence(a, 1 / tz, this.lab.scene.environment.gravity) : 0;
  }
}

/** A wave gauge of the scene. */
export class Gauge {
  constructor(
    private readonly lab: Lab,
    readonly id: string,
  ) {}

  /** Water level now [m]. */
  get eta(): number {
    const p = this.lab.scene.probes.find((x) => x.id === this.id);
    if (!p) throw new Error(`The gauge "${this.id}" is no longer in the scene.`);
    return this.lab.surface(p.x, p.y);
  }

  /** Level over the last run, with wave heights and periods by zero up-crossing. */
  get stats(): Channel & WaveStatistics & { hs: number } {
    const c = channel(this.lab.record(`${this.id}:eta`));
    return { ...c, ...zeroCrossingStatistics(c.values, RATE), hs: 4 * c.rms };
  }

  /** Power spectrum of the last run: `freq` [Hz] and `density` [m²/Hz], with hm0, tp, tm02. */
  spectrum(segmentLength = 256): Psd & ReturnType<typeof spectralParameters> {
    const psd = welchPsd(this.lab.record(`${this.id}:eta`), RATE, segmentLength);
    return { ...psd, ...spectralParameters(psd) };
  }
}

type ShipOptions = Partial<Omit<VesselConfig, 'id' | 'type'>> & {
  /** Short for headingDeg and speedKn. */
  heading?: number;
  speed?: number;
};

export class Lab {
  /** The experiment document the next run starts from. Change anything in it before a run. */
  scene: Experiment;
  /** The scene as it was when the script started: `lab.scene = lab.copy(lab.opened)`. */
  readonly opened: Experiment;
  private sim: Simulation | null = null;
  /** The scene the simulation was made from. */
  private made = '';
  /** Orders given before the first step: a scene edited after them still gets them. */
  private early: { id: string; order: VesselCommand }[] = [];
  private readonly records = new Map<string, number[]>();
  private done = 0;
  private serial = 0;

  constructor(
    scene: Experiment,
    private readonly emit: (e: ScriptEvent) => void,
  ) {
    this.opened = structuredClone(scene);
    this.scene = structuredClone(scene);
  }

  /** Ids of the built-in experiments, for `lab.load`. */
  get presets(): string[] {
    return PRESETS.map((p) => p.id);
  }

  /** Start from a built-in experiment. */
  load(id: string): this {
    if (!PRESETS.some((p) => p.id === id))
      throw new Error(`There is no preset "${id}". There are: ${this.presets.join(', ')}.`);
    this.reset();
    this.scene = presetExperiment(id);
    return this;
  }

  /** Start from an empty, windless sea (deep unless a depth is given). */
  clear(depth = 4000): this {
    this.reset();
    this.scene = {
      ...structuredClone(this.opened),
      name: 'Script',
      description: '',
      environment: EnvironmentSchema.parse({ depth, windSpeed: 0 }),
      waves: [],
      vessels: [],
      probes: [],
      events: [],
      basin: undefined,
      schemaVersion: SCHEMA_VERSION,
    };
    return this;
  }

  /** Go back to time 0. The scene keeps the changes made to it, not the orders of the run. */
  reset(): this {
    this.sim = null;
    this.made = '';
    this.early = [];
    this.records.clear();
    return this;
  }

  copy<T>(value: T): T {
    return structuredClone(value);
  }

  /** Whether a run has begun since the last reset. */
  get running(): boolean {
    return this.time > 0;
  }

  /** Simulated time since the last reset [s]. */
  get time(): number {
    return this.sim?.time ?? 0;
  }

  /** Wave heights, lengths and the model's warnings for this sea. */
  get diagnostics(): SeaDiagnostics {
    return this.simulation().diagnostics();
  }

  readonly ocean = {
    /** Add waves made by jonswap(), wind(), regular(), solitary() or rogue(). */
    add: (...waves: Partial<WaveSystem>[]): void => {
      this.editable();
      for (const w of waves) {
        const id = this.id('wave');
        this.scene.waves.push(WaveSystemSchema.parse({ id, name: id, ...w }));
      }
    },
    /** Take all waves away. */
    clear: (): void => {
      this.editable();
      this.scene.waves = [];
    },
  };

  readonly ships = {
    /** Put a ship in the sea. */
    spawn: (type: VesselType, options: ShipOptions = {}): Ship => {
      this.editable();
      const { heading, speed, ...o } = options;
      const id = this.id('ship');
      const config = {
        name: id,
        x: 0,
        y: 0,
        headingDeg: heading ?? 0,
        speedKn: speed ?? 0,
        autopilot: true,
        ...o,
        id,
        type,
      };
      // The document's own defaults fill in the rest.
      this.scene = this.checked({
        ...this.scene,
        vessels: [...this.scene.vessels, config as VesselConfig],
      });
      return new Ship(this, id);
    },
    /** A ship by her name or id (the first one without either). */
    get: (nameOrId?: string): Ship => {
      const v = this.scene.vessels.find(
        (x) => nameOrId === undefined || x.id === nameOrId || x.name === nameOrId,
      );
      if (!v) throw new Error(nameOrId ? `There is no ship "${nameOrId}".` : 'There is no ship.');
      return new Ship(this, v.id);
    },
    all: (): Ship[] => this.scene.vessels.map((v) => new Ship(this, v.id)),
  };

  readonly gauges = {
    add: ({ x = 0, y = 0, name }: { x?: number; y?: number; name?: string } = {}): Gauge => {
      this.editable();
      const id = this.id('gauge');
      this.scene.probes.push({ id, name: name ?? id, kind: 'wave-gauge', x, y });
      return new Gauge(this, id);
    },
    get: (nameOrId?: string): Gauge => {
      const p = this.scene.probes.find(
        (q) => nameOrId === undefined || q.id === nameOrId || q.name === nameOrId,
      );
      if (!p) throw new Error(nameOrId ? `There is no gauge "${nameOrId}".` : 'There is no gauge.');
      return new Gauge(this, p.id);
    },
  };

  readonly report = {
    /** Add a line to the results table. */
    add: (row: Row): void => {
      const clean: Row = {};
      for (const [k, v] of Object.entries(row as Record<string, unknown>))
        clean[k] =
          v === null || ['number', 'string', 'boolean'].includes(typeof v) ? (v as Cell) : show(v);
      this.emit({ type: 'row', row: clean });
    },
    /** Draw columns of the table against one of them. */
    plot: (x: string, ...y: string[]): void => {
      if (y.length === 0) throw new Error("Say what to draw: lab.report.plot('heading', 'roll').");
      this.emit({ type: 'plot', plot: { x, y } });
    },
  };

  /** Elevation of the water at a place now [m]. */
  surface(x: number, y: number): number {
    const s = this.simulation();
    return s.field.surface(x, y, s.time).eta;
  }

  /** Simulate. Runs without a reset between them go on where the last one stopped. */
  run(options: RunOptions | number): this {
    const {
      seconds,
      settle = 0,
      until,
    } = typeof options === 'number' ? { seconds: options } : options;
    if (!(seconds > 0 && seconds <= MAX_RUN))
      throw new Error(`lab.run needs a time between 0 and ${MAX_RUN} seconds, not ${seconds}.`);
    if (!(settle >= 0 && settle < seconds))
      throw new Error('The settling time has to be shorter than the run.');
    const sim = this.simulation();
    this.records.clear();
    const start = sim.time;
    // What was sampled before this run (the start itself) belongs to it only at time 0.
    if (start > 0) sim.recorder.flush();
    const perChunk = Math.max(1, Math.round(CHUNK / sim.clock.dt));
    const total = Math.round(seconds / sim.clock.dt);
    for (let n = 0; n < total;) {
      const steps = Math.min(perChunk, total - n);
      sim.step(steps);
      n += steps;
      this.keep(sim, start + settle);
      this.done += steps * sim.clock.dt;
      this.emit({ type: 'progress', done: this.done, run: n * sim.clock.dt, of: seconds });
      if (until?.()) break;
    }
    return this;
  }

  private keep(sim: Simulation, from: number): void {
    const block = sim.recorder.flush();
    if (!block) return;
    const skip = Math.max(0, Math.ceil((from - block.t0) * block.rate - 1e-6));
    for (const [name, values] of Object.entries(block.channels)) {
      let r = this.records.get(name);
      if (!r) this.records.set(name, (r = []));
      for (let i = skip; i < values.length; i++) r.push(values[i]!);
    }
  }

  /** @internal Samples of a channel over the last run. */
  record(name: string): number[] {
    return this.records.get(name) ?? [];
  }

  /** @internal The simulation of the scene: made when needed, and again if edited before a run. */
  simulation(): Simulation {
    const now = JSON.stringify(this.scene);
    if (this.sim && now === this.made) return this.sim;
    if (this.running)
      throw new Error('The scene was changed during a run. Call lab.reset() before the next one.');
    this.scene = this.checked(this.scene);
    this.made = JSON.stringify(this.scene);
    this.sim = new Simulation(this.scene, {
      createVessel: createSimVessel,
      recordRate: RATE,
    });
    for (const { id, order } of this.early) this.sim.command(id, order);
    return this.sim;
  }

  /** @internal Give a ship an order, now or as the run begins. */
  order(id: string, order: VesselCommand): void {
    this.simulation().command(id, order);
    if (!this.running) this.early.push({ id, order: structuredClone(order) });
  }

  private checked(scene: Experiment): Experiment {
    const r = parseExperiment(scene);
    if (!r.ok) throw new Error(`The scene is not valid. ${r.errors.slice(0, 5).join('; ')}`);
    return r.experiment;
  }

  private editable(): void {
    if (this.running) throw new Error('Call lab.reset() before changing the scene.');
  }

  private id(prefix: string): string {
    const used = new Set(
      [...this.scene.waves, ...this.scene.vessels, ...this.scene.probes, ...this.scene.events].map(
        (x) => x.id,
      ),
    );
    let id: string;
    do id = `${prefix}-${++this.serial}`;
    while (used.has(id));
    return id;
  }
}

interface Sea {
  /** Compass bearing the waves come from [deg]. */
  dir?: number;
  seed?: number;
  /** Mitsuyasu spreading exponent: higher is longer-crested. */
  spread?: number;
}

const on = { enabled: true } as const;

/** The helper functions scripts can use beside `lab`. */
export const helpers = {
  /** Numbers from a to b, both included, `step` apart. */
  range(a: number, b: number, step = 1): number[] {
    if (!(step !== 0) || !Number.isFinite((b - a) / step)) throw new Error('range(from, to, step)');
    const n = Math.floor((b - a) / step + 1e-9);
    return Array.from({ length: Math.max(0, n + 1) }, (_, i) => a + i * step);
  },
  /** An irregular sea by its significant height [m] and peak period [s]. */
  jonswap: ({
    hs,
    tp,
    gamma = 3.3,
    dir = 270,
    seed = 1,
    spread = 10,
  }: Sea & { hs: number; tp: number; gamma?: number }): Partial<WaveSystem> => ({
    ...on,
    kind: 'spectrum',
    spectrum: 'jonswap',
    hs,
    tp,
    gamma,
    directionDeg: dir,
    seed,
    spreading: { model: 'mitsuyasu', s: spread },
  }),
  /** The sea a wind [m/s] raises over a fetch [km]. */
  wind: ({
    speed,
    fetchKm,
    dir = 270,
    seed = 1,
    spread = 10,
  }: Sea & { speed: number; fetchKm: number }): Partial<WaveSystem> => ({
    ...on,
    kind: 'wind',
    followWeather: false,
    windSpeed: speed,
    fetchKm,
    directionDeg: dir,
    seed,
    spreading: { model: 'mitsuyasu', s: spread },
  }),
  /** Regular waves; theory 'airy', 'stokes2', 'stokes5' or 'cnoidal'. */
  regular: ({
    height,
    period,
    dir = 270,
    theory = 'airy',
  }: {
    height: number;
    period: number;
    dir?: number;
    theory?: Extract<WaveSystem, { kind: 'regular' }>['theory'];
  }): Partial<WaveSystem> => ({
    ...on,
    kind: 'regular',
    height,
    period,
    theory,
    directionDeg: dir,
  }),
  /** One hump travelling over the depth. */
  solitary: ({ height, dir = 270 }: { height: number; dir?: number }): Partial<WaveSystem> => ({
    ...on,
    kind: 'solitary',
    height,
    directionDeg: dir,
  }),
  /** A focused group with its crest at one place and time. */
  rogue: ({
    crest,
    tp,
    time = 60,
    x = 0,
    y = 0,
    dir = 270,
  }: {
    crest: number;
    tp: number;
    time?: number;
    x?: number;
    y?: number;
    dir?: number;
  }): Partial<WaveSystem> => ({
    ...on,
    kind: 'focused',
    crestHeight: crest,
    tp,
    focusTime: time,
    focusX: x,
    focusY: y,
    directionDeg: dir,
  }),
};

/** A value as text for the log. */
export function show(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(+v.toPrecision(6));
  if (v instanceof Error) return v.message;
  try {
    return (
      JSON.stringify(v, (_, x: unknown) =>
        typeof x === 'number' && !Number.isInteger(x) ? +x.toPrecision(6) : x,
      ) ?? String(v)
    );
  } catch {
    return String(v);
  }
}

/** Put `lab`, `print` and the helpers where a script finds them. */
export function install(scope: object, scene: Experiment, emit: (e: ScriptEvent) => void): Lab {
  const lab = new Lab(scene, emit);
  const print = (...args: unknown[]) => emit({ type: 'log', text: args.map(show).join(' ') });
  Object.assign(scope, { lab, print, ...helpers });
  return lab;
}
