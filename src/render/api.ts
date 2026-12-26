/**
 * Public contract of the renderer (consumed by the UI). The implementation lives in
 * `LabRenderer.ts`; nothing outside `src/render` may import Three.js directly.
 */
import type { GpuOceanData } from '../ocean/gpuData';
import type { BasinInfo } from '../ocean/basin/basin';
import type { BoundSnapshot } from '../ocean/oceanField';
import type { CoastWindow } from '../ocean/coast/coastField';
import type { Environment, OceanQuality, ProbeConfig, Weather } from '../schema/experiment';
import type { CameraProbe, CameraSurface, SimFrame } from '../sim/types';
import type { VesselDefinition } from '../vessel/api';
import type { AmbienceSettings } from './scenery/types';
import type { GpuPass } from './gpuTimer';
import type { RideView } from './rideViews';
import type { AircraftKind } from './scenery/planes';
import type { SectionSettings } from './section/settings';

export type { AmbienceSettings } from './scenery/types';
export { DAY_LENGTH_RANGE, DEFAULT_AMBIENCE } from './scenery/types';
export type { SectionAlign, SectionField, SectionSettings } from './section/settings';
export { DEFAULT_SECTION } from './section/settings';

/** Display preferences for the HDR post chain (not experiment data). */
export interface PostSettings {
  /** Bloom on genuinely bright values: sun glint, sun disc, lightning. */
  bloom: boolean;
  /** Animated film grain. */
  grain: boolean;
  /** Darkened corners. */
  vignette: boolean;
  /** Temporal antialiasing: steadies sub-pixel glints and foam on distant water. */
  taa: boolean;
  /** Rain and spray drops on the lens in storms (never on the lite tier). */
  lens: boolean;
  /** Cinematic underwater rendering (resolved: only at Ultra). */
  cinematic: boolean;
  /** Sun shafts through broken cloud and past rigging (never on the lite tier). */
  shafts: boolean;
}

export const DEFAULT_POST: PostSettings = {
  bloom: false,
  grain: false,
  vignette: false,
  taa: false,
  lens: false,
  cinematic: false,
  shafts: false,
};

export type OverlayMode =
  'none' | 'height' | 'steepness' | 'foam' | 'jacobian' | 'velocity' | 'pressure' | 'energy';
/** `plane` rides one of the lost flights, circling high over the fleet. */
/** `underwater` hangs the eye a few metres below the surface (any camera dipping below the sea also draws underwater). */
export type CameraMode = 'orbit' | 'follow' | 'bridge' | 'top' | 'plane' | 'underwater';

export interface PickResult {
  kind: 'vessel' | 'probe' | 'water';
  id?: string;
  /** World-space hit point (z-up). */
  point: { x: number; y: number; z: number };
}

/** Where the camera is, for the minimap. World axes: x east, y north [m]. */
export interface NavigationView {
  x: number;
  y: number;
  /** Compass bearing the camera looks toward [deg, 0 north, clockwise]. */
  headingDeg: number;
  /** Horizontal field of view [deg]. */
  fovDeg: number;
  /** Point the orbit camera has been sent to from the map, or null when it follows the fleet. */
  explore: { x: number; y: number } | null;
}

/** How the viewer has turned the camera, whatever it looks at: two views can share it. */
export interface ViewState {
  yaw: number;
  polar: number;
  radius: number;
  /** Turned or zoomed by hand, so the view no longer frames the fleet by itself. */
  userMoved: boolean;
  explore: { x: number; y: number } | null;
}

/** An island as the minimap draws it. */
export interface MapIsland {
  key: string;
  x: number;
  y: number;
  /** Nominal shoreline radius [m]. */
  radius: number;
  /** Outer edge of the surrounding lagoon and reef [m]. */
  reefRadius: number;
  lighthouse: boolean;
}

