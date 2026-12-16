/**
 * Pure helpers for the underwater seafloor and light (no Three.js, so they are unit tested directly).
 *
 * The seafloor follows the experiment's still-water depth. On a shelf (≤ {@link SHELF_MAX_DEPTH})
 * the floor sits at `env.depth` plus gentle relief and the underwater camera is clamped above it
 * ({@link maxCameraDepth}); in deep water there is no floor at all and the view is "blue water":
 * a depth gradient with drifting particulate. Also here: the per-tier draw-call budget, the
 * refracted sun direction for the shafts and the depth colour grade (from the Jerlov K_d).
 */
import type { SceneryTier } from '../scenery/types';

/** Deepest still water [m] at which a floor is still drawn; beyond it the view is blue water. */
export const SHELF_MAX_DEPTH = 60;
/** Reach of the underwater camera in depth [m]: the shallowest and deepest it may sit. */
export const CAMERA_MIN_DEPTH = 1.5;
export const CAMERA_MAX_DEPTH = 30;
/** Clearance kept between the eye and the highest point of the floor [m]. */
export const FLOOR_CLEARANCE = 0.5;
/** Shallowest the Underwater eye goes, even over a reef flat [m]: just under the surface. */
export const CAMERA_SURFACE_DEPTH = 0.3;

export type SeafloorMode = 'shelf' | 'blue';

export function seafloorMode(envDepth: number): SeafloorMode {
  return envDepth <= SHELF_MAX_DEPTH ? 'shelf' : 'blue';
}

/** Half the vertical relief of the shelf floor [m]: gentle in shallow water, up to 5 m in 25+ m. */
export function shelfRelief(envDepth: number): number {
  return Math.max(0.5, Math.min(5, 0.2 * envDepth));
}

/** Unit relief shape in [-1, 1] (positive = deeper): ripples, long ridges and rocky pinnacles. */
export function reliefNoise(x: number, y: number): number {
  const ripple = 0.6 * Math.sin(x * 0.14 + y * 0.09) + 0.4 * Math.cos(x * 0.07 - y * 0.12);
  const ridge = 3.2 * Math.sin(x * 0.012) * Math.cos(y * 0.014);
  const pinnacle = Math.max(0, Math.sin(x * 0.031 + 1.2) * Math.sin(y * 0.029 - 0.7)) ** 3 * 5.5;
  return Math.max(-1, Math.min(1, (ridge + ripple - 0.8 * pinnacle) / 4.2));
}

/** An island's reef: its centre, and nominal radius [m] (its lagoon reaches `radius * REEF_LAGOON`). */
export interface ReefSource {
  x: number;
  y: number;
  radius: number;
  /**
   * 'seamount': a submerged pinnacle reef with no island above it (`radius` is the crest radius).
   * 'ring': the home reef of a home-reef coast, shaped by {@link HOME_RING} (`radius` is the rim's).
   */
  kind?: 'island' | 'seamount' | 'ring';
  /**
   * A seamount's crest depth [m], shallowest at the centre and at the rim. Default `HOME_REEF_CREST`.
   * A ring's lagoon and pass never come shallower than `crest[0]`.
   */
  crest?: readonly [number, number];
}

/**
 * The home reef: a submerged seamount under the default start, so the first dive has a floor,
 * kelp, coral, rocks and the Avenger. Scenery only: physics keeps `env.depth`, and nothing above
 * water marks it (it is no island, so islands, traffic and the navigation clear zones ignore it).
 */
export const HOME_REEF: ReefSource = { x: 0, y: 0, radius: 250, kind: 'seamount' };
/**
 * Shallowest depth [m] of the home reef's crest. Ships start over it, so it leaves the default
 * feeder container ship (7 m draft) twice its draft of clear water under the keel, with room for
 * the swell's troughs and for a diver's view between the hull and the reef.
 */
export const HOME_REEF_TOP = 21;
/** The crest deepens this much [m] from its centre to its rim. */
const HOME_REEF_CREST_SPAN = 6;
/** Crest depth range [m]: the shallowest point at the centre, the rim of the crest. */
export const HOME_REEF_CREST: readonly [number, number] = [
  HOME_REEF_TOP,
  HOME_REEF_TOP + HOME_REEF_CREST_SPAN,
];

/**
 * Deepest the crest sinks [m]: its rim stays 6 m above the edge of the shelf
 * ({@link SHELF_MAX_DEPTH}), where the reef's life stops growing. A VLCC (21 m draft) still has
 * more than a draft of water under its keel.
 */
export const HOME_REEF_DEEPEST_TOP = SHELF_MAX_DEPTH - 6 - HOME_REEF_CREST_SPAN;

