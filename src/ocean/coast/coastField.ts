/**
 * The coastal transfer field: per 8 m cell, one height factor for each wave band (shelter ×
 * shoaling × the breaking cap), the breaking strength and the seabed depth. Baked lazily in
 * 256 m tiles, deterministic, and free of Three.js so the sim worker owns it. See
 * docs/PHYSICS.md, "Coast".
 *
 * Shelter marches upwave from each cell to {@link LEE_REACH}, averaging how blocked the water is
 * across a Gaussian as wide as the diffraction width √(λs/2): land blocks fully, and water where
 * the open sea would break blocks by the share that breaking removes. The wind rebuilds waves it
 * still feeds. Shoaling follows Green's law from the open sea's depth, and the whole sea is
 * capped at 0.55 of the local depth.
 */
import type { Coast, Environment } from '../../schema/experiment';
import { HOME_REEF, REEF_INFLUENCE } from '../../render/underwater/seafloor';
import { coastDepthAt } from '../../world/coastSeabed';
import { islandsNear } from '../../world/islandLayout';
import type { CoastBand } from './bands';
import { breakingLimit, diffractionWidth, shoalingCoefficient, windRegrowth } from './coastPhysics';

/** Cell size of the field [m]. */
export const COAST_CELL = 8;
/** Tile size [m]: 32 × 32 cells. */
export const COAST_TILE = 256;
/** Farthest upwave a coast shelters [m]; the shelter fades out over the last quarter. */
export const LEE_REACH = 2000;
/** Reach of a coast across the waves [m] for deciding which tiles can feel it at all. */
export const SIDE_REACH = 600;
/**
 * Widest diffraction width used [m]: a 30 s swell's at {@link LEE_REACH}. A solitary wave's length
 * is its spacing, which in deep water is thousands of kilometres.
 */
const MAX_WIDTH = 1200;
/** Bands a tile holds (RGBA); bands past the sea's own read 1. */
export const COAST_BANDS = 4;

const PER = COAST_TILE / COAST_CELL;
/** Cell of the blocking raster the shelter marches over [m]. */
const BLOCK_CELL = 16;
const BLOCK_PER = COAST_TILE / BLOCK_CELL;
/** Water shallower than this [m] is land. */
const LAND_DEPTH = 0.5;
const MARCH_STEP = 16;
const MAX_TILES = 512;
const MAX_BLOCK_TILES = 4096;
/** Lateral samples k = −4…4 at k·w/2, weighted exp(−(k/2)²), normalised. */
const LATERAL = (() => {
  const w = Array.from({ length: 9 }, (_, i) => Math.exp(-(((i - 4) / 2) ** 2)));
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / sum);
})();

export interface CoastFieldOptions {
  /** Seabed depth [m, positive down] at world (x, y); ≤ 0.5 is land. */
  depthAt(x: number, y: number): number;
  /** The open sea's depth [m]. */
  envDepth: number;
  g: number;
  bands: readonly CoastBand[];
  /** Significant height of the open sea [m]. */
  hsOpen: number;
  /** Wind speed at 10 m [m/s]. */
  wind: number;
  /** Whether any coast lies within `reach` [m] of (x, y); where none does the sea is open. */
  near?(x: number, y: number, reach: number): boolean;
}

export interface CoastTile {
  i: number;
  j: number;
  /** True where no coast is in reach: every factor 1, no breaking, the open sea's depth. */
  open: boolean;
  /** 32 · 32 · 4: one factor per band, row-major, row ↔ y. */
  factors: Float32Array;
  /** 32 · 32 · 2: breaking strength, seabed depth [m]. */
  aux: Float32Array;
}

export interface CoastWindow {
  /** World position of the window's south-west corner [m]. */
  originX: number;
  originY: number;
  /** Cells per side; cell centres at origin + (i + ½)·8. */
  cells: number;
  factors: Float32Array;
  aux: Float32Array;
}

/** The south-west tile of the `tiles` × `tiles` window round world (cx, cy). */
export function windowCorner(cx: number, cy: number, tiles: number): [number, number] {
  return [
    Math.floor(cx / COAST_TILE) - Math.floor(tiles / 2),
    Math.floor(cy / COAST_TILE) - Math.floor(tiles / 2),
  ];
}

