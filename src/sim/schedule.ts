/**
 * The event schedule of an experiment: what the wind, the sea, the weather and the ships are told
 * to do, and when.
 *
 * Everything that ramps (wind, wave height, rain, cloud …) is a pure function of simulated time,
 * so a run stays reproducible and the view can work out the same values as the physics worker.
 * A ramp starts from whatever value holds when it begins, so events may overlap.
 */
import type { SeaGains } from '../ocean/seaMix';
import type {
  Environment,
  Experiment,
  ScheduledEvent,
  WaveSystem,
  Weather,
} from '../schema/experiment';

/** A quantity that changes in straight ramps. */
export class Ramp {
  private readonly parts: { t0: number; duration: number; from: number; to: number }[] = [];

  /** `turn`: the values are compass bearings, which go the short way round. */
  constructor(
    readonly start: number,
    private readonly turn = false,
  ) {}

  /** Go to `value` over `duration` seconds from `t0`. Ramps are added in time order. */
  add(t0: number, duration: number, value: number): void {
    const from = this.raw(t0);
    const to = this.turn ? from + ((((value - from) % 360) + 540) % 360) - 180 : value;
    this.parts.push({ t0, duration, from, to });
  }

  private raw(t: number): number {
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i]!;
      if (t < p.t0) continue;
      const s = p.duration > 0 ? Math.min((t - p.t0) / p.duration, 1) : 1;
      return p.from + (p.to - p.from) * s;
    }
    return this.start;
  }

  at(t: number): number {
    const v = this.raw(t);
    return this.turn ? ((v % 360) + 360) % 360 : v;
  }

  /** Largest value it ever takes. */
  get peak(): number {
    return Math.max(this.start, ...this.parts.flatMap((p) => [p.from, p.to]));
  }

  get moves(): boolean {
    return this.parts.length > 0;
  }
}

export type Atmosphere = Pick<Weather, 'rainMmH' | 'cloudCover' | 'visibilityKm' | 'lightning'>;

/** Wave systems whose height a ramp can scale: a nonlinear wave's shape depends on its height. */
export function canScale(w: WaveSystem): boolean {
  return (
    w.kind === 'spectrum' ||
    w.kind === 'wind' ||
    (w.kind === 'regular' && w.theory !== 'stokes5' && w.theory !== 'cnoidal')
  );
}

export class Schedule {
  /** Enabled events in time order (equal times keep the document's order). */
  readonly events: readonly ScheduledEvent[];
  readonly gains: SeaGains | null;
  private readonly windSpeed: Ramp;
  private readonly windFrom: Ramp;
  private readonly weather: { rain: Ramp; cloud: Ramp; visibility: Ramp };
  private readonly lightning: { t: number; on: boolean }[] = [];
  private readonly base: Atmosphere;

  constructor(
    exp: Pick<Experiment, 'events' | 'environment' | 'weather'> & { waves: readonly WaveSystem[] },
  ) {
    this.events = exp.events
      .filter((e) => e.enabled)
      .map((e, i) => ({ e, i }))
      .sort((a, b) => a.e.time - b.e.time || a.i - b.i)
      .map(({ e }) => e);
    const env = exp.environment;
    this.base = exp.weather;
    this.windSpeed = new Ramp(env.windSpeed);
    this.windFrom = new Ramp(env.windDirectionDeg, true);
    this.weather = {
      rain: new Ramp(exp.weather.rainMmH),
      cloud: new Ramp(exp.weather.cloudCover),
      visibility: new Ramp(exp.weather.visibilityKm),
    };
    const gains = new Map<string, Ramp>();
    for (const { time, action: a } of this.events) {
      if (a.kind === 'wind') {
        this.windSpeed.add(time, a.duration, a.windSpeed);
        if (a.windDirectionDeg !== undefined)
          this.windFrom.add(time, a.duration, a.windDirectionDeg);
      } else if (a.kind === 'weather') {
        this.weather.rain.add(time, a.duration, a.rainMmH);
        this.weather.cloud.add(time, a.duration, a.cloudCover);
        this.weather.visibility.add(time, a.duration, a.visibilityKm);
        this.lightning.push({ t: time, on: a.lightning });
      } else if (a.kind === 'waves') {
        const w = exp.waves.find((x) => x.id === a.waveId);
        if (!w || !canScale(w)) continue;
        if (!gains.has(w.id)) gains.set(w.id, new Ramp(1));
        gains.get(w.id)!.add(time, a.duration, a.gain);
      }
    }
    this.gains = gains.size
      ? {
          ids: [...gains.keys()],
          has: (id) => gains.has(id),
          at: (id, t) => gains.get(id)?.at(t) ?? 1,
          peak: (id) => gains.get(id)?.peak ?? 1,
        }
      : null;
  }

  /** Whether events change the mean wind, and whether they change rain, cloud or visibility. */
  get movesWind(): boolean {
    return this.windSpeed.moves;
  }
  get movesWeather(): boolean {
    return this.weather.rain.moves;
  }

  /** Mean 10 m wind at time t: speed [m/s] and the bearing it comes from [deg]. */
  windAt(t: number): Pick<Environment, 'windSpeed' | 'windDirectionDeg'> {
    return { windSpeed: this.windSpeed.at(t), windDirectionDeg: this.windFrom.at(t) };
  }

  atmosphereAt(t: number): Atmosphere {
    let lightning = this.base.lightning;
    for (const l of this.lightning) if (l.t <= t) lightning = l.on;
    return {
      rainMmH: this.weather.rain.at(t),
      cloudCover: this.weather.cloud.at(t),
      visibilityKm: this.weather.visibility.at(t),
      lightning,
    };
  }
}

/**
 * The wave systems of an experiment with its scheduled rogue waves: each is a focused group that
 * runs from the start of the experiment and meets at the event's place and time.
 */
export function scheduledWaves(exp: Pick<Experiment, 'waves' | 'events'>): WaveSystem[] {
  const rogues = exp.events.flatMap((e): WaveSystem[] => {
    const a = e.action;
    if (!e.enabled || a.kind !== 'rogue') return [];
    return [
      {
        id: e.id,
        name: e.name,
        enabled: true,
        kind: 'focused',
        directionDeg: a.directionDeg,
        crestHeight: a.crestHeight,
        tp: a.tp,
        focusX: a.x,
        focusY: a.y,
        focusTime: e.time,
        seed: 1,
      },
    ];
  });
  return rogues.length ? [...exp.waves, ...rogues] : exp.waves;
}
