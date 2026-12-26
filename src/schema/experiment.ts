/**
 * Experiment file format (versioned). Every experiment the lab can run is fully described by
 * one of these documents, which makes runs reproducible, shareable and diff-able.
 *
 * Conventions:
 *  - SI units unless the field name says otherwise (…Deg, …Kn, …Km).
 *  - Wave & wind directions are compass bearings the waves/wind COME FROM (0 = from north,
 *    90 = from east), as used by NDBC/WMO.
 *  - Vessel headings are compass bearings the bow points TOWARD (0 = north, 90 = east).
 *  - World frame: x east, y north, z up, origin at the mean water level.
 */
import { z } from 'zod';

// No eval-compiled parsers: the production Content-Security-Policy (core/csp.ts) forbids eval,
// and zod's probe for it is reported as a violation even though it is caught.
z.config({ jitless: true });

export const SCHEMA_VERSION = 1 as const;

const finite = () => z.number().finite();
/**
 * Scene-object ids appear in CSV headers and telemetry channel names, so they are short and
 * plain: letters, digits, '-' and '_'.
 */
const objectId = () =>
  z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Ids use 1–64 letters, digits, "-" or "_".');
/** Horizontal position [m]; the lab is a few kilometres across, far inside float32 range. */
const position = () => finite().min(-20000).max(20000);

export const SpreadingSchema = z.object({
  model: z.enum(['cos2s', 'mitsuyasu', 'donelan-banner', 'none']).default('mitsuyasu'),
  /** Spreading exponent s (cos-2s) or peak s_p (Mitsuyasu). Larger = narrower. */
  s: finite().min(0.5).max(200).default(10),
});
export type Spreading = z.infer<typeof SpreadingSchema>;

const waveSystemBase = {
  id: objectId(),
  name: z.string().min(1).max(60),
  enabled: z.boolean().default(true),
  /** Compass bearing the waves come FROM [deg]. */
  directionDeg: finite().min(0).max(360),
};

export const SpectrumSystemSchema = z.object({
  ...waveSystemBase,
  kind: z.literal('spectrum'),
  spectrum: z.enum(['jonswap', 'pierson-moskowitz', 'bretschneider']),
  /** Significant wave height H_s = 4√m₀ [m]. */
  hs: finite().min(0).max(30),
  /** Peak period T_p [s]. */
  tp: finite().min(0.5).max(30),
  /** JONSWAP peak enhancement γ (ignored by PM/Bretschneider). */
  gamma: finite().min(1).max(10).default(3.3),
  /** Apply the TMA (Kitaigorodskii) finite-depth correction. H_s is then re-normalised. */
  depthLimited: z.boolean().default(true),
  /**
   * A swell from a distant storm rather than a local wind sea. Its short waves have died away on
   * the way, so the spectrum is tapered above about twice its peak frequency.
   */
  swell: z.boolean().default(false),
  spreading: SpreadingSchema,
  seed: z.number().int().min(0).max(0xffffffff),
});

export const WindSeaSystemSchema = z.object({
  ...waveSystemBase,
  kind: z.literal('wind'),
  /**
   * Take wind speed and direction from the weather (environment wind) instead of the values
   * below, so the sea builds and veers with the weather you set.
   */
  followWeather: z.boolean().default(false),
  /** 10 m wind speed [m/s]. */
  windSpeed: finite().min(0).max(45),
  /** Fetch [km]. Sea becomes fully developed (Pierson–Moskowitz) for long fetches. */
  fetchKm: finite().min(0.1).max(5000),
  spreading: SpreadingSchema,
  seed: z.number().int().min(0).max(0xffffffff),
});

export const RegularWaveSystemSchema = z.object({
  ...waveSystemBase,
  kind: z.literal('regular'),
  /** Wave height H (crest to trough) [m]. */
  height: finite().min(0).max(30),
  /** Wave period T [s]. */
  period: finite().min(0.3).max(30),
  phaseDeg: finite().min(-360).max(360).default(0),
  /**
   * Wave theory. Absent means 'stokes2', which is what every earlier version drew: a linear wave
   * plus the second-order Stokes harmonic (when choppiness is above zero). 'airy' is the pure
   * linear wave, 'stokes5' Fenton's (1985) fifth-order Stokes wave, 'cnoidal' the KdV wave for
   * shallow, long waves.
   */
  theory: z.enum(['airy', 'stokes2', 'stokes5', 'cnoidal']).optional(),
});

