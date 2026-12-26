/**
 * The simulation kernel: owns the CPU ocean field, the vessels and the instruments, and
 * advances them with a fixed timestep. It has no DOM/worker dependencies, so it runs equally in
 * the Web Worker, in Node tests and in headless batch runs.
 */
import { FixedStepClock } from '../core/clock';
import { compassFrom } from '../core/mathUtil';
import { buildGpuOceanData, type GpuOceanData } from '../ocean/gpuData';
import {
  COAST_TILE,
  coastFieldFor,
  type CoastWindow,
  windowCorner,
} from '../ocean/coast/coastField';
import { cascadeSpecs, visualGridSize } from '../ocean/cascades';
import { basinWarnings } from '../ocean/basin/basin';
import { createColumnSample, OceanField } from '../ocean/oceanField';
import { SeaMix } from '../ocean/seaMix';
import { deepestDraft } from '../render/underwater/seafloor';
import type {
  Experiment,
  OceanQuality,
  VesselConfig,
  WaveSystem,
  Weather,
} from '../schema/experiment';
import type {
  DamageCause,
  HullFootprint,
  VesselCommand,
  VesselDefinition,
  VesselTelemetry,
} from '../vessel/api';
import { collisionDamage } from '../vessel/damage';
import { footprintContact, resolveContact, verticallyClear } from './collisions';
import { CREST_SPOT_SLOT, crestSpots, type CrestSpot } from './crestSpots';
import { seaDiagnostics } from './diagnostics';
import { Recorder } from './recorder';
import { Schedule, scheduledWaves } from './schedule';
import { cleanSectionRequest, sampleSection, SECTION_LEVELS } from './section';
import { WeatherField } from '../weather/weather';
import type {
  CameraProbe,
  CameraSurface,
  CollisionEvent,
  ProbeReading,
  SeaDiagnostics,
  SimFrame,
  WeatherReading,
} from './types';

/** What the simulation needs from a vessel implementation. */
export interface SimVessel {
  readonly id: string;
  readonly definition: VesselDefinition;
  step(dt: number, t: number): void;
  command(cmd: VesselCommand): void;
  telemetry(): VesselTelemetry;
  /** Collision support (vessels without it pass through each other). */
  hullFootprint?(): HullFootprint;
  applyCollision?(impulse: { x: number; y: number }, push: { x: number; y: number }): void;
  /** Receive health loss and its cause, optionally at a world horizontal contact position [m]. */
  applyDamage?(amount: number, cause: DamageCause, at?: { x: number; y: number }): void;
}

export type VesselFactory = (
  config: VesselConfig,
  field: OceanField,
  weather: WeatherField,
  options: { damage: boolean },
) => SimVessel;

/** Tiles per side of the coast window the view draws: 8 × 256 m = 2 km round the camera. */
export const COAST_WINDOW_TILES = 8;
/** Collision events kept for the next frame at most (older ones are dropped first). */
const MAX_PENDING_COLLISIONS = 64;
/** Minimum time between reported events of one pair in continuous contact [s]. */
const COLLISION_EVENT_INTERVAL = 1;
/** Closing speed below which a contact is resting, not an impact [m/s]. */
const IMPACT_SPEED = 0.05;

export interface SimulationOptions {
  createVessel: VesselFactory;
  /** Recorder sample rate [Hz]. */
  recordRate?: number;
}

export class Simulation {
  readonly experiment: Experiment;
  readonly field: OceanField;
  readonly weather: WeatherField;
  readonly vessels: SimVessel[] = [];
  readonly clock: FixedStepClock;
  readonly recorder: Recorder;
  private lastStepMs = 0;
  private pendingCollisions: CollisionEvent[] = [];
  private crestCache: { slot: number; x: number; y: number; spots: CrestSpot[] } | null = null;
  private readonly lastPairEvent = new Map<string, number>();
  /** Times of the second-order spectra the last frames carried. */
  private boundSent: number[] = [];
  /** Every wave system of the sea, the scheduled rogue waves included. */
  private readonly waves: readonly WaveSystem[];
  private schedule: Schedule;
  /** Scheduled events begun so far, and those no frame has told of yet. */
  private begun = 0;
  private pendingEvents: { id: string; t: number }[] = [];
  /** The view's sea kept apart by system, and the height factors it was last built with. */
  private seaMix: { quality: OceanQuality; mix: SeaMix } | null = null;
  private seaSent = '';
  private readonly sectionScratch = createColumnSample(SECTION_LEVELS);