/** A key unique to each tile within 2²⁴ tiles of the start (more than four million km). */
function key(i: number, j: number): number {
  return (i + 0x1000000) * 0x2000000 + (j + 0x1000000);
}

/** Diffraction width [m] of a band at distance `s` [m], within {@link MAX_WIDTH}. */
function spreadWidth(wavelength: number, s: number): number {
  return Math.min(diffractionWidth(wavelength, s), MAX_WIDTH);
}

function fade(s: number): number {
  const t = Math.min(1, Math.max(0, (LEE_REACH - s) / (0.25 * LEE_REACH)));
  return t * t * (3 - 2 * t);
}

const ZERO_BLOCK = new Float32Array(BLOCK_PER * BLOCK_PER);

export class CoastField {
  private readonly tiles = new Map<number, CoastTile>();
  private readonly blocks = new Map<number, Float32Array>();
  private readonly openTile: { factors: Float32Array; aux: Float32Array };
  /** How far across the waves the widest band's shelter reaches [m]. */
  private readonly lateral: number;
  private raster = new Float32Array(0);

  constructor(private readonly o: CoastFieldOptions) {
    this.lateral = Math.max(
      SIDE_REACH,
      ...o.bands.map((b) => 2 * spreadWidth(b.wavelength, LEE_REACH)),
    );
    const factors = new Float32Array(PER * PER * COAST_BANDS).fill(1);
    const aux = new Float32Array(PER * PER * 2);
    for (let c = 0; c < PER * PER; c++) aux[c * 2 + 1] = o.envDepth;
    this.openTile = { factors, aux };
  }

  /** The bands the field was baked for. */
  get bands(): readonly CoastBand[] {
    return this.o.bands;
  }

  /** Every band's height factor at world (x, y) into `out[0…3]`, one bilinear read. */
  factorsAt(x: number, y: number, out: Float64Array): void {
    const fx = x / COAST_CELL - 0.5;
    const fy = y / COAST_CELL - 0.5;
    const gx = Math.floor(fx);
    const gy = Math.floor(fy);
    const tx = fx - gx;
    const ty = fy - gy;
    const t00 = this.cellOf(gx, gy);
    const c00 = this.cell;
    const t10 = tx > 0 ? this.cellOf(gx + 1, gy) : t00;
    const c10 = tx > 0 ? this.cell : c00;
    const t01 = ty > 0 ? this.cellOf(gx, gy + 1) : t00;
    const c01 = ty > 0 ? this.cell : c00;
    const both = tx > 0 && ty > 0;
    const t11 = both ? this.cellOf(gx + 1, gy + 1) : ty > 0 ? t01 : t10;
    const c11 = both ? this.cell : ty > 0 ? c01 : c10;
    for (let b = 0; b < COAST_BANDS; b++) {
      const v00 = t00.factors[c00 * COAST_BANDS + b]!;
      const v10 = t10.factors[c10 * COAST_BANDS + b]!;
      const v01 = t01.factors[c01 * COAST_BANDS + b]!;
      const v11 = t11.factors[c11 * COAST_BANDS + b]!;
      const top = v00 + (v10 - v00) * tx;
      const bot = v01 + (v11 - v01) * tx;
      out[b] = top + (bot - top) * ty;
    }
  }

  /** The cell index within the tile `cellOf` last returned. */
  private cell = 0;
  private lastKey = Number.NaN;
  private lastTile: CoastTile | null = null;

  /** The tile holding global cell (gx, gy); its index in the tile goes to `cell`. */
  private cellOf(gx: number, gy: number): CoastTile {
    const i = Math.floor(gx / PER);
    const j = Math.floor(gy / PER);
    this.cell = (gy - j * PER) * PER + (gx - i * PER);
    const k = key(i, j);
    if (k === this.lastKey) return this.lastTile!;
    const t = this.tile(i, j);
    this.lastKey = k;
    this.lastTile = t;
    return t;
  }