/**
 * A solitary wave (Boussinesq sech² hump) travelling over the mean depth. The lab is periodic,
 * so humps repeat every `spacing` metres (0 = automatic).
 */
export const SolitaryWaveSystemSchema = z.object({
  ...waveSystemBase,
  kind: z.literal('solitary'),
  /** Crest height above the still water level [m] (limited to 0.78 of the depth). */
  height: finite().min(0).max(30),
  /** Distance between repeated humps [m]; 0 chooses 24 decay lengths. */
  spacing: finite().min(0).max(20000).default(0),
  phaseDeg: finite().min(-360).max(360).default(0),
});

/**
 * Focused wave group ("NewWave", Tromans et al. 1991): the linear components of a JONSWAP sea
 * phased so that their crests coincide at one place and time. The standard deterministic
 * model of an extreme (rogue) crest such as the 1995 Draupner wave.
 */
export const FocusedWaveSystemSchema = z.object({
  ...waveSystemBase,
  kind: z.literal('focused'),
  /** Linear crest elevation at the focus [m], added to the background sea. */
  crestHeight: finite().min(0).max(30),
  /** Peak period of the underlying JONSWAP shape [s] (keep 2A/λp below Miche ~ 0.14). */
  tp: finite().min(2).max(25),
  /** Focus point [m] and time [s]. */
  focusX: finite().min(-5000).max(5000).default(0),
  focusY: finite().min(-5000).max(5000).default(0),
  focusTime: finite().min(0).max(3600).default(60),
  /** Seed for the slight frequency jitter that stops the group refocusing periodically. */
  seed: z.number().int().min(0).max(0xffffffff).default(1),
});

/**
 * Peregrine breather: the deep-water rogue wave of the nonlinear Schrödinger equation. A regular
 * wave of the given height grows one crest three times its amplitude at the focus.
 */
export const BreatherWaveSystemSchema = z.object({
  ...waveSystemBase,
  kind: z.literal('breather'),
  /** Height H of the background wave, crest to trough [m]. The peak crest is 1.5 H. */
  height: finite().min(0).max(20),
  /** Period of the background wave [s]. */
  period: finite().min(2).max(20),
  /** Focus point [m] and time [s]. */
  focusX: finite().min(-5000).max(5000).default(0),
  focusY: finite().min(-5000).max(5000).default(0),
  focusTime: finite().min(0).max(3600).default(60),
});

export const WaveSystemSchema = z.discriminatedUnion('kind', [
  SpectrumSystemSchema,
  WindSeaSystemSchema,
  RegularWaveSystemSchema,
  SolitaryWaveSystemSchema,
  FocusedWaveSystemSchema,
  BreatherWaveSystemSchema,
]);
export type WaveSystem = z.infer<typeof WaveSystemSchema>;
export type SpectrumSystem = z.infer<typeof SpectrumSystemSchema>;
export type WindSeaSystem = z.infer<typeof WindSeaSystemSchema>;
export type RegularWaveSystem = z.infer<typeof RegularWaveSystemSchema>;
export type SolitaryWaveSystem = z.infer<typeof SolitaryWaveSystemSchema>;
export type BreatherWaveSystem = z.infer<typeof BreatherWaveSystemSchema>;
export type FocusedWaveSystem = z.infer<typeof FocusedWaveSystemSchema>;

export const WaterTypeSchema = z.enum([
  'oceanic-i',
  'oceanic-ia',
  'oceanic-ib',
  'oceanic-ii',
  'oceanic-iii',
  'coastal-1',
  'coastal-3',
  'coastal-5',
  'coastal-7',
  'coastal-9',
]);
export type WaterType = z.infer<typeof WaterTypeSchema>;