  constructor(experiment: Experiment, options: SimulationOptions) {
    this.experiment = experiment;
    this.schedule = new Schedule(experiment);
    this.waves = scheduledWaves(experiment);
    this.field = new OceanField(this.waves, experiment.environment, {
      gains: this.schedule.gains,
      ...(experiment.basin ? { basin: experiment.basin } : {}),
    });
    this.weather = new WeatherField(experiment.weather, experiment.environment);
    this.clock = new FixedStepClock(experiment.timestep, 64);
    this.recorder = new Recorder(options.recordRate ?? 10);
    for (const v of experiment.vessels)
      this.vessels.push(
        options.createVessel(v, this.field, this.weather, { damage: experiment.damage }),
      );
    // The coast is in place before the first step, so every hull and gauge feels it from t = 0.
    const coast = experiment.environment.coast;
    if (coast.kind !== 'none') {
      const { bands, hsOpen } = this.field.openSeaBands();
      const draft = deepestDraft(this.vessels.map((v) => v.definition.draft));
      this.field.setCoast(coastFieldFor(coast, experiment.environment, bands, hsOpen, draft));
    }
    this.field.prepare(0);
    this.runSchedule(0);
    this.recordIfDue();
  }

  get time(): number {
    return this.clock.time;
  }

  /** Data for the GPU renderer at a given visual quality (default: the experiment's). */
  gpuData(quality: OceanQuality = this.experiment.quality): GpuOceanData {
    const env = this.experiment.environment;
    const gains = this.schedule.gains;
    if (!gains) return buildGpuOceanData(this.waves, env, quality, this.field.coastBands);
    if (this.seaMix?.quality !== quality) {
      const { spectral, dispersion } = this.field.sea;
      const n = visualGridSize(quality);
      this.seaMix = { quality, mix: new SeaMix(cascadeSpecs(), n, spectral, dispersion, gains) };
    }
    this.seaSent = this.seaHeights();
    return buildGpuOceanData(this.waves, env, quality, this.field.coastBands, {
      mix: this.seaMix.mix,
      gains,
      t: this.clock.time,
    });
  }

  /** The scheduled height factors now, as a key. */
  private seaHeights(): string {
    const gains = this.schedule.gains;
    return gains ? gains.ids.map((id) => gains.at(id, this.clock.time)).join() : '';
  }

  /** The view's sea again when scheduled events have changed its heights since the last one. */
  seaUpdate(quality?: OceanQuality): GpuOceanData | undefined {
    if (!this.schedule.gains || this.seaHeights() === this.seaSent) return undefined;
    return { ...this.gpuData(quality), ramp: true };
  }

  /** Change rain, cloud, visibility and lightning live; scheduled weather starts from these. */
  setWeather(weather: Weather): void {
    this.schedule = new Schedule({ ...this.experiment, weather });
    this.weather.setAtmosphere(weather);
    this.applyConditions(this.clock.time);
  }

  /** Bring the wind and the weather to time t and carry out the orders that are due. */
  private runSchedule(t: number): void {
    const { events } = this.schedule;
    if (events.length === 0) return;
    this.applyConditions(t);
    for (; this.begun < events.length; this.begun++) {
      const { id, time, action } = events[this.begun]!;
      if (time > t + 1e-9) break;
      this.pendingEvents.push({ id, t: time });
      if (action.kind !== 'order') continue;
      const { headingDeg, speedKn, anchor } = action;
      const steer = headingDeg !== undefined || speedKn !== undefined;
      this.command(action.vesselId, {
        ...(headingDeg !== undefined ? { headingDeg } : {}),
        ...(speedKn !== undefined ? { speedKn } : {}),
        ...(steer ? { autopilot: true } : {}),
        ...(anchor ? { anchor } : {}),
      });
    }
  }

  private applyConditions(t: number): void {
    const s = this.schedule;
    if (s.movesWind) {
      const w = s.windAt(t);
      this.weather.setMeanWind(w.windSpeed, w.windDirectionDeg);
    }
    if (s.movesWeather) this.weather.setAtmosphere(s.atmosphereAt(t));
  }

  /** Tile the last coast window was centred on; `null` before the first. */
  private coastSent: { i: number; j: number } | null = null;
  private openSeaSent = false;
  /** Whether the last `coastUpdate` ran out of time with tiles of its window still to bake. */
  coastPending = false;

