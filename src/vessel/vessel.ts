/**
 * Six-degree-of-freedom vessel in the ocean field.
 *
 * Equations of motion (body frame, about the CoG; Fossen 2011):
 *     (M_RB + A) ν̇ = τ_hull + τ_strip + τ_visc + τ_prop + τ_rudder + τ_grav − C(ν) ν
 * with ν = (u, v, w, p, q, r). τ_hull is the pressure integral over the instantaneous wetted
 * hull (hydrostatics + Froude–Krylov, nonlinear) plus cross-flow drag (`HullForces`); τ_strip
 * the relative-motion strip forces (diffraction ≈ A·a_water and radiation damping on the
 * relative velocity); τ_visc ITTC-57 friction, linear manoeuvring derivatives and roll damping.
 * The Coriolis–centripetal term uses the rigid-body plus diagonal added-mass matrices for the
 * translational part, −ω × ((m + A_ii) v), and the gyroscopic term −ω × ((I + A) ω) for the
 * rotational part. The Munk moment −v × (A v) is omitted on purpose: it is cancelled to a large
 * degree by viscous hull lift, which the L0 model only represents through the linear
 * manoeuvring derivatives.
 *
 * Integration: semi-implicit (symplectic) Euler — velocities first, then position and attitude
 * (exact exponential map) with the new velocities — with internal substeps chosen from the
 * vessel's fastest natural frequency and damping rate, so any step up to ~1/30 s is stable.
 */
import { KNOT, wrapAngle } from '../core/units';
import { compassFrom } from '../core/mathUtil';
import { integrateQuat, quatFromEuler, quatToEuler, type Quat, type Vec3 } from '../core/vec';
import { headingFromYaw, yawFromHeading } from '../ocean/systems';
import type { OceanField } from '../ocean/oceanField';
import type { VesselConfig } from '../schema/experiment';
import type {
  HullFootprint,
  VesselCommand,
  VesselDefinition,
  FloodingTelemetry,
  MooringTelemetry,
  VesselKinematics,
  VesselTelemetry,
} from './api';
import {
  resistanceCoefficient,
  rudderLift,
  thrustImmersionFactor,
  type ResistanceParams,
} from './coefficients';
import { Autopilot, rateLimit } from './control';
import { trimSubmarine } from './definition';
import {
  BOTTOM_CLEARANCE,
  DepthKeeper,
  keelDepthRange,
  planeForce,
  type PlaneForce,
} from './depthKeeping';
import { DamageModel, steeringFactor, thrustFactor, type DamageCause } from './damage';
import {
  buildCompartments,
  COLLISION_BREACH_MIN,
  COLLISION_BREACH_PER_DAMAGE,
  effectiveGm,
  FloodingState,
  FOUNDER_FRACTION,
  MANUAL_BREACH_FRACTION,
  SLAM_BREACH_MIN,
  SLAM_BREACH_PER_DAMAGE,
  type FloodingStepInputs,
  type FloodLoads,
} from './flooding';
import { HullForces, type RigidState } from './hullForces';
import { buildHydroModel, CROSS_FLOW_CD, stripImmersion, type HydroModel } from './hydroModel';
import { quatToMat3, solveFloating } from './hydrostatics';
import { meshBounds, meshVolume } from './mesh';
import { Mooring, mooringGear, type MooringForce } from './mooring';
import { LocalWater, type Footprint } from './waterPatch';
import { foilAero, foilForce, type FoilAero, type FoilForce } from './foils';
import {
  apparentWind,
  autoTrim,
  emptyForeAftLoad,
  foreAftLoad,
  HEEL_LIMIT_DEG,
  sailAero,
  type ApparentWind,
  type ForeAftLoad,
  type SailAero,
} from './sails';
import { emptyLoad, reefedSet, sailLoad, windageLoad } from './windLoads';
import { KEEL_STATIONS, keelClearance } from './grounding';

/** Source of the 10 m wind at a point (world frame, air velocity toward). */
export interface WindProvider {
  windAt(x: number, y: number, t: number, out: { u: number; v: number; speed: number }): unknown;
}

const DEG = Math.PI / 180;
/** Fraction of the propeller race that reaches the rudder (velocity² increase). */
const RACE_FRACTION = 0.7;
/** Hull flow-straightening factor on the drift at the rudder (MMG γ_R ≈ 0.4–0.6). */
const FLOW_STRAIGHTENING = 0.5;
/** Rudder section zero-lift drag and span efficiency. */
const RUDDER_CD0 = 0.013;
const RUDDER_SPAN_EFFICIENCY = 0.9;
/** Drag coefficient of a sinking hull falling flat on its waterplane area. */
const SINK_DRAG_CD = 1.1;
/** Floodwater mass (fraction of displacement) beyond which a submarine can no longer hold depth. */
const SUB_FOUNDER_FRACTION = 0.01;
/** Variable-ballast capacity of a submarine as a fraction of her displacement. */
const BALLAST_FRACTION = 0.012;

export interface VesselOptions {
  /** Max columns of the local water patch. */
  patchColumns?: number;
  /** Weather wind acting on the windage and sails (none = still air). */
  wind?: WindProvider;
  /** Accumulate structural damage (default true). Off: health stays 1. */
  damage?: boolean;
  /** Number of watertight compartments (default: one per ~20 m of length, 4–7). */
  compartments?: number;
}

export interface VesselDiagnostics {
  substeps: number;
  /** Instantaneous wetted area [m²] and displaced volume [m³]. */
  wettedArea: number;
  displacedVolume: number;
  /** Pressure + cross-flow force/moment on the hull (body frame, about the CoG). */
  hullForce: Vec3;
  hullMoment: Vec3;
  /** Wetted-area-mean water particle velocity (body frame). */
  waterVelocity: Vec3;
  /** Largest relative entry velocity of slam-prone panels [m/s]. */
  slamVelocity: number;
  throttle: number;
  /** Ocean `column` calls made by this vessel's water patch so far. */
  waterColumnCalls: number;
  /** Submarines: hydroplane deflections [deg, + lifts up], CoG depth and commanded depth [m]. */
  bowPlaneDeg: number;
  sternPlaneDeg: number;
  depth: number;
  depthCmd: number;
  /** Variable-ballast water aboard [kg]. */
  ballastKg: number;
}

export interface VesselOffset {
  /** Extra CoG height [m]. */
  heave?: number;
  rollDeg?: number;
  pitchDeg?: number;
}

export class Vessel {
  readonly id: string;
  readonly definition: VesselDefinition;
  readonly hydro: HydroModel;
  /** Still-water equilibrium CoG height [m] and trim [rad] in this environment. */
  readonly equilibriumZ: number;
  readonly equilibriumTrim: number;
  /** Internal substeps per step at the last `step` call. */
  substeps = 1;

  private readonly water: LocalWater;
  private readonly hull: HullForces;
  /** Depth-keeping hydroplane controller (submarines only). */
  private readonly diver: DepthKeeper | null;
  private readonly planeOut: PlaneForce = { fz: 0, fx: 0 };
  private readonly autopilot = new Autopilot();
  /** Structural health (see `damage.ts`). */
  readonly damage: DamageModel;
  /** Watertight compartments and the water in them (see `flooding.ts`). */
  readonly flooding: FloodingState;
  private readonly floodLoads: FloodLoads = { fx: 0, fy: 0, fz: 0, mx: 0, my: 0, mz: 0 };
  private readonly floodInputs: FloodingStepInputs;
  /** Closed hull volume up to the deck [m³] and the still-water depth [m]. */
  private readonly hullVolume: number;
  private readonly seaDepth: number;
  /** Health lost to the slam in progress (a breach opens past a threshold). */
  private slamAccum = 0;
  private foundered = false;
  /** The sea and its seabed: a coast's shallows ground the keel (grounding.ts). */
  private readonly field: OceanField;
  /** Aground on a coast's seabed: a surface ship for the rest of the run, a submarine while she touches. */
  private grounded = false;
  /** Submarines: the ordered CoG depth [m]; a coast's seabed can hold the boat above it. */
  private depthOrder = 0;
  private readonly keelZ: number[] = KEEL_STATIONS.map(() => 0);
  private readonly keelSeabed: number[] = KEEL_STATIONS.map(() => 0);
  /** Anchor line at the hawse pipe (see `mooring.ts`). */
  readonly mooring: Mooring;
  private readonly mooringForce: MooringForce = { fx: 0, fy: 0, fz: 0 };
  private readonly s: RigidState;
  private q: Quat;
  private readonly gen = new Float64Array(6);
  private readonly acc = new Float64Array(6);
  private readonly rateMax: number;
  private readonly bodyBox: { min: Vec3; max: Vec3 };
  private readonly fp: Footprint = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  private readonly footprint: (t: number) => Footprint;