/** The coast an experiment has: it shelters, shoals and breaks the sea ships feel and see. */
export const CoastKindSchema = z.enum(['none', 'homeReef', 'islands']);
export type CoastKind = z.infer<typeof CoastKindSchema>;
/**
 * The coast setting. `version` names the seabed and island layout the coast was saved with, so a
 * later change to them can keep old files reproducible.
 */
export const CoastSchema = z.object({
  kind: CoastKindSchema.default('none'),
  version: z.literal(1).default(1),
});
export type Coast = z.infer<typeof CoastSchema>;

export const EnvironmentSchema = z.object({
  /** Still-water depth [m]. Values ≥ 1000 behave as deep water. */
  depth: finite().min(1).max(11000).default(4000),
  gravity: finite().min(1).max(30).default(9.80665),
  waterDensity: finite().min(900).max(1100).default(1025),
  /** Surface tension [N/m] (affects capillary ripples only). */
  surfaceTension: finite().min(0).max(0.1).default(0.074),
  /** 10 m wind used for visuals (whitecaps, spray) and vessel windage [m/s]. */
  windSpeed: finite().min(0).max(45).default(8),
  windDirectionDeg: finite().min(0).max(360).default(270),
  /**
   * Uniform surface current [m/s]. The whole water body moves: wave spectra are given in the
   * frame of the moving water (so the waves seen from a fixed point are Doppler shifted) and
   * ships drift with it, because their hull forces act on the velocity through the water.
   */
  currentSpeed: finite().min(0).max(5).default(0),
  /** Compass bearing the current flows TOWARD [deg] (oceanographic convention). */
  currentDirectionDeg: finite().min(0).max(360).default(0),
  /** Horizontal choppiness λ. 1 = first-order Lagrangian (physical). */
  choppiness: finite().min(0).max(1.5).default(1),
  /**
   * Add the second-order bound waves of the spectral sea (ocean/secondOrder.ts): sharper crests,
   * flatter troughs and a set-down under wave groups. Absent = off, as in every earlier version.
   */
  secondOrder: z.boolean().optional(),
  /** Sun elevation/azimuth for rendering [deg]. */
  sunElevationDeg: finite().min(-10).max(90).default(28),
  sunAzimuthDeg: finite().min(0).max(360).default(220),
  /** Jerlov optical water type: colour and clarity of the water (rendering only). */
  waterType: WaterTypeSchema.default('oceanic-ib'),
  /** The coast: none (open sea), the home reef ring round the start, or the islands. */
  coast: CoastSchema.default({ kind: 'none', version: 1 }),
});
export type Environment = z.infer<typeof EnvironmentSchema>;

export const SquallSchema = z.object({
  enabled: z.boolean().default(false),
  /** Mean time between squall fronts [min]. */
  intervalMin: finite().min(2).max(120).default(12),
  /** Duration of the strong-wind part of a squall [min]. */
  durationMin: finite().min(0.5).max(30).default(4),
  /** Peak wind as a multiple of the mean wind (typical 1.4–2). */
  strength: finite().min(1).max(2.5).default(1.6),
  /** Wind veer through a squall [deg] (positive = clockwise). */
  veerDeg: finite().min(-90).max(90).default(30),
});
export type Squall = z.infer<typeof SquallSchema>;

/**
 * Weather around the mean wind of the environment. Gusts and squalls act on the vessels
 * (windage, sails) and on the picture; rain, cloud, visibility and lightning are visual.
 */
export const WeatherSchema = z.object({
  /** Longitudinal turbulence intensity σ_u / U (open sea 0.06–0.12, squally 0.2+). */
  gustiness: finite().min(0).max(0.4).default(0.1),
  squalls: SquallSchema.default({
    enabled: false,
    intervalMin: 12,
    durationMin: 4,
    strength: 1.6,
    veerDeg: 30,
  }),
  /** Rain rate [mm/h] (moderate 2–10, heavy 10–50, violent > 50). */
  rainMmH: finite().min(0).max(150).default(0),
  /** Cloud cover fraction 0–1 (0 clear, 1 overcast). */
  cloudCover: finite().min(0).max(1).default(0.25),
  /** Meteorological visibility [km]. */
  visibilityKm: finite().min(0.1).max(60).default(40),
  lightning: z.boolean().default(false),
  seed: z.number().int().min(0).max(0xffffffff).default(7),
});
export type Weather = z.infer<typeof WeatherSchema>;