/**
 * The deepest draft [m] among the experiment's hulls, ignoring any that is not a real depth
 * (NaN, infinite or negative), so one bad definition never sinks the reef or forces a rebuild.
 */
export function deepestDraft(drafts: Iterable<number>): number {
  let deepest = 0;
  for (const d of drafts) deepest = Math.max(deepest, realDraft(d));
  return deepest;
}

/** One hull's draft [m] as a real depth: anything that is not (NaN, infinite or negative) reads 0. */
export function realDraft(draft: number): number {
  return Number.isFinite(draft) && draft > 0 ? draft : 0;
}

/**
 * The home reef's crest under an experiment whose deepest hull draws `draft` [m]: three drafts
 * deep (two drafts of water under the keel), never shallower than {@link HOME_REEF_TOP}, and no
 * deeper than {@link HOME_REEF_DEEPEST_TOP}, so the reef keeps its life.
 * Scenery only: the ships feel `env.depth`, so the reef keeps out of their way instead.
 */
export function homeReefCrest(draft: number): readonly [number, number] {
  const sunk = Number.isFinite(draft) ? Math.min(3 * draft, HOME_REEF_DEEPEST_TOP) : 0;
  const top = Math.max(HOME_REEF_TOP, sunk);
  return top === HOME_REEF_TOP ? HOME_REEF_CREST : [top, top + HOME_REEF_CREST_SPAN];
}
/** The seamount's flanks shelve at 1:6. */
export const HOME_REEF_SLOPE = 1 / 6;

/**
 * The home reef of a home-reef coast: a ring of shallow reef round the start, its rim crest
 * `crest` [m] deep at `radius` [m], with one pass `passWidth` [m] wide at the bottom on compass
 * bearing `passBearingDeg` (225°: south-west). The lagoon inside and the pass keep the sunk crest
 * ({@link homeReefCrest}), so the ships that start over it float clear and can sail out.
 */
export const HOME_RING = { radius: 250, crest: 4, passBearingDeg: 225, passWidth: 60 } as const;
/** The rim's inner wall and the pass's walls drop at 1:2 [m per m]. */
const RING_WALL_SLOPE = 0.5;

/**
 * Depth [m] a ring's lagoon and pass are cut to, before relief, so that the relief added on top
 * ({@link reliefAt}, up to a tenth of the depth or 2.5 m) never brings them above `top`.
 */
function ringFloor(top: number): number {
  return top + Math.min(2.5, top / 9);
}

function ringDepthAt(x: number, y: number, reef: ReefSource): number | null {
  const dx = x - reef.x;
  const dy = y - reef.y;
  const d = Math.hypot(dx, dy);
  if (d > reef.radius + REEF_INFLUENCE) return null;
  const floor = ringFloor((reef.crest ?? HOME_REEF_CREST)[0]);
  const off = d - reef.radius;
  // The rim: a steep wall down into the lagoon, the seamount's 1:6 flank out to the sea.
  const rim = HOME_RING.crest + (off < 0 ? -RING_WALL_SLOPE * off : HOME_REEF_SLOPE * off);
  let depth = off < 0 ? Math.min(rim, floor) : rim;
  // The pass: a channel as deep as the lagoon, cut out through the rim along its bearing.
  const b = (HOME_RING.passBearingDeg * Math.PI) / 180;
  const along = dx * Math.sin(b) + dy * Math.cos(b);
  if (along > 0) {
    const across = Math.abs(dx * Math.cos(b) - dy * Math.sin(b));
    const pass = floor - RING_WALL_SLOPE * Math.max(0, across - HOME_RING.passWidth / 2);
    depth = Math.max(depth, pass);
  }
  return depth;
}

/** Outer edge of the lagoon as a multiple of the island radius (matches `ISLAND_FOOTPRINT`). */
export const REEF_LAGOON = 1.8;
/** Depth [m] of the lagoon floor at the island's centre and at the lagoon edge. */
const REEF_LAGOON_DEPTH = [1.5, 4] as const;
/** The shelf below the lagoon edge drops at this slope (1:8): 60 m deep ~430 m out. */
export const REEF_SLOPE = 0.13;
/** Beyond this distance past the lagoon edge the reef no longer shapes the floor [m]. */
export const REEF_INFLUENCE = 600;

/**
 * Floor depth contributed by one reef at world `(x, y)`, or `null` outside its influence.
 * Inside the lagoon the floor is shallow sand (1.5 to 4 m); past the edge it shelves away at
 * {@link REEF_SLOPE}. Relief is added by the caller.
 */