  /** Height factor of band `band` at world (x, y), bilinear between cell centres. */
  factor(x: number, y: number, band: number): number {
    return this.sample(x, y, (t, c) => t.factors[c * COAST_BANDS + band]!);
  }

  /** Breaking strength (1 − the breaking cap) at world (x, y). */
  breaking(x: number, y: number): number {
    return this.sample(x, y, (t, c) => t.aux[c * 2]!);
  }

  /** Seabed depth [m] at world (x, y). */
  depth(x: number, y: number): number {
    return this.sample(x, y, (t, c) => t.aux[c * 2 + 1]!);
  }

  /** The tile covering world [i·256, (i+1)·256) × [j·256, (j+1)·256), baked on first use. */
  tile(i: number, j: number): CoastTile {
    const k = key(i, j);
    const hit = this.tiles.get(k);
    if (hit) return hit;
    const t = this.bake(i, j);
    if (this.tiles.size >= MAX_TILES) this.tiles.delete(this.tiles.keys().next().value!);
    this.tiles.set(k, t);
    return t;
  }

  /** Whether tile (i, j) is already baked. */
  has(i: number, j: number): boolean {
    return this.tiles.has(key(i, j));
  }

  /** `tiles` × `tiles` tiles round world (cx, cy), as texel data for the renderer. */
  window(cx: number, cy: number, tiles: number): CoastWindow {
    const [i0, j0] = windowCorner(cx, cy, tiles);
    const cells = tiles * PER;
    const factors = new Float32Array(cells * cells * COAST_BANDS);
    const aux = new Float32Array(cells * cells * 2);
    for (let tj = 0; tj < tiles; tj++) {
      for (let ti = 0; ti < tiles; ti++) {
        const t = this.tile(i0 + ti, j0 + tj);
        for (let r = 0; r < PER; r++) {
          const row = (tj * PER + r) * cells + ti * PER;
          factors.set(
            t.factors.subarray(r * PER * COAST_BANDS, (r + 1) * PER * COAST_BANDS),
            row * COAST_BANDS,
          );
          aux.set(t.aux.subarray(r * PER * 2, (r + 1) * PER * 2), row * 2);
        }
      }
    }
    return { originX: i0 * COAST_TILE, originY: j0 * COAST_TILE, cells, factors, aux };
  }

  private sample(x: number, y: number, read: (t: CoastTile, cell: number) => number): number {
    const fx = x / COAST_CELL - 0.5;
    const fy = y / COAST_CELL - 0.5;
    const gx = Math.floor(fx);
    const gy = Math.floor(fy);
    const tx = fx - gx;
    const ty = fy - gy;
    const v = (a: number, b: number) => {
      const i = Math.floor(a / PER);
      const j = Math.floor(b / PER);
      return read(this.tile(i, j), (b - j * PER) * PER + (a - i * PER));
    };
    const v00 = v(gx, gy);
    const v10 = tx > 0 ? v(gx + 1, gy) : v00;
    const v01 = ty > 0 ? v(gx, gy + 1) : v00;
    const v11 = tx > 0 && ty > 0 ? v(gx + 1, gy + 1) : ty > 0 ? v01 : v10;
    const top = v00 + (v10 - v00) * tx;
    const bot = v01 + (v11 - v01) * tx;
    return top + (bot - top) * ty;
  }

  /** How blocked the water is in a 256 m block tile, 16 × 16 cells of 16 m. */
  private block(i: number, j: number): Float32Array {
    const k = key(i, j);
    const hit = this.blocks.get(k);
    if (hit) return hit;
    const { o } = this;
    let out = ZERO_BLOCK;
    const cx = (i + 0.5) * COAST_TILE;
    const cy = (j + 0.5) * COAST_TILE;
    if (!o.near || o.near(cx, cy, COAST_TILE * Math.SQRT1_2)) {
      out = new Float32Array(BLOCK_PER * BLOCK_PER);
      for (let r = 0; r < BLOCK_PER; r++) {
        for (let c = 0; c < BLOCK_PER; c++) {
          const d = o.depthAt(
            i * COAST_TILE + (c + 0.5) * BLOCK_CELL,
            j * COAST_TILE + (r + 0.5) * BLOCK_CELL,
          );
          out[r * BLOCK_PER + c] = d <= LAND_DEPTH ? 1 : 1 - this.openCap(d);
        }
      }
    }
    if (this.blocks.size >= MAX_BLOCK_TILES) this.blocks.delete(this.blocks.keys().next().value!);
    this.blocks.set(k, out);
    return out;
  }