export const DEFAULT_WEATHER: Weather = WeatherSchema.parse({});

export const VesselTypeSchema = z.enum([
  'box-barge',
  'wigley',
  'cargo-ship',
  'trawler',
  'patrol-boat',
  'lifeboat',
  'oil-tanker',
  'aircraft-carrier',
  'pirate-ship',
  'sloop-yacht',
  'submarine',
  'catamaran',
]);
export type VesselType = z.infer<typeof VesselTypeSchema>;

/**
 * Ground tackle a vessel starts with: an anchor already down (or a mooring buoy it is made fast
 * to), so a scenario can open with the ship at anchor. Absent = the vessel is free; the anchor
 * can still be dropped from its inspector.
 */
export const MooringSchema = z.object({
  /** 'anchor' lies on the bottom and can drag; a 'buoy' floats at the surface and holds. */
  kind: z.enum(['anchor', 'buoy']).default('anchor'),
  /** Anchor/buoy position [m]; default: under the bow at the start. */
  x: position().optional(),
  y: position().optional(),
  /** Chain paid out as a multiple of the water depth (limited by the chain carried). */
  scope: finite().min(1).max(10).default(5),
  /** Line length [m]; overrides the scope. */
  length: finite().min(1).max(3000).optional(),
});
export type MooringConfig = z.infer<typeof MooringSchema>;

export const VesselSchema = z.object({
  id: objectId(),
  name: z.string().min(1).max(60),
  type: VesselTypeSchema,
  /** Uniform scale relative to the type's design length (0.25–4). */
  scale: finite().min(0.25).max(4).default(1),
  x: position(),
  y: position(),
  /** Compass heading the bow points toward [deg]. */
  headingDeg: finite().min(0).max(360),
  /** Initial and commanded speed through water [knots]. */
  speedKn: finite().min(0).max(40).default(0),
  /** Autopilot keeps the commanded heading and speed (otherwise drifts freely). */
  autopilot: z.boolean().default(true),
  /** Vertical centre of gravity as a fraction of depth (KG / D). Higher = less stable. */
  kgFactor: finite().min(0.2).max(1.2).default(0.6),
  /**
   * Loading condition: displacement as a fraction of the design displacement (cargo and
   * ballast). The ship floats at the draft that carries this mass: 0.5 is light ballast, 1 the
   * design load, above 1 overloaded with less freeboard. A submarine always trims to neutral
   * buoyancy and accepts only 1.
   */
  loadFactor: finite().min(0.4).max(1.25).default(1),
  /** Anchor or buoy mooring the vessel starts on (see `MooringSchema`). */
  mooring: MooringSchema.optional(),
  /** Submarine: ordered keel depth below the surface [m]. Absent = the design periscope depth. */
  depthM: finite().min(10).max(500).optional(),
});
export type VesselConfig = z.infer<typeof VesselSchema>;

export const ProbeSchema = z.object({
  id: objectId(),
  name: z.string().min(1).max(60),
  kind: z.literal('wave-gauge'),
  x: position(),
  y: position(),
});
export type ProbeConfig = z.infer<typeof ProbeSchema>;

const share = () => finite().min(0.05).max(0.95);

