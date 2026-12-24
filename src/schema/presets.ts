/**
 * Built-in experiment presets. Each one is a complete, valid experiment document with a short
 * explanation of what it demonstrates.
 */
import { WEATHER_PRESETS } from '../weather/presets';
import { basinOf, type BasinTemplate } from './basins';
import {
  EnvironmentSchema,
  ExperimentSchema,
  SCHEMA_VERSION,
  type EventAction,
  type Weather,
  type Environment,
  type Experiment,
  type ProbeConfig,
  type VesselConfig,
  type WaveSystem,
} from './experiment';

export interface Preset {
  id: string;
  title: string;
  summary: string;
  experiment: Experiment;
}

const env = (o: Partial<Environment> = {}): Environment => EnvironmentSchema.parse(o);

const spreading = (s: number, model: 'mitsuyasu' | 'cos2s' | 'donelan-banner' = 'mitsuyasu') => ({
  model,
  s,
});

const gauge = (x = 0, y = 0, id = 'gauge-1', name = 'Wave gauge'): ProbeConfig => ({
  id,
  name,
  kind: 'wave-gauge',
  x,
  y,
});

const vessel = (
  id: string,
  type: VesselConfig['type'],
  name: string,
  o: Partial<VesselConfig> = {},
): VesselConfig => ({
  id,
  name,
  type,
  scale: 1,
  x: 0,
  y: 0,
  headingDeg: 0,
  speedKn: 0,
  autopilot: true,
  kgFactor: 0.6,
  loadFactor: 1,
  ...o,
});

function experiment(
  name: string,
  description: string,
  environment: Environment,
  waves: WaveSystem[],
  vessels: VesselConfig[],
  probes: ProbeConfig[],
  weather?: Weather,
  events: Experiment['events'] = [],
): Experiment {
  return ExperimentSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    name,
    description,
    environment,
    ...(weather ? { weather } : {}),
    waves,
    vessels,
    probes,
    events,
    timestep: 1 / 120,
    quality: 'high',
  });
}