  /** The breaking cap the open sea would meet in water `depth` [m] deep. */
  private openCap(depth: number): number {
    const { hsOpen, envDepth } = this.o;
    if (!(hsOpen > 0)) return 1;
    return Math.min(1, breakingLimit(depth, hsOpen, envDepth) / hsOpen);
  }

  private bake(i: number, j: number): CoastTile {
    const { o } = this;
    const x0 = i * COAST_TILE;
    const y0 = j * COAST_TILE;
    const reach = LEE_REACH + this.lateral;
    const halfDiag = COAST_TILE * Math.SQRT1_2;
    if (o.near && !o.near(x0 + COAST_TILE / 2, y0 + COAST_TILE / 2, reach + halfDiag)) {
      return { i, j, open: true, ...this.openTile };
    }
    // The blocking raster under every march from this tile, copied out of the block tiles.
    const bi0 = Math.floor((x0 - reach) / COAST_TILE);
    const bj0 = Math.floor((y0 - reach) / COAST_TILE);
    const nb = Math.ceil((x0 + COAST_TILE + reach) / COAST_TILE) - bi0;
    const nbj = Math.ceil((y0 + COAST_TILE + reach) / COAST_TILE) - bj0;
    const W = nb * BLOCK_PER;
    const H = nbj * BLOCK_PER;
    if (this.raster.length < W * H) this.raster = new Float32Array(W * H);
    const raster = this.raster;
    for (let bj = 0; bj < nbj; bj++) {
      for (let bi = 0; bi < nb; bi++) {
        const b = this.block(bi0 + bi, bj0 + bj);
        for (let r = 0; r < BLOCK_PER; r++) {
          raster.set(
            b.subarray(r * BLOCK_PER, (r + 1) * BLOCK_PER),
            (bj * BLOCK_PER + r) * W + bi * BLOCK_PER,
          );
        }
      }
    }
    const rx0 = bi0 * COAST_TILE;
    const ry0 = bj0 * COAST_TILE;
    const blocked = (x: number, y: number) => {
      const c = Math.min(W - 1, Math.max(0, Math.floor((x - rx0) / BLOCK_CELL)));
      const r = Math.min(H - 1, Math.max(0, Math.floor((y - ry0) / BLOCK_CELL)));
      return raster[r * W + c]!;
    };

    const bands = o.bands.slice(0, COAST_BANDS);
    // Shelter on 16 m nodes (the blocking raster's own resolution: it cannot resolve finer),
    // corners included, then bilinear to the 8 m cells.
    const NODES = BLOCK_PER + 1;
    const shelters = bands.map((band) => {
      const grid = new Float64Array(NODES * NODES);
      for (let q = 0; q < NODES; q++) {
        for (let p = 0; p < NODES; p++) {
          grid[q * NODES + p] = this.shelter(
            x0 + p * BLOCK_CELL,
            y0 + q * BLOCK_CELL,
            band,
            blocked,
          );
        }
      }
      return grid;
    });
    const shelterAt = (b: number, c: number, r: number) => {
      const g = shelters[b]!;
      const fx = ((c + 0.5) * COAST_CELL) / BLOCK_CELL;
      const fy = ((r + 0.5) * COAST_CELL) / BLOCK_CELL;
      const p = Math.floor(fx);
      const q = Math.floor(fy);
      const tx = fx - p;
      const ty = fy - q;
      const v = (a: number, bb: number) => g[bb * NODES + a]!;
      const top = v(p, q) + (v(p + 1, q) - v(p, q)) * tx;
      const bot = v(p, q + 1) + (v(p + 1, q + 1) - v(p, q + 1)) * tx;
      return top + (bot - top) * ty;
    };
    const factors = new Float32Array(PER * PER * COAST_BANDS).fill(1);
    const aux = new Float32Array(PER * PER * 2);
    const sk = new Float64Array(COAST_BANDS);
    for (let r = 0; r < PER; r++) {
      for (let c = 0; c < PER; c++) {
        const cell = r * PER + c;
        const depth = o.depthAt(x0 + (c + 0.5) * COAST_CELL, y0 + (r + 0.5) * COAST_CELL);
        aux[cell * 2 + 1] = depth;
        if (depth <= LAND_DEPTH) {
          for (let b = 0; b < COAST_BANDS; b++) factors[cell * COAST_BANDS + b] = 0;
          // The shore breaks whatever sea reaches it; a calm sea breaks nowhere.
          aux[cell * 2] = o.hsOpen > 0 ? 1 : 0;
          continue;
        }
        let num = 0;
        let den = 0;
        bands.forEach((band, b) => {
          const shelter = shelterAt(b, c, r);
          sk[b] = shelter * shoalingCoefficient(band.period, depth, o.envDepth, o.g);
          num += band.energy * sk[b]! * sk[b]!;
          den += band.energy;
        });
        const local = den > 0 ? o.hsOpen * Math.sqrt(num / den) : 0;
        const limit = breakingLimit(depth, o.hsOpen, o.envDepth);
        const cap = local <= limit * (1 + 1e-9) ? 1 : limit / local;
        for (let b = 0; b < bands.length; b++) factors[cell * COAST_BANDS + b] = sk[b]! * cap;
        aux[cell * 2] = 1 - cap;
      }
    }
    return { i, j, open: false, factors, aux };
  }