export function reefDepthAt(x: number, y: number, reef: ReefSource): number | null {
  if (reef.kind === 'ring') return ringDepthAt(x, y, reef);
  if (reef.kind === 'seamount') {
    const d = Math.hypot(x - reef.x, y - reef.y);
    if (d > reef.radius + REEF_INFLUENCE) return null;
    const crest = reef.crest ?? HOME_REEF_CREST;
    if (d <= reef.radius) {
      const t = d / reef.radius;
      return crest[0] + (crest[1] - crest[0]) * t * t;
    }
    return crest[1] + HOME_REEF_SLOPE * (d - reef.radius);
  }
  const lagoon = reef.radius * REEF_LAGOON;
  const d = Math.hypot(x - reef.x, y - reef.y);
  const edge = d - lagoon;
  if (edge > REEF_INFLUENCE) return null;
  if (edge <= 0) {
    const t = Math.max(0, d / lagoon);
    return REEF_LAGOON_DEPTH[0] + (REEF_LAGOON_DEPTH[1] - REEF_LAGOON_DEPTH[0]) * t * t;
  }
  return REEF_LAGOON_DEPTH[1] + REEF_SLOPE * edge;
}

/** Half the vertical relief at a floor of this depth [m]. */
export function reliefAt(depth: number): number {
  return Math.max(0.15, Math.min(2.5, 0.1 * depth));
}

/**
 * Floor depth [m below the surface, positive] at world `(x, y)`, or `null` where there is no floor
 * to draw (blue water). On a shelf (`envDepth` <= {@link SHELF_MAX_DEPTH}) it is `envDepth ±
 * shelfRelief`. In deeper water the floor exists only around island reefs (`reefs`), shallowest
 * wherever a reef is nearest. Where a reef shelves below {@link SHELF_MAX_DEPTH} the depth keeps
 * growing (the water hides it) until the reef's influence ends.
 */
export function floorDepthAt(
  x: number,
  y: number,
  envDepth: number,
  reefs: readonly ReefSource[] = [],
): number | null {
  let depth: number | null = null;
  if (seafloorMode(envDepth) === 'shelf') {
    depth = envDepth + shelfRelief(envDepth) * reliefNoise(x, y);
  }
  let reef: number | null = null;
  for (const r of reefs) {
    const d = reefDepthAt(x, y, r);
    if (d !== null && (reef === null || d < reef)) reef = d;
  }
  if (reef !== null) {
    const base = Math.min(reef, envDepth);
    const withRelief = base + reliefAt(base) * reliefNoise(x, y);
    depth = depth === null ? withRelief : Math.min(depth, withRelief);
  }
  return depth;
}

/**
 * The floor mode at world `(x, y)`: 'shelf' wherever {@link floorDepthAt} finds a floor within
 * reach of the camera (a shallow sea, or near an island reef), otherwise 'blue' water.
 */
export function floorModeAt(
  x: number,
  y: number,
  envDepth: number,
  reefs: readonly ReefSource[] = [],
): SeafloorMode {
  const d = floorDepthAt(x, y, envDepth, reefs);
  return d !== null && d <= SHELF_MAX_DEPTH + 40 ? 'shelf' : 'blue';
}

/** Deepest eye depth [m] of the Underwater camera: above the shallowest floor, within the view limits. */
export function maxCameraDepth(envDepth: number): number {
  const shallowestFloor =
    seafloorMode(envDepth) === 'shelf' ? envDepth - shelfRelief(envDepth) : Infinity;
  return Math.max(CAMERA_MIN_DEPTH, Math.min(CAMERA_MAX_DEPTH, shallowestFloor - FLOOR_CLEARANCE));
}

/** Like {@link maxCameraDepth} for an eye at world `(x, y)`, which may hang over an island reef. */
export function maxCameraDepthAt(
  x: number,
  y: number,
  envDepth: number,
  reefs: readonly ReefSource[] = [],
): number {
  const floor = floorDepthAt(x, y, envDepth, reefs);
  if (floor === null) return maxCameraDepth(envDepth);
  const clear = floor - reliefAt(floor) - FLOOR_CLEARANCE;
  const base = Math.min(maxCameraDepth(envDepth), clear);
  // The floor clearance wins over the minimum eye depth: over a reef flat shallower than that,
  // the eye rises (but stays just under the surface) rather than sinking into the seabed.
  return Math.min(Math.max(CAMERA_MIN_DEPTH, base), Math.max(CAMERA_SURFACE_DEPTH, clear));
}

// ---------------------------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------------------------

/**
 * Hard cap on extra draw calls underwater per tier (seabed, plants, rocks/coral, wrecks, seabed
 * life, particles, shafts).
 */
export const UNDERWATER_BUDGET: Record<SceneryTier, number> = {
  full: 7,
  mid: 3,
  lite: 1,
};