export interface RendererStats {
  fps: number;
  /** CPU time spent in render() [ms]. */
  frameMs: number;
  /** GPU time of a frame [ms], smoothed; null where the browser cannot measure it. */
  gpuMs: number | null;
  /** GPU time of each frame stage [ms], smoothed; null where the browser cannot measure it. */
  gpuPasses: Partial<Record<GpuPass, number>> | null;
  drawCalls: number;
  triangles: number;
  /** True while the camera is under the sea surface (any camera mode). */
  underwater: boolean;
  /** Depth of the camera below the local wave surface [m]; 0 above water. */
  cameraDepth: number;
  /** True while temporal antialiasing blends frames (on, and not underwater or riding a plane). */
  taa: boolean;
  /** True while raindrops or spray are drawn on the lens. */
  lens: boolean;
  /** True while sun shafts are drawn. */
  shafts: boolean;
  /** GPU objects alive (three's `renderer.info.memory`): a leak shows as steady growth. */
  geometries: number;
  textures: number;
  /** Frames rendered so far: counts and timings above refresh only when this advances. */
  frames: number;
  /** What the sea is drawn with right now (hero water), for the quality-switch tests. */
  water: WaterStats;
  /** Close-up ship detail as of the last frame, for the quality-switch tests. */
  ship: ShipStats;
  /**
   * The cross-section as drawn: size [m], and the elevation [m] and speed [m/s] at the ends of its
   * colour scale. Null while it is off.
   */
  section: { length: number; depth: number; height: number; velocity: number } | null;
  /** Chance events in the sky as of the last frame (render/sky). */
  events: EventStats;
  /**
   * Seabed life drawn: the creatures (starfish, urchins, cucumbers, anemones, crabs) and, on High
   * and Ultra, the reef pieces counted again in `reefLife`; 0 when surfaced.
   */
  seabedLife: number;
  /** Of `seabedLife`, the reef's fans, sponges, corals and rock (High and Ultra). */
  reefLife: number;
  /** Draw calls the underwater scenery makes (at most `UNDERWATER_SPRITE_BUDGET` for its tier). */
  underwaterDraws: number;
  /** Shader programs compiled and alive (three's `renderer.info.programs`). */
  programs: number;
}

/** The sky's chance events as of the last frame. */
export interface EventStats {
  /** Strength of the rainbow on the rain curtains; 0 with no bow. */
  rainbow: number;
  /** A shooting star is crossing the sky. */
  meteor: boolean;
  /** A waterspout is standing under a squall. */
  spout: boolean;
  /** Glow-night strength 0–1: the reef glows and the plankton bloom (High and Ultra show it). */
  glowNight: number;
}

/** Close-up ship detail (render/vessel/shipDetail.ts). */
export interface ShipStats {
  /** Bevels, wear and contact darkening on ship boxes (High and Ultra). */
  detail: boolean;
  /** Above-water ambient occlusion on the ships. */
  ao: 'off' | 'half' | 'full';
  /** Vessels drawn with their dressed meshes (the cargo ship on High and up). */
  dressed: number;
  /** Width of ground the sun's shadow map covers [m]. */
  shadowSpan: number;
}

/** The sea's hero water state as of the last frame. */
export interface WaterStats {
  /** Hero defines on the ocean material, sorted. */
  defines: string[];
  /** Hero defines compiled into the program the sea was last drawn with; null before a draw. */
  program: string[] | null;
  /** Whether that program reads the coast window (the `COAST` define); false before a draw. */
  coast: boolean;
  /** Edge of the surface detail (ripple and foam) texture [texels]. */
  detailSize: number;
  /** Spray and mist pool capacities [particles]; mist is 0 without a mist pool. */
  spray: number;
  mist: number;
}

/** Plane view readout: which flight, and how it is flying. */
export interface RideTelemetry {
  label: string;
  kind: AircraftKind;
  /** Above sea level [m]. */
  altitudeM: number;
  /** Airspeed [m/s] (still air: the ground speed it flies). */
  speedMs: number;
  /** Compass heading [deg, 0 north, clockwise]. */
  headingDeg: number;
  /** Bank [deg], positive right wing down. */
  bankDeg: number;
}

