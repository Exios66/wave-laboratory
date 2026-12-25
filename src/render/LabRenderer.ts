/**
 * WebGL 2 view of the lab: GPU FFT ocean, vessels, gauges and cameras.
 * World space is z-up; the Three.js scene is y-up via (x, y, z) → (x, z, −y).
 */
import { gfxForcedFull } from '../core/gfxOverride';
import * as THREE from 'three';
import { GpuTimer } from './gpuTimer';
import { coastFocus } from './coastFocus';
import { FlowArrows } from './overlays/flowArrows';
import { SectionView } from './section/SectionView';
import { sectionSize } from './section/sectionMath';
import { BasinView } from './basin/BasinView';
import { DEFAULT_SECTION, type SectionSettings } from './section/settings';
import type { SectionRequest } from '../sim/section';
import { framingRadius } from './framing';
import { ScenePrepass } from './water/ScenePrepass';
import { SkyEnvironment } from './sky/SkyEnvironment';
import { cloudDeck } from './sky/clouds';
import { CloudMap } from './sky/cloudMap';
import { shaftStrength, sunScreen, type SunOnScreen } from './post/sunShafts';
import { smoothstep } from '../core/mathUtil';
import { rotate, type Quat, type Vec3 } from '../core/vec';
import type { GpuOceanData } from '../ocean/gpuData';
import type { BasinInfo } from '../ocean/basin/basin';
import type { BoundSnapshot } from '../ocean/oceanField';
import type { CoastWindow } from '../ocean/coast/coastField';
import { currentVelocity } from '../ocean/current';
import { basinScale, overlayScale } from '../ocean/overlays';
import { waterOptics } from '../ocean/waterTypes';
import {
  DEFAULT_WEATHER,
  type Environment,
  type OceanQuality,
  type ProbeConfig,
  type Weather,
} from '../schema/experiment';
import type { CameraProbe, CameraSurface, Conditions, SimFrame } from '../sim/types';
import type { CrestSpot } from '../sim/crestSpots';
import type { VesselDefinition, VesselTelemetry, VisualMaterial } from '../vessel/api';
import {
  GUST_MODES,
  rainVisibilityKm,
  WeatherField,
  whitecapFraction,
  type WindSample,
} from '../weather/weather';
import type {
  CameraMode,
  LabRendererApi,
  MapIsland,
  NavigationView,
  OverlayMode,
  PickResult,
  PostSettings,
  RendererStats,
  RideTelemetry,
  ViewState,
} from './api';
import { buildDuck } from './effects/duck';
import { WHITECAP_CAL } from './ocean/foamGate';
import { GpuOcean } from './ocean/GpuOcean';
import { PostStack } from './post/PostStack';
import { OCEAN_FRAG, OCEAN_VERT, SKY_FRAG, SKY_VERT } from './ocean/shaders';
import {
  foamTextureSize,
  heroDefinesInProgram,
  oceanDefines,
  sameDefines,
  seaGlow,
} from './ocean/heroWater';
import { cameraNavigation, chartIslands } from './navigation';
import { calmFromConditions, ease } from './scenery/ambience';
import { SeabirdLayer, SHIP_VESSELS } from './scenery/birds';
import { IslandLayer } from './scenery/islands';
import { clearHorizonToward, SkyLighting, type LightingState } from './scenery/lighting';
import { PlaneLayer, type PlanePose } from './scenery/planes';
import {
  RIDE_VIEWS,
  compassDeg,
  easeChaseSeat,
  newRideCameraState,
  rideCameraPose,
  type RideFlight,
  type RideView,
} from './rideCamera';
import { SailorLayer } from './scenery/sailors';
import { SurfRingLayer } from './scenery/surfRings';
import { MeteorLayer } from './sky/meteorLayer';
import { RainCurtainLayer } from './sky/rainCurtainLayer';
import { spoutGate } from './sky/waterspout';
import { countClockDays, GlowNightState } from './underwater/glowNight';
import { WaterspoutLayer } from './sky/waterspoutLayer';
import {
  lensDropletRate,
  lensSprayRate,
  shownDroplets,
  stepDroplets,
  type Droplet,
} from './sky/rainCurtains';
import { TrafficLayer } from './scenery/traffic';
import {
  DEFAULT_AMBIENCE,
  type AmbienceSettings,
  type SceneryFrame,
  type SceneryLayer,
  type SceneryTier,
} from './scenery/types';
import { DEFAULT_WILDLIFE_SEED, WildlifeLayer } from './scenery/wildlife';
import { MarineLifeLayer } from './underwater/marineLife';
import { sunlitLevel, vividGradeFor } from './underwater/reefLook';
import {
  detailKit,
  detailTextures,
  PLATE_TILE,
  setVesselNight,
  VesselDetail,
} from './vessel/detail';
import {
  applyHullWeathering,
  hullWeathering,
  setHullFouling,
  sheerHeights,
} from './vessel/weathering';
import { ModelLibrary } from './scenery/models';
import { SpriteLibrary } from './scenery/sprites';
import { setShipDetail } from './vessel/boxDetail';
import {
  holdShadowSpan,
  MAX_SHADOW_SPAN,
  shadowSpan,
  shipAoMode,
  shipDetailOn,
} from './vessel/shipDetail';
import {
  godRaySteps,
  HULL_SHADOW_LAYER,
  HullShadow,
  underwaterExtras,
} from './underwater/hullShadow';
import { reefsNear, UnderwaterSceneryLayer } from './underwater/scenery';
import { setUnderwaterShadow } from './underwater/uwMaterials';
import { createRadialOceanGeometry, OCEAN_DENSITY, OCEAN_SLICES } from './scene/oceanMesh';
import {
  MIST_STYLE,
  mistBurst,
  mistPuffs,
  sprayBudget,
  RainField,
  SMOKE_STYLE,
  SprayPool,
} from './scene/particles';
import { GpuSprayPool } from './scene/gpuSpray';
import {
  drawCount,
  makeRng,
  pointVerticalSpeed,
  scheduleCrestBursts,
  slamStrength,
  spindriftParticles,
  spindriftRate,
  spindriftStrength,
} from './scene/sprayMath';
import { ChainView } from './scene/chain';
import { ForeAftRigView } from './scene/foreAftRig';
import { decideCapabilities, readCapabilities, type CapabilityDecision } from './capabilities';
import { RigView } from './scene/rig';
import { WakeField, type WakeSource } from './scene/wakes';
import { HullWetState } from './vessel/hullWetting';
import { applyHullWetting, type HullWetHandle } from './vessel/hullWettingMaterial';
import {
  clampBelowSurface,
  fallbackFogDensity,
  nextUnderwaterState,
  underwaterInscatter,
} from './underwater/optics';
import { realDraft, maxCameraDepth, maxCameraDepthAt, underwaterRays } from './underwater/seafloor';
import { flightDeckTexture, jollyRogerTexture } from './scene/textures';
import { boxMeshes, HULL_COLORS, type BoxMeshDeps } from './vessel/boxMeshes';
import { CargoDress, cargoRoles, type CargoRoles } from './vessel/cargoDress';
import { wallStep } from './wallClock';

export { mergeBoxes } from './vessel/boxMeshes';

/** No boxes left out: the plain set. */
const NO_SKIP: ReadonlySet<number> = new Set();
const NO_CRESTS: readonly CrestSpot[] = [];

export interface LabRendererOptions {
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

const Q_WORLD_TO_THREE = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(1, 0, 0),
  -Math.PI / 2,
);
const Q_THREE_TO_WORLD = Q_WORLD_TO_THREE.clone().invert();

/**
 * Per-quality budgets for the effects: rain streaks, spray particles, cloud octaves, cascades
 * in the water's normals, cascades with persistent foam maps (0 = instantaneous whitecaps), and
 * how much of the scene the water shows (0 nothing, 1 refraction and depth, 2 reflections too),
 * whether the sky lights the scene's materials (image-based lighting), and the sun's shadow-map
 * size (0 = no shadows).
 */
const BUDGET: Record<
  OceanQuality,
  {
    rain: number;
    spray: number;
    octaves: number;
    /** Steps marched through the volumetric cloud deck (0 = the flat deck). */
    cloudSteps: number;
    detail: number;
    foam: number;
    scene: number;
    ibl: boolean;
    shadow: number;
  }
> = {
  low: {
    rain: 1200,
    spray: 500,
    octaves: 3,
    cloudSteps: 0,
    detail: 3,
    foam: 0,
    scene: 0,
    ibl: false,
    shadow: 0,
  },
  medium: {
    rain: 3500,
    spray: 1400,
    octaves: 4,
    cloudSteps: 4,
    detail: 4,
    foam: 1,
    scene: 1,
    ibl: true,
    shadow: 0,
  },
  high: {
    rain: 7000,
    spray: 2600,
    octaves: 5,
    cloudSteps: 6,
    detail: 4,
    foam: 2,
    scene: 2,
    ibl: true,
    shadow: 2048,
  },
  ultra: {
    rain: 11000,
    spray: 4000,
    octaves: 6,
    cloudSteps: 8,
    detail: 4,
    foam: 3,
    scene: 2,
    ibl: true,
    shadow: 4096,
  },
};

/** mistPuffs counts per second of a sustained burst (a slam lasts a fraction of one). */
const MIST_RATE = 3;

/** Value of the ocean shader's `uOverlay` for each overlay mode. */
const OVERLAY_CODES: Record<OverlayMode, number> = {
  none: 0,
  height: 1,
  steepness: 2,
  foam: 3,
  jacobian: 4,
  velocity: 5,
  pressure: 6,
  energy: 7,
};

/** Distance of the shadow camera from the focus, toward the sun [m]. */
const SHADOW_DISTANCE = 800;

/** Hemisphere fill kept when the sky's environment map lights the scene (it carries the rest). */
const HEMI_WITH_IBL = 0.3;

/** Brightness multiplier of the sharp sun glint and sun disc while bloom is on (HDR, > threshold). */
const SUN_HDR = 3.5;

/** Rendering never looks further than this through the haze [m]. */
const MAX_VIEW = 14_000;

interface VesselView {
  id: string;
  definition: VesselDefinition;
  group: THREE.Group;
  materials: THREE.MeshStandardMaterial[];
  textures: THREE.Texture[];
  rig: RigView | null;
  /** Bermuda rig and keel of a yacht. */
  foreAft: ForeAftRigView | null;
  /** Anchor chain, drawn in world coordinates while an anchor is down. */
  chain: ChainView;
  /** Railings, radar, navigation lights (render-only dressing; see vessel/detail.ts). */
  detail: VesselDetail;
  /** Paint colours as built, darkened toward soot as the ship is damaged. */
  baseColors: THREE.Color[];
  /** Health the paint was last drawn for. */
  shownHealth: number;
  /** Body-frame point smoke rises from (funnel or top of the superstructure). */
  smokeFrom: Vec3;
  /** Bounds of hull and superstructure in the group's (Three.js body) axes. */
  bounds: THREE.Box3;
  /** How high the sea has wetted the hull, and the shader uniform that draws it. */
  wetting: { state: HullWetState; handle: HullWetHandle };
  /** Box batches the dressed set draws its own way, in their plain form (below High). */
  plain: THREE.Group;
  /** The dressed boxes (High and up), built the first time they are shown. */
  dressed: { group: THREE.Group; dress: CargoDress } | null;
  /** Builds `dressed`; null for a vessel with no dressing. */
  makeDressed: (() => { group: THREE.Group; dress: CargoDress }) | null;
}

