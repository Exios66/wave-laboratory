/**
 * The cross-section: a vertical slice through the sea, sampled from the physics field for the
 * view to draw. Everything comes from `OceanField.column`, so the slice shows whatever the ships
 * feel: every wave model, the current, a coast and the shallow-water basin.
 *
 * Columns are evenly spaced along the slice. Levels are stretched depths ζ below the local
 * surface, finer near the top where wave motion is strongest.
 */
import type { ColumnSample } from '../ocean/oceanField';

export const SECTION_COLUMNS = 65;
export const SECTION_LEVELS = 15;
/** Values per grid point in `SectionSlice.field`. */
export const SECTION_CHANNELS = 4;

/** Where the view wants the slice: a line through (x, y) along a unit direction. */
export interface SectionRequest {
  /** Middle of the slice, world [m]. */
  x: number;
  y: number;
  /** Unit direction along the slice, world. */
  dirX: number;
  dirY: number;
  /** Length along the direction [m] and depth below the surface [m]. */
  length: number;
  depth: number;
}

export interface SectionSlice extends SectionRequest {
  /** Simulation time of the slice [s]. */
  t: number;
  columns: number;
  levels: number;
  /** Whether the slice reaches the seabed somewhere. */
  onSeabed: boolean;
  /** Surface elevation per column [m]. */
  eta: Float32Array;
  /**
   * Per level, then per column: height z [m], dynamic pressure head [m] (pressure over ρg less
   * the still-water part), velocity along the slice and upward velocity [m/s], current removed.
   */
  field: Float32Array;
}

/** What the slice reads from the ocean (an `OceanField`). */
export interface SectionSource {
  readonly currentX: number;
  readonly currentY: number;
  seabedDepth(x: number, y: number): number;
  column(
    x: number,
    y: number,
    t: number,
    zetas: ArrayLike<number>,
    out: ColumnSample,
  ): ColumnSample;
}

/** Share of the depth at level j (0 at the surface, 1 at the bottom). */
export function levelShare(j: number, levels = SECTION_LEVELS): number {
  return Math.pow(j / (levels - 1), 1.6);
}

/** A request with finite numbers, a unit direction and sane sizes; null when it has none. */
export function cleanSectionRequest(r: SectionRequest | undefined): SectionRequest | null {
  if (!r) return null;
  const norm = Math.hypot(r.dirX, r.dirY);
  if (![r.x, r.y, r.length, r.depth, norm].every(Number.isFinite) || norm < 1e-6) return null;
  return {
    x: r.x,
    y: r.y,
    dirX: r.dirX / norm,
    dirY: r.dirY / norm,
    length: Math.min(Math.max(r.length, 4), 20_000),
    depth: Math.min(Math.max(r.depth, 1), 11_000),
  };
}

/** Water thinner than this on land is none [m]. */
const DRY = 1e-3;

/**
 * The column over land `bed` metres above still water: what has run up on it, or, where it is
 * dry, no thickness of water at rest. `zetas` are all 0.
 */
function sampleLand(
  source: SectionSource,
  x: number,
  y: number,
  t: number,
  bed: number,
  out: ColumnSample,
  zetas: Float64Array,
): void {
  source.column(x, y, t, zetas, out);
  if (out.eta - bed > DRY) return;
  out.eta = bed;
  for (const a of [out.head, out.u, out.v, out.w]) a.fill(0, 0, zetas.length);
}

/** Sample the slice at time t. `scratch` holds at least `levels` values per array. */
export function sampleSection(
  source: SectionSource,
  request: SectionRequest,
  t: number,
  scratch: ColumnSample,
  columns = SECTION_COLUMNS,
  levels = SECTION_LEVELS,
): SectionSlice {
  const { x, y, dirX, dirY, length } = request;
  const eta = new Float32Array(columns);
  const field = new Float32Array(columns * levels * SECTION_CHANNELS);
  const zetas = new Float64Array(levels);
  const along = source.currentX * dirX + source.currentY * dirY;
  let onSeabed = false;
  for (let i = 0; i < columns; i++) {
    const s = (i / (columns - 1) - 0.5) * length;
    const px = x + s * dirX;
    const py = y + s * dirY;
    // The slice stops at the seabed, which may rise toward a coast.
    const bed = source.seabedDepth(px, py);
    if (bed <= 0) {
      onSeabed = true;
      sampleLand(source, px, py, t, -bed, scratch, zetas.fill(0));
      eta[i] = scratch.eta;
      for (let j = 0; j < levels; j++) {
        const share = levelShare(j, levels);
        const o = (j * columns + i) * SECTION_CHANNELS;
        field[o] = scratch.eta + (-bed - scratch.eta) * share;
        field[o + 1] = scratch.head[j]!;
        field[o + 2] = scratch.u[j]! * dirX + scratch.v[j]! * dirY;
        field[o + 3] = scratch.w[j]! * (1 - share);
      }
      continue;
    }
    const h = Math.max(bed, 0.01);
    const depth = Math.min(request.depth, h);
    if (h <= request.depth) onSeabed = true;
    for (let j = 0; j < levels; j++) zetas[j] = -depth * levelShare(j, levels);
    source.column(px, py, t, zetas, scratch);
    eta[i] = scratch.eta;
    // Undo the Wheeler stretching: ζ = (z − η)·h/(h + η).
    const stretch = Math.max(h + scratch.eta, 1e-3) / h;
    for (let j = 0; j < levels; j++) {
      const o = (j * columns + i) * SECTION_CHANNELS;
      // The slice ends on a level floor: in deep water the last level would follow the waves.
      field[o] = j === levels - 1 ? -depth : scratch.eta + zetas[j]! * stretch;
      field[o + 1] = scratch.head[j]!;
      field[o + 2] = scratch.u[j]! * dirX + scratch.v[j]! * dirY - along;
      field[o + 3] = scratch.w[j]!;
    }
  }
  return { ...request, t, columns, levels, onSeabed, eta, field };
}