  // ---- commands & actuators
  private autopilotOn: boolean;
  private headingCmdDeg: number;
  private speedCmdKn: number;
  private rudderCmdDeg = 0;
  private throttleCmd = 0;
  private rudder = 0; // rad
  private thrust = 0; // N (effective)
  private throttle = 0;
  /** Thrust actually delivered at the last substep (after emergence loss) [N]. */
  private deliveredThrust = 0;
  private readonly resistance: ResistanceParams;
  private readonly wind: WindProvider | undefined;
  private readonly windSample = { u: 0, v: 0, speed: 0, squall: 0 };
  private readonly windageOut = emptyLoad();
  private readonly sailOut = emptyLoad();
  /** True wind at the vessel for the current step (world) [m/s]. */
  private windU = 0;
  private windV = 0;
  private sailSet = 0;
  private apparentX = 0;
  private apparentY = 0;
  private windForce = 0;
  /**
   * Sail centre of effort after the crew balances the helm with head sails and spanker: just
   * aft of the hull's centre of lateral resistance x = (N_v / Y_v) L (a little weather helm).
   */
  private readonly sailBalanceX: number;
  /** Aerodynamic constants of the fore-and-aft sail; scratch space for its loads and sheets. */
  private readonly foreAftAeros: SailAero[];
  private readonly foreAftOut: ForeAftLoad | null;
  private readonly sheets: Float64Array;
  private readonly jibIndex: number;
  private readonly apparentOut: ApparentWind = { speed: 0, beta: 0, x: 0, y: 0 };
  /** Heeling-moment reference: mean foil centroid z (the lateral-resistance height). */
  private readonly lateralZ: number;
  /** Righting moment of the vessel at the crew's heel limit [N·m] (sail-trimming allowance). */
  private readonly heelAllowance: number;
  /** Aerodynamic constants of the lateral foils; scratch for one foil force. */
  private readonly foilAeros: FoilAero[];
  private readonly foilOut: FoilForce = { fx: 0, fy: 0 };
  private jibDeg = 0;
  private mainAlphaDeg = 0;

  // ---- per-step outputs
  private slamming = false;
  private greenWater = false;
  private bowVz = 0;
  private bridgeVz = 0;
  private bowAccel = 0;
  private bridgeAccel = 0;
  private time = 0;
  private stepped = false;