export interface LabRendererApi {
  /** Upload a new spectral sea (called after every experiment load). */
  setOcean(data: GpuOceanData): void;
  /** The coast window round the camera (sim worker), or null for the open sea. */
  setCoast(window: CoastWindow | null): void;
  /** Second-order bound waves round the current time, as the physics steps on (SimFrame.bound). */
  setBoundWaves(bound: readonly BoundSnapshot[]): void;
  /** A walled basin with water of its own (its water comes with the frames), or null. */
  setBasin(basin: BasinInfo | null): void;
  setEnvironment(env: Environment): void;
  /** Viewer preferences: day:night cycle, islands, sea life, sailors. */
  setAmbience(settings: AmbienceSettings): void;
  /** HDR post chain: bloom, film grain, vignette. All off draws straight to the canvas. */
  setPost(settings: PostSettings): void;
  /** Clock time [h, 0–24] for the day:night cycle (ignored while the cycle is off). */
  setTimeOfDay(hours: number | null): void;
  /**
   * Optional 0–1 storm intensity from a weather system. Rougher values send the wildlife
   * away and darken the mood; null derives the mood from wind and sea state alone.
   */
  setStorminess(storminess: number | null): void;
  /** Weather to draw (clouds, rain, fog, lightning, gusts, squalls). */
  setWeather(weather: Weather): void;
  /** Graphics level: mesh density, detail layers and particle budgets. */
  setQuality(quality: OceanQuality): void;
  setVessels(vessels: readonly { id: string; definition: VesselDefinition }[]): void;
  setProbes(probes: readonly ProbeConfig[]): void;
  /** Latest simulation state; the ocean is rendered at frame.t so it matches the physics. */
  setFrame(frame: SimFrame): void;
  /**
   * Time to draw this animation frame. It glides between physics frames so the sea and the
   * ships do not jump when a worker result arrives.
   */
  setVisualTime(t: number): void;
  setOverlay(mode: OverlayMode): void;
  /** Arrows on the orbital-velocity overlay (default on). */
  setOverlayArrows(on: boolean): void;
  /** Depth under the mean surface [m] the pressure overlay is evaluated at (default 0). */
  setOverlayDepth(depth: number): void;
  /** The cross-section view: a vertical cut through the sea, in the Orbit and Follow views. */
  setSection(settings: SectionSettings): void;
  setCamera(mode: CameraMode, targetId?: string | null): void;
  setSelection(id: string | null): void;
  /**
   * Where the sea surface should be sampled for the camera, as a world point (x east, y north)
   * [m], with the point to find spray crests round in a strong wind; null when neither matters.
   */
  cameraProbePoint(): CameraProbe | null;
  /** Sea surface under the camera from the worker, at simulation time `t`. */
  setCameraSurface(surface: CameraSurface | null, t: number): void;
  /** The flight the Plane camera is riding, or null (not riding, or not yet aboard). */
  planeTelemetry(): RideTelemetry | null;
  /** Plane view: ride in the chase seat, the cockpit, out on the wing, or watch a fly-by. */
  setRideView(view: RideView): void;
  /** Plane view: swap the ride for the next kind of aircraft, at the same point on the circuit. */
  nextRide(): void;
  /** Render one frame (call from requestAnimationFrame). */
  render(): void;
  resize(width: number, height: number, pixelRatio: number): void;
  /** Pick at canvas-relative CSS pixel coordinates. */
  pick(x: number, y: number): PickResult | null;
  /** Keyboard camera control (accessible alternative to pointer orbiting). */
  nudgeCamera(action: 'left' | 'right' | 'up' | 'down' | 'in' | 'out' | 'reset'): void;
  /** Camera position and heading for the minimap. */
  getNavigation(): NavigationView;
  /** Islands within `radius` [m] of world point (x, y), nearest first; [] while islands are off. */
  mapIslands(x: number, y: number, radius: number): MapIsland[];
  /**
   * Glide the orbit (and top) camera to look at a world point, for exploring from the map.
   * null goes back to the fleet. Follow and bridge views clear it.
   */
  setExplorePoint(point: { x: number; y: number } | null): void;
  /** The orbit the viewer has set, to give to another view of the same scene. */
  viewState(): ViewState;
  setViewState(view: ViewState): void;
  /** Easter egg: draw every hull as a rubber duck. The physics is unchanged. */
  setDuckMode(on: boolean): void;
  readonly stats: RendererStats;
  /** Highest quality tier this GPU's texture limits allow (`setQuality` clamps to it). */
  readonly maxQuality: OceanQuality;
  dispose(): void;
}
