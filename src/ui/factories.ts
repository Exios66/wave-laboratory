/** Defaults for objects the user adds to a scene. */
import {
  newId,
  type EventAction,
  type Experiment,
  type ProbeConfig,
  type ScheduledEvent,
  type VesselConfig,
  type VesselType,
  type WaveSystem,
} from '../schema/experiment';
import { canScale } from '../sim/schedule';

const randomSeed = (): number => Math.floor(Math.random() * 0xffffffff);

export function newWaveSystem(kind: WaveSystem['kind'], count: number): WaveSystem {
  const base = { id: newId('wave'), enabled: true, directionDeg: 270 };
  switch (kind) {
    case 'spectrum':
      return {
        ...base,
        kind,
        name: `Wave spectrum ${count + 1}`,
        spectrum: 'jonswap',
        hs: 2,
        tp: 8,
        gamma: 3.3,
        depthLimited: true,
        swell: false,
        spreading: { model: 'mitsuyasu', s: 10 },
        seed: randomSeed(),
      };
    case 'wind':
      return {
        ...base,
        kind,
        name: `Wind sea ${count + 1}`,
        followWeather: true,
        windSpeed: 12,
        fetchKm: 100,
        spreading: { model: 'mitsuyasu', s: 10 },
        seed: randomSeed(),
      };
    case 'regular':
      return {
        ...base,
        kind,
        name: `Regular waves ${count + 1}`,
        height: 1,
        period: 8,
        phaseDeg: 0,
      };
    case 'solitary':
      return {
        ...base,
        kind,
        name: `Solitary wave ${count + 1}`,
        height: 1,
        spacing: 0,
        phaseDeg: 0,
      };
    case 'focused':
      return {
        ...base,
        kind,
        name: `Rogue wave ${count + 1}`,
        crestHeight: 12,
        tp: 13,
        focusX: 0,
        focusY: 0,
        focusTime: 60,
        seed: randomSeed(),
      };
    case 'breather':
      return {
        ...base,
        kind,
        name: `Breather ${count + 1}`,
        height: 4,
        period: 9,
        focusX: 0,
        focusY: 0,
        focusTime: 90,
      };
  }
}

export const VESSEL_TYPE_LABELS: Record<VesselType, string> = {
  'box-barge': 'Box barge',
  wigley: 'Wigley hull (benchmark)',
  'cargo-ship': 'Container ship',
  trawler: 'Fishing trawler',
  'patrol-boat': 'Patrol boat',
  lifeboat: 'Lifeboat',
  'oil-tanker': 'Oil tanker (VLCC)',
  'aircraft-carrier': 'Aircraft carrier',
  'pirate-ship': 'Pirate ship (square-rigged)',
  'sloop-yacht': 'Sloop yacht (Bermuda-rigged)',
  submarine: 'Submarine (periscope depth)',
  catamaran: 'Catamaran (power, 15 m)',
};

/**
 * Create default vessel settings with a fresh ID. The existing vessel `count` determines
 * its name and starting position; the first vessel starts at the origin. Submarines start
 * at 4 kn with autopilot on and leave the depth order at its design default.
 */
export function newVessel(type: VesselType, count: number): VesselConfig {
  const angle = count * 2.4;
  const r = count === 0 ? 0 : 60 + 25 * count;
  return {
    id: newId('vessel'),
    name: `${VESSEL_TYPE_LABELS[type].replace(/ \(.*\)$/, '')} ${count + 1}`,
    type,
    scale: 1,
    x: Math.round(r * Math.cos(angle)),
    y: Math.round(r * Math.sin(angle)),
    headingDeg: 0,
    speedKn: type === 'box-barge' ? 0 : type === 'pirate-ship' ? 5 : type === 'submarine' ? 4 : 6,
    autopilot: type !== 'box-barge',
    kgFactor: 0.6,
    loadFactor: 1,
  };
}

export const EVENT_LABELS: Record<EventAction['kind'], string> = {
  wind: 'Wind change',
  waves: 'Wave change',
  rogue: 'Rogue wave',
  order: 'Ship order',
  weather: 'Weather change',
};

/** A new event `after` seconds into the run, or null when the scene has nothing it could act on. */
export function newEvent(
  kind: EventAction['kind'],
  exp: Experiment,
  after = 30,
): ScheduledEvent | null {
  const env = exp.environment;
  let action: EventAction;
  switch (kind) {
    case 'wind':
      action = { kind, windSpeed: Math.min(45, env.windSpeed + 10), duration: 60 };
      break;
    case 'waves': {
      const w = exp.waves.find(canScale);
      if (!w) return null;
      action = { kind, waveId: w.id, gain: 1.5, duration: 60 };
      break;
    }
    case 'rogue':
      action = { kind, crestHeight: 8, tp: 12, directionDeg: 270, x: 0, y: 0 };
      break;
    case 'order': {
      const v = exp.vessels[0];
      if (!v) return null;
      action = { kind, vesselId: v.id, headingDeg: (v.headingDeg + 90) % 360 };
      break;
    }
    case 'weather':
      action = {
        kind,
        rainMmH: 15,
        cloudCover: 1,
        visibilityKm: 6,
        lightning: false,
        duration: 60,
      };
  }
  return {
    id: newId('event'),
    name: `${EVENT_LABELS[kind]} ${exp.events.length + 1}`,
    enabled: true,
    time: after,
    action,
  };
}

export function newProbe(count: number): ProbeConfig {
  return {
    id: newId('probe'),
    name: `Wave gauge ${count + 1}`,
    kind: 'wave-gauge',
    x: 20 * (count + 1),
    y: -20 * (count + 1),
  };
}