/** A walled basin with grid-solved water (see ocean/basin/basin.ts); x' runs along it. */
export const BasinSchema = z.object({
  /** Centre in the world (x east, y north) [m]. */
  x: finite().min(-5000).max(5000).default(0),
  y: finite().min(-5000).max(5000).default(0),
  /** Compass bearing its length points along [deg]; waves come in at the near end. */
  headingDeg: finite().min(0).max(360).default(90),
  length: finite().min(10).max(2000),
  width: finite().min(2).max(2000),
  /** Still-water depth over the flat part [m]. */
  depth: finite().min(0.2).max(50),
  /** Shallow-water equations, or with the dispersive Boussinesq terms. */
  model: z.enum(['shallow', 'dispersive']).default('dispersive'),
  /** Manning's roughness of the bed [s/m^⅓]. */
  roughness: finite().min(0).max(0.1).default(0.012),
  bed: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('flat') }),
      /** A plane beach of 1:`slope` from `toe` (share of the length) to the far end. */
      z.object({ kind: z.literal('beach'), toe: share(), slope: finite().min(2).max(200) }),
      /** A round shoal in the middle, `height` a share of the depth. */
      z.object({
        kind: z.literal('shoal'),
        at: share(),
        radius: finite().min(1).max(1000),
        height: share(),
      }),
      /** A breakwater across the basin with an entrance `gap` wide [m]. */
      z.object({ kind: z.literal('harbour'), at: share(), gap: finite().min(1).max(1000) }),
    ])
    .default({ kind: 'flat' }),
  start: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('still') }),
      /** Water `rise` above and `drop` below still level on the two sides of a dam that goes. */
      z.object({
        kind: z.literal('dam'),
        at: share(),
        rise: finite().min(0).max(20),
        drop: finite().min(0).max(50),
      }),
      z.object({ kind: z.literal('solitary'), height: finite().min(0.01).max(20) }),
      z.object({
        kind: z.literal('hump'),
        at: share(),
        across: share(),
        radius: finite().min(0.5).max(500),
        height: finite().min(0.01).max(20),
      }),
      /** The first standing wave along the basin, let go from rest. */
      z.object({ kind: z.literal('tilt'), height: finite().min(0.01).max(20) }),
    ])
    .default({ kind: 'still' }),
  /** Waves in at the near end: none (a wall), a wavemaker, or the sea outside. */
  waves: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('none') }),
      z.object({
        kind: z.literal('maker'),
        height: finite().min(0).max(10),
        period: finite().min(0.5).max(600),
      }),
      z.object({ kind: z.literal('sea') }),
    ])
    .default({ kind: 'none' }),
});
export type Basin = z.infer<typeof BasinSchema>;

/** Longest ramp of a scheduled change [s]. */
const rampTime = () => finite().min(0).max(3600).default(60);

/** What a scheduled event does (see sim/schedule.ts). */
export const EventActionSchema = z.discriminatedUnion('kind', [
  /** The mean wind goes to a new speed (and direction, when given) over `duration` seconds. */
  z.object({
    kind: z.literal('wind'),
    windSpeed: finite().min(0).max(45),
    /** Compass bearing the wind comes FROM [deg]; absent: it keeps its direction. */
    windDirectionDeg: finite().min(0).max(360).optional(),
    duration: rampTime(),
  }),
  /** A wave system grows or dies down to `gain` × its height in the experiment. */
  z.object({
    kind: z.literal('waves'),
    waveId: objectId(),
    gain: finite().min(0).max(3),
    duration: rampTime(),
  }),
  /** A focused rogue crest at the event's time and this place. */
  z.object({
    kind: z.literal('rogue'),
    /** Linear crest elevation at the focus [m], added to the sea that is there. */
    crestHeight: finite().min(0).max(30),
    /** Peak period of the group [s]. */
    tp: finite().min(2).max(25),
    /** Compass bearing the group comes FROM [deg]. */
    directionDeg: finite().min(0).max(360),
    x: finite().min(-5000).max(5000).default(0),
    y: finite().min(-5000).max(5000).default(0),
  }),
  /** An order to a ship; what is absent stays as it is. */
  z.object({
    kind: z.literal('order'),
    vesselId: objectId(),
    headingDeg: finite().min(0).max(360).optional(),
    speedKn: finite().min(0).max(40).optional(),
    anchor: z.enum(['drop', 'weigh']).optional(),
  }),
  /** Rain, cloud and visibility go to new values; lightning switches at the start. */
  z.object({
    kind: z.literal('weather'),
    rainMmH: finite().min(0).max(150),
    cloudCover: finite().min(0).max(1),
    visibilityKm: finite().min(0.1).max(60),
    lightning: z.boolean().default(false),
    duration: rampTime(),
  }),
]);
export type EventAction = z.infer<typeof EventActionSchema>;