  /**
   * The coast window round the camera at `focus`, when the view needs a new one: on the first
   * call, and once the camera has moved into another centre tile and every tile of the new
   * window is baked. Bakes tiles for at most `budgetMs` per call (at least one), so crossing a
   * tile never stalls the physics. `null` once for an open sea; `undefined` when nothing changed.
   */
  coastUpdate(focus: { x: number; y: number }, budgetMs = 6): CoastWindow | null | undefined {
    this.coastPending = false;
    const coast = this.field.coast;
    if (!coast) {
      if (this.openSeaSent) return undefined;
      this.openSeaSent = true;
      return null;
    }
    const x = Number.isFinite(focus.x) ? focus.x : 0;
    const y = Number.isFinite(focus.y) ? focus.y : 0;
    const i = Math.floor(x / COAST_TILE);
    const j = Math.floor(y / COAST_TILE);
    if (this.coastSent && this.coastSent.i === i && this.coastSent.j === j) return undefined;
    const [i0, j0] = windowCorner(x, y, COAST_WINDOW_TILES);
    const start = performance.now();
    let baked = 0;
    for (let tj = 0; tj < COAST_WINDOW_TILES; tj++) {
      for (let ti = 0; ti < COAST_WINDOW_TILES; ti++) {
        if (coast.has(i0 + ti, j0 + tj)) continue;
        if (baked > 0 && performance.now() - start > budgetMs) {
          this.coastPending = true;
          return undefined;
        }
        coast.tile(i0 + ti, j0 + tj);
        baked++;
      }
    }
    this.coastSent = { i, j };
    return coast.window(x, y, COAST_WINDOW_TILES);
  }

  diagnostics(): SeaDiagnostics {
    const out = seaDiagnostics(
      this.field.sea,
      this.field.hsAt(0),
      { x: this.field.currentX, y: this.field.currentY },
      this.field.env.secondOrder ? this.field.secondOrder : undefined,
      (t) => this.field.hsAt(t),
    );
    const { basin, env } = this.field;
    if (basin) out.warnings.push(...basinWarnings(basin.config, env.gravity));
    return out;
  }

  /** Run exactly one fixed step. */
  stepOnce(): void {
    const dt = this.clock.dt;
    const t = this.clock.time;
    this.runSchedule(t);
    this.field.prepare(t + dt);
    for (const v of this.vessels) v.step(dt, t);
    this.collide(t + dt);
    this.clock.commit();
    this.recordIfDue();
  }

  /**
   * Advance by elapsed (already time-scaled) seconds using the fixed-step accumulator.
   * Returns the number of steps taken.
   */
  advance(elapsed: number): number {
    const start = performance.now();
    const n = this.clock.advance(elapsed);
    for (let i = 0; i < n; i++) this.stepOnce();
    this.lastStepMs = performance.now() - start;
    return n;
  }

  step(count: number): void {
    const start = performance.now();
    for (let i = 0; i < count; i++) this.stepOnce();
    this.lastStepMs = performance.now() - start;
  }

  command(vesselId: string, cmd: VesselCommand): boolean {
    const v = this.vessels.find((x) => x.id === vesselId);
    if (!v) return false;
    v.command(cmd);
    return true;
  }

  probeReadings(t = this.clock.time): ProbeReading[] {
    return this.experiment.probes.map((p) => ({
      id: p.id,
      eta: this.field.surface(p.x, p.y, t).eta,
    }));
  }

  /** Sea surface height and vertical speed at a world point (for the underwater camera). */
  cameraSurface(x: number, y: number, t = this.clock.time): CameraSurface {
    const s = this.field.surface(x, y, t);
    return { eta: s.eta, etaT: s.etaT };
  }

  /** The current state; `cameraProbe` adds the sea surface under the camera. */
  frame(cameraProbe?: CameraProbe): SimFrame {
    const frame: SimFrame = {
      t: this.clock.time,
      vessels: this.vessels.map((v) => v.telemetry()),
      probes: this.probeReadings(),
      stepMs: this.lastStepMs,
      lagging: this.clock.lagging,
      samples: this.recorder.flush(),
      weather: this.weatherAt(0, 0, this.clock.time),
      collisions: this.flushCollisions(),
    };
    if (cameraProbe && Number.isFinite(cameraProbe.x) && Number.isFinite(cameraProbe.y)) {
      frame.cameraSurface = this.cameraSurface(cameraProbe.x, cameraProbe.y);
    }
    const focus = cameraProbe?.crests;
    if (focus && Number.isFinite(focus.x) && Number.isFinite(focus.y)) {
      frame.crests = this.crestsNear(focus.x, focus.y);
    }
    const bound = this.field.boundSnapshots().filter((b) => !this.boundSent.includes(b.t));
    if (bound.length > 0) {
      this.boundSent = this.field.boundSnapshots().map((b) => b.t);
      frame.bound = bound;
    }
    if (this.schedule.gains) frame.hs = this.field.hsAt(this.clock.time);
    if (this.field.basin) frame.basin = this.field.basin.frame(this.clock.time);
    if (this.pendingEvents.length > 0) {
      frame.events = this.pendingEvents;
      this.pendingEvents = [];
    }
    if (this.schedule.movesWind || this.schedule.movesWeather) {
      const t = this.clock.time;
      frame.conditions = { ...this.schedule.windAt(t), ...this.schedule.atmosphereAt(t) };
    }
    const section = cleanSectionRequest(cameraProbe?.section);
    if (section) {
      frame.section = sampleSection(this.field, section, this.clock.time, this.sectionScratch);
    }
    return frame;
  }