export interface UnderwaterDraws {
  seabed: boolean;
  plants: boolean;
  hard: boolean;
  wrecks: boolean;
  /** Starfish, urchins, sea cucumbers, anemones and crabs (`seabedLife.ts`). */
  life: boolean;
  particles: boolean;
  shafts: boolean;
}

/**
 * Which underwater draws run for a tier and floor mode. Priority order keeps the total within
 * {@link UNDERWATER_BUDGET}: on a shelf lite is just the seabed, mid adds plants and coral/rocks,
 * full adds wrecks, seabed life, particulate and shafts; in blue water the floor layers vanish and the
 * particulate (every tier) and shafts (full) take over.
 */
export function underwaterDraws(tier: SceneryTier, mode: SeafloorMode): UnderwaterDraws {
  const none: UnderwaterDraws = {
    seabed: false,
    plants: false,
    hard: false,
    wrecks: false,
    life: false,
    particles: false,
    shafts: false,
  };
  if (mode === 'blue') return { ...none, particles: true, shafts: tier === 'full' };
  if (tier === 'lite') return { ...none, seabed: true };
  if (tier === 'mid') return { ...none, seabed: true, plants: true, hard: true };
  return {
    seabed: true,
    plants: true,
    hard: true,
    wrecks: true,
    life: true,
    particles: true,
    shafts: true,
  };
}

export function countDraws(d: UnderwaterDraws): number {
  return Object.values(d).filter(Boolean).length;
}

// ---------------------------------------------------------------------------------------------
// Light
// ---------------------------------------------------------------------------------------------

/**
 * Direction the sunlight travels under the surface (unit, y-up), refracted from the unit vector
 * `sun` that points at the sun. Snell: sin θw = sin θa / n. A sun below the horizon returns
 * straight down.
 */
export function refractedSunDirection(
  sun: readonly [number, number, number],
  n = 1.333,
): [number, number, number] {
  const len = Math.hypot(sun[0], sun[1], sun[2]) || 1;
  const cosA = Math.max(0, sun[1] / len);
  if (cosA < 0.02) return [0, -1, 0];
  const sinA = Math.sqrt(1 - cosA * cosA);
  const sinW = sinA / n;
  const cosW = Math.sqrt(1 - sinW * sinW);
  // Horizontal part of the incoming ray, normalised, pointing away from the sun.
  const hx = sinA > 1e-6 ? -sun[0] / len / sinA : 0;
  const hz = sinA > 1e-6 ? -sun[2] / len / sinA : 0;
  return [hx * sinW, -cosW, hz * sinW];
}

/** Share of light left at `depth` [m] for attenuation `k` [1/m] (Beer–Lambert). */
export function lightAtDepth(k: number, depth: number): number {
  return Math.exp(-k * Math.max(0, depth));
}

export interface UnderwaterRays {
  /** Refracted travel direction of the sunlight (unit, y-up). */
  dir: [number, number, number];
  /** 0–1: zero at night or with the sun on the horizon, fading with the eye's depth. */
  strength: number;
}

/**
 * God ray strength for the pass: daylight, the sun's height (a low sun gives weak shafts) and how
 * much of the surface light survives to the eye (`kdGreen` is the green-channel K_d).
 */
export function underwaterRays(
  sun: readonly [number, number, number],
  daylight: number,
  depth: number,
  kdGreen: number,
): UnderwaterRays {
  const len = Math.hypot(sun[0], sun[1], sun[2]) || 1;
  const elevation = Math.max(0, sun[1] / len);
  const day = Math.max(0, Math.min(1, daylight));
  const strength = day * Math.sqrt(elevation) * (0.35 + 0.65 * lightAtDepth(kdGreen, depth * 0.5));
  return { dir: refractedSunDirection(sun), strength: Math.max(0, Math.min(1, strength)) };
}

export interface DepthGrade {
  /** Saturation multiplier (1 = untouched). The deep loses colour. */
  saturation: number;
  /** Per-channel multiplier, normalised so its largest channel is 1 (luminance is not crushed). */
  tint: [number, number, number];
}

/**
 * Colour grade for the eye at `depth` [m]. `kd` is the Jerlov diffuse attenuation [1/m]: the tint
 * is the water's own absorption spectrum at a fraction of the depth (the veil already carries the
 * hue; this deepens it), and saturation falls off toward 0.6 in the deep.
 */
export function depthGrade(kd: readonly [number, number, number], depth: number): DepthGrade {
  const d = Math.max(0, depth);
  const raw = kd.map((k) => Math.pow(lightAtDepth(k, d), 0.25)) as [number, number, number];
  const peak = Math.max(raw[0], raw[1], raw[2], 1e-6);
  return {
    saturation: 1 - 0.4 * (1 - Math.exp(-d / 25)),
    tint: [raw[0] / peak, raw[1] / peak, raw[2] / peak],
  };
}