export const ScheduledEventSchema = z.object({
  id: objectId(),
  name: z.string().min(1).max(60),
  enabled: z.boolean().default(true),
  /** Simulated time it starts [s]. */
  time: finite().min(0).max(3600),
  action: EventActionSchema,
});
export type ScheduledEvent = z.infer<typeof ScheduledEventSchema>;

/** Events one experiment can hold. */
export const MAX_EVENTS = 16;

export const OceanQualitySchema = z.enum(['low', 'medium', 'high', 'ultra']);
export type OceanQuality = z.infer<typeof OceanQualitySchema>;

/** Wave systems one experiment can hold. */
export const MAX_WAVE_SYSTEMS = 8;

export const ExperimentSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  name: z.string().min(1).max(80),
  description: z.string().max(2000).default(''),
  environment: EnvironmentSchema,
  weather: WeatherSchema.default(DEFAULT_WEATHER),
  waves: z.array(WaveSystemSchema).max(MAX_WAVE_SYSTEMS),
  vessels: z.array(VesselSchema).max(8),
  probes: z.array(ProbeSchema).max(8),
  /** A walled basin with grid-solved water, when there is one. */
  basin: BasinSchema.optional(),
  /** Changes during the run, by simulated time (older files without them parse unchanged). */
  events: z.array(ScheduledEventSchema).max(MAX_EVENTS).default([]),
  /** Fixed physics timestep [s]. */
  timestep: finite()
    .min(1 / 1000)
    .max(1 / 30)
    .default(1 / 120),
  quality: OceanQualitySchema.default('high'),
  /**
   * Vessels take structural damage from slamming, green water, storms, heavy heel and
   * collisions, losing power and steering. Off: health stays full and colliding hulls still
   * bounce apart. Defaults on (older files without the field parse unchanged).
   */
  damage: z.boolean().default(true),
});
export type Experiment = z.infer<typeof ExperimentSchema>;

export type ParseResult = { ok: true; experiment: Experiment } | { ok: false; errors: string[] };

/** Parse and validate unknown JSON (e.g. a loaded file or URL fragment). */
export function parseExperiment(input: unknown): ParseResult {
  const result = ExperimentSchema.safeParse(input);
  if (result.success) {
    const ids = new Set<string>();
    const dupes: string[] = [];
    const { waves, vessels, probes, events } = result.data;
    for (const item of [...waves, ...vessels, ...probes, ...events]) {
      if (ids.has(item.id)) dupes.push(`Duplicate id "${item.id}"`);
      ids.add(item.id);
    }
    result.data.vessels.forEach((v, i) => {
      if (v.type === 'submarine' && v.loadFactor !== 1)
        dupes.push(`vessels.${i}.loadFactor: a submarine trims to neutral buoyancy; use 1`);
    });
    if (dupes.length > 0) return { ok: false, errors: dupes };
    return { ok: true, experiment: result.data };
  }
  return {
    ok: false,
    errors: result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}

/** Compact, URL-safe encoding of an experiment (base64url of UTF-8 JSON). */
export function encodeExperiment(exp: Experiment): string {
  const bytes = new TextEncoder().encode(JSON.stringify(exp));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Share links longer than this are refused before decoding (real experiments are < 10 kB). */
const MAX_ENCODED_LENGTH = 200_000;

export function decodeExperiment(encoded: string): ParseResult {
  if (encoded.length > MAX_ENCODED_LENGTH) {
    return { ok: false, errors: ['The shared experiment is too large.'] };
  }
  try {
    const b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return parseExperiment(JSON.parse(new TextDecoder().decode(bytes)));
  } catch (err) {
    return { ok: false, errors: [`Could not decode experiment: ${(err as Error).message}`] };
  }
}

let idCounter = 0;
/** Short unique id for new scene objects. */
export function newId(prefix: string): string {
  idCounter = (idCounter + 1) % 1e6;
  return `${prefix}-${Date.now().toString(36)}${idCounter.toString(36)}`;
}