  /**
   * Crest spots round a focus at the current time, re-drawn once per time slot (and when the
   * focus moves far) so the worker samples the surface only a few times a second.
   */
  private crestsNear(x: number, y: number): CrestSpot[] {
    const t = this.clock.time;
    const slot = Math.floor(t / CREST_SPOT_SLOT);
    const c = this.crestCache;
    if (c && c.slot === slot && Math.hypot(c.x - x, c.y - y) < 20) return c.spots;
    const hs = this.field.crestScale;
    const spots = crestSpots((px, py) => this.field.surface(px, py, t), x, y, hs, slot);
    this.crestCache = { slot, x, y, spots };
    return spots;
  }

  /** Collision events since the last call. */
  flushCollisions(): CollisionEvent[] {
    const out = this.pendingCollisions;
    this.pendingCollisions = [];
    return out;
  }

  /**
   * Separate overlapping hulls, exchange momentum and deal impact damage. Pairs whose hulls are
   * vertically clear of each other (a submarine under a surface ship's keel) pass freely.
   */
  private collide(t: number): void {
    const bodies: { v: SimVessel; f: HullFootprint }[] = [];
    for (const v of this.vessels) {
      if (v.hullFootprint && v.applyCollision) bodies.push({ v, f: v.hullFootprint() });
    }
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const A = bodies[i]!;
        const B = bodies[j]!;
        if (verticallyClear(A.f, B.f)) continue;
        const c = footprintContact(A.f, B.f);
        if (!c) continue;
        const r = resolveContact(A.f, B.f, c);
        A.v.applyCollision!({ x: -r.jx, y: -r.jy }, r.pushA);
        B.v.applyCollision!({ x: r.jx, y: r.jy }, r.pushB);
        // Later pairs this step see the updated state.
        A.f = A.v.hullFootprint!();
        B.f = B.v.hullFootprint!();
        if (r.closingSpeed < IMPACT_SPEED) continue;
        // Both structures crumple in the contact zone: each absorbs half the energy.
        const da = collisionDamage(0.5 * r.energy, A.f.mass);
        const db = collisionDamage(0.5 * r.energy, B.f.mass);
        if (this.experiment.damage) {
          A.v.applyDamage?.(da, 'collision', c);
          B.v.applyDamage?.(db, 'collision', c);
        }
        const severity = Math.min(1, Math.max(da, db));
        const key = `${A.v.id}|${B.v.id}`;
        const last = this.lastPairEvent.get(key) ?? -Infinity;
        if (t - last < COLLISION_EVENT_INTERVAL && severity < 0.02) continue;
        this.lastPairEvent.set(key, t);
        this.pendingCollisions.push({ a: A.v.id, b: B.v.id, x: c.x, y: c.y, t, severity });
        if (this.pendingCollisions.length > MAX_PENDING_COLLISIONS) this.pendingCollisions.shift();
      }
    }
  }

  /** Weather readout at a point (for the HUD). */
  weatherAt(x: number, y: number, t: number): WeatherReading {
    const w = this.weather.windAt(x, y, t, { u: 0, v: 0, speed: 0, squall: 0 });
    return {
      windSpeed: w.speed,
      windFromDeg: compassFrom(w.u, w.v),
      squall: w.squall,
      rainMmH: this.weather.rainAt(x, y, t),
    };
  }

  private recordIfDue(): void {
    // Sampling happens on step boundaries; the recorder rate must divide the step rate for
    // exactly uniform samples (default 120 Hz physics / 10 Hz recording).
    const t = this.clock.time;
    while (this.recorder.due(t)) {
      const values: Record<string, number> = {};
      values['weather:wind'] = this.weather.windAt(0, 0, t, {
        u: 0,
        v: 0,
        speed: 0,
        squall: 0,
      }).speed;
      for (const p of this.experiment.probes) {
        values[`${p.id}:eta`] = this.field.surface(p.x, p.y, t).eta;
      }
      for (const v of this.vessels) {
        const tel = v.telemetry();
        values[`${v.id}:heave`] = tel.heave;
        values[`${v.id}:roll`] = tel.rollDeg;
        values[`${v.id}:pitch`] = tel.pitchDeg;
        values[`${v.id}:speed`] = tel.speedKn;
        values[`${v.id}:heading`] = tel.headingDeg;
        values[`${v.id}:bridgeAccel`] = tel.bridgeAccel;
        values[`${v.id}:bowAccel`] = tel.bowAccel;
        values[`${v.id}:wind`] = tel.windSpeed;
        values[`${v.id}:health`] = tel.health;
      }
      this.recorder.record(values);
    }
  }
}