  /**
   * Initialize at the configured position, heading, and speed, with calm-water floating trim.
   * Starts dry and deploys the configured mooring only when available at the field's depth.
   * A submarine starts at equilibrium depth; `config.depthM`, if supplied, sets a keel-depth
   * order through `command` for the controller to approach during subsequent steps.
   * A submarine's trim tanks are set for the water she is in: her mass is scaled by the ratio
   * of the environment's water density to the design density, so she is neutrally buoyant at her
   * design keel depth in any water the schema allows.
   * Errors from the wind provider propagate when initializing sails under autopilot.
   * @throws {RangeError} If the effective mass matrix is singular during hydrodynamic setup, or
   *   if a submarine is placed in water too shallow for her minimum keel depth plus the bottom
   *   clearance.
   */
  constructor(
    id: string,
    baseDefinition: VesselDefinition,
    config: Pick<
      VesselConfig,
      'x' | 'y' | 'headingDeg' | 'speedKn' | 'autopilot' | 'mooring' | 'depthM'
    >,
    field: OceanField,
    options: VesselOptions = {},
  ) {
    this.id = id;
    const rho = field.env.waterDensity;
    const definition = baseDefinition.submarine
      ? trimSubmarine(baseDefinition, rho)
      : baseDefinition;
    if (definition.submarine && !keelDepthRange(definition.draft, field.env.depth)) {
      throw new RangeError(
        `Water ${field.env.depth} m deep is too shallow for submarine "${id}": she needs ` +
          `${keelDepthRange(definition.draft, Infinity)!.min.toFixed(0)} m of keel depth and ` +
          '10 m of clearance under the keel.',
      );
    }
    this.definition = definition;
    this.wind = options.wind;
    this.damage = new DamageModel(definition.length, options.damage ?? true);
    const g = field.env.gravity;
    const hydro = buildHydroModel(definition, rho, g);
    this.hydro = hydro;
    this.flooding = new FloodingState(buildCompartments(definition, options.compartments), rho, g);
    this.hullVolume = meshVolume(definition.physicsHull).volume;
    this.seaDepth = field.env.depth;
    this.field = field;
    // Calm-water resistance parameters (the wetted area is the design value; the actual
    // instantaneous wetted area scales the force in `evaluate`).
    this.resistance = {
      wettedArea: definition.hydrostatics.wettedArea,
      length: hydro.lwl,
      formFactor: hydro.formFactor,
      rho,
      nu: hydro.nu,
      g,
    };
    const L = hydro.lwl;
    const def = definition;
    this.sailBalanceX =
      Math.abs(hydro.clarke.yv) > 1e-9 ? (hydro.clarke.nv / hydro.clarke.yv) * L - 0.03 * L : 0;
    this.foreAftAeros = def.foreAft
      ? def.foreAft.sails.map((sl) => sailAero(sl.kind, sl.aspect))
      : [];
    this.foreAftOut = def.foreAft ? emptyForeAftLoad(def.foreAft) : null;
    this.sheets = new Float64Array(def.foreAft?.sails.length ?? 0);
    this.jibIndex = def.foreAft ? def.foreAft.sails.findIndex((sl) => sl.kind === 'jib') : -1;
    this.foilAeros = def.foils.map(foilAero);
    this.lateralZ = def.foils.length
      ? def.foils.reduce((sum, f) => sum + f.zCe, 0) / def.foils.length
      : def.hydrostatics.centreOfBuoyancy.z;
    // Righting moment at the crew's heel limit, from the stored GZ curve: the linear design GM
    // does not represent a ballast boat's form stability near upright (the sloop's GM is
    // negative, but its righting arm at 25° is +0.3 m).
    const hz = def.hydrostatics;
    const k = Math.min(hz.gz.length - 1.01, HEEL_LIMIT_DEG / 5);
    const gzLimit =
      hz.gz[Math.floor(k)]! + (k - Math.floor(k)) * (hz.gz[Math.ceil(k)]! - hz.gz[Math.floor(k)]!);
    this.heelAllowance = hydro.mass * g * Math.max(0, gzLimit);

    // Equilibrium in this environment (water density may differ from the design density).
    const eq = solveFloating(def.physicsHull, def.mass / rho, 0, {
      z0: def.kg - def.draft,
      length: L,
    });
    this.equilibriumZ = eq.z;
    this.equilibriumTrim = eq.trim;
    this.diver = def.submarine
      ? new DepthKeeper(
          def.submarine,
          rho,
          hydro.mass + hydro.addedMass[14]!,
          hydro.iyy + hydro.addedMass[28]!,
          -eq.z,
          BALLAST_FRACTION * def.mass * g,
        )
      : null;
    this.depthOrder = this.diver?.depthCmd ?? 0;

    // Depth levels of the water patch: stretched towards the surface, down to the deepest a
    // hull point can reach when heeled or pitched.
    const H = 1.1 * Math.max(def.depth, def.beam / 2, def.draft * 1.5);
    const levels = [0, -0.06, -0.15, -0.3, -0.55, -1].map((f) => f * H);
    // A submarine can be ordered far deeper: extend the levels (doubling) to its deepest keel.
    const deepest = def.submarine ? 1.1 * (keelDepthRange(def.draft, this.seaDepth)?.max ?? 0) : 0;
    for (let z = H; z < deepest;) {
      z = Math.min(2 * z, deepest);
      levels.push(-z);
    }
    this.water = new LocalWater(
      field,
      levels,
      options.patchColumns ?? 280,
      Math.max(0.25, 0.012 * L),
    );
    this.floodInputs = {
      nx: 0,
      ny: 0,
      nz: 1,
      originZ: 0,
      outsideLevel: (_i, bx, by, bz) => {
        const st = this.s;
        const R = st.rot;
        return this.water.surface(
          st.px + R[0]! * bx + R[1]! * by + R[2]! * bz,
          st.py + R[3]! * bx + R[4]! * by + R[5]! * bz,
        );
      },
    };

    const slamMask = new Uint8Array(def.physicsHull.indices.length / 3);
    const pos = def.physicsHull.positions;
    const ix = def.physicsHull.indices;
    for (let t = 0; t < slamMask.length; t++) {
      const a = 3 * ix[3 * t]!;
      const b = 3 * ix[3 * t + 1]!;
      const c = 3 * ix[3 * t + 2]!;
      const cx = (pos[a]! + pos[b]! + pos[c]!) / 3;
      const ux = pos[b]! - pos[a]!;
      const uy = pos[b + 1]! - pos[a + 1]!;
      const vx = pos[c]! - pos[a]!;
      const vy = pos[c + 1]! - pos[a + 1]!;
      const ux2 = pos[b + 2]! - pos[a + 2]!;
      const vz = pos[c + 2]! - pos[a + 2]!;
      const sx = uy * vz - ux2 * vy;
      const sy = ux2 * vx - ux * vz;
      const sz = ux * vy - uy * vx;
      const nz = sz / (Math.hypot(sx, sy, sz) || 1);
      // Forward bottom panels (normal pointing downwards) in the fore 30 % of the waterline.
      slamMask[t] = cx > hydro.slamRegionX && nz < -0.3 ? 1 : 0;
    }
    this.hull = new HullForces(def.physicsHull, {
      rho,
      g,
      crossFlowCd: CROSS_FLOW_CD,
      slamMask,
      slamThreshold: hydro.slamThreshold,
      deckEdge: def.deckEdgeVertices,
    });

    const yaw = yawFromHeading(config.headingDeg);
    this.q = quatFromEuler(0, eq.trim, yaw);
    this.s = {
      px: config.x,
      py: config.y,
      pz: eq.z,
      rot: Float64Array.from(quatToMat3(this.q)),
      u: config.speedKn * KNOT,
      v: 0,
      w: 0,
      p: 0,
      q: 0,
      r: 0,
    };
    this.mooring = new Mooring(
      mooringGear(definition.mass, definition.length, rho, g, config.mooring?.kind === 'buoy'),
      field.env.depth,
      config.mooring?.kind ?? 'anchor',
    );
    this.mooring.mass = hydro.mass + hydro.addedMass[0]!;
    if (config.mooring) {
      const m = config.mooring;
      const hawse = this.hawse();
      this.dropAnchor(m.x ?? hawse.x, m.y ?? hawse.y, m.scope, m.length);
    }
    // With no order, hold the design keel depth, clamped like any order (the Inspector shows the
    // same clamped value), so shallow water never leaves the boat below its clearance.
    if (config.depthM !== undefined) this.command({ depthM: config.depthM });
    else if (def.submarine && this.seaDepth - BOTTOM_CLEARANCE < def.draft) {
      this.command({ depthM: def.draft });
    }
    this.autopilotOn = config.autopilot;
    this.headingCmdDeg = config.headingDeg;
    this.speedCmdKn = config.speedKn;
    if (definition.sails || definition.foreAft) {
      // Start with the canvas the crew would carry in this wind (the helmsman starts furled).
      let set = config.autopilot ? 1 : 0;
      if (this.wind && config.autopilot) {
        const w = { u: 0, v: 0, speed: 0 };
        this.wind.windAt(config.x, config.y, 0, w);
        set = reefedSet(w.speed);
      }
      this.sailSet = set;
    }
    if (this.autopilotOn) {
      // Start with the steady-state thrust for the initial speed (no start-up transient).
      const r = Math.min(1, Math.max(0, this.s.u / def.maxSpeed));
      this.throttle = r * r;
      this.thrust = this.throttle * def.propulsion.maxThrust;
    }

    // Fastest dynamics → substep size. Explicit damping terms need h·rate ≲ 0.5 for accuracy
    // (2 for stability); oscillators need h·ω ≲ 0.3.
    const A = hydro.addedMass;
    const uMax = def.maxSpeed;
    const rho2 = 0.5 * rho;
    const yawRate = (Math.abs(hydro.clarke.nr) * rho2 * L ** 4 * uMax) / (hydro.izz + A[35]!);
    const swayRate = (Math.abs(hydro.clarke.yv) * rho2 * L * L * uMax) / (hydro.mass + A[7]!);
    const heaveDamp = 2 * hydro.zetaHeave * hydro.omegaHeave;
    const rollDamp = (hydro.rollB0 + hydro.rollBLift * uMax) / (hydro.ixx + A[21]!);
    this.rateMax = Math.max(
      hydro.omegaHeave / 0.3,
      hydro.omegaRoll / 0.3,
      hydro.omegaPitch / 0.3,
      yawRate / 0.5,
      swayRate / 0.5,
      heaveDamp / 0.5,
      rollDamp / 0.5,
    );

    this.bodyBox = meshBounds(def.physicsHull);
    const margin = 0.03 * L + 0.5;
    this.footprint = (tTarget: number): Footprint => {
      const s = this.s;
      const R = s.rot;
      const dt = tTarget - this.time;
      // World velocity of the CoG.
      const vx = R[0]! * s.u + R[1]! * s.v + R[2]! * s.w;
      const vy = R[3]! * s.u + R[4]! * s.v + R[5]! * s.w;
      const cx = s.px + vx * dt;
      const cy = s.py + vy * dt;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      const b = this.bodyBox;
      for (let k = 0; k < 8; k++) {
        const x = k & 1 ? b.max.x : b.min.x;
        const y = k & 2 ? b.max.y : b.min.y;
        const z = k & 4 ? b.max.z : b.min.z;
        const wx = cx + R[0]! * x + R[1]! * y + R[2]! * z;
        const wy = cy + R[3]! * x + R[4]! * y + R[5]! * z;
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wy < minY) minY = wy;
        if (wy > maxY) maxY = wy;
      }
      // The patch is used for one more interval as the "previous" patch: pad by the distance
      // the vessel can travel meanwhile.
      const pad = margin + 2 * Math.hypot(vx, vy) * field.snapshotInterval;
      this.fp.minX = minX - pad;
      this.fp.maxX = maxX + pad;
      this.fp.minY = minY - pad;
      this.fp.maxY = maxY + pad;
      return this.fp;
    };
  }

  // ------------------------------------------------------------------ commands

  /**
   * Apply control orders. Repair restores health, seals breaches, clears foundering, and starts
   * pumping existing water; flooding orders stop pumps, while starting pumps seals breaches.
   * If combined, repair, flood, and pump orders take effect in that order. Dropping an already
   * deployed anchor adjusts its line length when a length or scope is supplied.
   * Submarine `depthM` orders keel depth below the mean surface [m], independently of
   * autopilot. It is clamped to `keelDepthRange`: between min(10 m, loaded draft) and sea depth
   * minus 10 m. Surface ships ignore depth orders.
   */
  command(cmd: VesselCommand): void {
    if (cmd.headingDeg !== undefined) this.headingCmdDeg = cmd.headingDeg;
    if (cmd.speedKn !== undefined) this.speedCmdKn = cmd.speedKn;
    if (cmd.rudderDeg !== undefined) this.rudderCmdDeg = cmd.rudderDeg;
    if (cmd.throttle !== undefined) this.throttleCmd = Math.max(-1, Math.min(1, cmd.throttle));
    if (cmd.depthM !== undefined && this.diver) {
      // Keel depth → CoG depth, within the physical limits: never shallower than the minimum
      // keel depth (crown clear of the swell), and the keel 10 m clear of the bottom.
      const d = this.definition;
      // The constructor rejects water too shallow for any order, so the range exists.
      const r = keelDepthRange(d.draft, this.seaDepth)!;
      this.depthOrder = Math.max(r.min, Math.min(r.max, cmd.depthM)) - d.kg;
      this.diver.depthCmd = this.depthOrder;
    }
    if (cmd.autopilot !== undefined && cmd.autopilot !== this.autopilotOn) {
      this.autopilotOn = cmd.autopilot;
      this.autopilot.reset();
    }
    if (cmd.repair) {
      this.damage.repair();
      // Damage control: plug the holes and pump the ship out.
      this.foundered = false;
      this.flooding.pumping = this.flooding.hasWater;
      this.flooding.seal();
    }
    if (cmd.flood) {
      const i = Math.round(cmd.flood.compartment);
      const d = this.definition;
      this.breachCompartment(i, cmd.flood.area ?? MANUAL_BREACH_FRACTION * d.beam * d.depth, 1);
      this.flooding.pumping = false;
    }
    if (cmd.pump !== undefined) {
      this.flooding.pumping = cmd.pump;
      if (cmd.pump) this.flooding.seal();
    }
    if (cmd.anchor === 'weigh') this.mooring.weigh();
    else if (cmd.anchor === 'drop') {
      if (this.mooring.deployed) {
        // Already down: pay out or heave in to the new length.
        if (cmd.anchorLength !== undefined || cmd.anchorScope !== undefined)
          this.mooring.length = this.lineLength(cmd.anchorScope ?? 5, cmd.anchorLength);
      } else {
        const hawse = this.hawse();
        this.dropAnchor(hawse.x, hawse.y, cmd.anchorScope ?? 5, cmd.anchorLength);
      }
    }
  }

  /** Hawse pipe at the bow (world) [m]. */
  private hawse(): { x: number; y: number; z: number } {
    const s = this.s;
    const R = s.rot;
    const b = this.definition.points.bow;
    return {
      x: s.px + R[0]! * b.x + R[2]! * b.z,
      y: s.py + R[3]! * b.x + R[5]! * b.z,
      z: s.pz + R[6]! * b.x + R[8]! * b.z,
    };
  }

  /** Requested line length [m], or scope times depth, raised to 1.05 depths then capped by gear. */
  private lineLength(scope: number, length?: number): number {
    const m = this.mooring;
    return length === undefined
      ? m.lengthForScope(scope)
      : Math.min(m.gear.capacity, Math.max(1.05 * this.seaDepth, length));
  }

  /** Put the anchor (or buoy) down at (x, y) with the chain paid out; refused in water too deep. */
  private dropAnchor(x: number, y: number, scope: number, length?: number): void {
    if (!this.mooring.available) return;
    this.mooring.deploy(x, y, this.lineLength(scope, length));
  }

  /**
   * Open a breach of `area` m² in compartment `i`: `side` is +1 for port, −1 for starboard,
   * or 0 for the bottom. Side breaches sit half a design draft below the design waterline;
   * bottom breaches sit 0.1 draft above the floor. Positions are clamped to the compartment.
   * Missing compartments are ignored.
   */
  private breachCompartment(i: number, area: number, side: number): void {
    const c = this.flooding.compartments[i];
    if (!c) return;
    const d = this.definition;
    const z =
      side === 0 ? c.zFloor + 0.1 * d.draft : Math.max(c.zFloor, d.draft - d.kg - 0.5 * d.draft);
    this.flooding.breach(i, area, side * c.halfBeam, z);
  }

  /**
   * Collision response from the simulation: an impulse [N·s] and a separating displacement [m],
   * both horizontal in the world frame, applied to the CoG (no angular part).
   */
  applyCollision(impulse: { x: number; y: number }, push: { x: number; y: number }): void {
    const s = this.s;
    const R = s.rot;
    const dvx = impulse.x / this.definition.mass;
    const dvy = impulse.y / this.definition.mass;
    // World → body: ν += Rᵀ Δv.
    s.u += R[0]! * dvx + R[3]! * dvy;
    s.v += R[1]! * dvx + R[4]! * dvy;
    s.w += R[2]! * dvx + R[5]! * dvy;
    s.px += push.x;
    s.py += push.y;
  }

  /**
   * Remove `amount` of health (no-op when damage is off). Collisions of at least
   * `COLLISION_BREACH_MIN` also breach the compartment and side nearest `at`, when supplied.
   * `at` is the horizontal contact position in world coordinates [m].
   */
  applyDamage(amount: number, cause: DamageCause, at?: { x: number; y: number }): void {
    this.damage.damage(amount, cause);
    // A hard collision holes the compartment nearest the impact, on the side that was hit.
    if (cause === 'collision' && this.damage.enabled && amount >= COLLISION_BREACH_MIN && at) {
      const s = this.s;
      const R = s.rot;
      const dx = at.x - s.px;
      const dy = at.y - s.py;
      const bx = R[0]! * dx + R[3]! * dy;
      const by = R[1]! * dx + R[4]! * dy;
      const d = this.definition;
      this.breachCompartment(
        this.flooding.compartmentAt(bx),
        COLLISION_BREACH_PER_DAMAGE * d.beam * d.depth * amount,
        by >= 0 ? 1 : -1,
      );
    }
  }

  /** Horizontal hull footprint and momentum data for collision tests (world frame). */
  hullFootprint(): HullFootprint {
    const s = this.s;
    const R = s.rot;
    const def = this.definition;
    const fl = Math.hypot(R[0]!, R[3]!) || 1;
    // Vertical extent of the rotated body box: a pitched submarine reaches above and below its
    // level-trim range.
    const b = this.bodyBox;
    const zc =
      s.pz +
      (R[6]! * (b.min.x + b.max.x) + R[7]! * (b.min.y + b.max.y) + R[8]! * (b.min.z + b.max.z)) / 2;
    const zh =
      (Math.abs(R[6]!) * (b.max.x - b.min.x) +
        Math.abs(R[7]!) * (b.max.y - b.min.y) +
        Math.abs(R[8]!) * (b.max.z - b.min.z)) /
      2;
    return {
      x: s.px,
      y: s.py,
      fx: R[0]! / fl,
      fy: R[3]! / fl,
      halfLength: def.length / 2,
      halfBeam: def.beam / 2,
      zMin: zc - zh,
      zMax: zc + zh,
      mass: def.mass,
      vx: R[0]! * s.u + R[1]! * s.v + R[2]! * s.w,
      vy: R[3]! * s.u + R[4]! * s.v + R[5]! * s.w,
    };
  }

  /** Displace the vessel from its current state (used for decay tests and scripted starts). */
  applyOffset(offset: VesselOffset): void {
    this.s.pz += offset.heave ?? 0;
    const e = quatToEuler(this.q);
    this.q = quatFromEuler(
      e.roll + (offset.rollDeg ?? 0) * DEG,
      e.pitch + (offset.pitchDeg ?? 0) * DEG,
      e.yaw,
    );
    this.s.rot.set(quatToMat3(this.q));
  }

  // ------------------------------------------------------------------ stepping

  /**
   * Advance motion, controls, damage, flooding, and mooring from `t` to `t + dt` [s].
   * Does nothing unless `dt` is positive.
   * Errors from the wind provider propagate.
   * @throws {RangeError} If water-patch sampling detects non-finite vessel bounds.
   */
  step(dt: number, t: number): void {
    if (!(dt > 0)) return;
    if (this.grounded && !this.diver) {
      this.holdAground(t + dt);
      // The hull is held, but water still comes in through a breach and goes out by the pumps.
      this.stepFlooding(dt, false, 0);
      return;
    }
    const def = this.definition;
    const prop = def.propulsion;
    const s = this.s;
    this.time = t;

    // ---- control (once per step)
    const uThroughWater = s.u - this.hull.waterU;
    let rudderTarget: number;
    let throttleTarget: number;
    if (this.autopilotOn) {
      const yaw = quatToEuler(this.q).yaw;
      const yawErr = wrapAngle(yawFromHeading(this.headingCmdDeg) - yaw);
      rudderTarget = this.autopilot.rudder(
        yawErr,
        s.r,
        uThroughWater,
        this.hydro.lwl,
        prop.maxRudderDeg * DEG,
        dt,
      );
      throttleTarget = this.autopilot.throttle(
        this.speedCmdKn * KNOT,
        uThroughWater,
        def.maxSpeed,
        dt,
      );
    } else {
      rudderTarget = this.rudderCmdDeg * DEG;
      throttleTarget = this.throttleCmd;
    }
    // Submarine: hydroplanes follow the depth and pitch controller (once per step).
    if (this.diver) {
      const R0 = s.rot;
      this.diver.depthCmd = this.coastDepthCmd();
      this.diver.update(
        {
          depth: -s.pz,
          rise: R0[6]! * s.u + R0[7]! * s.v + R0[8]! * s.w,
          pitch: quatToEuler(this.q).pitch,
          pitchRate: s.q,
          speed: uThroughWater,
        },
        dt,
      );
    }
    // ---- weather: true wind at the CoG for this step
    if (this.wind) {
      this.wind.windAt(s.px, s.py, t, this.windSample);
      this.windU = this.windSample.u;
      this.windV = this.windSample.v;
    }
    if (def.sails || def.foreAft) {
      // The engine-less ship sets canvas instead of throttle; the autopilot crew reefs as the
      // apparent wind rises, a helmsman (autopilot off) carries whatever is ordered.
      const R0 = s.rot;
      const ax = this.windU - (R0[0]! * s.u + R0[1]! * s.v);
      const ay = this.windV - (R0[3]! * s.u + R0[4]! * s.v);
      const apparent = Math.hypot(ax, ay);
      const target = Math.max(0, Math.min(1, throttleTarget));
      // Damaged rigging carries less canvas (none once disabled).
      const intact = thrustFactor(this.damage.health);
      const wanted = Math.min(
        intact,
        this.autopilotOn ? Math.min(target, reefedSet(apparent)) : target,
      );
      // Setting or taking in sail takes time (~20 s for the full plan).
      this.sailSet = rateLimit(this.sailSet, wanted, 0.05, dt);
    }
    // Damage: weakened steering gear below 25 % health; a disabled ship's rudder trails
    // amidships and its engine stops.
    const health = this.damage.health;
    const steer = steeringFactor(health);
    const maxR = prop.maxRudderDeg * DEG * Math.max(steer, 0.2);
    rudderTarget = health > 0 ? Math.max(-maxR, Math.min(maxR, rudderTarget)) : 0;
    const rudderRate = prop.rudderRateDeg * DEG * Math.max(steer, 0.2);
    this.rudder = rateLimit(this.rudder, rudderTarget, rudderRate, dt);
    this.throttle = throttleTarget;
    const power = thrustFactor(health);
    const thrustCmd =
      power *
      (throttleTarget >= 0
        ? throttleTarget * prop.maxThrust
        : throttleTarget * prop.maxThrust * prop.asternFraction);
    if (power > 0) {
      this.thrust += (thrustCmd - this.thrust) * (1 - Math.exp(-dt / prop.thrustTimeConstant));
    } else {
      this.thrust = 0;
    }

    // ---- dynamics with substeps
    const n = Math.min(32, Math.max(1, Math.ceil(dt * this.rateMax)));
    this.substeps = n;
    const h = dt / n;
    let slam = false;
    let green = false;
    let greenDepth = 0;
    const M = this.hydro.massInverse;
    for (let k = 0; k < n; k++) {
      const tk = t + k * h;
      this.time = tk;
      this.evaluate(tk);
      slam ||= this.hull.slamming;
      green ||= this.hull.greenWater;
      greenDepth = Math.max(greenDepth, this.hull.greenWaterDepth);
      const f = this.gen;
      const a = this.acc;
      for (let i = 0; i < 6; i++) {
        let sum = 0;
        for (let j = 0; j < 6; j++) sum += M[i * 6 + j]! * f[j]!;
        a[i] = sum;
      }
      // Symplectic Euler: velocities first …
      s.u += h * a[0]!;
      s.v += h * a[1]!;
      s.w += h * a[2]!;
      s.p += h * a[3]!;
      s.q += h * a[4]!;
      s.r += h * a[5]!;
      // … then position (world velocity with the new body velocity) and attitude.
      const R = s.rot;
      s.px += h * (R[0]! * s.u + R[1]! * s.v + R[2]! * s.w);
      s.py += h * (R[3]! * s.u + R[4]! * s.v + R[5]! * s.w);
      s.pz += h * (R[6]! * s.u + R[7]! * s.v + R[8]! * s.w);
      this.q = integrateQuat(this.q, { x: s.p, y: s.q, z: s.r }, h);
      writeRot(this.q, s.rot);
    }
    this.time = t + dt;
    this.slamming = slam;
    this.greenWater = green;
    // ---- a coast's seabed under the keel (the open sea has none to meet)
    if (this.field.coast) {
      const clearance = this.keelClearanceNow();
      if (this.diver) {
        // A submarine rests on the bottom and can always rise off it again.
        this.grounded = clearance < 0;
        if (this.grounded) this.restOnSeabed(clearance);
      } else if (this.foundered) {
        // A wreck settles on the bottom through the flooding below; she is not aground.
        this.grounded = false;
      } else if (clearance < 0) {
        this.grounded = true;
        this.s.pz -= clearance; // rest on the seabed, not in it
        this.holdAground(t + dt);
        return;
      }
    }

    // ---- point accelerations (kinematic, gravity excluded)
    const bowVz = this.pointVerticalVelocity(def.points.bow);
    const bridgeVz = this.pointVerticalVelocity(def.points.bridge);
    if (this.stepped) {
      this.bowAccel = (bowVz - this.bowVz) / dt;
      this.bridgeAccel = (bridgeVz - this.bridgeVz) / dt;
    }
    this.bowVz = bowVz;
    this.bridgeVz = bridgeVz;
    this.stepped = true;

    // ---- the anchor drags when the pull is beyond its holding
    this.mooring.step(dt);

    // ---- structural damage from this step's seaway and weather
    const healthBefore = this.damage.health;
    this.damage.step({
      dt,
      slamming: slam,
      bowAccel: this.bowAccel,
      greenWaterDepth: greenDepth,
      windSpeed: Math.hypot(this.windU, this.windV),
      heelDeg: this.heelDeg,
      capsized: this.capsized,
    });

    // ---- flooding: water through the breaches, slam breaches, foundering, the seabed
    this.stepFlooding(dt, slam, healthBefore - this.damage.health);
  }

  /**
   * Advance flooding and foundering over `dt` [s]; `healthLost` is this step's health decrease.
   * Accumulates slamming damage for bow breaches and constrains foundered hulls to the seabed.
   * A submarine founders when floodwater mass exceeds 1 % of its intact mass.
   */
  private stepFlooding(dt: number, slam: boolean, healthLost: number): void {
    const fl = this.flooding;
    const R = this.s.rot;
    const d = this.definition;
    // A heavy slam punches a hole in the forefoot (the bow compartment's bottom).
    if (slam && this.damage.enabled) {
      if (this.damage.cause === 'slamming' && healthLost > 0) {
        this.slamAccum += healthLost;
        if (this.slamAccum >= SLAM_BREACH_MIN)
          this.breachCompartment(0, SLAM_BREACH_PER_DAMAGE * d.beam * d.depth * healthLost, 0);
      }
    } else if (!slam) {
      this.slamAccum = 0;
    }
    if (fl.breached || fl.pumping) {
      const inp = this.floodInputs;
      inp.nx = R[6]!;
      inp.ny = R[7]!;
      inp.nz = R[8]!;
      inp.originZ = this.s.pz;
      fl.step(dt, inp);
    }
    // Fully under with water aboard: foundered (health 0 through the usual path).
    // A submarine is always under: she founders once the floodwater outweighs what her planes
    // can hold (1 % of her displacement).
    const sunk = d.submarine
      ? fl.totalMass > SUB_FOUNDER_FRACTION * d.mass
      : this.hull.volume >= FOUNDER_FRACTION * this.hullVolume;
    if (!fl.hasWater) this.foundered = false;
    else if (!this.foundered && sunk) {
      this.foundered = true;
      this.damage.damage(this.damage.health, 'flooding');
    }
    if (this.foundered) this.settleOnSeabed();
  }

  /**
   * A submarine's depth order for this step: as ordered, but over a coast's seabed no deeper
   * than {@link BOTTOM_CLEARANCE} above the bottom under her (and never above her shallowest).
   */
  private coastDepthCmd(): number {
    if (!this.field.coast) return this.depthOrder;
    const d = this.definition;
    const floor = this.field.seabedDepth(this.s.px, this.s.py);
    const keel = Math.max(keelDepthRange(d.draft, Infinity)!.min, floor - BOTTOM_CLEARANCE);
    return Math.min(this.depthOrder, keel - d.kg);
  }

  /** Lift a submarine whose keel is `clearance` (< 0) into the seabed and stop her sinking. */
  private restOnSeabed(clearance: number): void {
    const s = this.s;
    const R = s.rot;
    s.pz -= clearance;
    const rise = R[6]! * s.u + R[7]! * s.v + R[8]! * s.w;
    if (rise < 0) {
      s.u -= rise * R[6]!;
      s.v -= rise * R[7]!;
      s.w -= rise * R[8]!;
    }
  }

  /** Least keel height above the seabed over the keel stations [m] (grounding.ts). */
  private keelClearanceNow(): number {
    const s = this.s;
    const R = s.rot;
    const b = this.bodyBox;
    for (let i = 0; i < KEEL_STATIONS.length; i++) {
      const x = b.min.x + KEEL_STATIONS[i]! * (b.max.x - b.min.x);
      const z = b.min.z;
      this.keelZ[i] = s.pz + R[6]! * x + R[8]! * z;
      this.keelSeabed[i] = this.field.seabedDepth(
        s.px + R[0]! * x + R[2]! * z,
        s.py + R[3]! * x + R[5]! * z,
      );
    }
    return keelClearance(this.keelZ, this.keelSeabed);
  }

  /** Stopped dead on the seabed: no motion, no thrust, nothing happening this step. */
  private holdAground(time: number): void {
    const s = this.s;
    s.u = s.v = s.w = s.p = s.q = s.r = 0;
    this.time = time;
    this.thrust = 0;
    this.slamming = false;
    this.greenWater = false;
    this.bowAccel = 0;
    this.bridgeAccel = 0;
  }

  /** Lift a hull penetrating the seabed until its bounds clear it and remove downward velocity. */
  private settleOnSeabed(): void {
    const s = this.s;
    const R = s.rot;
    const b = this.bodyBox;
    let low = Infinity;
    for (let k = 0; k < 8; k++) {
      const x = k & 1 ? b.max.x : b.min.x;
      const y = k & 2 ? b.max.y : b.min.y;
      const z = k & 4 ? b.max.z : b.min.z;
      low = Math.min(low, s.pz + R[6]! * x + R[7]! * y + R[8]! * z);
    }
    const bottom = -this.field.seabedDepth(s.px, s.py);
    if (low >= bottom) return;
    s.pz += bottom - low;
    // Remove the downward velocity into the bottom and spin down.
    const vz = R[6]! * s.u + R[7]! * s.v + R[8]! * s.w;
    if (vz < 0) {
      s.u -= vz * R[6]!;
      s.v -= vz * R[7]!;
      s.w -= vz * R[8]!;
    }
  }

  /** Heel beyond the angle of vanishing stability or inverted. */
  get capsized(): boolean {
    const heel = this.heelDeg;
    return heel > 90 || heel > this.definition.hydrostatics.avsDeg;
  }

  private pointVerticalVelocity(r: Vec3): number {
    const s = this.s;
    const vx = s.u + s.q * r.z - s.r * r.y;
    const vy = s.v + s.r * r.x - s.p * r.z;
    const vz = s.w + s.p * r.y - s.q * r.x;
    const R = s.rot;
    return R[6]! * vx + R[7]! * vy + R[8]! * vz;
  }

  /** Generalised force (body frame, about the CoG) at the current state into `this.gen`. */
  private evaluate(t: number): void {
    const s = this.s;
    const R = s.rot;
    const hy = this.hydro;
    const def = this.definition;
    const prop = def.propulsion;
    const rho = hy.rho;
    const g = hy.g;
    const water = this.water;
    water.update(t, this.footprint);

    // 1. Pressure integration + cross-flow drag over the wetted hull.
    const hull = this.hull;
    hull.compute(s, water);
    let fx = hull.fx;
    let fy = hull.fy;
    let fz = hull.fz;
    let mx = hull.mx;
    let my = hull.my;
    let mz = hull.mz;

    // 2. Relative-motion strip forces: diffraction (A·a_water) and radiation damping.
    const nS = hy.stripX.length;
    const a11PerStrip = hy.addedMass[0]! / nS;
    for (let i = 0; i < nS; i++) {
      const x = hy.stripX[i]!;
      const z = hy.stripZ[i]!;
      const wx = s.px + R[0]! * x + R[2]! * z;
      const wy = s.py + R[3]! * x + R[5]! * z;
      const wz = s.pz + R[6]! * x + R[8]! * z;
      const eta = water.surface(wx, wy);
      const depthBelow = eta - wz; // depth of the sample point
      const draft = hy.stripDraft[i]!;
      const imm = stripImmersion(hy, z, draft, depthBelow);
      if (imm <= 0) continue;
      water.fluidBelow(wx, wy, Math.min(wz, eta - 0.01 * draft), eta, true);
      // Water velocity/acceleration → body frame.
      const ww = R[2]! * water.u + R[5]! * water.v + R[8]! * water.w;
      const au = R[0]! * water.au + R[3]! * water.av + R[6]! * water.aw;
      const av = R[1]! * water.au + R[4]! * water.av + R[7]! * water.aw;
      const aw = R[2]! * water.au + R[5]! * water.av + R[8]! * water.aw;
      // Vertical (body) velocity of the strip point r = (x, 0, z): w + p·0 − q·x.
      const pw = s.w - s.q * x;
      const sfz = imm * (hy.stripA33[i]! * aw + hy.stripB33[i]! * (ww - pw));
      const sfy = imm * hy.stripA22[i]! * av;
      const sfx = imm * a11PerStrip * au;
      fx += sfx;
      fy += sfy;
      fz += sfz;
      // No roll moment from the sway force: the effective mass matrix carries the sway added mass
      // at the CoG (no sway–roll coupling), so the water's push on it has to act there too, or a
      // long beam wave would hold her half upright instead of leaning her with its surface.
      my += z * sfx - x * sfz; // r × f with r = (x, 0, z)
      mz += x * sfy;
    }

    // 3. Viscous surge resistance (ITTC-57 + form factor + C_A + C_R) on the wetted surface.
    const ur = s.u - hull.waterU;
    const vr = s.v - hull.waterV;
    if (hull.wettedArea > 0) {
      const ct = resistanceCoefficient(ur, this.resistance);
      const res = 0.5 * rho * hull.wettedArea * ur * Math.abs(ur) * ct;
      fx -= res;
      my -= hull.wetZ * res;
      mz += hull.wetY * res;
    }

    // 4. Linear manoeuvring derivatives (Clarke et al. 1983), scaled by submergence.
    const speed = Math.hypot(ur, vr);
    const sub = Math.min(1.2, hull.volume / (def.mass / rho));
    if (speed > 1e-3 && sub > 0) {
      const L = hy.lwl;
      const c = hy.clarke;
      const yH = 0.5 * rho * L * L * speed * (c.yv * vr + c.yr * L * s.r) * sub;
      const nH = 0.5 * rho * L * L * L * speed * (c.nv * vr + c.nr * L * s.r) * sub;
      fy += yH;
      mz += nH;
      mx += -hy.lateralZ * yH;
    }

    // 4b. Lateral foils (fin keel): lift and drag from the water flow at the foil centre,
    // scaled by submergence like the rudder (the flow is the same water-relative velocity
    // the hull resistance sees, plus the rotation-induced lateral velocity at the foil).
    if (sub > 0) {
      const im = Math.min(1, Math.max(0, sub));
      for (let i = 0; i < def.foils.length; i++) {
        const f = def.foils[i]!;
        const u = ur + s.q * f.zCe;
        const vEff = vr + s.r * f.xCe - s.p * f.zCe;
        const ff = foilForce(u, vEff, f.area, this.foilAeros[i]!, rho, this.foilOut);
        fx += im * ff.fx;
        fy += im * ff.fy;
        mx += -f.zCe * (im * ff.fy);
        my += f.zCe * (im * ff.fx);
        mz += f.xCe * (im * ff.fy);
      }
    }

    // 5. Roll damping (Ikeda-type: linear + speed-dependent lift + quadratic).
    const bRoll = hy.rollB0 + hy.rollBLift * Math.abs(ur) + hy.rollBQuad * Math.abs(s.p);
    mx -= bRoll * s.p * Math.min(1, sub);

    // 6. Propeller thrust with emergence loss.
    const pp = def.points.propeller;
    const ppx = s.px + R[0]! * pp.x + R[1]! * pp.y + R[2]! * pp.z;
    const ppy = s.py + R[3]! * pp.x + R[4]! * pp.y + R[5]! * pp.z;
    const ppz = s.pz + R[6]! * pp.x + R[7]! * pp.y + R[8]! * pp.z;
    const immersion = water.surface(ppx, ppy) - ppz;
    const beta = thrustImmersionFactor(immersion / (0.5 * prop.propellerDiameter));
    const thrust = this.thrust * beta;
    this.deliveredThrust = thrust;
    fx += thrust;
    my += pp.z * thrust;
    mz -= pp.y * thrust;

    // 7. Rudder: lift from aspect ratio with stall, inflow = hull wake + propeller race.
    const rp = def.points.rudder;
    const uR = ur + s.q * rp.z - s.r * rp.y;
    const vR = vr + s.r * rp.x - s.p * rp.z;
    const uA = uR * (1 - prop.wakeFraction);
    const dp = prop.propellerDiameter;
    const race = thrust > 0 ? (RACE_FRACTION * 8 * thrust) / (rho * Math.PI * dp * dp) : 0;
    const uEff2 = uA * uA + race;
    const uEff = uA >= 0 || race > 0 ? Math.sqrt(uEff2) : -Math.sqrt(uEff2);
    const vEff = FLOW_STRAIGHTENING * vR;
    const v2 = uEff * uEff + vEff * vEff;
    if (v2 > 1e-8) {
      const ahead = uEff >= 0;
      const alpha = ahead
        ? this.rudder + Math.atan2(vEff, uEff)
        : this.rudder - Math.atan2(vEff, -uEff);
      const cl = rudderLift(alpha, hy.rudderLiftSlope);
      const q = 0.5 * rho * prop.rudderArea * v2;
      const lift = (ahead ? -1 : 1) * q * cl;
      const drag =
        q *
        (RUDDER_CD0 + (cl * cl) / (Math.PI * prop.rudderAspectRatio * RUDDER_SPAN_EFFICIENCY)) *
        Math.sign(uEff);
      const rIm = Math.min(1, Math.max(0, sub));
      const rfx = -drag * rIm;
      const rfy = lift * rIm;
      fx += rfx;
      fy += rfy;
      mx += -rp.z * rfy;
      my += rp.z * rfx;
      mz += rp.x * rfy - rp.y * rfx;
    }

    // 7b. Submarine hydroplanes: lift and drag at the bow and stern plane centres, with the
    // plane's own heave/pitch damping from the vertical velocity of the water relative to it.
    const diver = this.diver;
    if (diver && def.submarine) {
      const planes = [
        [def.submarine.bowPlanes, diver.bow],
        [def.submarine.sternPlanes, diver.stern],
      ] as const;
      for (const [p, delta] of planes) {
        const w = s.w - s.q * p.x + s.p * 0 - hull.waterW;
        const pf = planeForce(p, delta, ur + s.q * p.z, w, rho, this.planeOut);
        fx += pf.fx;
        fz += pf.fz;
        my += p.z * pf.fx - p.x * pf.fz;
      }
    }

    // 8. Wind on the windage and the sails (relative air velocity in the body frame).
    if (this.wind) {
      const shipX = R[0]! * s.u + R[1]! * s.v + R[2]! * s.w;
      const shipY = R[3]! * s.u + R[4]! * s.v + R[5]! * s.w;
      const ax = this.windU - shipX;
      const ay = this.windV - shipY;
      const vax = R[0]! * ax + R[3]! * ay;
      const vay = R[1]! * ax + R[4]! * ay;
      this.apparentX = vax;
      this.apparentY = vay;
      const wl = windageLoad(def.windage, hy.lwl, vax, vay, this.windageOut);
      fx += wl.fx;
      fy += wl.fy;
      mx += wl.mx;
      my += wl.my;
      mz += wl.mz;
      let tx = wl.fx;
      let ty = wl.fy;
      const heelCos = Math.max(0, R[8]!);
      const heelFactor = heelCos * heelCos;
      if (def.sails) {
        const sl = sailLoad(
          def.sails,
          vax,
          vay,
          this.sailSet,
          heelFactor,
          this.sailOut,
          this.sailBalanceX,
        );
        fx += sl.fx;
        fy += sl.fy;
        mx += sl.mx;
        my += sl.my;
        mz += sl.mz;
        tx += sl.fx;
        ty += sl.fy;
      }
      if (def.foreAft && this.foreAftOut) {
        // Apparent wind in the heading frame (x along the heading, y to port), auto-trimmed
        // sheets once per substep, then the heading-frame forces at the sails' body-frame
        // application points — the same slots the square-rig load fills above.
        const aw = apparentWind(
          this.windU,
          this.windV,
          shipX,
          shipY,
          R[0]!,
          R[3]!,
          this.apparentOut,
        );
        autoTrim(
          def.foreAft,
          this.foreAftAeros,
          aw,
          this.sailSet,
          heelFactor,
          this.lateralZ,
          this.heelAllowance,
          this.sheets,
        );
        const sl = foreAftLoad(
          def.foreAft,
          this.foreAftAeros,
          aw,
          this.sheets,
          this.sailSet,
          heelFactor,
          this.foreAftOut,
        );
        fx += sl.fx;
        fy += sl.fy;
        for (const it of sl.items) {
          mx += -it.pz * it.fy;
          my += it.pz * it.fx;
          mz += it.px * it.fy - it.py * it.fx;
        }
        const rg = sl.rig;
        mx += -rg.pz * rg.fy;
        my += rg.pz * rg.fx;
        mz += rg.px * rg.fy - rg.py * rg.fx;
        tx += sl.fx;
        ty += sl.fy;
        this.jibDeg = this.jibIndex >= 0 ? this.sheets[this.jibIndex]! / DEG : 0;
        const mainIndex = def.foreAft.sails.findIndex((sail) => sail.kind === 'main');
        this.mainAlphaDeg = mainIndex >= 0 ? sl.items[mainIndex]!.alpha / DEG : 0;
        this.sailOut.braceDeg = mainIndex >= 0 ? this.sheets[mainIndex]! / DEG : 0;
      }
      this.windForce = Math.hypot(tx, ty);
    }

    // 9. Gravity (world −z) in the body frame; a submarine adds her variable-ballast weight.
    const mg = hy.mass * g + (diver ? diver.ballastForce : 0);
    fx -= mg * R[6]!;
    fy -= mg * R[7]!;
    fz -= mg * R[8]!;

    // 9b. Weight of the floodwater, acting at the centroid of the (levelled) water in each
    // compartment.
    if (this.flooding.hasWater) {
      const fw = this.flooding.loads(R[6]!, R[7]!, R[8]!, this.floodLoads);
      fx += fw.fx;
      fy += fw.fy;
      fz += fw.fz;
      mx += fw.mx;
      my += fw.my;
      mz += fw.mz;
    }

    // 9a. Anchor line pulling at the hawse pipe: the catenary force (world) taken to the body
    // frame, with its moment about the CoG.
    if (this.mooring.deployed) {
      const b = def.points.bow;
      const fm = this.mooring.force(
        s.px + R[0]! * b.x + R[2]! * b.z,
        s.py + R[3]! * b.x + R[5]! * b.z,
        s.pz + R[6]! * b.x + R[8]! * b.z,
        this.mooringForce,
        R[0]! * s.u + R[1]! * s.v + R[2]! * s.w,
        R[3]! * s.u + R[4]! * s.v + R[5]! * s.w,
      );
      const lx = R[0]! * fm.fx + R[3]! * fm.fy + R[6]! * fm.fz;
      const ly = R[1]! * fm.fx + R[4]! * fm.fy + R[7]! * fm.fz;
      const lz = R[2]! * fm.fx + R[5]! * fm.fy + R[8]! * fm.fz;
      fx += lx;
      fy += ly;
      fz += lz;
      mx += -b.z * ly;
      my += b.z * lx - b.x * lz;
      mz += b.x * ly;
    }

    // 9c. A sunken hull falls at a terminal speed set by its plan area (bluff-body drag).
    if (this.foundered) {
      // Falls flat on its plan area (a submarine's waterplane is just its sail).
      const plan = def.submarine
        ? def.submarine.hullDiameter * def.submarine.hullLength * 0.7
        : def.hydrostatics.waterplaneArea;
      fz -= 0.5 * rho * SINK_DRAG_CD * plan * s.w * Math.abs(s.w);
    }

    // 10. Coriolis/centripetal (translational, rigid + added mass) and gyroscopic terms.
    const A = hy.addedMass;
    const ax = (hy.mass + A[0]!) * s.u;
    const ay = (hy.mass + A[7]!) * s.v;
    const az = (hy.mass + A[14]!) * s.w;
    fx -= s.q * az - s.r * ay;
    fy -= s.r * ax - s.p * az;
    fz -= s.p * ay - s.q * ax;
    const hx = (hy.ixx + A[21]!) * s.p;
    const hY = (hy.iyy + A[28]!) * s.q;
    const hz = (hy.izz + A[35]!) * s.r;
    mx -= s.q * hz - s.r * hY;
    my -= s.r * hx - s.p * hz;
    mz -= s.p * hY - s.q * hx;

    const f = this.gen;
    f[0] = fx;
    f[1] = fy;
    f[2] = fz;
    f[3] = mx;
    f[4] = my;
    f[5] = mz;
  }

  // ------------------------------------------------------------------ outputs

  get kinematics(): VesselKinematics {
    const s = this.s;
    const R = s.rot;
    return {
      position: { x: s.px, y: s.py, z: s.pz },
      attitude: { ...this.q },
      velocity: {
        x: R[0]! * s.u + R[1]! * s.v + R[2]! * s.w,
        y: R[3]! * s.u + R[4]! * s.v + R[5]! * s.w,
        z: R[6]! * s.u + R[7]! * s.v + R[8]! * s.w,
      },
      angularVelocity: { x: s.p, y: s.q, z: s.r },
    };
  }

  /** Heel angle: angle between the body z axis and the vertical [deg]. */
  get heelDeg(): number {
    return Math.acos(Math.max(-1, Math.min(1, this.s.rot[8]!))) / DEG;
  }

  /** Snapshot motion, control, damage, flooding, and mooring readings for the UI and recorder. */
  telemetry(): VesselTelemetry {
    const k = this.kinematics;
    const e = quatToEuler(this.q);
    const rigged = this.definition.foreAft !== null;
    // Track through the water (hull-relative velocity in the body frame); the leeway angle is
    // its drift angle (+ = drifting to port).
    const ur = this.s.u - this.hull.waterU;
    const vr = this.s.v - this.hull.waterV;
    const windSpeed = Math.hypot(this.windU, this.windV);
    // Velocity made good to windward: minus the component of the CoG velocity along the wind.
    const vmgKn =
      rigged && windSpeed > 1e-6
        ? -(k.velocity.x * this.windU + k.velocity.y * this.windV) / windSpeed / KNOT
        : 0;
    return {
      ...k,
      id: this.id,
      rollDeg: e.roll / DEG,
      pitchDeg: e.pitch / DEG,
      headingDeg: headingFromYaw(e.yaw),
      heave: this.s.pz - this.equilibriumZ,
      speedKn: Math.hypot(k.velocity.x, k.velocity.y) / KNOT,
      rudderDeg: this.rudder / DEG,
      thrust: this.deliveredThrust,
      bowAccel: this.bowAccel,
      bridgeAccel: this.bridgeAccel,
      submergence: this.hull.volume / (this.definition.mass / this.hydro.rho),
      slamming: this.slamming,
      greenWater: this.greenWater,
      capsized: this.capsized,
      grounded: this.grounded,
      windSpeed: Math.hypot(this.windU, this.windV),
      windFromDeg: compassFrom(this.windU, this.windV),
      apparentWind: Math.hypot(this.apparentX, this.apparentY),
      apparentWindAngleDeg: Math.atan2(-this.apparentY, -this.apparentX) / DEG,
      windForce: this.windForce,
      sailSet: this.definition.sails || this.definition.foreAft ? this.sailSet : 0,
      braceDeg: this.sailOut.braceDeg,
      jibDeg: rigged ? this.jibDeg : 0,
      sailAlphaDeg: rigged ? this.mainAlphaDeg : 0,
      leewayDeg: rigged && Math.hypot(ur, vr) > 1e-6 ? Math.atan2(vr, ur) / DEG : 0,
      vmgKn,
      health: this.damage.health,
      disabled: this.damage.disabled,
      damageCause: this.damage.cause,
      flooding: this.floodingTelemetry(),
      mooring: this.mooringTelemetry(),
    };
  }

  /** Snapshot line readings and profile; unlimited holding is reported as zero limit and load. */
  private mooringTelemetry(): MooringTelemetry {
    const m = this.mooring;
    const sol = m.solution;
    const on = m.deployed;
    return {
      deployed: on,
      kind: m.kind,
      available: m.available,
      chainCapacity: m.gear.capacity,
      lineLength: on ? m.length : 0,
      scope: on ? m.length / this.seaDepth : 0,
      tension: on ? sol.T : 0,
      horizontalTension: on ? sol.H : 0,
      fairleadAngleDeg: on ? Math.atan2(sol.V, sol.H) / DEG : 0,
      suspendedLength: on ? sol.suspended : 0,
      groundedLength: on ? sol.grounded : 0,
      touchdownDistance: on ? sol.touchdown : 0,
      holdingLimit: Number.isFinite(m.gear.holding) ? m.gear.holding : 0,
      loadFraction: on && Number.isFinite(m.gear.holding) ? sol.H / m.gear.holding : 0,
      anchor: { x: m.anchorX, y: m.anchorY, z: m.anchorZ },
      fairlead: { x: m.fairX, y: m.fairY, z: m.fairZ },
      distance: on ? m.offset : 0,
      dragging: m.dragging,
      regime: sol.regime,
      profile: m.profile(),
    };
  }

  /** Copy compartment readings and estimate upright effective GM including free-surface loss. */
  private floodingTelemetry(): FloodingTelemetry {
    const fl = this.flooding;
    const d = this.definition;
    const h = d.hydrostatics;
    const total = fl.totalVolume;
    const gm = effectiveGm(
      {
        mass: d.mass,
        rho: this.hydro.rho,
        draft: d.draft,
        waterplaneArea: h.waterplaneArea,
        kb: h.kb,
        bm: h.bm,
        kg: d.kg,
        submerged: d.submarine !== null,
      },
      fl.totalMass,
      fl.weightMoment(d.kg),
      fl.freeSurfaceMoment(),
    );
    return {
      fill: Array.from(fl.volume, (v, i) => v / fl.compartments[i]!.capacity),
      volume: Array.from(fl.volume),
      breachArea: Array.from(fl.breachArea),
      totalVolume: total,
      totalFraction: total / fl.capacity,
      gmIntact: d.gm,
      gmEffective: gm.gm,
      freeSurfaceLoss: gm.freeSurface,
      pumping: fl.pumping,
      foundered: this.foundered,
    };
  }

  /**
   * Internal quantities for inspectors, plots and tests. Depth and depth order refer to the
   * CoG below the mean surface [m], rather than the keel. For surface ships, the depth order,
   * plane angles, and ballast are zero. Ballast [kg] is signed: negative means pumped out.
   */
  diagnostics(): VesselDiagnostics {
    const h = this.hull;
    return {
      substeps: this.substeps,
      wettedArea: h.wettedArea,
      displacedVolume: h.volume,
      hullForce: { x: h.fx, y: h.fy, z: h.fz },
      hullMoment: { x: h.mx, y: h.my, z: h.mz },
      waterVelocity: { x: h.waterU, y: h.waterV, z: h.waterW },
      slamVelocity: h.slamVelocity,
      throttle: this.throttle,
      waterColumnCalls: this.water.columnCalls,
      bowPlaneDeg: (this.diver?.bow ?? 0) / DEG,
      sternPlaneDeg: (this.diver?.stern ?? 0) / DEG,
      depth: -this.s.pz,
      depthCmd: this.diver?.depthCmd ?? 0,
      ballastKg: (this.diver?.ballastForce ?? 0) / this.hydro.g,
    };
  }
}

/** Row-major rotation matrix of q written into `out` (allocation-free `quatToMat3`). */
function writeRot(q: Quat, out: Float64Array): void {
  const { w, x, y, z } = q;
  out[0] = 1 - 2 * (y * y + z * z);
  out[1] = 2 * (x * y - w * z);
  out[2] = 2 * (x * z + w * y);
  out[3] = 2 * (x * y + w * z);
  out[4] = 1 - 2 * (x * x + z * z);
  out[5] = 2 * (y * z - w * x);
  out[6] = 2 * (x * z - w * y);
  out[7] = 2 * (y * z + w * x);
  out[8] = 1 - 2 * (x * x + y * y);
}
