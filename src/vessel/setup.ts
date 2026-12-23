/** The one-off figures a vessel works out when she is placed in the water. */
import type { VesselDefinition } from './api';
import { trimSubmarine } from './definition';
import { keelDepthRange } from './depthKeeping';
import { HEEL_LIMIT_DEG } from './sails';
import type { HydroModel } from './hydroModel';

/** The definition ready for this water: a submarine is trimmed to its density, and must fit it. */
export function definitionFor(
  base: VesselDefinition,
  id: string,
  rho: number,
  seaDepth: number,
): VesselDefinition {
  if (!base.submarine) return base;
  const definition = trimSubmarine(base, rho);
  if (!keelDepthRange(definition.draft, seaDepth)) {
    throw new RangeError(
      `Water ${seaDepth} m deep is too shallow for submarine "${id}": she needs ` +
        `${keelDepthRange(definition.draft, Infinity)!.min.toFixed(0)} m of keel depth and ` +
        '10 m of clearance under the keel.',
    );
  }
  return definition;
}

/** Where the crew balances the sails [m]: just aft of the hull's centre of lateral resistance. */
export function sailBalance(hydro: HydroModel): number {
  const L = hydro.lwl;
  const { nv, yv } = hydro.clarke;
  return Math.abs(yv) > 1e-9 ? (nv / yv) * L - 0.03 * L : 0;
}

/** Height of the centre of lateral resistance [m]: the foils' mean centroid, or the buoyancy's. */
export function lateralCentre(def: VesselDefinition): number {
  if (def.foils.length === 0) return def.hydrostatics.centreOfBuoyancy.z;
  return def.foils.reduce((sum, f) => sum + f.zCe, 0) / def.foils.length;
}

/**
 * Righting arm at the crew's heel limit [m], from the stored GZ curve: the linear design GM does
 * not represent a ballast boat's form stability near upright (the sloop's GM is negative, but
 * its righting arm at 25° is +0.3 m).
 */
export function rightingArmAtHeelLimit(def: VesselDefinition): number {
  const { gz } = def.hydrostatics;
  const k = Math.min(gz.length - 1.01, HEEL_LIMIT_DEG / 5);
  const lo = gz[Math.floor(k)]!;
  return lo + (k - Math.floor(k)) * (gz[Math.ceil(k)]! - lo);
}

/**
 * Depth levels of the water patch [m]: stretched towards the surface, down to the deepest a hull
 * point can reach when heeled or pitched.
 */
export function patchLevels(def: VesselDefinition, seaDepth: number): number[] {
  const H = 1.1 * Math.max(def.depth, def.beam / 2, def.draft * 1.5);
  const levels = [0, -0.06, -0.15, -0.3, -0.55, -1].map((f) => f * H);
  // A submarine can be ordered far deeper: extend the levels (doubling) to its deepest keel.
  const deepest = def.submarine ? 1.1 * (keelDepthRange(def.draft, seaDepth)?.max ?? 0) : 0;
  for (let z = H; z < deepest;) {
    z = Math.min(2 * z, deepest);
    levels.push(-z);
  }
  return levels;
}

/** Marks the forward bottom panels, where slams are looked for: facing down, ahead of `fromX`. */
export function slamPanels(hull: VesselDefinition['physicsHull'], fromX: number): Uint8Array {
  const slamMask = new Uint8Array(hull.indices.length / 3);
  const pos = hull.positions;
  const ix = hull.indices;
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
    slamMask[t] = cx > fromX && nz < -0.3 ? 1 : 0;
  }
  return slamMask;
}

/**
 * Fastest dynamics → substep size [1/s]. Explicit damping terms need h·rate ≲ 0.5 for accuracy
 * (2 for stability); oscillators need h·ω ≲ 0.3.
 */
export function fastestRate(def: VesselDefinition, hydro: HydroModel, rho: number): number {
  const L = hydro.lwl;
  const A = hydro.addedMass;
  const uMax = def.maxSpeed;
  const rho2 = 0.5 * rho;
  const yawRate = (Math.abs(hydro.clarke.nr) * rho2 * L ** 4 * uMax) / (hydro.izz + A[35]!);
  const swayRate = (Math.abs(hydro.clarke.yv) * rho2 * L * L * uMax) / (hydro.mass + A[7]!);
  const heaveDamp = 2 * hydro.zetaHeave * hydro.omegaHeave;
  const rollDamp = (hydro.rollB0 + hydro.rollBLift * uMax) / (hydro.ixx + A[21]!);
  return Math.max(
    hydro.omegaHeave / 0.3,
    hydro.omegaRoll / 0.3,
    hydro.omegaPitch / 0.3,
    yawRate / 0.5,
    swayRate / 0.5,
    heaveDamp / 0.5,
    rollDamp / 0.5,
  );
}