/** Weather of a named situation (see `weather/presets.ts`), optionally adjusted. */
function weatherOf(id: string, o: Partial<Weather> = {}): Weather {
  const p = WEATHER_PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown weather preset ${id}`);
  return { ...structuredClone(p.weather), ...o };
}

const event = (
  id: string,
  name: string,
  time: number,
  action: EventAction,
): Experiment['events'][number] => ({ id, name, enabled: true, time, action });

/** A basin in a quiet sea, with ships and gauges in its water. */
function basinExperiment(
  name: string,
  description: string,
  kind: BasinTemplate,
  vessels: VesselConfig[],
  probes: ProbeConfig[],
): Experiment {
  return ExperimentSchema.parse({
    ...experiment(
      name,
      description,
      env({ windSpeed: 3, depth: 40, sunElevationDeg: 42, waterType: 'coastal-1' }),
      [
        {
          id: 'wind-1',
          name: 'Breeze outside',
          kind: 'wind',
          enabled: true,
          followWeather: false,
          windSpeed: 3,
          fetchKm: 3,
          directionDeg: 230,
          spreading: spreading(6),
          seed: 23,
        },
      ],
      vessels,
      probes,
    ),
    basin: basinOf(kind),
  });
}

const weatherSea = (
  id: string,
  name: string,
  fetchKm: number,
  seed: number,
  s = 8,
): WaveSystem => ({
  id,
  name,
  kind: 'wind',
  enabled: true,
  followWeather: true,
  windSpeed: 10,
  fetchKm,
  directionDeg: 0,
  spreading: spreading(s),
  seed,
});

export const PRESETS: readonly Preset[] = [
  {
    id: 'moderate-sea',
    title: 'Moderate sea · container ship',
    summary:
      'A JONSWAP wind sea (Hs 2.5 m, Tp 9 s) meeting a 120 m container ship head-on at 12 knots.',
    experiment: experiment(
      'Moderate sea · container ship',
      'Sea state 4 (moderate). Watch pitch dominate in head seas and compare the gauge spectrum ' +
        'with the requested JONSWAP shape.',
      env({ windSpeed: 11, windDirectionDeg: 0 }),
      [
        {
          id: 'sea-1',
          name: 'Wind sea',
          kind: 'spectrum',
          enabled: true,
          spectrum: 'jonswap',
          hs: 2.5,
          tp: 9,
          gamma: 3.3,
          directionDeg: 0,
          depthLimited: true,
          swell: false,
          spreading: spreading(10),
          seed: 20240,
        },
      ],
      [vessel('ship-1', 'cargo-ship', 'MV Meridian', { headingDeg: 0, speedKn: 12 })],
      [gauge(-120, 60)],
    ),
  },
  {
    id: 'rogue-wave',
    title: 'Rogue wave · container ship',
    summary: 'A Draupner-class focused crest (1.5 Hs) meets a container ship at t = 75 s.',
    experiment: experiment(
      'Rogue wave · container ship',
      'A NewWave focused group (crest 12 m, 1.5 times the 8 m significant height — the same ' +
        'crest-to-Hs ratio as the 1995 Draupner wave) is phased to the storm peak period of 13 s ' +
        'so the crest stays below the Miche breaking limit. It peaks at the gauge, 380 m ahead of ' +
        'the ship, at t = 75 s. Use the Follow camera and watch the bow slam and take green water.',
      env({ depth: 70, windSpeed: 20, windDirectionDeg: 0, sunElevationDeg: 14 }),
      [
        {
          id: 'storm-sea',
          name: 'Storm sea',
          kind: 'spectrum',
          enabled: true,
          spectrum: 'jonswap',
          hs: 8,
          tp: 13,
          gamma: 3.3,
          directionDeg: 0,
          depthLimited: true,
          swell: false,
          spreading: spreading(12),
          seed: 1995,
        },
        {
          id: 'rogue',
          name: 'Rogue wave',
          kind: 'focused',
          enabled: true,
          crestHeight: 12,
          tp: 13,
          focusX: 0,
          focusY: 380,
          focusTime: 75,
          directionDeg: 0,
          seed: 1,
        },
      ],
      [vessel('ship-1', 'cargo-ship', 'MV Draupner', { headingDeg: 0, speedKn: 10 })],
      [gauge(0, 380, 'gauge-1', 'Focus gauge')],
      weatherOf('gale', { rainMmH: 6 }),
    ),
  },
  {
    id: 'agulhas-current',
    title: 'Agulhas Current · light bulk carrier',
    summary:
      'A ballasted ship runs down the Agulhas Current off South Africa against a Southern Ocean ' +
      'swell and the wind sea of a Bf 6 wind: the current sets it along and Doppler shortens ' +
      'the waves it meets.',
    experiment: experiment(
      'Agulhas Current · light bulk carrier',
      'The Agulhas Current flows south-west at up to 2 m/s, straight into the swell arriving ' +
        'from the Southern Ocean, and is notorious for freak waves. Here a 1.8 m/s current runs ' +
        'against a 12 s swell, under a 12 m/s wind that raises its own sea over 300 km, and a ' +
        'ship loaded to 60 % of its design displacement (high ' +
        'freeboard, red bottom paint showing) heads down-current. The current is uniform: the ' +
        'waves are Doppler shifted, but the steepening on the current edge is not modelled.',
      env({
        currentSpeed: 1.8,
        currentDirectionDeg: 225,
        windSpeed: 12,
        windDirectionDeg: 225,
        sunElevationDeg: 35,
        waterType: 'oceanic-i',
      }),
      [
        {
          id: 'swell-1',
          name: 'Southern Ocean swell',
          kind: 'spectrum',
          enabled: true,
          spectrum: 'jonswap',
          hs: 4,
          tp: 12,
          gamma: 5,
          directionDeg: 225,
          depthLimited: true,
          swell: true,
          spreading: spreading(40),
          seed: 1858,
        },
        weatherSea('agulhas-sea', 'Wind sea', 300, 1866, 8),
      ],
      [
        vessel('ship-1', 'cargo-ship', 'MV Cape Agulhas', {
          headingDeg: 225,
          speedKn: 12,
          loadFactor: 0.6,
        }),
      ],
      [gauge(0, -150)],
    ),
  },
  {
    id: 'hurricane',
    title: 'Hurricane · tanker and carrier',
    summary:
      'Beaufort 12 with squalls, violent rain and lightning: a VLCC and an aircraft carrier ' +
      'head into a 10 m sea the wind raises itself.',
    experiment: experiment(
      'Hurricane · tanker and carrier',
      'A 42 m/s hurricane wind blows over 200 km of fetch and raises its own sea (follow the ' +
        'weather), with rain bands sweeping through as squalls. Even 330 m ships pitch hard, ' +
        'and the carrier’s huge wind profile fights its autopilot.',
      env({ windSpeed: 42, windDirectionDeg: 120, sunElevationDeg: 15 }),
      [weatherSea('hurricane-sea', 'Hurricane sea', 200, 4242, 6)],
      [
        vessel('vlcc', 'oil-tanker', 'VLCC Atlas', { headingDeg: 120, speedKn: 6 }),
        vessel('cvn', 'aircraft-carrier', 'CVN Resolute', {
          x: 450,
          y: -420,
          headingDeg: 120,
          speedKn: 12,
        }),
      ],
      [gauge(-150, 150)],
      weatherOf('hurricane'),
    ),
  },
  {
    id: 'pirate-reach',
    title: 'Pirate ship on a beam reach',
    summary:
      'A square-rigger under full sail in a fresh breeze: no engine, just the wind. Try sailing ' +
      'her into the wind.',
    experiment: experiment(
      'Pirate ship on a beam reach',
      'The wind comes over her port beam and she makes about 9 knots with the yards braced ' +
        'hard round. Change her heading toward the wind (west): below ~60° off the wind the ' +
        'sails luff and she stops. Turn the autopilot off and set full sail as the squalls ' +
        'hit to see why crews reefed.',
      env({ windSpeed: 11, windDirectionDeg: 270, sunElevationDeg: 32, sunAzimuthDeg: 160 }),
      [weatherSea('breeze-sea', 'Trade-wind sea', 120, 77, 10)],
      [vessel('ship-1', 'pirate-ship', 'Queen Anne', { headingDeg: 0, speedKn: 9 })],
      [],
      weatherOf('strong', {
        cloudCover: 0.45,
        squalls: { enabled: true, intervalMin: 7, durationMin: 2, strength: 1.6, veerDeg: 25 },
      }),
    ),
  },
  {
    id: 'north-sea-storm',
    title: 'North Sea winter storm',
    summary: 'Hs 8 m, Tp 13 s storm sea with a trawler and a patrol boat running before it.',
    experiment: experiment(
      'North Sea winter storm',
      'A severe (sea state 7) storm. Small craft struggle: look for slamming, green water and ' +
        'large roll. Try turning the trawler beam-on.',
      env({ windSpeed: 24, windDirectionDeg: 315, sunElevationDeg: 12, depth: 120 }),
      [
        {
          id: 'storm-1',
          name: 'Storm sea',
          kind: 'spectrum',
          enabled: true,
          spectrum: 'jonswap',
          hs: 8,
          tp: 13,
          gamma: 3.3,
          directionDeg: 315,
          depthLimited: true,
          swell: false,
          spreading: spreading(8),
          seed: 1953,
        },
      ],
      [
        vessel('trawler-1', 'trawler', 'FV Northern Star', { headingDeg: 135, speedKn: 6 }),
        vessel('patrol-1', 'patrol-boat', 'Patrol 7', {
          x: 120,
          y: -60,
          headingDeg: 315,
          speedKn: 10,
        }),
      ],
      [gauge(60, 60)],
      weatherOf('storm', { rainMmH: 12, visibilityKm: 6 }),
    ),
  },
  {
    id: 'collision-course',
    title: 'Collision course · cargo ship and trawler',
    summary:
      'A container ship and a trawler on crossing courses meet at the same spot about a minute ' +
      'in. Steer one away, or watch the impact.',
    experiment: experiment(
      'Collision course',
      'The ship stands on to the east at 12 knots; the trawler, crossing from the south at 6 ' +
        'knots, has her on the starboard bow and must give way (COLREGs rule 15), but nobody ' +
        'alters course. Turn either vessel or cut its speed to pass clear. If they collide, the ' +
        'hulls bounce apart and each loses health in proportion to the impact energy over its ' +
        'own mass: the 340 t trawler suffers far more than the 12 600 t ship.',
      env({ windSpeed: 9, windDirectionDeg: 250, sunElevationDeg: 30 }),
      [weatherSea('local-sea', 'Local sea', 40, 2718, 10)],
      [
        vessel('ship-1', 'cargo-ship', 'MV Stand-On', { x: -370, headingDeg: 90, speedKn: 12 }),
        vessel('trawler-1', 'trawler', 'FV Give-Way', { y: -185, headingDeg: 0, speedKn: 6 }),
      ],
      [gauge(-60, 60)],
    ),
  },
  {
    id: 'squall-line',
    title: 'Squall line · aircraft carrier',
    summary:
      'A carrier steams at 20 knots as squall fronts sweep across with a jump in wind, a veer ' +
      'and a downpour.',
    experiment: experiment(
      'Squall line · aircraft carrier',
      'Squall fronts move downwind at the wind speed: watch the dark, rough band approach on the ' +
        'water, then the wind jump to twice its strength and veer. The carrier heels and the ' +
        'autopilot works to hold her course.',
      env({ windSpeed: 9, windDirectionDeg: 240, sunElevationDeg: 25 }),
      [weatherSea('local-sea', 'Local sea', 60, 31, 10)],
      [vessel('cvn', 'aircraft-carrier', 'CVN Resolute', { headingDeg: 330, speedKn: 20 })],
      [gauge(300, 0)],
      weatherOf('squalls'),
    ),
  },
  {
    id: 'swell-and-wind-sea',
    title: 'Southern Ocean swell + wind sea',
    summary:
      'A long, narrow 16 s swell from the south-west crossed by a local wind sea from the west.',
    experiment: experiment(
      'Southern Ocean swell + wind sea',
      'A bimodal sea. The gauge spectrum shows two peaks; the ship responds mostly to the swell.',
      env({ windSpeed: 14, windDirectionDeg: 270 }),
      [
        {
          id: 'swell-1',
          name: 'SW swell',
          kind: 'spectrum',
          enabled: true,
          spectrum: 'jonswap',
          hs: 3.5,
          tp: 16,
          gamma: 5,
          directionDeg: 225,
          depthLimited: true,
          swell: true,
          spreading: spreading(60, 'cos2s'),
          seed: 4242,
        },
        {
          id: 'wind-1',
          name: 'Local wind sea',
          kind: 'wind',
          enabled: true,
          followWeather: false,
          windSpeed: 14,
          fetchKm: 60,
          directionDeg: 270,
          spreading: spreading(10),
          seed: 99,
        },
      ],
      [vessel('ship-1', 'cargo-ship', 'MV Aurora', { headingDeg: 45, speedKn: 14 })],
      [gauge(0, -150)],
    ),
  },
  {
    id: 'second-order-storm',
    title: 'Crest heights in a storm',
    summary:
      'A storm sea in 60 m of water with second-order waves: crests stand higher than troughs lie deep.',
    experiment: experiment(
      'Crest heights in a storm',
      'Waves in a real sea force each other. Pairs of them add small waves at twice the frequency, ' +
        'which lift the crests and flatten the troughs, and long ones that lower the sea under each ' +
        'wave group. Offshore platforms are built for these crests. Switch "Second-order waves" off ' +
        'in the environment inspector and compare the highest crests at the gauge.',
      env({ depth: 60, windSpeed: 20, windDirectionDeg: 270, secondOrder: true }),
      [
        {
          id: 'wind-1',
          name: 'Storm sea',
          kind: 'wind',
          enabled: true,
          followWeather: false,
          windSpeed: 20,
          fetchKm: 300,
          directionDeg: 270,
          spreading: spreading(12),
          seed: 1995,
        },
      ],
      [vessel('ship-1', 'cargo-ship', 'MV Meridian', { headingDeg: 270, speedKn: 6 })],
      [gauge(0, 120)],
    ),
  },
  {
    id: 'wave-tank-wigley',
    title: 'Wave tank: Wigley hull in regular waves',
    summary:
      'Regular 1 m, 7 s head waves on the classic Wigley benchmark hull — a seakeeping test.',
    experiment: experiment(
      'Wave tank: Wigley hull',
      'Regular waves make response amplitude operators (RAOs) easy to read: heave and pitch ' +
        'amplitudes divided by the wave amplitude. The Response tab sweeps the period for you.',
      env({ windSpeed: 2, choppiness: 0.6 }),
      [
        {
          id: 'reg-1',
          name: 'Regular waves',
          kind: 'regular',
          enabled: true,
          height: 1,
          period: 7,
          directionDeg: 0,
          phaseDeg: 0,
        },
      ],
      [vessel('wigley-1', 'wigley', 'Wigley I', { headingDeg: 0, speedKn: 0, autopilot: true })],
      [gauge(0, 40)],
    ),
  },
  {
    id: 'barge-stability',
    title: 'Box barge stability in beam seas',
    summary: 'Two barges, one loaded high (low GM), rolling in regular beam waves.',
    experiment: experiment(
      'Box barge stability',
      'Identical barges with different centres of gravity. The high-KG barge rolls slowly and ' +
        'heavily; push the KG further to see it lose stability.',
      env({ windSpeed: 6 }),
      [
        {
          id: 'reg-1',
          name: 'Beam waves',
          kind: 'regular',
          enabled: true,
          height: 1.5,
          period: 6,
          directionDeg: 270,
          phaseDeg: 0,
        },
      ],
      [
        vessel('barge-a', 'box-barge', 'Barge A (normal KG)', {
          y: 30,
          headingDeg: 0,
          kgFactor: 0.5,
          autopilot: false,
        }),
        vessel('barge-b', 'box-barge', 'Barge B (high KG)', {
          y: -30,
          headingDeg: 0,
          kgFactor: 0.85,
          autopilot: false,
        }),
      ],
      [gauge(-50, 0)],
    ),
  },
  {
    id: 'catamaran-beam-sea',
    title: 'Catamaran vs trawler in beam seas',
    summary: 'A 15 m power catamaran and a trawler rolling in the same regular beam waves.',
    experiment: experiment(
      'Catamaran vs trawler',
      'The catamaran’s initial stability is several times the trawler’s: it rolls fast and ' +
        'follows the wave slope, while the trawler rolls slowly and deeply. Open the cat’s ' +
        'inspector to see its GZ curve peak at small heel (about 20°). Raise its KG or ' +
        'the wave height to approach its stability limit.',
      env({ windSpeed: 6 }),
      [
        {
          id: 'reg-1',
          name: 'Beam waves',
          kind: 'regular',
          enabled: true,
          height: 1.2,
          period: 6,
          directionDeg: 270,
          phaseDeg: 0,
        },
      ],
      [
        vessel('cat-1', 'catamaran', 'Catamaran', { y: 30, headingDeg: 0, autopilot: false }),
        vessel('trawler-1', 'trawler', 'Trawler', { y: -30, headingDeg: 0, autopilot: false }),
      ],
      [gauge(-50, 0)],
    ),
  },
  {
    id: 'shallow-swell',
    title: 'Swell in shallow water (TMA)',
    summary:
      'A 12 s swell over 15 m of water: shorter, steeper waves and a depth-limited spectrum.',
    experiment: experiment(
      'Shallow-water swell',
      'Finite depth changes the dispersion relation: the same period gives a shorter wavelength ' +
        'and the TMA spectrum limits energy. Compare with the deep-water preset.',
      env({ depth: 15, windSpeed: 5 }),
      [
        {
          id: 'swell-1',
          name: 'Swell',
          kind: 'spectrum',
          enabled: true,
          spectrum: 'jonswap',
          hs: 2,
          tp: 12,
          gamma: 4,
          directionDeg: 250,
          depthLimited: true,
          swell: true,
          spreading: spreading(40, 'cos2s'),
          seed: 7,
        },
      ],
      [vessel('lifeboat-1', 'lifeboat', 'Lifeboat', { headingDeg: 70, speedKn: 5 })],
      [gauge(30, 0)],
    ),
  },
  {
    id: 'steep-stokes-5',
    title: 'Steep regular wave · Stokes 5th order',
    summary:
      "A 7 m, 10 s wave in deep water (H/L = 0.045) drawn with Fenton's fifth-order Stokes " +
      'theory: sharp crests, flat troughs, a longer wave than linear theory gives.',
    experiment: experiment(
      'Steep regular wave · Stokes 5th order',
      'Fifth-order Stokes theory (Fenton 1985) in deep water. Compare with the 2nd-order ' +
        'default by switching the wave theory in the inspector: at this steepness the crest ' +
        'is ~15 % higher than the trough is deep, and the wavelength is a little longer than ' +
        'linear theory gives for the same period. The height is clamped at the Miche limit.',
      env({ depth: 200, windSpeed: 3 }),
      [
        {
          id: 'stokes-1',
          name: 'Stokes 5 wave',
          kind: 'regular',
          enabled: true,
          height: 7,
          period: 10,
          phaseDeg: 0,
          directionDeg: 270,
          theory: 'stokes5',
        },
      ],
      [vessel('lifeboat-1', 'lifeboat', 'Lifeboat', { headingDeg: 90, speedKn: 4 })],
      [gauge(60, 0)],
    ),
  },
  {
    id: 'shoaling-cnoidal',
    title: 'Shoaling swell · cnoidal waves',
    summary:
      'A long 18 s swell in 3 m of water (Ursell number in the hundreds): peaked crests ' +
      'and broad flat troughs, the cnoidal regime.',
    experiment: experiment(
      'Shoaling swell · cnoidal waves',
      'In water this shallow a long swell is no longer sinusoidal. The cnoidal solution of the ' +
        'Korteweg-de Vries equation gives narrow crests separated by wide troughs, and a wave ' +
        'that travels faster than √(g h). The elliptic parameter m and the Ursell number are ' +
        'shown in the wave inspector. A lifeboat rides over the crests.',
      env({ depth: 3, windSpeed: 2 }),
      [
        {
          id: 'cnoidal-1',
          name: 'Cnoidal swell',
          kind: 'regular',
          enabled: true,
          height: 0.7,
          period: 18,
          phaseDeg: 0,
          directionDeg: 270,
          theory: 'cnoidal',
        },
      ],
      [vessel('lifeboat-1', 'lifeboat', 'Lifeboat', { headingDeg: 90, speedKn: 0 })],
      [gauge(30, 0)],
    ),
  },
  {
    id: 'solitary-basin',
    title: 'Solitary wave · shallow basin',
    summary:
      'A single 1.2 m sech² hump rolls through 4 m of water and passes a moored barge: ' +
      'no trough, no dispersion.',
    experiment: experiment(
      'Solitary wave · shallow basin',
      'A Boussinesq solitary wave: a single elevation that keeps its shape and moves at ' +
        '√(g (h + H)). The basin is periodic, so the hump returns every few hundred metres. ' +
        'Tsunami-style demonstration; the wave height is limited to 0.78 of the depth.',
      env({ depth: 4, windSpeed: 0 }),
      [
        {
          id: 'solitary-1',
          name: 'Solitary wave',
          kind: 'solitary',
          enabled: true,
          height: 1.2,
          spacing: 0,
          phaseDeg: 0,
          directionDeg: 270,
        },
      ],
      [vessel('barge-1', 'box-barge', 'Barge', { x: 40, headingDeg: 0, speedKn: 0 })],
      [gauge(80, 0)],
    ),
  },
  {
    id: 'peregrine-breather',
    title: 'Peregrine breather · trawler',
    summary:
      'A regular 4 m swell grows one crest three times its amplitude at t = 90 s, then forgets ' +
      'it: the rogue wave of the nonlinear Schrödinger equation.',
    experiment: experiment(
      'Peregrine breather · trawler',
      'In deep water a regular swell is unstable: energy flows from the waves around into one. ' +
        'Peregrine (1983) found the extreme case, a crest exactly three times the background ' +
        'amplitude that appears once and leaves no trace. Unlike the focused group it is not a ' +
        'chance meeting of many waves. Watch the gauge, where the crest reaches 6 m at t = 90 s.',
      env({ depth: 4000, windSpeed: 4, sunElevationDeg: 22 }),
      [
        {
          id: 'breather-1',
          name: 'Breather',
          kind: 'breather',
          enabled: true,
          height: 4,
          period: 9,
          focusX: 60,
          focusY: 0,
          focusTime: 90,
          directionDeg: 270,
        },
      ],
      [vessel('trawler-1', 'trawler', 'Trawler', { headingDeg: 270, speedKn: 0 })],
      [gauge(60, 0)],
    ),
  },
  {
    id: 'reef-lagoon',
    title: 'Reef lagoon · swell on the ring',
    summary:
      'A 5 m swell breaks on a coral ring 250 m out, and a trawler lies in the quieter water ' +
      'inside. Compare the gauges on either side of the reef.',
    experiment: experiment(
      'Reef lagoon · swell on the ring',
      'The coast is part of the physics here: the swell shoals and breaks on the reef rim, 4 m ' +
        'deep, which lets through waves of about 2 m and no more. The pass on the south-west ' +
        'side is the one deep way out. The rim is shallower than some hulls: swap the trawler ' +
        'for a tanker, sail her west and she grounds.',
      env({
        windSpeed: 6,
        windDirectionDeg: 270,
        sunElevationDeg: 38,
        coast: { kind: 'homeReef', version: 1 },
      }),
      [
        {
          id: 'swell-1',
          name: 'Ocean swell',
          kind: 'spectrum',
          enabled: true,
          spectrum: 'jonswap',
          hs: 5,
          tp: 12,
          gamma: 5,
          directionDeg: 270,
          depthLimited: false,
          swell: true,
          spreading: spreading(40),
          seed: 88,
        },
      ],
      [vessel('trawler-1', 'trawler', 'Trawler', { headingDeg: 270, speedKn: 0 })],
      [
        gauge(-300, 0, 'gauge-out', 'Outside the reef'),
        gauge(-200, 0, 'gauge-in', 'Inside the lagoon'),
      ],
    ),
  },
  {
    id: 'storm-builds',
    title: 'A storm builds',
    summary:
      'Two minutes from a moderate sea to a gale, on a schedule: the wind rises and backs, the sea grows, rain closes in, the trawler turns to face it and a rogue wave finds her.',
    experiment: experiment(
      'A storm builds',
      'Everything here is on the schedule in the scene panel. The wind goes from a breeze to a ' +
        'gale while the wind sea grows to its full height; the trawler is ordered head to sea; ' +
        'and a focused group meets near her at 150 s. Move the times and run it again.',
      env({ windSpeed: 7, windDirectionDeg: 300 }),
      [
        {
          id: 'storm-sea',
          name: 'Storm sea',
          kind: 'spectrum',
          enabled: true,
          spectrum: 'jonswap',
          hs: 5,
          tp: 10,
          gamma: 3.3,
          directionDeg: 270,
          depthLimited: false,
          swell: false,
          spreading: spreading(10),
          seed: 150,
        },
      ],
      [vessel('trawler-1', 'trawler', 'Trawler', { headingDeg: 0, speedKn: 6 })],
      [gauge(60, 0)],
      weatherOf('breeze'),
      [
        event('sea-start', 'Moderate sea', 0, {
          kind: 'waves',
          waveId: 'storm-sea',
          gain: 0.25,
          duration: 0,
        }),
        event('wind-rises', 'The wind rises', 15, {
          kind: 'wind',
          windSpeed: 21,
          windDirectionDeg: 270,
          duration: 90,
        }),
        event('sea-grows', 'The sea grows', 20, {
          kind: 'waves',
          waveId: 'storm-sea',
          gain: 1,
          duration: 100,
        }),
        event('rain', 'Rain closes in', 40, {
          kind: 'weather',
          rainMmH: 18,
          cloudCover: 1,
          visibilityKm: 5,
          lightning: true,
          duration: 60,
        }),
        event('head-to-sea', 'Trawler: head to sea', 60, {
          kind: 'order',
          vesselId: 'trawler-1',
          headingDeg: 270,
          speedKn: 5,
        }),
        event('rogue', 'Rogue wave', 150, {
          kind: 'rogue',
          crestHeight: 9,
          tp: 12,
          directionDeg: 270,
          x: -100,
          y: 80,
        }),
      ],
    ),
  },
  {
    id: 'dam-break',
    title: 'Dam break in a basin',
    summary:
      'A wall of water 5.5 m high is let go in a walled tank: a bore runs down it, picks up a lifeboat and comes back from the far wall.',
    experiment: basinExperiment(
      'Dam break in a basin',
      'The water in the basin is solved on a grid with the shallow-water equations. Watch the ' +
        'steep front on the gauges, then compare the speeds with the depth on each side of it.',
      'dam',
      [vessel('boat-1', 'lifeboat', 'Lifeboat', { x: 25, headingDeg: 90, autopilot: false })],
      [gauge(-10, 0, 'gauge-1', 'Near the dam'), gauge(50, 0, 'gauge-2', 'Down the tank')],
    ),
  },
  {
    id: 'solitary-beach',
    title: 'Solitary wave runs up a beach',
    summary:
      'A small tsunami in a tank: a single 1.2 m hump keeps its shape over the flat bed, steepens and breaks on a 1:18 beach, and runs up it.',
    experiment: basinExperiment(
      'Solitary wave runs up a beach',
      'The Boussinesq equations hold the hump together over the flat bed, where the plain ' +
        'shallow-water model would turn it into a bore. Switch the water model in the basin ' +
        'inspector to see the difference.',
      'beach',
      [],
      [gauge(-40, 0, 'gauge-1', 'Over the flat bed'), gauge(30, 0, 'gauge-2', 'On the beach')],
    ),
  },
  {
    id: 'shoal-focus',
    title: 'Waves bend over a shoal',
    summary:
      'Regular waves cross a round shoal: they slow down over it, bend round it and meet behind it in a patch of high water.',
    experiment: basinExperiment(
      'Waves bend over a shoal',
      'Refraction and diffraction on a grid. Compare the gauge behind the shoal with the one to ' +
        'its side: the shoal works as a lens.',
      'shoal',
      [],
      [gauge(0, 0, 'gauge-1', 'Behind the shoal'), gauge(0, 48, 'gauge-2', 'To its side')],
    ),
  },
  {
    id: 'harbour-entrance',
    title: 'Swell at a harbour entrance',
    summary:
      'Waves reach a breakwater and spread through its entrance into quiet water, where a trawler lies in the open and a lifeboat behind the wall.',
    experiment: basinExperiment(
      'Swell at a harbour entrance',
      'Diffraction: behind the breakwater the waves fan out from the gap and are lower away ' +
        'from its axis. The trawler lies on the axis, the lifeboat in the shelter.',
      'harbour',
      [
        vessel('trawler-1', 'trawler', 'Trawler', { x: 45, headingDeg: 270, autopilot: false }),
        vessel('boat-1', 'lifeboat', 'Lifeboat', {
          x: 25,
          y: 52,
          headingDeg: 0,
          autopilot: false,
        }),
      ],
      [gauge(-70, 0, 'gauge-1', 'Outside'), gauge(40, 52, 'gauge-2', 'In the shelter')],
    ),
  },
  {
    id: 'at-anchor',
    title: 'At anchor in a swell',
    summary:
      'A cargo ship riding to her anchor in 28 m of water: she weathervanes into the wind, the chain lifts and settles with the swell and the short wind sea.',
    experiment: experiment(
      'At anchor in a swell',
      'The anchor is down with five times the depth in chain. Wind, swell and the short sea the ' +
        'wind raises across 20 km of open water load the catenary, ' +
        'which pulls the bow back toward the anchor; weigh anchor from the inspector to set her ' +
        'adrift, or raise the wind until the anchor drags.',
      env({ depth: 28, windSpeed: 14, windDirectionDeg: 250, waterType: 'coastal-3' }),
      [
        {
          id: 'swell-1',
          name: 'Swell',
          kind: 'spectrum',
          enabled: true,
          spectrum: 'jonswap',
          hs: 1.6,
          tp: 9,
          gamma: 3.3,
          directionDeg: 250,
          depthLimited: true,
          swell: true,
          spreading: spreading(30, 'cos2s'),
          seed: 18,
        },
        weatherSea('anchor-sea', 'Wind sea', 20, 1818, 8),
      ],
      [
        vessel('cargo-1', 'cargo-ship', 'Cargo ship', {
          // Upwind of the ship (the wind and swell come from 250°); she starts broadside to it
          // and swings head to wind as the chain comes taut.
          headingDeg: 300,
          autopilot: false,
          mooring: { kind: 'anchor', x: -85, y: -31, scope: 5 },
        }),
      ],
      [gauge(120, 0)],
    ),
  },
  {
    id: 'calm-harbour',
    title: 'Calm harbour ripples',
    summary:
      'A light breeze over a short fetch — capillary-gravity ripples and a drifting lifeboat.',
    experiment: experiment(
      'Calm harbour',
      'Short fetch, light wind: a young sea of short waves. Surface tension matters at the ' +
        'smallest scales.',
      env({ windSpeed: 4, depth: 12, sunElevationDeg: 45, waterType: 'coastal-5' }),
      [
        {
          id: 'wind-1',
          name: 'Breeze',
          kind: 'wind',
          enabled: true,
          followWeather: false,
          windSpeed: 4,
          fetchKm: 1.5,
          directionDeg: 200,
          spreading: spreading(6),
          seed: 11,
        },
      ],
      [vessel('lifeboat-1', 'lifeboat', 'Tender', { headingDeg: 0, speedKn: 0, autopilot: false })],
      [gauge(10, 10)],
    ),
  },
];

const DEFAULT_PRESET_ID = 'moderate-sea';

function getPreset(id: string): Preset | undefined {
  return PRESETS.find((p) => p.id === id);
}

/** Deep copy of a preset's experiment (presets themselves must never be mutated). */
export function presetExperiment(id: string = DEFAULT_PRESET_ID): Experiment {
  const p = getPreset(id) ?? PRESETS[0]!;
  return structuredClone(p.experiment);
}