/** Hull and superstructure bounds of a vessel, in its group's Three.js body axes. */
function vesselBounds(def: VesselDefinition): THREE.Box3 {
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  const p = def.renderHull.positions;
  for (let i = 0; i < p.length; i += 3) box.expandByPoint(v.set(p[i]!, p[i + 2]!, -p[i + 1]!));
  for (const b of def.superstructure) {
    const c = b.center;
    const h = b.size;
    const r = Math.hypot(h.x, h.y) / 2;
    const half = b.yawDeg ? { x: r, y: r } : { x: h.x / 2, y: h.y / 2 };
    box.expandByPoint(v.set(c.x - half.x, c.z - h.z / 2, -(c.y - half.y)));
    box.expandByPoint(v.set(c.x + half.x, c.z + h.z / 2, -(c.y + half.y)));
  }
  return box;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

const HORIZON_CLEAR = [0.78, 0.84, 0.9].map(srgbToLinear);
const HORIZON_DUSK = [0.95, 0.66, 0.46].map(srgbToLinear);
const HORIZON_NIGHT = [0.15, 0.2, 0.3].map(srgbToLinear);
const OVERCAST_GREY = [0.62, 0.66, 0.7].map(srgbToLinear);
const OVERCAST_STORM = [0.36, 0.39, 0.42].map(srgbToLinear);
const FLASH_RGB = [0.55, 0.6, 0.75];

/**
 * Horizon colour (linear RGB): a direct port of `horizonColorDir()` / `overcastBase()` in the sky
 * shader, so fogged vessels and the clear colour fade to the same colour as the sky and water.
 * `clear` is the clear-sky horizon in the view direction from the sky table (see
 * sky/atmosphere.ts); without it the old hand-tuned clear horizon is used.
 */
function horizonColor(
  cloud: number,
  daylight: number,
  flash: number,
  out: THREE.Color,
  night = 0,
  dusk = 0,
  clear: readonly number[] | null = null,
) {
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  const overcast = smoothstep(0.2, 0.85, cloud);
  const storm = smoothstep(0.75, 1, cloud);
  const ch = (i: number) => {
    const base = mix(OVERCAST_GREY[i]!, OVERCAST_STORM[i]!, storm);
    const day = clear
      ? mix(clear[i]!, base * 0.62 * daylight, overcast)
      : mix(mix(HORIZON_CLEAR[i]!, HORIZON_DUSK[i]!, dusk * 0.45), base * 0.62, overcast) *
        daylight;
    return mix(day, HORIZON_NIGHT[i]! * (1 - 0.5 * overcast), night) + FLASH_RGB[i]! * flash * 0.6;
  };
  return out.setRGB(ch(0), ch(1), ch(2));
}

function worldToThree(v: Vec3, out: THREE.Vector3): THREE.Vector3 {
  return out.set(v.x, v.z, -v.y);
}

function attitudeToThree(q: Quat, out: THREE.Quaternion): THREE.Quaternion {
  out.set(q.x, q.y, q.z, q.w);
  return out.premultiply(Q_WORLD_TO_THREE).multiply(Q_THREE_TO_WORLD);
}

function rendererTier(gl: WebGL2RenderingContext): 'light' | 'full' {
  if (gfxForcedFull()) return 'full';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  const software = /swiftshader|llvmpipe|softpipe|software/i.test(name);
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const small = Math.min(window.screen?.width ?? 1400, window.screen?.height ?? 900) < 900;
  return software || (coarse && small) ? 'light' : 'full';
}

function oceanTextureType(caps: CapabilityDecision): THREE.TextureDataType {
  if (caps.oceanTexture === 'float') return THREE.FloatType;
  if (caps.oceanTexture === 'half') return THREE.HalfFloatType;
  throw new Error('This browser cannot render the ocean (missing floating-point colour buffers).');
}

const QUALITY_ORDER: readonly OceanQuality[] = ['low', 'medium', 'high', 'ultra'];

/** Seed of the glow-night draw (one per night). */
const GLOW_NIGHT_SEED = 0x6106;

/** Underwater camera: eye depth [m] and limits, how far it floats from the vessel, gaze. */
const UNDERWATER_VIEW = {
  depth: 4,
  minDepth: 1.5,
  /** Eye stays this far below the local wave surface [m] (the auto-switch band is narrower). */
  margin: 0.5,
  /** Gaze above level [rad] at the default view: the hull and the surface overhead. */
  pitch: 0.35,
  /** The sun and sky are scattered below the surface, so direct light is much weaker. */
  sunScale: 0.4,
  /** Diffuse fill on the hemisphere light. */
  fill: 1.4,
} as const;

/** Plane camera: default and limits of the seat behind the ridden aircraft. */
const PLANE_LOOK = {
  /** Gaze below level [rad]: about 22° down, the fleet a little above mid-frame from the circuit. */
  dip: 0.38,
  minDip: -0.3,
  /** Nearly straight down. */
  maxDip: 1.52,
  /** Distance behind the aircraft along the gaze [m]. */
  chase: 110,
  minChase: 30,
  maxChase: 1500,
  /** Pilot's look-around [rad]: straight ahead, a little below the horizon. */
  cockpitDip: 0.1,
  maxCockpitYaw: (100 * Math.PI) / 180,
  /** How quickly the chase seat settles after the aircraft wanders or the view is turned [s]. */
  chaseHalfLife: 0.25,
} as const;

/** Hull bottom fouling and underwater hull caustics: High and Ultra (the full scenery tier). */
function hullFoulingOn(quality: OceanQuality): boolean {
  return quality === 'high' || quality === 'ultra';
}

export class LabRenderer implements LabRendererApi {
  readonly stats: RendererStats = {
    fps: 0,
    frameMs: 0,
    gpuMs: null,
    gpuPasses: null,
    drawCalls: 0,
    triangles: 0,
    underwater: false,
    cameraDepth: 0,
    taa: false,
    lens: false,
    shafts: false,
    geometries: 0,
    textures: 0,
    frames: 0,
    section: null,
    water: { defines: [], program: null, coast: false, detailSize: 0, spray: 0, mist: 0 },
    ship: { detail: false, ao: 'off', dressed: 0, shadowSpan: MAX_SHADOW_SPAN },
    events: { rainbow: 0, meteor: false, spout: false, glowNight: 0 },
    seabedLife: 0,
    reefLife: 0,
    underwaterDraws: 0,
    programs: 0,
  };

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly post: PostStack;
  private readonly ocean: GpuOcean;
  private readonly oceanMesh: THREE.Mesh;
  private readonly sky: THREE.Mesh;
  private readonly sun: THREE.DirectionalLight;
  private readonly hemi: THREE.HemisphereLight;
  private readonly lighting: SkyLighting;
  private readonly skyEnv: SkyEnvironment;
  private readonly cloudMap = new CloudMap();
  /** Lightning flash this frame (0 … 1). */
  private flash = 0;
  private readonly islands = new IslandLayer();
  private readonly traffic = new TrafficLayer();
  /** CC0 scenery models (null on phones and software GPUs, which keep the procedural look). */
  private models: ModelLibrary | null = null;
  /** Sculpted animals, crew and dressing, fetched the first time a layer needs them. */
  private readonly sprites = new SpriteLibrary(`${import.meta.env.BASE_URL}models/`);
  private readonly underwaterScenery = new UnderwaterSceneryLayer();
  private readonly marineLife = new MarineLifeLayer();
  private readonly wildlife = new WildlifeLayer(DEFAULT_WILDLIFE_SEED, (out) =>
    this.traffic.appendWildVessels(out),
  );
  private readonly birds = new SeabirdLayer((out, count, t) => {
    for (const s of this.traffic.ships) {
      if (count >= SHIP_VESSELS) break;
      if (s.kind !== 'trawler' && s.kind !== 'cargo') continue;
      const track = out[count]!;
      track.x = s.x;
      track.z = -s.y;
      track.fx = Math.cos(s.heading);
      track.fz = -Math.sin(s.heading);
      track.vx = track.fx * s.speed;
      track.vz = track.fz * s.speed;
      track.length = s.length;
      track.height = s.height;
      track.t0 = t;
      count++;
    }
    return count;
  });
  private readonly sailors = new SailorLayer();
  private readonly planes = new PlaneLayer();
  /** Foam around the rocks and buoys the two layers above put in the sea; updated after them. */
  private readonly surf = new SurfRingLayer([this.islands, this.traffic]);
  private readonly curtains = new RainCurtainLayer();
  private readonly meteors = new MeteorLayer();
  private readonly spout = new WaterspoutLayer();
  /** Velocity arrows of the orbital-velocity overlay. */
  private readonly flowArrows: FlowArrows;
  private readonly section = new SectionView();
  private readonly basin = new BasinView();
  private sectionSettings: SectionSettings = DEFAULT_SECTION;
  /** Whether the cut is drawn this frame. */
  private sectionOn = false;
  /** Orbit angles the camera glides to so that it faces a newly placed slice. */
  private sectionSwing: { yaw: number; polar: number } | null = null;
  private sectionFacePending = false;
  private mainDirection: [number, number] | null = null;
  private arrowsWanted = true;
  /** Whether the meteor and spout shaders have been built (see `MeteorLayer.warm`). */
  private meteorsWarm = false;
  private spoutWarm = false;
  /** Drops on the camera lens in rain and spray (see `stepDroplets`). */
  private readonly lensState: { drops: Droplet[]; carry: number } = { drops: [], carry: 0 };
  private readonly layers: SceneryLayer[] = [
    this.islands,
    this.traffic,
    this.surf,
    this.underwaterScenery,
    this.marineLife,
    this.wildlife,
    this.birds,
    this.sailors,
    this.planes,
  ];
  private readonly fog = new THREE.FogExp2(0xc8d6e5, 1e-4);
  private quality: OceanQuality = 'high';
  private rain: RainField;
  private spray: GpuSprayPool;
  /** Mist left hanging after bursts (High and Ultra only; null without a mist budget). */
  private mist: GpuSprayPool | null = null;
  /** Fractional emission carried between frames (crest bursts, spindrift) and its generator. */
  private crestCarry = 0;
  private driftCarry = 0;
  private readonly sprayRng = makeRng(0x7ea5);
  private smoke: SprayPool;
  /** Collisions already turned into spray (keyed by time and pair). */
  private readonly seenCollisions = new Set<string>();
  private weather: Weather = DEFAULT_WEATHER;
  private env: Environment | null = null;
  /** The experiment's own weather and environment, before what scheduled events make of them. */
  private baseWeather: Weather = DEFAULT_WEATHER;
  private baseEnv: Environment | null = null;
  private conditions: Conditions | null = null;
  private weatherField: WeatherField | null = null;
  private readonly windSample: WindSample = { u: 0, v: 0, speed: 0, squall: 0 };
  private readonly windThree = new THREE.Vector3();
  private readonly fogColor = new THREE.Color();
  private sunBase = 2.4;
  private lastRenderT = Number.NaN;
  /** Camera is under the sea (any mode), with hysteresis. */
  private underwater = false;
  /** Commanded eye depth of the Underwater camera [m]. */
  private uwDepth: number = UNDERWATER_VIEW.depth;
  /** Deepest the Underwater eye may go where it was last placed (reef-aware) [m]. */
  private uwLimit = Infinity;
  /** Sea surface under the camera as last reported by the worker, and the time it is valid for. */
  private surface = { eta: 0, etaT: 0, t: 0 };
  private surfaceNow = 0;
  private lightLevel = 1;
  /** Sunlight on the water 0–1, without the light level's moonlight floor (`sunlitLevel`). */
  private sunlit = 1;
  private daylight = 1;
  /** Vessels that slammed or shipped green water since the last drawn frame. */
  private readonly sprayBursts = new Set<string>();
  private duckMode = false;
  /** Time-of-day factors from SkyLighting (night, dusk, exposure and hemisphere tint). */
  private lightState: LightingState | null = null;
  /** Reused every frame by `updateSunShafts` (no per-frame allocation). */
  private readonly shaftScreen: SunOnScreen = { x: 0, y: 0, facing: 0 };
  private readonly shaftParams = { x: 0, y: 0, strength: 0, tint: [1, 1, 1] as number[] };
  /** Last frame's weather at the camera, as 0–1 storm intensity and wind [m/s]. */
  private weatherStorm = 0;
  private localWind = 0;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly vessels = new Map<string, VesselView>();
  private readonly probes = new Map<string, THREE.Object3D>();
  private readonly pickables: THREE.Object3D[] = [];
  private readonly tmp = new THREE.Vector3();
  private readonly tmpV = new THREE.Vector3();
  private readonly wakes = new WakeField();
  private readonly wakeSources: WakeSource[] = [];
  private readonly look = new THREE.Vector3();
  private capsMaxQuality: OceanQuality = 'ultra';

  get maxQuality(): OceanQuality {
    return this.capsMaxQuality;
  }
  private readonly onLost: (ev: Event) => void;
  private readonly onRestored: () => void;
  private readonly onPointerDown: (ev: PointerEvent) => void;
  private readonly onPointerMove: (ev: PointerEvent) => void;
  private readonly onPointerUp: (ev: PointerEvent) => void;
  private readonly onWheel: (ev: WheelEvent) => void;

  private frame: SimFrame | null = null;
  private prevFrame: SimFrame | null = null;
  private shownT = 0;
  private readonly quatA = new THREE.Quaternion();
  private readonly quatB = new THREE.Quaternion();
  private readonly quatInv = new THREE.Quaternion();
  private mode: CameraMode = 'orbit';
  private cameraTarget: string | null = null;
  private selection: string | null = null;
  private yaw = 0.65;
  private polar = 0.95;
  private radius = 180;
  /** Plane view: gaze turned from "toward the fleet" [rad], dip below level [rad], seat [m]. */
  private planeYaw = 0;
  private planeDip: number = PLANE_LOOK.dip;
  private planeChase: number = PLANE_LOOK.chase;
  private readonly ridePose: PlanePose = { x: 0, y: 0, z: 0, heading: 0, bank: 0 };
  private readonly rideCentre = { x: 0, z: 0 };
  private rideView: RideView = 'chase';
  private readonly rideCam = newRideCameraState();
  private readonly rideOut = {
    pos: new THREE.Vector3(),
    target: new THREE.Vector3(),
    up: new THREE.Vector3(),
    roll: 0,
  };
  private readonly rideFlight: RideFlight = {
    kind: 'avenger',
    speed: 0,
    turnRate: 0,
    centre: { x: 0, z: 0 },
  };
  /** Chase seat relative to the aircraft, eased; null until the first frame aboard. */
  private chaseOffset: THREE.Vector3 | null = null;
  private readonly telemetryPose: PlanePose = { x: 0, y: 0, z: 0, heading: 0, bank: 0 };
  private wallDt = 0;
  /** Real seconds since the last frame, uncapped (see wallStep). */
  private wallGap = 0;
  private userMoved = false;
  /** Length of the longest ship [m], for framing. */
  private fleetLength = 75;
  private dragging = false;
  private dragged = false;
  private lastX = 0;
  private lastY = 0;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private fpsFrames = 0;
  private fpsElapsed = 0;
  private lastFrameAt = 0;
  private readonly gpuTimer: GpuTimer;
  /** Inside the post chain: closes the scene's GPU timing and opens the post chain's. */
  private readonly afterScenePass = (): void => {
    this.gpuTimer.end();
    this.gpuTimer.begin('post');
  };
  private readonly prepass = new ScenePrepass();
  private readonly fogLook = new THREE.Vector3();
  private shadowSize = 0;
  /** When casters were last marked [ms] and how many top-level objects the scene had then. */
  private shadowMarkedAt = -Infinity;
  private shadowMarkedChildren = -1;
  private readonly shadowDir = new THREE.Vector3();
  private readonly shadowZero = new THREE.Vector3();
  private readonly shadowFocus = new THREE.Vector3();
  private readonly shadowBasis = new THREE.Matrix4();
  private readonly shadowInv = new THREE.Matrix4();
  /**
   * A cleared 1×1 depth target bound to the ocean's shadow sampler while there is no shadow map:
   * three's own fallback for a missing texture is a colour texture, which a shadow sampler rejects.
   */
  private readonly shadowFallback = new THREE.WebGLRenderTarget(1, 1, {
    depthTexture: new THREE.DepthTexture(1, 1),
  });
  private readonly fogClear = [0, 0, 0];
  /** Phones and software GPUs: the scene prepass (refraction, reflections) stays off. */
  private readonly lightTier: boolean;
  private readonly bufferSize = new THREE.Vector2();
  private disposed = false;
  private hs = 1;
  private overlay: OverlayMode = 'none';
  private overlayDepth = 0;
  /** Mean wave period Tm01 of the sea [s]; NaN for a flat sea (the swash keeps its idle pace). */
  private wavePeriod = Number.NaN;
  private hasOcean = false;
  private ambience: AmbienceSettings = { ...DEFAULT_AMBIENCE };
  private timeOfDay: number | null = null;
  private storminess: number | null = null;
  private calm = 1;
  private calmPrimed = false;
  /** A whitecap change the foam maps may not have seen yet; see updateWeather. */
  private whitecapPending = false;
  private wallT = 0;
  /** Glow-night strength 0–1 (underwater/glowNight.ts), eased so it fades rather than pops. */
  private glowNight = 0;
  /**
   * The clock the glow nights count on: the shown clock wraps at 24 h, so count the wraps; and
   * the clock hour a squall last stood over the camera (checked every 10 clock minutes).
   */
  private readonly glowClock = {
    day: 0,
    last: NaN,
    sampledAt: -Infinity,
    squallAt: null as number | null,
  };
  /** The glow as shown: each night decided once, eased, and never brighter than the dark. */
  private readonly glowState = new GlowNightState();
  private lastRenderAt = 0;
  private readonly vesselPositions: THREE.Vector3[] = [];
  /** Map-chosen point the orbit camera glides to (Three.js axes), or null to follow the fleet. */
  private explore: THREE.Vector3 | null = null;
  private readonly exploreFrom = new THREE.Vector3();
  private exploreGlide = 1;
  private readonly orbitCentre = new THREE.Vector3();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    opts: LabRendererOptions = {},
  ) {
    const probe = document.createElement('canvas');
    const probeGl = probe.getContext('webgl2');
    const tier = probeGl ? rendererTier(probeGl) : 'light';
    probeGl?.getExtension('WEBGL_lose_context')?.loseContext();
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: tier === 'full',
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL 2 is not available in this browser.');
    // Fish share the scenery's caustic and hull-shadow uniforms.
    this.marineLife.setUnderwaterUniforms(this.underwaterScenery.uniforms);
    // Fish schools stir a glow night's bloom (the marine life updates after the scenery: a frame late).
    this.underwaterScenery.setFlarePoints(this.marineLife.flarePoints);
    const caps = decideCapabilities(readCapabilities(gl));
    this.capsMaxQuality = caps.maxQuality;
    const texType = oceanTextureType(caps);
    this.gpuTimer = new GpuTimer(gl);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      context: gl,
      // A reversed (1 → 0) depth buffer keeps float precision all the way to the horizon, so
      // decks, superstructure and hull paint no longer shimmer (z-fight) on distant ships.
      reversedDepthBuffer: gl.getExtension('EXT_clip_control') !== null,
      antialias: tier === 'full',
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setClearColor(0x8aa4b8, 1);
    this.renderer.info.autoReset = false;
    // For what a cross-section cuts away besides the sea.
    this.renderer.localClippingEnabled = true;

    this.camera = new THREE.PerspectiveCamera(48, 1, 0.2, 40000);
    this.post = new PostStack(this.renderer, this.scene, this.camera, tier);
    this.ocean = new GpuOcean(this.renderer, texType);
    this.quality = tier === 'light' ? 'medium' : 'high';
    this.lightTier = tier === 'light';
    this.wildlife.setSprites(this.sprites);
    this.birds.setSprites(this.sprites);
    this.sailors.setSprites(this.sprites);
    this.marineLife.setSprites(this.sprites);
    this.islands.setSprites(this.sprites);
    this.traffic.setSprites(this.sprites);
    this.underwaterScenery.setSprites(this.sprites);
    if (!this.lightTier) {
      this.models = new ModelLibrary(`${import.meta.env.BASE_URL}models/`);
      this.islands.setModels(this.models);
      this.traffic.setModels(this.models);
    }
    Object.assign(this.ocean.uniforms, {
      uMeshScale: { value: 1 },
      uScene: { value: 0 },
      uShadowMap: { value: null as THREE.Texture | null },
      uShadowMatrix: { value: new THREE.Matrix4() },
      uShadowParams: { value: new THREE.Vector4(0, 0, 0, 0) },
      uReflOn: { value: 0 },
      uRefrTex: { value: this.prepass.refraction.texture },
      uRefrDepth: { value: this.prepass.refraction.depthTexture },
      uReflTex: { value: this.prepass.reflection.texture },
      uReflMatrix: { value: this.prepass.reflectionMatrix },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uDepthParams: { value: new THREE.Vector4(0.2, 40000, 1, 0) },
      uTanHalf: { value: new THREE.Vector2(1, 1) },
      uDetailCascades: { value: 4 },
      uCloud: { value: 0.25 },
      uFlash: { value: 0 },
      uSkyTime: { value: 0 },
      uCloudDrift: { value: new THREE.Vector2() },
      uCloudOctaves: { value: 5 },
      uCloudSteps: { value: 0 },
      uCloudDeck: { value: new THREE.Vector2(1.2, 1.55) },
      uCloudMapTex: { value: this.cloudMap.target.texture },
      uCloudMap: { value: this.cloudMap.origin },
      uWhitecap: { value: 0 },
      uWindDir: { value: new THREE.Vector2(1, 0) },
      uRain: { value: 0 },
      uAdvect: { value: 8 },
      uGust: { value: Array.from({ length: GUST_MODES }, () => new THREE.Vector4()) },
      uGustCount: { value: 0 },
      uSquall: { value: new THREE.Vector4(-1e9, -1e9, -1e9, 0) },
      uSquallOn: { value: 0 },
      uSquallDur: { value: 240 },
      uWakeTex: { value: this.wakes.texture },
      uWakeShip: { value: this.wakes.ship },
      uWakeInfo: { value: this.wakes.info },
      uWakeBox: { value: this.wakes.box },
    });

    this.ocean.uniforms.uSection = { value: this.section.plane };
    this.ocean.uniforms.uBasin = { value: this.basin.place };
    this.ocean.uniforms.uBasinHalf = { value: this.basin.half };
    this.oceanMesh = new THREE.Mesh(
      createRadialOceanGeometry(OCEAN_SLICES[this.quality]),
      new THREE.ShaderMaterial({
        uniforms: this.ocean.uniforms,
        vertexShader: OCEAN_VERT,
        fragmentShader: OCEAN_FRAG,
        defines: oceanDefines(this.quality, false),
        side: THREE.DoubleSide,
        precision: 'highp',
      }),
    );
    this.ocean.setSurfaceDetailSize(foamTextureSize(this.quality));
    this.oceanMesh.frustumCulled = false;
    this.scene.add(this.oceanMesh);

    const u = this.ocean.uniforms;
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(8000, 32, 20),
      new THREE.ShaderMaterial({
        uniforms: {
          uSunDir: u.uSunDir!,
          uCloud: u.uCloud!,
          uFlash: u.uFlash!,
          uSunHdr: u.uSunHdr!,
          uSkyTime: u.uSkyTime!,
          uCloudDrift: u.uCloudDrift!,
          uCloudOctaves: u.uCloudOctaves!,
          uCloudSteps: u.uCloudSteps!,
          uCloudDeck: u.uCloudDeck!,
          uCloudMapTex: u.uCloudMapTex!,
          uCloudMap: u.uCloudMap!,
          uFogDensity: u.uFogDensity!,
        },
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthTest: false,
        depthWrite: false,
        precision: 'highp',
      }),
    );
    this.sky.renderOrder = -1;
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);
    this.scene.fog = this.fog;

    this.hemi = new THREE.HemisphereLight(0xc5ddf2, 0x1c3344, 0.9);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff4e0, 2.4);
    this.sun.position.set(400, 800, 200);
    this.scene.add(this.sun, this.sun.target);
    // The shadow map follows the camera's focus (updateShadows); its matrix is refreshed by the
    // shadow pass inside each render, so the ocean holds the live object.
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 2 * SHADOW_DISTANCE;
    this.ocean.uniforms.uShadowMatrix!.value = this.sun.shadow.matrix;
    this.renderer.shadowMap.enabled = tier === 'full';
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.clearShadowFallback();
    this.skyEnv = new SkyEnvironment(
      this.renderer,
      this.sky.geometry,
      this.sky.material as THREE.ShaderMaterial,
    );
    this.lighting = new SkyLighting({
      renderer: this.renderer,
      scene: this.scene,
      sun: this.sun,
      hemi: this.hemi,
      skyMaterial: this.sky.material as THREE.ShaderMaterial,
      oceanUniforms: this.ocean.uniforms,
    });
    for (const layer of this.layers) this.scene.add(layer.object);
    this.scene.add(this.curtains.object);
    this.scene.add(this.meteors.object);
    this.scene.add(this.spout.object);
    this.flowArrows = new FlowArrows(this.ocean.uniforms);
    this.scene.add(this.flowArrows.object, this.section.object, this.basin.object);
    this.applyAmbience();

    const budget = BUDGET[this.quality];
    this.rain = new RainField(budget.rain);
    this.spray = new GpuSprayPool(budget.spray);
    this.smoke = new SprayPool(Math.round(budget.spray / 3), SMOKE_STYLE);
    this.scene.add(this.rain.object, this.spray.object, this.smoke.object);
    this.rebuildMist();
    this.applyQualityUniforms();

    this.onLost = (ev: Event) => {
      ev.preventDefault();
      opts.onContextLost?.();
    };
    this.onRestored = () => {
      // A restored context has no programs: build the event shaders again ahead of time.
      this.meteorsWarm = false;
      this.spoutWarm = false;
      this.ocean.restore();
      this.post.restore();
      this.gpuTimer.reset();
      this.skyEnv.invalidate();
      this.cloudMap.invalidate();
      this.clearShadowFallback();
      opts.onContextRestored?.();
    };
    this.onPointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      this.canvas.setPointerCapture(ev.pointerId);
      if (this.pointers.size === 1) {
        this.dragging = true;
        this.dragged = false;
        this.lastX = ev.clientX;
        this.lastY = ev.clientY;
      } else {
        this.dragged = true;
        this.pinchDist = this.pointerSpan();
      }
    };
    this.onPointerMove = (ev: PointerEvent) => {
      if (!this.pointers.has(ev.pointerId)) return;
      this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (this.pointers.size >= 2) {
        const dist = this.pointerSpan();
        if (this.pinchDist > 8 && dist > 8) {
          this.userMoved = true;
          this.dragged = true;
          this.zoom(this.pinchDist / dist);
        }
        this.pinchDist = dist;
        return;
      }
      if (!this.dragging) return;
      const dx = ev.clientX - this.lastX;
      const dy = ev.clientY - this.lastY;
      this.lastX = ev.clientX;
      this.lastY = ev.clientY;
      if (dx * dx + dy * dy > 9) this.dragged = true;
      this.userMoved = true;
      this.turn(-dx * 0.005, dy * 0.004);
    };
    this.onPointerUp = (ev: PointerEvent) => {
      this.pointers.delete(ev.pointerId);
      if (this.pointers.size < 2) this.pinchDist = 0;
      if (this.pointers.size === 0) this.dragging = false;
      if (this.canvas.hasPointerCapture(ev.pointerId))
        this.canvas.releasePointerCapture(ev.pointerId);
    };
    this.onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      this.userMoved = true;
      this.zoom(Math.exp(ev.deltaY * 0.0012));
    };
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
  }

  setOcean(data: GpuOceanData): void {
    this.ocean.setData(data);
    this.hs = data.hs;
    this.applyOverlay();
    this.wavePeriod = data.meanPeriod > 0 ? data.meanPeriod : Number.NaN;
    this.mainDirection = data.mainDirection;
    this.hasOcean = true;
  }

  /** Second-order bound waves of the sea, as the physics steps on (SimFrame.bound). */
  setBoundWaves(bound: readonly BoundSnapshot[]): void {
    this.ocean.addBound(bound);
  }

  /** The coast window round the camera from the sim worker, or null for the open sea. */
  setCoast(window: CoastWindow | null): void {
    this.ocean.setCoast(window);
    this.applyOceanDefines();
    for (const view of this.vessels.values()) view.wetting.handle.setCoast(this.ocean.coastOn);
    this.flowArrows.setCoast(this.ocean.coastOn);
  }

  setBasin(info: BasinInfo | null): void {
    if (!info && !this.basin.on) return;
    this.basin.set(info);
    this.applyOceanDefines();
    this.frameFleet();
  }

  /** Islands are drawn when the viewer wants them, and always when they are the coast. */
  private get islandsShown(): boolean {
    return this.ambience.islands || this.env?.coast.kind === 'islands';
  }

  setEnvironment(env: Environment): void {
    this.baseEnv = env;
    this.env = env;
    this.islands.setEnabled(this.islandsShown);
    this.applyOverlay();
    this.weatherField = new WeatherField(this.baseWeather, env);
    this.uploadGusts();
    this.ocean.setWaveParams(env.choppiness, env.depth);
    const current = currentVelocity(env);
    this.ocean.setCurrent(current.x, current.y);
    this.applyConditions();
    this.ocean.uniforms.uWind!.value = this.env?.windSpeed ?? env.windSpeed;
    const optics = waterOptics(env.waterType);
    (this.ocean.uniforms.uScatter!.value as THREE.Vector3).fromArray(optics.scatter);
    (this.ocean.uniforms.uAtten!.value as THREE.Vector3).fromArray(optics.attenuation);
    this.ocean.uniforms.uWaterDepth!.value = env.depth;
    this.updateLighting(0);
  }

  setAmbience(settings: AmbienceSettings): void {
    this.ambience = { ...settings };
    this.applyAmbience();
  }

  setPost(settings: PostSettings): void {
    if (settings.cinematic !== this.cinematic) {
      this.cinematic = settings.cinematic;
      this.applyOceanDefines();
      this.rebuildSpray();
      this.rebuildMist();
      this.applyShipDetail();
    }
    this.post.setSettings(settings);
    // Sun glint, sun disc and lightning only exceed 1.0 when something will bloom them.
    this.ocean.uniforms.uSunHdr!.value = this.post.bloomOn ? SUN_HDR : 1;
  }

  setTimeOfDay(hours: number | null): void {
    this.timeOfDay = hours;
  }

  setStorminess(storminess: number | null): void {
    this.storminess = storminess;
  }

  private applyAmbience(): void {
    this.islands.setEnabled(this.islandsShown);
    this.traffic.setFlags({
      traffic: this.ambience.traffic,
      structures: this.ambience.structures,
      hostiles: this.ambience.hostiles,
    });
    this.underwaterScenery.setEnabled(this.ambience.underwater);
    this.marineLife.setEnabled(this.ambience.underwater && this.ambience.wildlife);
    this.wildlife.setEnabled(this.ambience.wildlife);
    this.birds.setEnabled(this.ambience.wildlife);
    // Rubber ducks have no crew.
    this.sailors.setEnabled(this.ambience.sailors && !this.duckMode);
    this.planes.setEnabled(this.ambience.planes);
  }

  private updateLighting(dt: number) {
    if (!this.env) return null;
    const state = this.lighting.update({
      env: this.env,
      timeOfDay: this.ambience.dayNight ? this.timeOfDay : null,
      calm: this.calm,
      dt,
    });
    // updateWeather() dims these for cloud each frame, so hand it the clear-sky values.
    this.sunBase = this.sun.intensity;
    this.daylight = state.skyLight;
    this.lightState = state;
    return state;
  }

  setWeather(weather: Weather): void {
    this.baseWeather = weather;
    this.weather = weather;
    if (this.baseEnv) {
      this.weatherField = new WeatherField(weather, this.baseEnv);
      this.uploadGusts();
    }
    this.applyConditions();
    this.frameFleet();
  }

  /** The wind and weather that scheduled events have brought about (null: the experiment's own). */
  private setConditions(c: Conditions | null): void {
    if (!c && !this.conditions) return;
    this.conditions = c;
    if (!c) {
      if (this.baseEnv) this.env = this.baseEnv;
      if (this.baseEnv) this.weatherField = new WeatherField(this.baseWeather, this.baseEnv);
      this.weather = this.baseWeather;
    }
    this.applyConditions();
  }

  private applyConditions(): void {
    const c = this.conditions;
    if (!c || !this.baseEnv) return;
    const { windSpeed, windDirectionDeg } = c;
    this.env = { ...this.baseEnv, windSpeed, windDirectionDeg };
    this.weatherField?.setMeanWind(c.windSpeed, c.windDirectionDeg);
    this.weatherField?.setAtmosphere(c);
    if (this.weatherField) this.weather = this.weatherField.weather;
  }

  setQuality(requested: OceanQuality): void {
    // Small-texture devices (some older phones) cannot hold the biggest FFT grids.
    const quality =
      QUALITY_ORDER[
        Math.min(QUALITY_ORDER.indexOf(requested), QUALITY_ORDER.indexOf(this.capsMaxQuality))
      ]!;
    if (quality === this.quality) return;
    this.quality = quality;
    this.oceanMesh.geometry.dispose();
    this.oceanMesh.geometry = createRadialOceanGeometry(OCEAN_SLICES[quality]);
    const budget = BUDGET[quality];
    this.scene.remove(this.rain.object, this.spray.object, this.smoke.object);
    this.rain.dispose();
    this.spray.dispose();
    this.smoke.dispose();
    this.rain = new RainField(budget.rain);
    this.spray = new GpuSprayPool(sprayBudget(budget.spray, quality, this.cinematic).spray);
    this.smoke = new SprayPool(Math.round(budget.spray / 3), SMOKE_STYLE);
    this.scene.add(this.rain.object, this.spray.object, this.smoke.object);
    this.rebuildMist();
    this.applyQualityUniforms();
    this.applyOceanDefines();
    this.ocean.setSurfaceDetailSize(foamTextureSize(quality));
    // The water's gust patches are switched off on low quality.
    this.uploadGusts();
    for (const view of this.vessels.values()) {
      for (const mat of view.materials) setHullFouling(mat, hullFoulingOn(quality));
    }
    this.applyShipDetail();
  }

  /** Ship close-up detail follows the quality and Cinematic (vessel/shipDetail.ts). */
  private applyShipDetail(): void {
    const on = shipDetailOn(this.quality);
    let dressed = 0;
    let built = false;
    for (const view of this.vessels.values()) {
      if (on && !view.dressed && view.makeDressed) {
        view.dressed = view.makeDressed();
        built = true;
      }
      if (view.dressed) {
        view.dressed.group.visible = on;
        view.plain.visible = !on;
        if (on) dressed++;
      }
      for (const mat of view.materials) setShipDetail(mat, on, this.cinematic);
    }
    // New materials take the selection highlight like the rest of their ship.
    if (built) this.applySelection();
    this.stats.ship.detail = on;
    this.stats.ship.dressed = dressed;
    const ao = this.vessels.size ? shipAoMode(this.quality, this.cinematic) : 'off';
    this.post.setShipAo(ao);
    this.stats.ship.ao = ao;
  }

  /** Resize the spray pool to the quality and Cinematic budget (a no-op when it already fits). */
  private rebuildSpray(): void {
    const n = sprayBudget(BUDGET[this.quality].spray, this.quality, this.cinematic).spray;
    if (this.spray.capacity === n) return;
    this.scene.remove(this.spray.object);
    this.spray.dispose();
    this.spray = new GpuSprayPool(n);
    this.scene.add(this.spray.object);
  }

  /** (Re)make the mist pool for the quality's budget, freeing the old one; none without a budget. */
  private rebuildMist(): void {
    const n = sprayBudget(BUDGET[this.quality].spray, this.quality, this.cinematic).mist;
    if (this.mist && this.mist.capacity === n) return;
    if (this.mist) {
      this.scene.remove(this.mist.object);
      this.mist.dispose();
      this.mist = null;
    }
    if (n <= 0) return;
    this.mist = new GpuSprayPool(n, MIST_STYLE, { mist: true });
    this.scene.add(this.mist.object);
  }

  /** Hero water state for the diagnostics: the material, the program it last drew with, the pools. */
  private updateWaterStats(): void {
    const mat = this.oceanMesh.material as THREE.ShaderMaterial;
    const program = (this.renderer.properties.get(mat) as { currentProgram?: { cacheKey: string } })
      .currentProgram;
    const w = this.stats.water;
    // The define lists are re-read only when the material or its program changes (a switch).
    if (mat.version !== this.waterStatsVersion || program !== this.waterStatsProgram) {
      this.waterStatsVersion = mat.version;
      this.waterStatsProgram = program;
      w.defines = heroDefinesInProgram(Object.keys(mat.defines ?? {}).join());
      w.program = program ? heroDefinesInProgram(program.cacheKey) : null;
      w.coast = program ? program.cacheKey.split(',').includes('COAST') : false;
    }
    w.detailSize = this.ocean.surfaceDetailSize;
    w.spray = this.spray.capacity;
    w.mist = this.mist?.capacity ?? 0;
  }
  private waterStatsVersion = -1;
  private waterStatsProgram: unknown = undefined;

  /** Hero water defines for the quality and Cinematic; recompiles only when they change. */
  private applyOceanDefines(): void {
    const mat = this.oceanMesh.material as THREE.ShaderMaterial;
    const next = oceanDefines(this.quality, this.cinematic);
    if (this.ocean.coastOn) next.COAST = '';
    if (this.sectionOn) next.SECTION = '';
    if (this.basin.on) next.BASIN = '';
    if (sameDefines(mat.defines ?? {}, next)) return;
    mat.defines = next;
    mat.needsUpdate = true;
  }

  private applyQualityUniforms(): void {
    const b = BUDGET[this.quality];
    this.ocean.uniforms.uCloudOctaves!.value = b.octaves;
    this.ocean.uniforms.uCloudSteps!.value = b.cloudSteps;
    this.ocean.uniforms.uDetailCascades!.value = b.detail;
    this.ocean.setFoamCascades(b.foam);
    this.ocean.setWhitecapCal(WHITECAP_CAL[this.quality]);
  }

  /** Gust modes for the water's cat's paws (same Fourier modes the vessels feel). */
  private uploadGusts(): void {
    const wf = this.weatherField;
    const u = this.ocean.uniforms;
    const slots = u.uGust!.value as THREE.Vector4[];
    const modes = wf?.modes ?? [];
    for (let i = 0; i < GUST_MODES; i++) {
      const m = modes[i];
      slots[i]!.set(m ? 2 * Math.PI * m.f : 0, m?.au ?? 0, m?.phaseU ?? 0, m?.cross ?? 0);
    }
    const lowEnd = this.quality === 'low';
    u.uGustCount!.value = lowEnd ? 0 : modes.length;
    u.uAdvect!.value = wf?.advection ?? 8;
    if (wf) (u.uWindDir!.value as THREE.Vector2).set(wf.dirX, wf.dirY);
    u.uSquallOn!.value = wf?.weather.squalls.enabled ? 1 : 0;
    u.uSquallDur!.value = (wf?.weather.squalls.durationMin ?? 4) * 60;
  }

  /** Per-frame weather at the camera: lights, sky, fog, rain, lightning and spindrift. */
  private updateWeather(t: number, dt: number): void {
    const wf = this.weatherField;
    const u = this.ocean.uniforms;
    const cam = this.camera.position;
    const wx = cam.x;
    const wy = -cam.z;
    let cloud = this.weather.cloudCover;
    let rain = this.weather.rainMmH;
    let flash = 0;
    let wind = this.env?.windSpeed ?? 0;
    if (wf) {
      wf.windAt(wx, wy, t, this.windSample);
      wind = this.windSample.speed;
      cloud = wf.cloudAt(wx, wy, t);
      rain = wf.rainAt(wx, wy, t);
      flash = wf.lightning(t, this.windSample.squall, rain);
      this.windThree.set(this.windSample.u, 0, -this.windSample.v);
      // The three squall fronts nearest the camera's local front time (the shader evaluates
      // them per pixel at τ = t − along/advection, like WeatherField.squall).
      const sq = this.weather.squalls;
      if (sq.enabled) {
        const interval = sq.intervalMin * 60;
        const tau = t - (wx * wf.dirX + wy * wf.dirY) / wf.advection;
        const k0 = Math.floor(tau / interval);
        const v = u.uSquall!.value as THREE.Vector4;
        const tk = (k: number) => (k < 0 ? -1e9 : wf.squallTime(k));
        v.set(tk(k0 - 1), tk(k0), tk(k0 + 1), 0);
      }
    } else {
      this.windThree.set(0, 0, 0);
    }
    u.uCloud!.value = cloud;
    const deck = cloudDeck(cloud);
    (u.uCloudDeck!.value as THREE.Vector2).set(deck.baseKm, deck.topKm);
    u.uFlash!.value = flash;
    u.uRain!.value = rain;
    u.uWind!.value = wind;
    // Breaking follows the mean wind over the sea. Gusts and squalls at the camera roughen the
    // water (uWind) but do not whiten the whole sea: the shader adds a squall's whitecaps where
    // its rain falls.
    const whitecap = whitecapFraction(wf ? wf.meanSpeed : wind);
    if (whitecap !== u.uWhitecap!.value) {
      u.uWhitecap!.value = whitecap;
      this.whitecapPending = true;
    }
    // The foam maps integrate the whitecap fraction. While time runs the next scheduled refresh
    // picks the change up; once paused nothing would (including a change made on the last running
    // frame, after that frame's ocean update), so force one refresh on the first paused frame.
    if (dt === 0 && this.whitecapPending) {
      this.whitecapPending = false;
      this.ocean.invalidate();
    }
    u.uSkyTime!.value = t;
    const drift = u.uCloudDrift!.value as THREE.Vector2;
    // Cloud deck coordinates are in km; it drifts at ~1.5× the surface wind.
    const mean = wf ? wf.baseSpeed : 0;
    // The shader samples the deck at (position + drift), so features move by −drift: the
    // offset points upwind for the clouds to travel downwind with the gusts and squalls.
    drift.set(-(wf?.dirX ?? 0) * mean * 1.5 * t * 1e-3, (wf?.dirY ?? 0) * mean * 1.5 * t * 1e-3);
    const visibility = rainVisibilityKm(this.weather.visibilityKm, rain) * 1000;
    const density = 1.98 / Math.min(visibility, MAX_VIEW);
    u.uFogDensity!.value = density;
    this.fog.density = density;
    const light = this.daylight * (1 - 0.55 * cloud);
    this.lightLevel = light;
    this.sunlit = sunlitLevel(this.lightState?.sunlight ?? this.daylight, cloud);
    this.localWind = wind;
    this.updateGlowNight(cloud, wind, wf ? this.windSample.squall : 0);
    this.weatherStorm = Math.max(
      smoothstep(0.55, 1, cloud),
      Math.min(1, rain / 6),
      this.windSample.squall,
    );
    const ls = this.lightState;
    this.flash = flash;
    const clearDir = ls
      ? clearHorizonToward(
          ls.skyTable,
          this.camera.getWorldDirection(this.fogLook),
          ls.sunDir,
          this.fogClear,
        )
      : null;
    horizonColor(
      cloud,
      this.daylight,
      flash,
      this.fogColor,
      ls?.night ?? 0,
      ls?.dusk ?? 0,
      clearDir,
    );
    this.fog.color.copy(this.fogColor);
    this.renderer.setClearColor(this.fogColor, 1);
    this.sun.intensity = this.sunBase * (1 - 0.85 * smoothstep(0.3, 1, cloud));
    this.hemi.intensity = 0.9 * (0.45 + 0.55 * light) + flash * 2.5;
    this.renderer.toneMappingExposure = 1.05 * (1 + 0.35 * cloud) * (ls?.exposureScale ?? 1);
    if (ls) {
      this.hemi.color.copy(ls.hemiSky);
      this.hemi.groundColor.copy(ls.hemiGround);
    }

    const camDt = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0;
    this.rain.update(t, rain, this.windThree, light);
    this.emitSpray(camDt, wind);
    this.emitDamage(camDt);
    const pixelScale =
      this.renderer.getDrawingBufferSize(this.tmp2).y /
      (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    const size = this.tmp2;
    this.spray.setLighting(
      this.sprayDir.copy(this.sun.position).normalize(),
      this.daylight * (1 - 0.85 * smoothstep(0.3, 1, cloud)),
      this.fogColor,
    );
    this.spray.update(camDt, light, pixelScale, size.x / Math.max(1, size.y));
    if (this.mist) {
      this.mist.setLighting(
        this.sprayDir,
        this.daylight * (1 - 0.85 * smoothstep(0.3, 1, cloud)),
        this.fogColor,
      );
      this.mist.update(camDt, light, pixelScale, size.x / Math.max(1, size.y));
    }
    this.smoke.update(camDt, this.windThree, light, pixelScale);

    // Distant rain curtains, and rain and spindrift on the lens (neither on the lite tier).
    const tier = this.sceneryTier;
    this.curtains.update({
      rainMmH: rain,
      tier,
      windFromRad: THREE.MathUtils.degToRad(this.env?.windDirectionDeg ?? 0),
      camera: this.camera,
      light,
      // A bow needs the sun itself; moonlight is too faint to draw one here.
      sunDir: this.lightState && !this.lightState.lightIsMoon ? this.lightState.sunDir : null,
      cloud,
    });
    // Shooting stars on a clear night (Medium and up), in wall-clock time like the lens drops.
    const sunY = this.lightState?.sunDir.y ?? 1;
    this.meteors.update({
      wallT: this.wallT,
      hours: this.lightState?.timeOfDay ?? 12,
      sunElevationDeg: THREE.MathUtils.radToDeg(Math.asin(Math.min(1, Math.max(-1, sunY)))),
      // A fixed sun draws a starless sky even below the horizon: no meteors on it.
      stars: this.lightState?.stars ?? 0,
      cloud,
      visibilityKm: visibility / 1000,
      tier,
      camera: this.camera,
      heightPx: size.y,
    });
    // Seen from under the water the sky is a bright window, not a starfield.
    if (this.underwater) this.meteors.object.visible = false;
    // A waterspout under a squall (High and up), gated by the weather where it stands: the
    // camera sees it from clear air, not from inside the downpour that would hide it.
    this.spout.update({
      t,
      dt,
      // Weather without squalls (Calm, say) dissolves a standing spout in seconds, paused or not,
      // and in real seconds however slowly frames come.
      squalls: wf?.weather.squalls.enabled === true,
      wallDt: this.wallGap,
      gateAt: (x, z) =>
        wf ? spoutGate(wf.squall(x, -z, t), wf.rainAt(x, -z, t), wf.cloudAt(x, -z, t)) : 0,
      windFromRad: THREE.MathUtils.degToRad(this.env?.windDirectionDeg ?? 0),
      windSpeed: wind,
      camera: this.camera,
      tier,
      light,
    });
    if (this.underwater) this.spout.object.visible = false;
    // Build each event's shader on the first frame its tier could show it, with one draw that
    // shows nothing, so the first meteor or spout of the session does not stall while it compiles.
    if (!this.underwater) {
      if (!this.meteorsWarm && tier !== 'lite') {
        this.meteors.warm();
        this.meteorsWarm = true;
      }
      if (!this.spoutWarm && tier === 'full') {
        this.spout.warm();
        this.spoutWarm = true;
      }
    }
    // Spindrift blown off the crests reaches a camera near the sea in a gale.
    const spray = lensSprayRate(wind, cam.y - this.surfaceNow);
    const rate = this.underwater || tier === 'lite' ? 0 : lensDropletRate(rain, spray, this.mode);
    // Drops run off a real lens whether or not the simulation is paused: wall-clock time.
    stepDroplets(this.lensState, rate, this.wallDt, Math.random);
    this.post.setLensDrops(shownDroplets(this.lensState.drops, this.mode, tier, this.underwater));
  }

  /** Scenery performance tier for the current quality. */
  /** Cinematic underwater rendering (resolved by the UI: only at Ultra). */
  private cinematic = false;
  /** Hull-only shadow map for the underwater rays and caustics (High and up, while submerged). */
  private hullShadow: HullShadow | null = null;
  /** Whether the hull materials currently test against the hull shadow. */
  private uwShadowOn = false;
  private readonly sunTravel = new THREE.Vector3();

  private get sceneryTier(): SceneryTier {
    return this.quality === 'low' ? 'lite' : this.quality === 'medium' ? 'mid' : 'full';
  }

  private readonly tmp2 = new THREE.Vector2();
  private readonly sprayDir = new THREE.Vector3();
  /** Whether the wind breaks crests, so the next camera probe asks the worker for them. */
  private crestsWanted = false;

  /** Bow spray from the vessels and spindrift off the crests in a gale. */
  private emitSpray(dt: number, wind: number): void {
    if (dt <= 0) return;
    const budget = this.spray.capacity / 2600;
    for (const state of this.frame?.vessels ?? []) this.emitBowSpray(state, dt, budget);
    this.sprayBursts.clear();
    const strength = spindriftStrength(wind);
    this.crestsWanted = wind > 7 || strength > 0;
    if (!this.frame) return;
    const spots = this.frame.crests ?? NO_CRESTS;
    this.emitCrestSpray(spots, dt, wind, budget);
    if (strength > 0) this.emitSpindrift(spots, dt, wind, strength, budget);
  }

  /** The sheets a ship's bow throws to both sides as she drives, heaves and slams. */
  private emitBowSpray(state: VesselTelemetry, dt: number, budget: number): void {
    const view = this.vessels.get(state.id);
    if (!view) return;
    const def = view.definition;
    const kn = Math.max(0, state.speedKn);
    const heave = Math.min(1, Math.abs(state.bowAccel) / 9.81);
    const bow = rotate(state.attitude, {
      x: def.points.bow.x - def.length * 0.04,
      y: 0,
      z: def.points.bow.z - def.depth * 0.6,
    });
    // A slam throws a sheet scaled by how fast the bow meets the water.
    const slam =
      state.slamming || this.sprayBursts.has(state.id)
        ? 0.4 + 0.6 * slamStrength(pointVerticalSpeed(state.velocity, state.angularVelocity, bow))
        : 0;
    const intensity =
      Math.min(1, kn / 18) * 0.5 + heave * 0.6 + 1.2 * slam + (state.greenWater ? 0.8 : 0);
    if (intensity < 0.05) return;
    const rate = intensity * 700 * budget * Math.sqrt(def.beam / 10);
    const n = Math.min(200, Math.floor(rate * dt + this.sprayRng()));
    if (n <= 0) return;
    const fwd = rotate(state.attitude, { x: 1, y: 0, z: 0 });
    const port = rotate(state.attitude, { x: 0, y: 1, z: 0 });
    const v = state.velocity;
    const up = 3 + 9 * intensity;
    for (const side of [1, -1]) {
      const out = 2 + 5 * intensity + 4 * slam;
      this.spray.emit(
        {
          x: state.position.x + bow.x + port.x * side * def.beam * 0.3,
          y: state.position.z + bow.z,
          z: -(state.position.y + bow.y + port.y * side * def.beam * 0.3),
          vx: v.x * 0.6 + port.x * side * out + fwd.x * 1.5,
          vy: up,
          vz: -(v.y * 0.6 + port.y * side * out + fwd.y * 1.5),
          spread: 1.2 + 2 * intensity,
          size: (0.18 + def.beam * 0.012) * (1 + intensity),
          life: 0.9 + 0.8 * intensity,
        },
        Math.ceil(n / 2),
        this.windThree.x,
        this.windThree.z,
      );
      this.emitMist(
        state,
        def.beam,
        bow,
        port,
        side,
        mistBurst(heave, slam, !!state.greenWater),
        dt,
      );
    }
  }

  /** Fine mist hangs where the burst was, drifting with the wind long after the drops fell. */
  private emitMist(
    state: VesselTelemetry,
    beam: number,
    bow: Vec3,
    port: Vec3,
    side: number,
    burst: ReturnType<typeof mistBurst>,
    dt: number,
  ): void {
    const mist = this.mist;
    if (!mist) return;
    const puffs = Math.floor(
      mistPuffs(burst.kind, burst.intensity, mist.capacity) * MIST_RATE * dt + this.sprayRng(),
    );
    mist.emit(
      {
        x: state.position.x + bow.x + port.x * side * beam * 0.3,
        y: state.position.z + bow.z + 1,
        z: -(state.position.y + bow.y + port.y * side * beam * 0.3),
        vx: state.velocity.x * 0.8,
        vy: 1,
        vz: -state.velocity.y * 0.8,
        spread: 1.5,
        size: 2 + 0.04 * beam,
        life: 5.5,
      },
      puffs,
      this.windThree.x,
      this.windThree.z,
    );
  }

  /**
   * Breaking-crest spray, thrown from the crests the simulation found round the focus on the
   * sea the ships ride (see scheduleCrestBursts and src/sim/crestSpots.ts).
   */
  private emitCrestSpray(
    spots: readonly CrestSpot[],
    dt: number,
    wind: number,
    budget: number,
  ): void {
    const hs = this.ocean.uniforms.uHs!.value as number;
    const wx = this.windThree.x;
    const wz = this.windThree.z;
    const crest = scheduleCrestBursts(wind, hs, spots, dt, this.crestCarry, budget, this.sprayRng);
    this.crestCarry = crest.carry;
    for (const b of crest.bursts) {
      this.spray.emit(
        {
          x: b.x,
          y: b.height,
          z: -b.y,
          vx: wx * 0.5,
          vy: b.up,
          vz: wz * 0.5,
          spread: 0.9,
          size: 0.35 + 0.08 * hs,
          life: 1.1 + 0.12 * hs,
        },
        b.count,
        wx,
        wz,
      );
    }
  }

  /** From Beaufort 8 the wind tears streaks of spray off the crests, rising with the wind. */
  private emitSpindrift(
    spots: readonly CrestSpot[],
    dt: number,
    wind: number,
    strength: number,
    budget: number,
  ): void {
    const wx = this.windThree.x;
    const wz = this.windThree.z;
    const [n, rest] = drawCount(spindriftRate(wind) * budget, dt, this.driftCarry, 120);
    this.driftCarry = rest;
    const drift = spindriftParticles(spots, n, { u: wx, v: -wz }, strength, this.sprayRng);
    for (const d of drift) {
      this.spray.emit(
        {
          x: d.x,
          y: d.height,
          z: -d.y,
          vx: d.vx,
          vy: d.vz,
          vz: -d.vy,
          spread: 1.5,
          size: 0.4 + strength * 0.6,
          life: 1.5 + strength,
        },
        1,
        wx,
        wz,
      );
    }
  }

  /** Darken the paint toward soot and scorch as health falls (1 intact, 0 wrecked). */
  private applyDamageLook(view: VesselView, health: number): void {
    const h = Number.isFinite(health) ? Math.min(1, Math.max(0, health)) : 1;
    if (Math.abs(h - view.shownHealth) < 0.01) return;
    view.shownHealth = h;
    const k = 1 - 0.55 * (1 - h) ** 1.3;
    view.materials.forEach((mat, i) => {
      const base = view.baseColors[i];
      if (!base) return;
      // Soot is warm and dark: blue fades first.
      mat.color.setRGB(base.r * k, base.g * k * (0.97 + 0.03 * h), base.b * k * (0.9 + 0.1 * h));
    });
  }

  /** Smoke from damaged ships and a burst of spray where hulls collide. */
  private emitDamage(dt: number): void {
    if (dt <= 0 || !this.frame) return;
    const budget = this.smoke.capacity / 860;
    for (const state of this.frame.vessels) {
      const view = this.vessels.get(state.id);
      if (!view || !view.group.visible || state.capsized) continue;
      const loss = 1 - (Number.isFinite(state.health) ? state.health : 1);
      // Smoke from about a fifth of the health gone, thickening until the ship is wrecked.
      const level = Math.max(0, (loss - 0.2) / 0.8) + (state.disabled ? 0.4 : 0);
      if (level <= 0) continue;
      const def = view.definition;
      const scale = Math.sqrt(Math.max(def.beam, 2) / 10);
      const n = Math.min(40, Math.floor(level * 45 * budget * scale * dt + Math.random()));
      if (n <= 0) continue;
      // A dressed funnel smokes from its exhaust pipes, which replace the boxes on its top.
      const from = view.dressed?.group.visible ? view.dressed.dress.exhaust : view.smokeFrom;
      const at = rotate(state.attitude, from);
      const v = state.velocity;
      this.smoke.emit(
        {
          x: state.position.x + at.x,
          y: state.position.z + at.z,
          z: -(state.position.y + at.y),
          vx: v.x,
          vy: 2 + 3 * level,
          vz: -v.y,
          spread: 0.6 + 0.4 * scale,
          size: (0.8 + def.beam * 0.06) * (0.7 + 0.6 * level),
          life: 4 + 4 * level,
        },
        n,
      );
    }
    const seen = this.seenCollisions;
    for (const hit of this.frame.collisions ?? []) {
      const key = `${hit.t.toFixed(3)}:${hit.a}:${hit.b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const sev = Math.min(1, Math.max(0.05, hit.severity));
      const a = this.vessels.get(hit.a)?.definition;
      const size = a ? 0.3 + a.beam * 0.02 : 0.5;
      this.spray.emit(
        {
          x: hit.x,
          y: 1,
          z: -hit.y,
          vx: 0,
          vy: 5 + 9 * sev,
          vz: 0,
          spread: 3 + 5 * sev,
          size: size * (1 + sev),
          life: 1.2 + sev,
        },
        Math.round(40 + 160 * sev),
        this.windThree.x,
        this.windThree.z,
      );
      this.smoke.emit(
        {
          x: hit.x,
          y: 2,
          z: -hit.y,
          vx: 0,
          vy: 2,
          vz: 0,
          spread: 1.5,
          size: 1.5 + 2 * sev,
          life: 3 + 3 * sev,
        },
        Math.round(6 + 24 * sev),
      );
    }
    if (seen.size > 256) seen.clear();
  }

  /** Stand the orbit camera off by the fleet's size and the weather, until the user moves it. */
  private frameFleet(): void {
    if (this.userMoved) return;
    const { visibilityKm, rainMmH, squalls } = this.weather;
    // Frame for the worst of it: a squall adds rain (WeatherField.rainAt).
    const rain = rainMmH + (squalls.enabled ? Math.max(25, 2 * rainMmH) : 0);
    const span = Math.max(this.fleetLength, 0.6 * this.basin.span);
    this.radius = framingRadius(span, rainVisibilityKm(visibilityKm, rain) * 1000);
  }

  /** Replace vessel and chain views, dispose their resources, clear wakes, and refresh selection. */
  setVessels(vessels: readonly { id: string; definition: VesselDefinition }[]): void {
    for (const layer of this.layers) layer.setVessels?.([]);
    for (const view of this.vessels.values()) this.disposeVessel(view);
    this.vessels.clear();
    this.wakes.clear();
    const probes = this.pickables.filter((obj) => obj.userData.pickKind === 'probe');
    this.pickables.length = 0;
    this.pickables.push(...probes);
    let maxLength = 30;
    for (const { id, definition } of vessels) {
      const view = this.buildVessel(id, definition);
      this.vessels.set(id, view);
      this.scene.add(view.group, view.chain.group);
      this.pickables.push(view.group);
      maxLength = Math.max(maxLength, definition.length);
    }
    this.fleetLength = maxLength;
    this.frameFleet();
    // The ship AO pass only runs while there are ships to darken.
    this.applyShipDetail();
    const views = [...this.vessels.values()];
    for (const layer of this.layers) layer.setVessels?.(views);
    this.applySelection();
  }

  setProbes(probes: readonly ProbeConfig[]): void {
    for (let i = this.pickables.length - 1; i >= 0; i--) {
      if (this.pickables[i]?.userData.pickKind === 'probe') this.pickables.splice(i, 1);
    }
    for (const obj of this.probes.values()) {
      this.scene.remove(obj);
      obj.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
          const mat = child.material;
          if (!Array.isArray(mat)) mat.dispose();
        }
      });
    }
    this.probes.clear();
    for (const probe of probes) {
      const group = new THREE.Group();
      group.userData.pickKind = 'probe';
      group.userData.pickId = probe.id;
      const buoy = new THREE.Mesh(
        new THREE.SphereGeometry(0.55, 16, 12),
        new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45, metalness: 0.05 }),
      );
      buoy.position.y = 0.4;
      buoy.userData.pickKind = 'probe';
      buoy.userData.pickId = probe.id;
      const mast = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.06, 2.2, 8),
        new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.6 }),
      );
      mast.position.y = 1.5;
      mast.userData.pickKind = 'probe';
      mast.userData.pickId = probe.id;
      group.add(buoy, mast);
      group.position.set(probe.x, 0, -probe.y);
      this.scene.add(group);
      this.probes.set(probe.id, group);
      this.pickables.push(group);
    }
  }

  setFrame(frame: SimFrame): void {
    if (this.frame && frame.t > this.frame.t + 1e-6) this.prevFrame = this.frame;
    else if (!this.frame || frame.t + 1e-4 < this.frame.t) this.prevFrame = null;
    this.frame = frame;
    this.setConditions(frame.conditions ?? null);
    this.poseAt(frame.t);
    for (const state of frame.vessels) {
      const view = this.vessels.get(state.id);
      if (view) this.applyDamageLook(view, state.health);
    }
    this.applySelection();
    if (frame.basin) this.basin.show(frame.basin);
    if (frame.section) this.section.setSlice(frame.section, this.wavePeriod);
  }

  /** Draw the sea and ships at a time that moves every animation frame. */
  setVisualTime(t: number): void {
    this.shownT = t;
  }

  private poseAt(t: number): void {
    const latest = this.frame;
    if (!latest) return;
    const previous = this.prevFrame;
    const span = previous && latest.t > previous.t ? latest.t - previous.t : 0;
    const blend = previous && span > 0 ? Math.min(1, Math.max(0, (t - previous.t) / span)) : 1;
    for (const state of latest.vessels) {
      const before =
        blend < 1 && previous ? previous.vessels.find((v) => v.id === state.id) : undefined;
      this.applyVessel(state, before, blend);
    }
    for (const reading of latest.probes) {
      const probe = this.probes.get(reading.id);
      if (!probe) continue;
      const earlier = previous?.probes.find((p) => p.id === reading.id);
      const eta =
        earlier && blend < 1 ? earlier.eta + (reading.eta - earlier.eta) * blend : reading.eta;
      probe.position.y = eta;
    }
  }

  /**
   * Interpolate the hull from `before` to `state` using `blend` (0–1), or use `state` directly
   * without a previous frame. Update sails and align the chain with the drawn bow.
   * Unknown vessel IDs are ignored.
   */
  private applyVessel(
    state: SimFrame['vessels'][number],
    before: SimFrame['vessels'][number] | undefined,
    blend: number,
  ): void {
    const view = this.vessels.get(state.id);
    if (!view) return;
    const u = before ? blend : 1;
    const px = before
      ? before.position.x + (state.position.x - before.position.x) * u
      : state.position.x;
    const py = before
      ? before.position.y + (state.position.y - before.position.y) * u
      : state.position.y;
    const pz = before
      ? before.position.z + (state.position.z - before.position.z) * u
      : state.position.z;
    view.group.position.set(px, pz, -py);
    if (before) {
      attitudeToThree(before.attitude, this.quatA);
      attitudeToThree(state.attitude, this.quatB);
      this.quatA.slerp(this.quatB, u);
      view.group.quaternion.copy(this.quatA);
    } else {
      attitudeToThree(state.attitude, view.group.quaternion);
    }
    view.group.userData.capsized = state.capsized;
    view.rig?.update(state.sailSet, state.braceDeg, state.apparentWindAngleDeg, state.apparentWind);
    view.detail.update(this.frame?.t ?? 0);
    view.foreAft?.update(state.sailSet, state.braceDeg, state.jibDeg, state.apparentWind);
    // The chain runs from the anchor to the hawse pipe of the hull as drawn: on a dressed cargo
    // ship, out of the starboard hawse pipe, whose stowed anchor is the one let go.
    const bow = view.definition.points.bow;
    const dressed = view.dressed?.group.visible ? view.dressed.dress : null;
    dressed?.setAnchorDown(state.mooring.deployed && state.mooring.kind === 'anchor');
    const hawse = dressed?.anchorGear?.hawseSide;
    view.chain.update(
      state.mooring,
      (hawse ? this.tmpV.copy(hawse) : this.tmpV.set(bow.x, bow.z, -bow.y))
        .applyQuaternion(view.group.quaternion)
        .add(view.group.position),
    );
  }

  setOverlay(mode: OverlayMode): void {
    this.overlay = mode;
    this.applyOverlay();
  }

  setOverlayArrows(on: boolean): void {
    this.arrowsWanted = on;
    this.applyOverlay();
  }

  setOverlayDepth(depth: number): void {
    this.overlayDepth = Number.isFinite(depth) ? Math.max(0, depth) : 0;
    this.applyOverlay();
  }

  /** Overlay mode, colour-scale ranges (they follow Hs) and the velocity maps they need. */
  private applyOverlay(): void {
    const mode = this.overlay;
    const code = OVERLAY_CODES[mode];
    this.ocean.uniforms.uOverlay!.value = code;
    const scale = overlayScale(
      this.hs,
      this.env?.waterDensity ?? 1025,
      this.env?.gravity ?? 9.80665,
    );
    const depth = mode === 'pressure' ? this.overlayDepth : 0;
    this.flowArrows.object.visible = mode === 'velocity' && this.arrowsWanted;
    this.ocean.setOverlayFields(mode === 'velocity' || mode === 'pressure', depth, scale);
  }

  setSection(settings: SectionSettings): void {
    const was = this.sectionSettings;
    this.sectionSettings = settings;
    this.section.setStyle(settings.field, settings.orbits);
    if (settings.on && (!was.on || was.align !== settings.align)) this.sectionFacePending = true;
  }

  /** The slice the worker should sample now, or null while the section is not shown. */
  private sectionRequest(): SectionRequest | null {
    if (!this.sectionSettings.on || (this.mode !== 'orbit' && this.mode !== 'follow')) return null;
    const c = this.orbitCentre;
    const cam = this.camera.position;
    // The waves of a basin run along it, whatever the sea outside does.
    const basin = this.basin.at(c.x, -c.z);
    let [dirX, dirY] = basin ? [basin.dirX, basin.dirY] : (this.mainDirection ?? [1, 0]);
    const focus = this.sectionSettings.align === 'ship' ? this.focusVessel() : undefined;
    if (this.sectionSettings.align === 'view') {
      dirX = cam.z - c.z;
      dirY = cam.x - c.x;
    } else if (focus) {
      const bow = this.tmpV.set(1, 0, 0).applyQuaternion(focus.group.quaternion);
      dirX = bow.x;
      dirY = -bow.z;
    }
    const norm = Math.hypot(dirX, dirY);
    if (norm < 1e-3) return null;
    const size = sectionSize(cam.distanceTo(c), this.deepestDraft(), this.env?.depth ?? 4000);
    return { x: c.x, y: -c.z, dirX: dirX / norm, dirY: dirY / norm, ...size };
  }

  /**
   * Draw the cut at time t, or put the whole sea back. Runs once the camera is placed; the sea on
   * the camera's side goes only when there is a face to show in its place.
   */
  private updateSection(t: number): void {
    const wanted = this.sectionRequest();
    if (!wanted) this.section.setSlice(null, 0);
    const on = wanted !== null && this.section.ready;
    if (wanted && this.sectionFacePending) {
      this.sectionFacePending = false;
      this.faceSection(wanted);
    }
    if (on !== this.sectionOn) {
      this.sectionOn = on;
      this.section.object.visible = on;
      this.applyOceanDefines();
    }
    const drawn = this.section.current;
    const g = this.env?.gravity ?? 9.80665;
    const basin = drawn && this.basin.at(drawn.x, drawn.y);
    const { height, velocity } = basin
      ? basinScale(basin, 1025, g)
      : overlayScale(this.hs, 1025, g);
    this.stats.section =
      on && drawn ? { length: drawn.length, depth: drawn.depth, height, velocity } : null;
    this.basin.cut(on ? this.section.plane : null);
    if (!on) return;
    this.section.update(
      t,
      this.camera,
      { height, velocity },
      0.45 + 0.55 * this.lightLevel,
      this.renderer.getPixelRatio(),
    );
  }

  /** Swing the orbit camera, the short way, to look at the slice from just off its normal. */
  private faceSection(s: SectionRequest): void {
    const cam = this.camera.position;
    const now = Math.atan2(cam.x - this.orbitCentre.x, cam.z - this.orbitCentre.z);
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    let turn = 0;
    if (this.sectionSettings.align !== 'view') {
      const face = Math.atan2(-s.dirY, -s.dirX);
      const a = wrap(face + 0.3 - now);
      const b = wrap(face + Math.PI + 0.3 - now);
      turn = Math.abs(a) < Math.abs(b) ? a : b;
    }
    this.sectionSwing = { yaw: this.yaw + turn, polar: 1.36 };
  }

  setCamera(mode: CameraMode, targetId?: string | null): void {
    if (mode !== this.mode) this.freshRideCamera();
    this.mode = mode;
    if (mode === 'follow' || mode === 'bridge') this.explore = null;
    if (targetId !== undefined) this.cameraTarget = targetId ?? null;
  }

  cameraProbePoint(): CameraProbe | null {
    const p = this.camera.position;
    // Crest spray and spindrift leave real crests round the focus once the wind breaks them.
    const crests = this.crestsWanted
      ? { x: this.orbitCentre.x, y: -this.orbitCentre.z }
      : undefined;
    const probe: CameraProbe = { x: p.x, y: -p.z };
    if (crests) probe.crests = crests;
    const section = this.sectionRequest();
    if (section) probe.section = section;
    if (this.env && this.env.coast.kind !== 'none')
      probe.coast = coastFocus(probe, { x: this.orbitCentre.x, y: -this.orbitCentre.z });
    // Far above the waves nothing else here depends on the surface height: do not ask for it.
    const high =
      this.mode !== 'underwater' && !this.underwater && p.y > 4 * Math.max(1, this.hs) + 6;
    return high && !probe.crests && !probe.coast && !section ? null : probe;
  }

  setCameraSurface(surface: CameraSurface | null, t: number): void {
    if (surface) this.surface = { eta: surface.eta, etaT: surface.etaT, t };
  }

  planeTelemetry(): RideTelemetry | null {
    const ride = this.mode === 'plane' ? this.planes.rideFlight : null;
    const label = this.planes.rideLabel;
    if (!ride || !label) return null;
    const p = this.planes.ridePose(this.wallT, this.telemetryPose);
    if (!p) return null;
    return {
      label,
      kind: ride.kind,
      altitudeM: p.y,
      speedMs: ride.speed,
      headingDeg: compassDeg(p.heading),
      bankDeg: (p.bank * 180) / Math.PI,
    };
  }

  setRideView(view: RideView): void {
    if (!RIDE_VIEWS.includes(view) || view === this.rideView) return;
    this.rideView = view;
    this.resetRideLook();
    this.freshRideCamera();
  }

  nextRide(): void {
    if (this.mode !== 'plane') return;
    this.planes.nextRide(this.wallT, this.rideCentre, this.calm);
    this.freshRideCamera();
  }

  /** Gaze back to the view's resting direction (and the chase seat back to its distance). */
  private resetRideLook(): void {
    this.planeYaw = 0;
    this.planeDip = this.rideView === 'chase' ? PLANE_LOOK.dip : PLANE_LOOK.cockpitDip;
    if (this.rideView === 'flyby' || this.rideView === 'wing') this.planeDip = 0;
    this.planeChase = PLANE_LOOK.chase;
  }

  /** A cut: the chase seat and the fly-by point start over instead of easing from the last shot. */
  private freshRideCamera(): void {
    // Every camera cut lands here (mode, ride view, next aircraft): drop the TAA history.
    this.post.resetTaa();
    this.chaseOffset = null;
    this.rideCam.placed = false;
    this.rideCam.passing = false;
  }

  getNavigation(): NavigationView {
    return cameraNavigation(this.camera, this.explore);
  }

  mapIslands(x: number, y: number, radius: number): MapIsland[] {
    return this.islandsShown ? chartIslands(x, y, radius) : [];
  }

  setExplorePoint(point: { x: number; y: number } | null): void {
    if (!point) {
      this.explore = null;
      return;
    }
    this.exploreFrom.copy(this.orbitCentre);
    this.explore = new THREE.Vector3(point.x, 0, -point.y);
    this.exploreGlide = 0;
  }

  viewState(): ViewState {
    const { yaw, polar, radius, userMoved, explore } = this;
    return {
      yaw,
      polar,
      radius,
      userMoved,
      explore: explore ? { x: explore.x, y: -explore.z } : null,
    };
  }

  setViewState(v: ViewState): void {
    this.yaw = v.yaw;
    this.polar = v.polar;
    this.radius = v.radius;
    this.userMoved = v.userMoved;
    this.sectionSwing = null;
    const now = this.viewState().explore;
    if (v.explore?.x !== now?.x || v.explore?.y !== now?.y) this.setExplorePoint(v.explore);
  }

  setSelection(id: string | null): void {
    this.selection = id;
    this.applySelection();
  }

  render(): void {
    if (this.disposed) return;
    const gl = this.renderer.getContext();
    if (gl.isContextLost()) return;
    const t0 = performance.now();
    const t = this.shownT || this.frame?.t || 0;
    this.poseAt(t);
    this.updateWakes(t);
    this.basin.update(t);
    // GPU stages are timed one after another (timer queries cannot nest): the FFT ocean update,
    // the scene prepasses, the scene, and the post chain that follows it.
    this.gpuTimer.frame();
    this.gpuTimer.begin('ocean');
    this.ocean.update(t);
    this.gpuTimer.end();
    this.tickWall(t0);
    this.swingToSection();
    this.updateCamera();
    this.updateSection(t);
    this.constrainToSurface(t);
    this.fitNearPlane();
    this.updateScenery(t);
    this.sky.position.copy(this.camera.position);
    // The radial mesh follows the camera and is scaled with its height above the water, so
    // the triangles stay about the same size on screen from any view (no top-down blockiness).
    const height = Math.max(1, Math.abs(this.camera.position.y));
    const scale = THREE.MathUtils.clamp(height * OCEAN_DENSITY[this.quality], 0.05, 10);
    this.oceanMesh.scale.setScalar(scale);
    if (this.flowArrows.object.visible) {
      const c = this.orbitCentre;
      this.flowArrows.update(c.x, -c.z, this.camera.position.distanceTo(c));
    }
    this.oceanMesh.position.set(this.camera.position.x, 0, this.camera.position.z);
    this.ocean.uniforms.uMeshScale!.value = scale;
    const dt = t - this.lastRenderT;
    this.lastRenderT = t;
    this.updateWeather(t, dt);
    this.applyUnderwater();
    // The prepass stage also carries the sky environment refresh (cube camera and PMREM).
    this.gpuTimer.begin('prepass');
    if ((this.ocean.uniforms.uCloudSteps!.value as number) > 0) {
      const c = this.camera.position;
      this.cloudMap.update(
        this.renderer,
        c.x * 1e-3,
        c.z * 1e-3,
        this.ocean.uniforms.uCloudDrift!.value as THREE.Vector2,
      );
    }
    this.updateEnvironment();
    this.updateShadows();
    // TAA: the prepass and the scene draw share this frame's sub-pixel jitter (the ocean samples
    // the prepass by fragment position). Riding in a plane, the aircraft moves with the camera,
    // which camera-only reprojection cannot follow: no TAA there.
    this.post.setTaaAllowed(this.mode !== 'plane');
    this.updateSunShafts();
    this.post.beginJitter();
    this.drawPrepass();
    this.gpuTimer.end();
    // Count only the scene draw, not the FFT passes or the reflection and depth prepasses, so
    // the numbers are steady frame to frame.
    this.renderer.info.reset();
    this.gpuTimer.begin('scene');
    if (this.post.active) this.post.render(this.afterScenePass);
    else this.renderer.render(this.scene, this.camera);
    // Normally already off (the scene marker removes it); raycasts must never see the jitter.
    this.post.endJitter();
    this.stats.taa = this.post.taaRunning;
    this.stats.lens = this.post.lensRunning;
    this.stats.shafts = this.post.shaftsRunning;
    this.stats.events.rainbow = this.curtains.bowStrength;
    this.stats.events.meteor = this.meteors.active;
    this.stats.events.spout = this.spout.active;
    this.stats.events.glowNight = this.glowNight;
    this.stats.seabedLife = this.underwaterScenery.lifeCount;
    this.stats.reefLife = this.underwaterScenery.reefLifeCount;
    this.stats.underwaterDraws = this.underwater ? this.underwaterScenery.activeDrawCalls : 0;
    this.stats.programs = this.renderer.info.programs?.length ?? 0;
    this.gpuTimer.end();
    this.stats.gpuMs = this.gpuTimer.ms;
    this.stats.gpuPasses = this.gpuTimer.passes;
    const now = performance.now();
    this.stats.frameMs = now - t0;
    this.stats.drawCalls = this.renderer.info.render.calls;
    this.stats.triangles = this.renderer.info.render.triangles;
    this.stats.geometries = this.renderer.info.memory.geometries;
    this.stats.textures = this.renderer.info.memory.textures;
    this.updateWaterStats();
    this.stats.frames += 1;
    // Frame rate from the interval between frames, not the time spent inside render().
    if (this.lastFrameAt > 0) {
      this.fpsFrames += 1;
      this.fpsElapsed += now - this.lastFrameAt;
    }
    this.lastFrameAt = now;
    if (this.fpsElapsed >= 500) {
      this.stats.fps = (this.fpsFrames / this.fpsElapsed) * 1000;
      this.fpsFrames = 0;
      this.fpsElapsed = 0;
    }
  }

  /** Sun shafts: where the sun is on screen and how strongly its light streams this frame. */
  private updateSunShafts(): void {
    const u = this.ocean.uniforms;
    const sunDir = u.uSunDir!.value as THREE.Vector3;
    const screen = sunScreen(sunDir, this.camera, this.shaftScreen);
    const p = this.shaftParams;
    p.x = screen.x;
    p.y = screen.y;
    p.strength = shaftStrength({
      sunY: sunDir.y,
      cloud: u.uCloud!.value as number,
      fogDensity: u.uFogDensity!.value as number,
      night: this.lightState?.night ?? 0,
      facing: screen.facing,
      x: screen.x,
      y: screen.y,
    });
    const tint = u.uSunTint?.value as THREE.Vector3 | undefined;
    p.tint[0] = tint?.x ?? 1;
    p.tint[1] = tint?.y ?? 1;
    p.tint[2] = tint?.z ?? 1;
    this.post.setSunShafts(p);
  }

  /**
   * Fit the sun's shadow map to a square round the camera's focus, snapped to whole texels in the
   * light's frame so it does not crawl as the camera moves, and ask for one shadow pass this
   * frame (the prepass draws reuse it). Ships, buoys, islands and traffic cast and receive; the
   * ocean samples the map itself to take the sun off the water in a hull's shadow.
   */
  /** Clear the fallback shadow target to "nothing in shadow" and bind it to the ocean. */
  private clearShadowFallback(): void {
    const r = this.renderer;
    const depth = this.shadowFallback.depthTexture!;
    depth.compareFunction = r.state.buffers.depth.getReversed()
      ? THREE.GreaterEqualCompare
      : THREE.LessEqualCompare;
    const prev = r.getRenderTarget();
    r.setRenderTarget(this.shadowFallback);
    r.clear(false, true, false);
    r.setRenderTarget(prev);
    const u = this.ocean.uniforms.uShadowMap!;
    if (!u.value || u.value === depth) u.value = depth;
  }

  /** The shadow span in use (`holdShadowSpan`), null until the first fit. */
  private heldShadowSpan: number | null = null;

  /**
   * The shadow map's span this frame (vessel/shipDetail.ts `shadowSpan`): fitted to the vessel
   * nearest the orbit centre (within 200 m), in 10 m steps held against small changes
   * (`holdShadowSpan`) so the texel grid holds still while the camera drifts and the ship heaves.
   */
  private fitShadowSpan(): number {
    let nearest: VesselView | null = null;
    let best = 200 * 200;
    for (const view of this.vessels.values()) {
      const p = view.group.position;
      const d = (p.x - this.orbitCentre.x) ** 2 + (p.z - this.orbitCentre.z) ** 2;
      if (d < best) {
        best = d;
        nearest = view;
      }
    }
    const span = nearest
      ? shadowSpan(
          this.camera.position.distanceTo(nearest.group.position),
          nearest.definition.length,
          this.cinematic,
        )
      : shadowSpan(0, null, this.cinematic);
    const held = holdShadowSpan(span, this.heldShadowSpan);
    this.heldShadowSpan = held;
    this.stats.ship.shadowSpan = held;
    return held;
  }

  private updateShadows(): void {
    const size = this.lightTier || this.underwater ? 0 : BUDGET[this.quality].shadow;
    const u = this.ocean.uniforms;
    const sun = this.sun;
    const lit = size > 0 && sun.intensity > 0.05 && sun.position.y > 0;
    sun.castShadow = lit;
    if (!lit) {
      (u.uShadowParams!.value as THREE.Vector4).set(0, 0, 0, 0);
      // SkyLighting places the light relative to the origin.
      sun.target.position.set(0, 0, 0);
      sun.target.updateMatrixWorld();
      return;
    }
    if (this.shadowSize !== size) {
      this.shadowSize = size;
      sun.shadow.mapSize.set(size, size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    const now = performance.now();
    if (
      this.scene.children.length !== this.shadowMarkedChildren ||
      now - this.shadowMarkedAt > 2000
    ) {
      // Vessels and scenery instances come and go: re-mark casters when the scene's contents
      // change and every couple of seconds, rather than tracking every creation site.
      this.shadowMarkedAt = now;
      this.shadowMarkedChildren = this.scene.children.length;
      this.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || o === this.oceanMesh || o === this.sky) return;
        // The seabed and what lives on it sit below the water the sun lights.
        if (o.name.startsWith('underwater-') || o.name.startsWith('marine-')) return;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        if (mats.some((mat) => (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial)) {
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });
    }
    const cam = sun.shadow.camera;
    const span = this.fitShadowSpan();
    const half = span / 2;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.updateProjectionMatrix();
    // Snap the focus to the shadow map's texel grid in the light's frame.
    const dir = this.shadowDir.copy(sun.position).normalize();
    const basis = this.shadowBasis.lookAt(dir, this.shadowZero, THREE.Object3D.DEFAULT_UP);
    const focus = this.shadowFocus.copy(this.orbitCentre).setY(0);
    const local = focus.applyMatrix4(this.shadowInv.copy(basis).invert());
    const texel = span / size;
    local.x = Math.round(local.x / texel) * texel;
    local.y = Math.round(local.y / texel) * texel;
    focus.copy(local).applyMatrix4(basis);
    sun.target.position.copy(focus);
    sun.position.copy(dir).multiplyScalar(SHADOW_DISTANCE).add(focus);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
    this.renderer.shadowMap.needsUpdate = true;
    u.uShadowMap!.value = sun.shadow.map?.depthTexture ?? this.shadowFallback.depthTexture;
    (u.uShadowParams!.value as THREE.Vector4).set(
      sun.shadow.map ? 1 : 0,
      sun.shadow.bias,
      0.75 / size,
      this.lightState?.lightIsMoon ? 1 : 0,
    );
  }

  /**
   * Light the scene's standard materials from the sky (see sky/SkyEnvironment.ts) and turn the
   * hemisphere fill down to match. Off at quality low, on phones and software GPUs, and under the
   * sea, where the sky above is not what lights a hull.
   */
  /** Hang lifebuoys on deckhouses once the model is in (see vessel/detail.ts). */
  private dressVessels(): void {
    const lib = this.models;
    if (!lib || this.vessels.size === 0) return;
    const parts = lib.get('lifebuoy');
    if (!parts) {
      if (!lib.hasFailed('lifebuoy')) void lib.request('lifebuoy');
      return;
    }
    for (const view of this.vessels.values()) view.detail.addLifebuoys(parts);
  }

  private updateEnvironment(): void {
    setVesselNight(this.lightState?.night ?? 0, this.lightState?.dusk ?? 0);
    this.dressVessels();
    const on = !this.lightTier && !this.underwater && BUDGET[this.quality].ibl;
    if (!on) {
      this.scene.environment = null;
      return;
    }
    const ls = this.lightState;
    const u = this.ocean.uniforms;
    // Wall time: a paused simulation still redraws the environment for a new time of day.
    this.skyEnv.update(this.wallDt, {
      sunDir: ls?.sunDir ?? (u.uSunDir!.value as THREE.Vector3),
      cloud: u.uCloud!.value as number,
      night: ls?.night ?? 0,
      dusk: ls?.dusk ?? 0,
      level: this.daylight,
      cloudDrift: u.uCloudDrift!.value as THREE.Vector2,
      eye: this.camera.position,
    });
    this.scene.environment = this.skyEnv.texture;
    if (this.scene.environment) {
      // Keep the flash at full strength: the environment is not redrawn for a lightning stroke.
      const flashPart = this.flash * 2.5;
      this.hemi.intensity = (this.hemi.intensity - flashPart) * HEMI_WITH_IBL + flashPart;
    }
  }

  /**
   * Draw what the water refracts and reflects (see water/ScenePrepass.ts) and point the ocean
   * shader at it. Skipped at quality low and while the camera is under the sea.
   */
  private drawPrepass(): void {
    const u = this.ocean.uniforms;
    const level = this.underwater || this.lightTier ? 0 : BUDGET[this.quality].scene;
    u.uScene!.value = level > 0 ? 1 : 0;
    u.uReflOn!.value = level > 1 ? 1 : 0;
    if (level === 0) {
      this.spray.setSceneDepth(null, this.bufferSize, u.uDepthParams!.value as THREE.Vector4);
      this.mist?.setSceneDepth(null, this.bufferSize, u.uDepthParams!.value as THREE.Vector4);
      return;
    }
    const cam = this.camera;
    this.renderer.getDrawingBufferSize(this.bufferSize);
    this.prepass.setSize(this.bufferSize.x, this.bufferSize.y);
    this.prepass.render(this.renderer, this.scene, cam, {
      hide: [
        this.oceanMesh,
        this.sky,
        this.rain.object,
        this.spray.object,
        this.smoke.object,
        this.flowArrows.object,
        this.section.object,
        ...(this.mist ? [this.mist.object] : []),
      ],
      reflection: level > 1,
    });
    (u.uResolution!.value as THREE.Vector2).copy(this.bufferSize);
    const reversed = this.renderer.state.buffers.depth.getReversed() ? 1 : 0;
    (u.uDepthParams!.value as THREE.Vector4).set(cam.near, cam.far, reversed, 0);
    const tan = Math.tan((cam.fov * Math.PI) / 360);
    (u.uTanHalf!.value as THREE.Vector2).set(tan * cam.aspect, tan);
    this.spray.setSceneDepth(
      this.prepass.refraction.depthTexture,
      this.bufferSize,
      u.uDepthParams!.value as THREE.Vector4,
    );
    this.mist?.setSceneDepth(
      this.prepass.refraction.depthTexture,
      this.bufferSize,
      u.uDepthParams!.value as THREE.Vector4,
    );
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.post.setSize(width, height, pixelRatio);
  }

  setDuckMode(on: boolean): void {
    this.duckMode = on;
    this.applyAmbience();
    for (const view of this.vessels.values()) this.applyDuck(view);
  }

  private applyDuck(view: VesselView): void {
    for (const child of view.group.children) {
      child.visible = child.name === 'duck' ? this.duckMode : !this.duckMode;
    }
  }

  pick(x: number, y: number): PickResult | null {
    if (this.dragged) {
      this.dragged = false;
      return null;
    }
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointer.set((x / rect.width) * 2 - 1, -(y / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    this.scene.updateMatrixWorld(true);
    const hits = this.raycaster.intersectObjects(this.pickables, true);
    for (const hit of hits) {
      let obj: THREE.Object3D | null = hit.object;
      while (obj) {
        const kind = obj.userData.pickKind as string | undefined;
        const id = obj.userData.pickId as string | undefined;
        if ((kind === 'vessel' || kind === 'probe') && id) {
          const p = hit.point;
          return { kind, id, point: { x: p.x, y: -p.z, z: p.y } };
        }
        obj = obj.parent;
      }
    }
    const planeHit = new THREE.Vector3();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    if (!this.raycaster.ray.intersectPlane(plane, planeHit)) return null;
    return { kind: 'water', point: { x: planeHit.x, y: -planeHit.z, z: planeHit.y } };
  }

  /** Ease the glow night toward what the clock, the sky and the recent weather call for. */
  private updateGlowNight(cloud: number, wind: number, squall: number): void {
    const g = this.glowClock;
    const h = this.timeOfDay ?? this.lightState?.timeOfDay ?? 12;
    g.day = countClockDays(g.day, g.last, h);
    g.last = h;
    const clock = g.day * 24 + h;
    if (Math.abs(clock - g.sampledAt) >= 1 / 6) {
      g.sampledAt = clock;
      if (squall >= 0.3) g.squallAt = clock;
    }
    // Each night is decided once; a page that opens on a glow night starts lit; after that the
    // glow fades in and out over about a minute, but never outlasts the dark at dawn.
    this.glowNight = this.glowState.step(
      {
        clockHours: clock,
        // The sky's daylight (0 once the sun is 9° down), not the light level with its moonlight
        // floor: that floor would hold every glow night at a third of its strength.
        daylight: this.lightState?.daylight ?? this.daylight,
        cloud,
        windSpeed: wind,
        stormHoursAgo: g.squallAt === null ? null : clock - g.squallAt,
        seed: GLOW_NIGHT_SEED,
      },
      this.wallDt,
    );
    // High and Ultra: the wakes and crests glow too (from above).
    this.ocean.uniforms.uBloomSea!.value = seaGlow(this.quality, this.glowNight);
  }

  /** Advance the wall clock the scenery runs on (before the camera, which may ride a plane). */
  private tickWall(now: number): void {
    const { dt, gap } = wallStep(this.lastRenderAt, now);
    this.lastRenderAt = now;
    this.wallT += dt;
    this.wallDt = dt;
    this.wallGap = gap;
  }

  private updateScenery(t: number): void {
    const dt = this.wallDt;
    const windSpeed = this.weatherField ? this.localWind : (this.env?.windSpeed ?? 0);
    const storm = Math.max(this.weatherStorm, this.storminess ?? 0);
    const target = calmFromConditions(this.hs, windSpeed, storm);
    // Until the sea is known, report no calm (nothing spawns), then start from the real value.
    const known = this.env !== null && this.hasOcean;
    this.calm = !known ? 0 : this.calmPrimed ? ease(this.calm, target, dt, 6) : target;
    this.calmPrimed = known;
    const light = this.updateLighting(dt);
    const vessels = this.frame?.vessels ?? [];
    while (this.vesselPositions.length < vessels.length)
      this.vesselPositions.push(new THREE.Vector3());
    this.vesselPositions.length = vessels.length;
    vessels.forEach((v, i) => {
      const view = this.vessels.get(v.id);
      if (view) this.vesselPositions[i]!.copy(view.group.position);
      else worldToThree(v.position, this.vesselPositions[i]!);
    });
    const frame: SceneryFrame = {
      t,
      dt,
      wallT: this.wallT,
      camera: this.camera,
      heightPx: this.renderer.getDrawingBufferSize(this.bufferSize).y,
      bridgeView: this.mode === 'bridge',
      calm: this.calm,
      daylight: light?.daylight ?? 1,
      timeOfDay: light?.timeOfDay ?? 12,
      sunDir: light?.sunDir ?? (this.ocean.uniforms.uSunDir!.value as THREE.Vector3),
      windSpeed,
      windDirectionDeg: this.env?.windDirectionDeg ?? 0,
      hs: this.hs,
      wavePeriod: this.wavePeriod,
      vessels,
      vesselPositions: this.vesselPositions,
      underwater: this.underwater,
      cameraDepth: this.stats.cameraDepth,
      waterType: this.env?.waterType ?? 'oceanic-ib',
      waterDepth: this.env?.depth,
      deepestDraft: this.deepestDraft(),
      glowNight: this.glowNight,
      islands: this.islandsShown,
      coast: this.env?.coast.kind ?? 'none',
      tier: this.sceneryTier,
      cinematic: this.cinematic,
      hostiles: this.ambience.hostiles,
    };
    for (const layer of this.layers) layer.update(frame);
  }

  /** Draft [m] of the deepest hull afloat in the experiment (0 with none): the home reef keeps clear. */
  private deepestDraft(): number {
    let deepest = 0;
    for (const view of this.vessels.values()) {
      deepest = Math.max(deepest, realDraft(view.definition.draft));
    }
    return deepest;
  }

  /** Ship wakes along each hull's track (visual only; see scene/wakes.ts). */
  private updateWakes(t: number): void {
    const sources = this.wakeSources;
    sources.length = 0;
    const env = this.env;
    const current = env ? currentVelocity(env) : { x: 0, y: 0 };
    for (const state of this.frame?.vessels ?? []) {
      const view = this.vessels.get(state.id);
      if (!view || view.group.userData.capsized === true) continue;
      const def = view.definition;
      // Drawn pose (interpolated between physics frames), so the wake meets the hull exactly.
      const p = view.group.position;
      const fwd = this.tmpV.set(1, 0, 0).applyQuaternion(view.group.quaternion);
      const fx = fwd.x;
      const fy = -fwd.z;
      const norm = Math.hypot(fx, fy) || 1;
      // A submarine at periscope depth only disturbs the surface at its sail and periscope: a
      // short, narrow feather instead of a full hull wake.
      const sub = def.submarine !== null;
      const bowX = sub ? def.points.bridge.x + 1.5 : def.points.bow.x;
      const sternX = sub ? def.points.bridge.x - 1.5 : def.points.propeller.x;
      const speed = Math.hypot(state.velocity.x - current.x, state.velocity.y - current.y);
      // How high the sea has climbed the topsides: the hull's roll about its own axis.
      const up = this.tmpV
        .set(0, 1, 0)
        .applyQuaternion(this.quatInv.copy(view.group.quaternion).invert());
      const wet = view.wetting.state.step(
        t,
        this.hs,
        Math.atan2(up.z, up.y),
        p.y,
        speed,
        def.length,
        def.beam,
      );
      view.wetting.handle.wet.set(wet.side, wet.bow);
      sources.push({
        id: state.id,
        length: sub ? 6 : def.length,
        beam: sub ? 1.2 : def.beam,
        bow: { x: p.x + (fx / norm) * bowX, y: -p.z + (fy / norm) * bowX },
        stern: { x: p.x + (fx / norm) * sternX, y: -p.z + (fy / norm) * sternX },
        speed,
        // A submerged submarine has no collar or bow cushion.
        contact: sub ? 0 : 1,
      });
    }
    this.traffic.appendWakeSources(sources, Math.max(0, 8 - sources.length));
    this.wakes.update(t, sources, { x: current.x * t, y: current.y * t }, this.hs);
    this.ocean.uniforms.uWakeCount!.value = this.wakes.count;
  }

  private pointerSpan(): number {
    const pts = [...this.pointers.values()];
    const a = pts[0];
    const b = pts[1];
    if (!a || !b) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  nudgeCamera(action: 'left' | 'right' | 'up' | 'down' | 'in' | 'out' | 'reset'): void {
    this.userMoved = action !== 'reset';
    if (action === 'reset') {
      if (this.mode === 'plane') {
        this.resetRideLook();
        return;
      }
      this.yaw = 0.65;
      this.polar = 0.95;
      this.uwDepth = UNDERWATER_VIEW.depth;
      this.frameFleet();
      return;
    }
    if (action === 'left') this.turn(-0.08, 0);
    if (action === 'right') this.turn(0.08, 0);
    if (action === 'up') this.turn(0, -0.05);
    if (action === 'down') this.turn(0, 0.05);
    if (action === 'in') this.zoom(0.9);
    if (action === 'out') this.zoom(1.11);
  }

  /**
   * Drag or arrow keys. The orbit cameras swing round their target; from a plane the gaze
   * turns (dragging up looks further down, like the orbit camera rising).
   */
  private turn(yaw: number, polar: number): void {
    if (this.mode === 'plane') {
      this.planeYaw += yaw;
      if (this.rideView === 'cockpit') {
        this.planeYaw = THREE.MathUtils.clamp(
          this.planeYaw,
          -PLANE_LOOK.maxCockpitYaw,
          PLANE_LOOK.maxCockpitYaw,
        );
      }
      this.planeDip = THREE.MathUtils.clamp(
        this.planeDip - polar,
        PLANE_LOOK.minDip,
        PLANE_LOOK.maxDip,
      );
      return;
    }
    this.yaw += yaw;
    this.sectionSwing = null;
    // With the near water cut away the eye may sink to the water line and just under it.
    const lowest = this.sectionOn ? 1.58 : 1.42;
    this.polar = THREE.MathUtils.clamp(this.polar + polar, 0.12, lowest);
  }

  /** Glide toward the angles that face a new slice; without the cut, come back above water. */
  private swingToSection(): void {
    if (!this.sectionSettings.on) {
      this.sectionSwing = null;
      this.polar = Math.min(this.polar, 1.42);
      return;
    }
    const to = this.sectionSwing;
    if (!to) return;
    const k = 1 - Math.exp(-5 * this.wallDt);
    this.yaw += (to.yaw - this.yaw) * k;
    this.polar += (to.polar - this.polar) * k;
    if (Math.abs(to.yaw - this.yaw) + Math.abs(to.polar - this.polar) < 0.002)
      this.sectionSwing = null;
  }

  /** Wheel, pinch or +/−: orbit distance, or how far behind the aircraft the plane view sits. */
  private zoom(factor: number): void {
    if (this.mode === 'plane') {
      this.planeChase = THREE.MathUtils.clamp(
        this.planeChase * factor,
        PLANE_LOOK.minChase,
        PLANE_LOOK.maxChase,
      );
      return;
    }
    if (this.mode === 'underwater') {
      // Scrolling out sinks the eye deeper; in brings it up toward the surface.
      // Clamp to the reef-aware limit at the eye first, so the stored depth never runs past it.
      const limit = Math.min(maxCameraDepth(this.env?.depth ?? 4000), this.uwLimit);
      const depth = Math.min(this.uwDepth, limit) * factor;
      this.uwDepth = Math.min(Math.max(depth, UNDERWATER_VIEW.minDepth), limit);
      return;
    }
    this.radius = THREE.MathUtils.clamp(this.radius * factor, 6, 4000);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    for (const layer of this.layers) layer.setVessels?.([]);
    for (const view of this.vessels.values()) this.disposeVessel(view);
    for (const layer of this.layers) {
      this.scene.remove(layer.object);
      layer.dispose();
    }
    this.scene.remove(this.curtains.object);
    this.curtains.dispose();
    this.scene.remove(this.meteors.object);
    this.meteors.dispose();
    this.scene.remove(this.spout.object);
    this.spout.dispose();
    this.flowArrows.dispose();
    this.section.dispose();
    this.basin.dispose();
    // After the layers: their instanced meshes draw the library's geometry and materials.
    this.models?.dispose();
    this.sprites.dispose();
    this.models = null;
    this.lighting.dispose();
    this.setProbes([]);
    this.ocean.dispose();
    this.prepass.dispose();
    this.skyEnv.dispose();
    this.cloudMap.dispose();
    this.shadowFallback.dispose();
    this.oceanMesh.geometry.dispose();
    (this.oceanMesh.material as THREE.Material).dispose();
    this.sky.geometry.dispose();
    (this.sky.material as THREE.Material).dispose();
    this.rain.dispose();
    this.spray.dispose();
    this.mist?.dispose();
    this.smoke.dispose();
    this.wakes.dispose();
    this.post.dispose();
    this.hullShadow?.dispose();
    this.renderer.dispose();
  }

  /** Build a vessel view and separate chain view, with resources owned until `disposeVessel`. */
  private buildVessel(id: string, definition: VesselDefinition): VesselView {
    const group = new THREE.Group();
    group.userData.pickKind = 'vessel';
    group.userData.pickId = id;
    const materials: THREE.MeshStandardMaterial[] = [];
    const textures: THREE.Texture[] = [];
    const palette = definition.palette;
    const hullMat = this.material('hull', palette);
    hullMat.vertexColors = true;
    hullMat.roughness = definition.sails ? 0.75 : 0.42;
    hullMat.metalness = definition.sails ? 0 : 0.12;
    const kit = detailKit(definition.type);
    if (kit.plating) {
      hullMat.normalMap = detailTextures().plate;
      hullMat.normalScale.set(0.35, 0.35);
    }
    // Top of the hull (sheer) in the body frame, so overhanging decks can be closed down to it.
    let hullTop = -Infinity;
    const hullPos = definition.renderHull.positions;
    for (let i = 2; i < hullPos.length; i += 3) hullTop = Math.max(hullTop, hullPos[i]!);
    applyHullWeathering(
      hullMat,
      definition.designDraft - definition.kg,
      hullWeathering(definition.type),
      palette.deck ?? HULL_COLORS.deck,
      this.underwaterScenery.uniforms,
    );
    setHullFouling(hullMat, hullFoulingOn(this.quality));
    // Chains after the weathering patch. The sea climbs the topsides: a wet band above the moving waterline (vessel/hullWetting.ts).
    const wetHandle = applyHullWetting(
      hullMat,
      this.ocean.uniforms,
      definition.points.propeller.x,
      definition.points.bow.x,
    );
    wetHandle.setCoast(this.ocean.coastOn);
    materials.push(hullMat);
    group.add(
      this.meshFromHull(
        definition.renderHull.positions,
        definition.renderHull.indices,
        hullMat,
        id,
        definition.designDraft - definition.kg,
        definition.paint,
      ),
    );
    const duck = buildDuck(definition.length, definition.draft - definition.kg, id);
    materials.push(...duck.materials);
    group.add(duck.group);

    const shared = new Map<string, THREE.MeshStandardMaterial>();
    // The cargo ship's dressed set (High and up) replaces some boxes; the batches of their
    // materials go in `plain`, shown below High, and everything else is shared by both sets.
    const roles = cargoRoles(definition);
    const dressedKinds = new Set<VisualMaterial>(
      roles
        ? [roles.accommodation, roles.bridge, ...roles.glass, roles.funnel].map(
            (i) => definition.superstructure[i]!.material,
          )
        : [],
    );
    const plain = new THREE.Group();
    plain.name = 'plain-boxes';
    group.add(plain);
    for (const mesh of boxMeshes(
      definition,
      id,
      NO_SKIP,
      shared,
      materials,
      textures,
      hullTop,
      this.boxDeps,
    )) {
      (dressedKinds.has(mesh.userData.boxMaterial as VisualMaterial) ? plain : group).add(mesh);
    }

    let foreAft: ForeAftRigView | null = null;
    if (definition.foreAft) {
      foreAft = new ForeAftRigView(
        definition.foreAft,
        definition.foils,
        { wood: palette.wood ?? HULL_COLORS.wood, sail: palette.sail ?? HULL_COLORS.sail },
        id,
      );
      group.add(foreAft.group);
    }
    let rig: RigView | null = null;
    if (definition.sails) {
      rig = new RigView(
        definition.sails,
        { wood: palette.wood ?? HULL_COLORS.wood, sail: palette.sail ?? HULL_COLORS.sail },
        id,
      );
      group.add(rig.group);
    } else {
      const prop = definition.points.propeller;
      const propMat = this.material('accent', {});
      materials.push(propMat);
      const disc = new THREE.Mesh(
        new THREE.CylinderGeometry(
          Math.max(0.15, definition.propulsion.propellerDiameter / 2),
          Math.max(0.15, definition.propulsion.propellerDiameter / 2),
          0.12,
          14,
        ),
        propMat,
      );
      disc.rotation.z = Math.PI / 2;
      disc.position.set(prop.x, prop.z, -prop.y);
      disc.userData.pickKind = 'vessel';
      disc.userData.pickId = id;
      group.add(disc);
    }

    // Smoke leaves from the top of the tallest deckhouse (the funnel on most ships).
    let smokeFrom: Vec3 = { x: definition.points.bridge.x, y: 0, z: hullTop + 1 };
    let topZ = -Infinity;
    for (const box of definition.superstructure) {
      if (box.material !== 'superstructure' && box.material !== 'accent') continue;
      const z = box.center.z + box.size.z / 2;
      if (z > topZ && box.size.x > 1 && box.size.y > 1) {
        topZ = z;
        smokeFrom = { x: box.center.x, y: box.center.y, z };
      }
    }
    const detail = new VesselDetail(definition, id, {
      rail: kit.rails === 'wood' ? (palette.wood ?? HULL_COLORS.wood) : 0xd6dbe0,
    });
    materials.push(...detail.materials);
    group.add(detail.group);
    const view: VesselView = {
      id,
      definition,
      group,
      detail,
      materials,
      textures,
      rig,
      foreAft,
      chain: new ChainView(definition.length),
      baseColors: materials.map((m) => m.color.clone()),
      shownHealth: 1,
      smokeFrom,
      bounds: vesselBounds(definition),
      wetting: { state: new HullWetState(), handle: wetHandle },
      plain,
      dressed: null,
      makeDressed: null,
    };
    if (roles) {
      view.makeDressed = () => this.buildDressed(view, roles, shared, hullTop, dressedKinds);
    }
    for (const mat of materials) setShipDetail(mat, shipDetailOn(this.quality), this.cinematic);
    this.applyDuck(view);
    // The underwater hull shadow draws the vessel alone, from its own render layer.
    group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.layers.enable(HULL_SHADOW_LAYER);
    });
    if (this.uwShadowOn) setUnderwaterShadow(hullMat, true);
    return view;
  }

  private meshFromHull(
    src: Float32Array,
    indices: Uint32Array,
    material: THREE.Material,
    id: string,
    waterlineZ: number,
    paint: VesselDefinition['paint'],
  ): THREE.Mesh {
    const bottom = new THREE.Color(paint.bottom);
    const boot = new THREE.Color(paint.boot);
    const top = new THREE.Color(paint.topside);
    const positions = new Float32Array(src.length);
    const colors = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 3) {
      positions[i] = src[i]!;
      positions[i + 1] = src[i + 2]!;
      positions[i + 2] = -src[i + 1]!;
      const z = src[i + 2]!;
      const paint = z < waterlineZ - 0.15 ? bottom : z < waterlineZ + 0.35 ? boot : top;
      colors[i] = paint.r;
      colors[i + 1] = paint.g;
      colors[i + 2] = paint.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    // Local deck-edge height, where rust streaks start (vessel/weathering.ts).
    geo.setAttribute('aSheer', new THREE.BufferAttribute(sheerHeights(positions), 1));
    // Plating coordinates: metres along the hull and up its side, in plate tiles.
    const uvs = new Float32Array((src.length / 3) * 2);
    for (let i = 0, j = 0; i < src.length; i += 3, j += 2) {
      uvs[j] = src[i]! / PLATE_TILE[0];
      uvs[j + 1] = src[i + 2]! / PLATE_TILE[1];
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(indices), 1));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.userData.pickKind = 'vessel';
    mesh.userData.pickId = id;
    return mesh;
  }

  /** What `boxMeshes` needs from the renderer. */
  private readonly boxDeps: BoxMeshDeps = {
    material: (kind, palette) => this.material(kind, palette),
    texture: (kind) => (kind === 'flag' ? jollyRogerTexture() : flightDeckTexture()),
    colors: HULL_COLORS,
  };

  /**
   * The cargo ship's dressed set: the dressing itself and the batches of the materials it
   * touches, without the boxes it replaces. Its materials join the vessel's (damage tint,
   * highlight, disposal) and its meshes the vessel-only render layer.
   */
  private buildDressed(
    view: VesselView,
    roles: CargoRoles,
    shared: Map<string, THREE.MeshStandardMaterial>,
    hullTop: number,
    kinds: ReadonlySet<VisualMaterial>,
  ): { group: THREE.Group; dress: CargoDress } {
    const def = view.definition;
    const mat = (kind: VisualMaterial) => shared.get(kind) ?? this.material(kind, def.palette);
    const dress = new CargoDress(def, view.id, roles, {
      superstructure: mat('superstructure'),
      accent: mat('accent'),
      glass: mat('glass'),
    });
    const skip = new Set(dress.replaced);
    def.superstructure.forEach((b, i) => {
      if (!kinds.has(b.material)) skip.add(i);
    });
    const group = new THREE.Group();
    group.name = 'dressed-boxes';
    for (const mesh of boxMeshes(
      def,
      view.id,
      skip,
      shared,
      view.materials,
      view.textures,
      hullTop,
      this.boxDeps,
    )) {
      group.add(mesh);
    }
    group.add(dress.group);
    for (const m of dress.materials) {
      view.materials.push(m);
      view.baseColors.push(m.color.clone());
    }
    group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.layers.enable(HULL_SHADOW_LAYER);
    });
    view.group.add(group);
    // Paint the new materials for the ship's current damage on the next frame.
    view.shownHealth = Number.NaN;
    return { group, dress };
  }

  private material(
    kind: VisualMaterial,
    palette: Partial<Record<VisualMaterial, number>>,
  ): THREE.MeshStandardMaterial {
    if (kind === 'hull') {
      return new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        roughness: 0.32,
        metalness: 0.06,
        clearcoat: 0.55,
        clearcoatRoughness: 0.22,
      });
    }
    return new THREE.MeshStandardMaterial({
      color: palette[kind] ?? HULL_COLORS[kind],
      roughness:
        kind === 'superstructure' ? 0.45 : kind === 'gold' ? 0.35 : kind === 'wood' ? 0.8 : 0.62,
      metalness: kind === 'accent' ? 0.35 : kind === 'gold' ? 0.75 : 0.04,
    });
  }

  /** Remove hull and chain groups from the scene and release their geometry, materials, and textures. */
  private disposeVessel(view: VesselView): void {
    this.scene.remove(view.group, view.chain.group);
    view.chain.dispose();
    view.group.traverse((child) => {
      if (child instanceof THREE.Mesh) child.geometry.dispose();
    });
    for (const mat of view.materials) mat.dispose();
    for (const tex of view.textures) tex.dispose();
    view.rig?.dispose();
    view.foreAft?.dispose();
  }

  private applySelection(): void {
    // A light amber hint, dimmer at night (emissive ignores lighting, so a strong tint glowed
    // in the dark), and none on the ship the Follow or Bridge camera is riding: there the
    // selection only says which ship to follow and washed it flat amber.
    const riding = this.mode === 'follow' || this.mode === 'bridge' ? this.focusVessel()?.id : null;
    const tint = 0.05 + 0.13 * Math.min(1, Math.max(0, this.daylight));
    for (const view of this.vessels.values()) {
      const selected = view.id === this.selection && view.id !== riding;
      const capsized = view.group.userData.capsized === true;
      const glassHidden = this.mode === 'bridge' && view.id === riding;
      for (const mat of view.materials) {
        mat.emissive.set(selected ? 0xfbbf24 : capsized ? 0x7f1d1d : 0x000000);
        mat.emissiveIntensity = selected ? tint : capsized ? 0.3 : 0;
        // From the bridge the wheelhouse windows are around the eye: drawing their tinted
        // slab over half the view hid the sea ahead.
        if (mat.userData.glass) mat.visible = !glassHidden;
      }
    }
    for (const [id, probe] of this.probes) {
      const selected = id === this.selection;
      probe.scale.setScalar(selected ? 1.45 : 1);
    }
  }

  private focusVessel(): VesselView | undefined {
    const id =
      this.cameraTarget ??
      (this.selection && this.vessels.has(this.selection) ? this.selection : undefined) ??
      this.vessels.keys().next().value;
    return id ? this.vessels.get(id) : undefined;
  }

  private updateCamera(): void {
    if (this.updateRide()) return;
    const focus = this.focusVessel();
    if (this.mode === 'underwater') {
      this.placeUnderwaterCamera(focus);
      return;
    }
    const target = this.tmp;
    if (this.explore && (this.mode === 'orbit' || this.mode === 'top')) {
      this.exploreGlide = Math.min(1, this.exploreGlide + 0.035);
      const k = this.exploreGlide * this.exploreGlide * (3 - 2 * this.exploreGlide);
      target.lerpVectors(this.exploreFrom, this.explore, k);
      this.placeOrbit(target, this.yaw, this.mode === 'top' ? 0.12 : this.polar, this.radius);
      return;
    }
    if (focus && this.frame) {
      const state = this.frame.vessels.find((v) => v.id === focus.id);
      if (state && (this.mode === 'follow' || this.mode === 'bridge' || this.mode === 'top')) {
        target.set(state.position.x, state.position.z, -state.position.y);
        if (this.mode === 'bridge') {
          this.placeBridgeCamera(state.position, state.attitude, focus.definition);
          return;
        }
        const bow = rotate(state.attitude, { x: 1, y: 0, z: 0 });
        const bowThree = worldToThree(bow, this.look);
        const behind = Math.atan2(bowThree.x, bowThree.z) + Math.PI;
        const azimuth = this.mode === 'follow' ? behind + this.yaw : this.yaw;
        const polar = this.mode === 'top' ? 0.12 : this.polar;
        this.placeOrbit(
          target,
          azimuth,
          polar,
          this.mode === 'top'
            ? Math.max(this.radius, this.topViewDistance(focus.definition.length))
            : this.mode === 'follow' && !this.userMoved
              ? // Frame the ship being followed, not the biggest one in the scene.
                Math.min(this.radius, THREE.MathUtils.clamp(focus.definition.length * 2.4, 28, 700))
              : this.radius,
        );
        return;
      }
      if (state) target.set(state.position.x, state.position.z, -state.position.y);
      else target.set(0, 0, 0);
    } else {
      target.set(0, 0, 0);
    }
    const polar = this.mode === 'top' ? 0.12 : this.polar;
    this.placeOrbit(target, this.yaw, polar, this.radius);
  }

  /**
   * Keep (or let go of) the lost flight the Plane camera rides, circling over the fleet, and
   * put the camera aboard. False when the camera is not riding (or the flight is not there yet).
   */
  private updateRide(): boolean {
    const riding = this.mode === 'plane';
    const c = this.rideCentre;
    c.x = 0;
    c.z = 0;
    let n = 0;
    for (const view of this.vessels.values()) {
      if (!view.group.visible) continue;
      c.x += view.group.position.x;
      c.z += view.group.position.z;
      n++;
    }
    if (n > 0) {
      c.x /= n;
      c.z /= n;
    }
    // A point picked on the chart: the flight takes its circuit over there instead.
    if (this.explore) {
      c.x = this.explore.x;
      c.z = this.explore.z;
    }
    this.planes.updateRide(this.wallT, this.wallDt, riding, c, this.calm);
    if (!riding) return false;
    const p = this.planes.ridePose(this.wallT, this.ridePose);
    if (!p) return false;
    const ride = this.planes.rideFlight;
    if (!ride) return false;
    const f = this.rideFlight;
    f.kind = ride.kind;
    f.speed = ride.speed;
    f.turnRate = ride.turnRate;
    f.centre.x = c.x;
    f.centre.z = c.z;
    const o = this.rideOut;
    rideCameraPose(
      this.rideView,
      p,
      f,
      { yaw: this.planeYaw, dip: this.planeDip, chase: this.planeChase },
      this.rideCam,
      o,
    );
    if (this.rideView === 'chase') {
      // The first frame aboard sits straight in the seat; after that the seat eases.
      this.chaseOffset ??= new THREE.Vector3(o.pos.x - p.x, o.pos.y - p.y, o.pos.z - p.z);
      easeChaseSeat(o, p, this.chaseOffset, PLANE_LOOK.chaseHalfLife, this.wallDt);
    }
    this.camera.up.copy(o.up);
    this.camera.position.copy(o.pos);
    this.camera.lookAt(o.target);
    return true;
  }

  /**
   * Push the near plane out as far as the view allows. Depth precision scales with the near
   * distance, so a fixed 0.2 m near plane made decks and superstructure z-fight on ships a few
   * hundred metres away (the main cause of the "glitchy" vessel textures without reversed depth).
   */
  private fitNearPlane(): void {
    let near = 0.2;
    if (this.mode === 'plane') {
      near =
        this.rideView === 'cockpit'
          ? 0.15
          : this.rideView === 'wing'
            ? 0.3
            : this.rideView === 'flyby'
              ? 1
              : THREE.MathUtils.clamp(this.planeChase * 0.05, 0.5, 6);
    } else if (this.mode !== 'bridge') {
      const hs = (this.ocean.uniforms.uHs?.value as number | undefined) ?? 0;
      // Never clip the nearest crest: stay well inside the camera's height above the waves.
      const clearance = Math.max(0.4, this.camera.position.y - Math.max(1, hs));
      near = THREE.MathUtils.clamp(Math.min(this.radius * 0.015, clearance * 0.5), 0.2, 6);
    }
    if (Math.abs(near - this.camera.near) > 0.02 * near) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Eye at the commanded depth, floating off the vessel (or the origin) and looking back at it.
   * Dragging up and down tilts the gaze from slightly down to straight up into Snell's window.
   */
  private placeUnderwaterCamera(focus: VesselView | undefined): void {
    const state = focus && this.frame?.vessels.find((v) => v.id === focus.id);
    const tx = state ? state.position.x : 0;
    const tz = state ? -state.position.y : 0;
    // Close enough to see the hull through the haze: a few boat-lengths of visibility at most.
    const reach = focus ? THREE.MathUtils.clamp(focus.definition.beam * 0.5 + 14, 12, 60) : 30;
    const pitch = THREE.MathUtils.clamp(
      UNDERWATER_VIEW.pitch + (0.95 - this.polar) * 1.5,
      -0.6,
      1.5,
    );
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    // Over an island reef the floor is shallower than the open-sea clamp: keep the eye above it.
    const ex = tx + reach * sy;
    const ez = tz + reach * cy;
    const reefs = this.ambience.underwater
      ? reefsNear(ex, -ez, {
          islands: this.islandsShown,
          draft: this.deepestDraft(),
          coast: this.env?.coast.kind ?? 'none',
        })
      : [];
    this.uwLimit = maxCameraDepthAt(ex, -ez, this.env?.depth ?? 4000, reefs);
    const y = -Math.min(this.uwDepth, this.uwLimit);
    this.orbitCentre.set(tx, 0, tz);
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(tx + reach * sy, y, tz + reach * cy);
    this.camera.lookAt(
      tx + reach * sy - sy * Math.cos(pitch) * 10,
      y + Math.sin(pitch) * 10,
      tz + reach * cy - cy * Math.cos(pitch) * 10,
    );
  }

  /**
   * Hold the Underwater camera beneath the wave under it, then decide (for every camera) whether
   * the eye is in the sea. The worker's surface height is a frame old, so it is carried forward
   * by its vertical speed.
   */
  private constrainToSurface(t: number): void {
    const s = this.surface;
    const ahead = THREE.MathUtils.clamp(t - s.t, -0.5, 0.5);
    this.surfaceNow = s.eta + s.etaT * ahead;
    const cam = this.camera.position;
    if (this.mode === 'underwater') {
      cam.y = clampBelowSurface(cam.y, this.surfaceNow, UNDERWATER_VIEW.margin);
    }
    // In front of a cross-section there is no water for the eye to be in.
    this.underwater =
      !this.sectionOn && nextUnderwaterState(cam.y, this.surfaceNow, this.underwater);
    this.stats.underwater = this.underwater;
    this.stats.cameraDepth = this.underwater ? Math.max(0, this.surfaceNow - cam.y) : 0;
  }

  /**
   * Turn on the underwater look for this frame (after updateWeather, which resets fog, clear
   * colour and lights every frame): water in-scatter, the absorption pass, no rain or sky fog.
   */
  private applyUnderwater(): void {
    const u = this.ocean.uniforms;
    u.uUnderwater!.value = this.underwater ? 1 : 0;
    if (!this.underwater || !this.env) {
      this.post.setUnderwater(null);
      this.setUnderwaterShadow(null);
      return;
    }
    const optics = waterOptics(this.env.waterType);
    const ins = underwaterInscatter(
      optics.scatter,
      optics.attenuation,
      this.stats.cameraDepth,
      this.lightLevel,
      this.lightState?.night ?? 0,
    );
    this.fog.color.setRGB(ins[0], ins[1], ins[2]);
    this.renderer.setClearColor(this.fog.color, 1);
    (u.uUwScatter!.value as THREE.Vector3).fromArray(ins);
    u.uFogDensity!.value = 0;
    this.rain.object.visible = false;
    this.sun.intensity *= UNDERWATER_VIEW.sunScale;
    // Light below the surface is diffuse from every side: undersides catch it as well as decks.
    this.hemi.groundColor.copy(this.hemi.color);
    this.hemi.intensity *= UNDERWATER_VIEW.fill;
    if (this.post.available) {
      this.fog.density = 0;
      // Depth grade for every tier; volumetric god rays on the full tier only.
      const sun = this.lightState?.sunDir ?? (u.uSunDir!.value as THREE.Vector3);
      const rays =
        this.quality === 'high' || this.quality === 'ultra'
          ? underwaterRays(
              [sun.x, sun.y, sun.z],
              this.lightLevel,
              this.stats.cameraDepth,
              optics.attenuation[1],
            )
          : null;
      // The hull's shadow along the refracted sun carves the rays and darkens the caustics.
      const extras = underwaterExtras(this.quality, this.cinematic, true);
      const size = extras.shadow;
      let shadow: { texture: THREE.Texture; matrix: THREE.Matrix4 } | null = null;
      if (size > 0 && rays && rays.strength > 0) {
        this.hullShadow ??= new HullShadow(size);
        this.hullShadow.setSize(size);
        this.sunTravel.fromArray(rays.dir);
        this.hullShadow.render(this.renderer, this.scene, this.camera.position, this.sunTravel);
        shadow = { texture: this.hullShadow.texture, matrix: this.hullShadow.matrix };
      }
      this.setUnderwaterShadow(shadow);
      this.post.setUnderwater({
        kd: optics.attenuation,
        inscatter: ins,
        depth: this.stats.cameraDepth,
        rays,
        raySteps: godRaySteps(this.quality, this.cinematic),
        shadow,
        ao: extras.ao,
        dof: extras.dof,
        // The heightened reef grade on High and Ultra (Low and Medium keep the base grade).
        vivid: vividGradeFor(
          this.quality,
          optics.attenuation,
          this.stats.cameraDepth,
          this.sunlit,
          this.glowNight,
        ),
      });
    } else {
      // No half-float target for the absorption pass: a scalar fog in the water's colour.
      this.fog.density = fallbackFogDensity(optics.attenuation);
      this.post.setUnderwater(null);
      this.setUnderwaterShadow(null);
    }
  }

  /** Point the scenery and hull caustics at this frame's hull shadow, or switch the test off. */
  private setUnderwaterShadow(
    shadow: { texture: THREE.Texture; matrix: THREE.Matrix4 } | null,
  ): void {
    this.underwaterScenery.setShadow(shadow);
    this.marineLife.setShadow(shadow !== null);
    const on = shadow !== null;
    if (on === this.uwShadowOn) return;
    this.uwShadowOn = on;
    for (const view of this.vessels.values()) {
      for (const mat of view.materials) {
        if (mat.userData.hullFouling === true) setUnderwaterShadow(mat, on);
      }
    }
  }

  /** Distance at which the whole hull fits on screen from above, in any heading, with 10 % margin. */
  private topViewDistance(length: number): number {
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const tan = Math.min(tanV, tanV * this.camera.aspect);
    return (0.55 * length) / tan;
  }

  private placeBridgeCamera(position: Vec3, attitude: Quat, definition: VesselDefinition): void {
    const bow = rotate(attitude, { x: 1, y: 0, z: 0 });
    const up = rotate(attitude, { x: 0, y: 0, z: 1 });
    const bridge = rotate(attitude, definition.points.bridge);
    const eye = {
      x: position.x + bridge.x + up.x * 0.8,
      y: position.y + bridge.y + up.y * 0.8,
      z: position.z + bridge.z + up.z * 0.8,
    };
    const side = rotate(attitude, { x: 0, y: 1, z: 0 });
    const yaw = this.yaw;
    // Up/down tilts the gaze from about 25° down to 65° up (to the stars at night).
    const pitch = THREE.MathUtils.clamp((0.95 - this.polar) * 1.4, -0.45, 1.15);
    const ahead = Math.cos(pitch) * 40;
    const rise = Math.sin(pitch) * 40;
    const lookAt = {
      x: eye.x + (bow.x * Math.cos(yaw) + side.x * Math.sin(yaw)) * ahead + up.x * rise,
      y: eye.y + (bow.y * Math.cos(yaw) + side.y * Math.sin(yaw)) * ahead + up.y * rise,
      z: eye.z + (bow.z * Math.cos(yaw) + side.z * Math.sin(yaw)) * ahead + up.z * rise,
    };
    this.orbitCentre.set(eye.x, 0, -eye.y);
    this.camera.up.set(up.x, up.z, -up.y);
    this.camera.position.set(eye.x, eye.z, -eye.y);
    this.camera.lookAt(lookAt.x, lookAt.z, -lookAt.y);
  }

  private placeOrbit(target: THREE.Vector3, azimuth: number, polar: number, radius: number): void {
    this.orbitCentre.copy(target);
    // Back the camera out along its ray until it is outside every hull, so zooming in on a
    // big ship never parks the lens inside it (a solid black frame).
    let r = radius;
    for (let i = 0; i < 40; i++) {
      this.setOrbit(target, azimuth, polar, r);
      if (!this.insideVessel(this.camera.position)) break;
      r *= 1.12;
    }
  }

  private insideVessel(p: THREE.Vector3): boolean {
    for (const view of this.vessels.values()) {
      if (!view.group.visible) continue;
      view.group.updateMatrixWorld();
      const local = this.tmpV.copy(p);
      view.group.worldToLocal(local);
      const b = view.bounds;
      const m = 1.5;
      if (
        local.x > b.min.x - m &&
        local.x < b.max.x + m &&
        local.y > b.min.y - m &&
        local.y < b.max.y + m &&
        local.z > b.min.z - m &&
        local.z < b.max.z + m
      )
        return true;
    }
    return false;
  }

  private setOrbit(target: THREE.Vector3, azimuth: number, polar: number, radius: number): void {
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(
      target.x + radius * Math.sin(polar) * Math.sin(azimuth),
      target.y + radius * Math.cos(polar),
      target.z + radius * Math.sin(polar) * Math.cos(azimuth),
    );
    this.camera.lookAt(target);
  }
}
