/** Types shared by the simulation worker, its client and the UI. */
import type { CoastWindow } from '../ocean/coast/coastField';
import type { CrestSpot } from './crestSpots';
import type { GpuOceanData } from '../ocean/gpuData';
import type { BasinFrame, BasinInfo } from '../ocean/basin/basin';
import type { BoundSnapshot } from '../ocean/oceanField';
import type { SampleBlock } from './recorder';
import type { SectionRequest, SectionSlice } from './section';
import type { Atmosphere } from './schedule';
import type { Environment, Experiment, OceanQuality, Weather } from '../schema/experiment';
import type { VesselCommand, VesselDefinition, VesselTelemetry } from '../vessel/api';

export interface ProbeReading {
  id: string;
  eta: number;
}

export interface SimFrame {
  /** Simulation time of this state [s]. */
  t: number;
  vessels: VesselTelemetry[];
  probes: ProbeReading[];
  /** Physics wall-clock cost of the last advance [ms]. */
  stepMs: number;
  /** True when the simulation cannot keep up with the requested time scale. */
  lagging: boolean;
  /** Fixed-rate recordings since the previous frame (channel names: `<id>:<quantity>`). */
  samples: SampleBlock | null;
  /** Weather at the origin at time t. */
  weather: WeatherReading;
  /** Vessel-to-vessel collisions since the previous frame (none are dropped between frames). */
  collisions: CollisionEvent[];
  /**
   * Sea surface at the camera probe point of the advance that produced this frame (absent when
   * no probe was sent). The underwater camera uses it to stay below the waves.
   */
  cameraSurface?: CameraSurface;
  /**
   * Crests round the probe's crest focus (absent unless the probe asked): where the renderer
   * throws breaking-crest spray and spindrift from.
   */
  crests?: CrestSpot[];
  /** Second-order bound waves round time t that no earlier frame carried (absent when off). */
  bound?: BoundSnapshot[];
  /** H_s of the sea now [m], when scheduled events change it. */
  hs?: number;
  /** The water in the basin, when there is one. */
  basin?: BasinFrame;
  /** Scheduled events that began since the previous frame, in order. */
  events?: { id: string; t: number }[];
  /** The mean wind and weather now, when scheduled events change them. */
  conditions?: Conditions;
  /** The cross-section the probe asked for (absent unless it did). */
  section?: SectionSlice;
}

/** What the schedule makes of the experiment's wind and weather at one time. */
export type Conditions = Pick<Environment, 'windSpeed' | 'windDirectionDeg'> & Atmosphere;

/** Surface height [m] and its rate of change [m/s] at the point the camera asked about. */
export interface CameraSurface {
  eta: number;
  etaT: number;
}

/** World-plane point (x east, y north) [m] the worker should sample the surface at. */
export interface CameraProbe {
  x: number;
  y: number;
  /** World-plane point (x east, y north) [m] to find crests round, for spray and spindrift. */
  crests?: { x: number; y: number };
  /** World-plane point [m] to centre the coast window on; the probe point itself without it. */
  coast?: { x: number; y: number };
  /** A vertical slice through the sea to sample for the cross-section view. */
  section?: SectionRequest;
}

/** One vessel-to-vessel impact. */
export interface CollisionEvent {
  /** Ids of the two vessels. */
  a: string;
  b: string;
  /** Contact point (world, x east, y north) [m]. */
  x: number;
  y: number;
  /** Simulation time of the impact [s]. */
  t: number;
  /**
   * 0–1: the larger health loss the impact causes either vessel (computed even when damage is
   * off, so the effects can still show how hard the blow was).
   */
  severity: number;
}

export interface WeatherReading {
  /** 10 m wind speed [m/s] and the compass bearing it comes FROM [deg]. */
  windSpeed: number;
  windFromDeg: number;
  /** Squall intensity 0–1. */
  squall: number;
  rainMmH: number;
}

export type { SampleBlock };

export interface SeaDiagnostics {
  /** Expected H_s of everything represented (all cascades + regular waves) [m]. */
  hs: number;
  /** Per-system details for the inspector. */
  systems: { id: string; hs: number; tp: number; wavelength: number; note?: string }[];
  /** Validity warnings (e.g. steepness beyond the breaking limit). */
  warnings: string[];
  /** The second-order bound waves, when they are on (ocean/secondOrder.ts). */
  secondOrder?: {
    /** Share of the spectral sea's energy whose interactions are summed, 0–1. */
    share: number;
    /** rms of the second-order part against the linear sea's, as added. */
    ratio: number;
  };
}

/** Messages main thread → worker. */
export type ToWorker =
  | { type: 'load'; experiment: Experiment; visualQuality?: OceanQuality }
  | { type: 'visual'; quality: OceanQuality }
  | { type: 'advance'; dt: number; cameraProbe?: CameraProbe }
  | { type: 'step'; count: number; cameraProbe?: CameraProbe }
  | { type: 'weather'; weather: Weather }
  | { type: 'command'; vesselId: string; command: VesselCommand };

/** Messages worker → main thread. */
export type FromWorker =
  | {
      type: 'loaded';
      ocean: GpuOceanData;
      vessels: { id: string; definition: VesselDefinition }[];
      diagnostics: SeaDiagnostics;
      /** The first coast window, null on the open sea: it arrives with the sea it belongs to. */
      coast: CoastWindow | null;
      /** The basin to draw, when the experiment has one. */
      basin: BasinInfo | null;
    }
  | { type: 'ocean'; ocean: GpuOceanData }
  /** The coast field round the camera for the view; null: the open sea (drop any window). */
  | { type: 'coast'; window: CoastWindow | null }
  | { type: 'frame'; frame: SimFrame }
  | { type: 'error'; message: string };