  /** Share of band `band`'s height that reaches (px, py) past the coast upwave of it. */
  private shelter(
    px: number,
    py: number,
    band: CoastBand,
    blocked: (x: number, y: number) => number,
  ): number {
    const ux = band.dirX;
    const uy = band.dirY;
    const nx = -uy;
    const ny = ux;
    let occlusion = 0;
    let peakAt = 0;
    let firstAt = -1;
    for (let s = MARCH_STEP; s <= LEE_REACH; s += MARCH_STEP) {
      const taper = fade(s);
      if (taper <= occlusion) break;
      const half = spreadWidth(band.wavelength, s) / 2;
      const bx = px - s * ux;
      const by = py - s * uy;
      let acc = 0;
      for (let k = -4; k <= 4; k++) {
        const v = blocked(bx + k * half * nx, by + k * half * ny);
        if (k === 0 && firstAt < 0 && v >= 0.5) firstAt = s;
        acc += LATERAL[k + 4]! * v;
      }
      const occ = acc * taper;
      if (occ > occlusion) {
        occlusion = occ;
        peakAt = s;
      }
    }
    if (occlusion <= 0) return 1;
    const regrow = windRegrowth(
      firstAt >= 0 ? firstAt : peakAt,
      band.wavelength,
      band.wavelength / band.period,
      this.o.wind,
    );
    return Math.max(1 - occlusion, regrow);
  }
}

/**
 * The field for an experiment's coast, or null for the open sea (`none`), for the sea's `bands`
 * and open-sea height `hsOpen` [m] and the deepest hull's `draft` [m].
 */
export function coastFieldFor(
  coast: Coast,
  env: Environment,
  bands: readonly CoastBand[],
  hsOpen: number,
  draft: number,
): CoastField | null {
  if (coast.kind === 'none') return null;
  const kind = coast.kind;
  const homeReach = HOME_REEF.radius + REEF_INFLUENCE;
  return new CoastField({
    depthAt: (x, y) => coastDepthAt(x, y, kind, env.depth, draft),
    envDepth: env.depth,
    g: env.gravity,
    bands,
    hsOpen,
    wind: env.windSpeed,
    near: (x, y, reach) =>
      Math.hypot(x - HOME_REEF.x, y - HOME_REEF.y) < homeReach + reach ||
      (kind === 'islands' && islandsNear(x, y, reach + REEF_INFLUENCE).length > 0),
  });
}
