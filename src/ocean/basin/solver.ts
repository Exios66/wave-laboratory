/**
 * Depth-averaged waves on a grid: the nonlinear shallow-water equations, and on request the
 * dispersive terms of Madsen & Sørensen's (1992) extended Boussinesq equations.
 *
 * Shallow water, for depth h, discharges P = hu and Q = hv over a bed at height z:
 *   h_t + P_x + Q_y = 0
 *   P_t + (P²/h + g h²/2)_x + (PQ/h)_y = −g h z_x − friction          (and the same for Q)
 * Finite volumes: third-order limited reconstruction (Koren), hydrostatic reconstruction at the
 * faces (Audusse et al. 2004), which keeps water at rest at rest over any bed and the depth
 * positive, and HLL fluxes with the wet/dry wave speeds. Time stepping is SSP-RK2, and
 * SSP-RK3 with dispersion.
 *
 * Dispersion, with the still-water depth d and B = 1/15: the discharge equations advance
 *   M = P − (B+⅓) d² (P_xx + Q_xy) − d d_x (⅓ P_x + ⅙ Q_y) − ⅙ d d_y Q_x
 * driven by the extra term B g d³ (η_xxx + η_xyy) + d d_x B g d (2 η_xx + η_yy) + d d_y B g d η_xy,
 * and P comes back from M by a tridiagonal solve per grid line. The cross derivatives couple P
 * and Q, which are solved for in turn. Where a wave breaks (η > 0.8 d) and in the shallowest
 * water the dispersive terms are switched off and the front runs on as a shock (Tonelli & Petti
 * 2009).
 *
 * References: Audusse, Bouchut, Bristeau, Klein & Perthame (2004), SIAM J. Sci. Comput. 25;
 * Kurganov & Petrova (2007), Commun. Math. Sci. 5 (velocity near dry cells); Madsen & Sørensen
 * (1992), Coastal Eng. 18; Tonelli & Petti (2009), Coastal Eng. 56.
 */

/** Dispersion constant of Madsen & Sørensen (matches linear waves to 3 % up to half a wavelength deep). */
export const MS_B = 1 / 15;
/** Breaking starts where η/d passes the first and ends below the second. */
const BREAK_ON = 0.8;
const BREAK_OFF = 0.35;
export const CFL = 0.45;
/** Rounds of the P–Q solve in each stage. */
const COUPLING_ROUNDS = 2;
/** Cells inside an open side that run without dispersion: its boundary is one for long waves. */
const OPEN_STRIP = 4;
/** Cells of halo round the grid. */
const G = 2;

export interface GridOptions {
  nx: number;
  ny: number;
  dx: number;
  dy: number;
  gravity: number;
  /** Bed height above still water at each cell centre, row by row [m] (negative: under water). */
  bed: ArrayLike<number>;
  /** Manning roughness n [s/m^⅓]; 0: none. */
  manning?: number;
  /** Add the dispersive (Boussinesq) terms. */
  dispersive?: boolean;
  /**
   * Waves coming in through the x = 0 side, which then lets waves out too; a wall without it.
   * Gives the incoming elevation [m] in a row at a time, and the speed it travels at [m/s].
   */
  incoming?: { eta: (row: number, t: number) => number; speed: number } | null;
}

export class GridSolver {
  readonly nx: number;
  readonly ny: number;
  readonly dx: number;
  readonly dy: number;
  /** Cells from one row to the next in every array (they carry a halo of 2). */
  readonly stride: number;
  /** Depth, discharges and bed height, with halo. */
  readonly h: Float64Array;
  readonly p: Float64Array;
  readonly q: Float64Array;
  readonly z: Float64Array;
  /** White water, 0–1: made at breaking fronts, fading over seconds. */
  readonly foam: Float64Array;
  t = 0;
  /** The last time step [s]. */
  dt = 0;

  private readonly g: number;
  private readonly manning: number;
  private readonly incoming: GridOptions['incoming'];
  private readonly eps: number;
  private readonly dispersive: boolean;
  /** Still-water depth and its gradient (dispersive terms). */
  private readonly d: Float64Array;
  private readonly dDx: Float64Array;
  private readonly dDy: Float64Array;
  /** 1 where the dispersive terms act now, and which cells are breaking. */
  private readonly on: Uint8Array;
  private readonly broken: Uint8Array;
  private readonly eta: Float64Array;
  private readonly exx: Float64Array;
  private readonly eyy: Float64Array;
  private readonly mx: Float64Array;
  private readonly my: Float64Array;
  private readonly rh: Float64Array;
  private readonly rp: Float64Array;
  private readonly rq: Float64Array;
  private readonly h0: Float64Array;
  private readonly mx0: Float64Array;
  private readonly my0: Float64Array;
  private readonly line: Line;
  /** Water and momentum through the face at hand. */
  private readonly flux = new Float64Array(2);
  /** Factors of the solves along x and along y, and the mask they were made for. */
  private readonly fx: Factors;
  private readonly fy: Factors;
  private readonly factored: Uint8Array;

  constructor(o: GridOptions) {
    this.nx = o.nx;
    this.ny = o.ny;
    this.dx = o.dx;
    this.dy = o.dy;
    this.g = o.gravity;
    this.manning = o.manning ?? 0;
    this.incoming = o.incoming ?? null;
    this.dispersive = o.dispersive ?? false;
    this.stride = o.nx + 2 * G;
    const cells = this.stride * (o.ny + 2 * G);
    const make = () => new Float64Array(cells);
    [this.h, this.p, this.q, this.z, this.foam] = [make(), make(), make(), make(), make()];
    [this.d, this.dDx, this.dDy, this.eta] = [make(), make(), make(), make()];
    [this.mx, this.my, this.rh, this.rp, this.rq] = [make(), make(), make(), make(), make()];
    [this.h0, this.mx0, this.my0] = [make(), make(), make()];
    [this.exx, this.eyy] = [make(), make()];
    this.on = new Uint8Array(cells);
    this.broken = new Uint8Array(cells);
    const longest = Math.max(o.nx, o.ny) + 2 * G;
    this.line = makeLine(longest);
    const factors = (): Factors => ({ lower: make(), upper: make(), scale: make() });
    this.fx = factors();
    this.fy = factors();
    this.factored = new Uint8Array(cells).fill(2);

    let deepest = 0;
    for (let j = 0; j < o.ny; j++) {
      for (let i = 0; i < o.nx; i++) {
        const b = o.bed[j * o.nx + i]!;
        this.z[this.at(i, j)] = b;
        deepest = Math.max(deepest, -b);
      }
    }
    this.eps = Math.max(1e-6, 1e-3 * deepest);
    this.mirror(this.z, 1, 1);
    for (let k = 0; k < cells; k++) this.d[k] = Math.max(0, -this.z[k]!);
    const s = this.stride;
    for (let k = s; k < cells - s; k++) {
      this.dDx[k] = (this.d[k + 1]! - this.d[k - 1]!) / (2 * o.dx);
      this.dDy[k] = (this.d[k + s]! - this.d[k - s]!) / (2 * o.dy);
    }
    this.setState(() => ({ eta: 0 }));
  }

  /** Array index of cell (i, j). */
  at(i: number, j: number): number {
    return (j + G) * this.stride + i + G;
  }

  /** Start from an elevation and velocity per cell; the bed shows where it is higher. */
  setState(f: (i: number, j: number) => { eta: number; u?: number; v?: number }): void {
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const k = this.at(i, j);
        const s = f(i, j);
        this.h[k] = Math.max(0, s.eta - this.z[k]!);
        this.p[k] = this.h[k]! * (s.u ?? 0);
        this.q[k] = this.h[k]! * (s.v ?? 0);
      }
    }
    this.halo();
  }

  /** Water volume per unit of plan area times the area [m³]. */
  volume(): number {
    let v = 0;
    for (let j = 0; j < this.ny; j++) for (let i = 0; i < this.nx; i++) v += this.h[this.at(i, j)]!;
    return v * this.dx * this.dy;
  }

  /** Velocity from discharge, finite as the depth goes to zero (Kurganov & Petrova 2007). */
  velocity(q: number, h: number): number {
    if (h > this.eps) return q / h;
    const h4 = h * h * h * h;
    return (Math.SQRT2 * h * q) / Math.sqrt(h4 + Math.max(h4, this.eps ** 4));
  }

  /** The longest stable step now [s]. */
  stableStep(): number {
    let fastest = 1e-9;
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const k = this.at(i, j);
        const h = this.h[k]!;
        const c = Math.sqrt(this.g * h);
        const u = Math.abs(this.velocity(this.p[k]!, h)) + c;
        const v = Math.abs(this.velocity(this.q[k]!, h)) + c;
        fastest = Math.max(fastest, u / this.dx + v / this.dy);
      }
    }
    return CFL / fastest;
  }

  /** One step, no longer than `max` [s]; returns what it took. */
  step(max = Infinity): number {
    const dt = Math.min(max, this.stableStep());
    this.halo();
    if (this.dispersive) {
      this.markBreaking();
      if (this.factored.some((v, k) => v !== this.on[k])) {
        this.factored.set(this.on);
        this.factorise();
      }
      this.combine();
    } else {
      this.mx.set(this.p);
      this.my.set(this.q);
    }
    this.h0.set(this.h);
    this.mx0.set(this.mx);
    this.my0.set(this.my);
    this.stage(dt, 0, 1);
    if (this.dispersive) {
      this.stage(dt, 3 / 4, 1 / 4);
      this.stage(dt, 1 / 3, 2 / 3);
    } else {
      this.stage(dt, 1 / 2, 1 / 2);
    }
    this.finish(dt);
    this.t += dt;
    this.dt = dt;
    return dt;
  }

  /** U ← a·U⁰ + b·(U + dt·L(U)). */
  private stage(dt: number, a: number, b: number): void {
    this.rh.fill(0);
    this.rp.fill(0);
    this.rq.fill(0);
    this.fluxes();
    if (this.dispersive) this.dispersiveForcing();
    for (let j = 0; j < this.ny; j++) {
      let k = this.at(0, j);
      for (let i = 0; i < this.nx; i++, k++) {
        const h = a * this.h0[k]! + b * (this.h[k]! + dt * this.rh[k]!);
        this.h[k] = h > 0 ? h : 0;
        this.mx[k] = a * this.mx0[k]! + b * (this.mx[k]! + dt * this.rp[k]!);
        this.my[k] = a * this.my0[k]! + b * (this.my[k]! + dt * this.rq[k]!);
      }
    }
    if (this.dispersive) this.separate();
    else {
      this.p.set(this.mx);
      this.q.set(this.my);
    }
    this.halo();
  }

  /** Bed friction, dry cells and white water after a step. */
  private finish(dt: number): void {
    const { g, manning, eps } = this;
    const fade = Math.exp(-dt / 3);
    for (let j = 0; j < this.ny; j++) {
      let k = this.at(0, j);
      for (let i = 0; i < this.nx; i++, k++) {
        const h = this.h[k]!;
        const u = this.velocity(this.p[k]!, h);
        const v = this.velocity(this.q[k]!, h);
        let drag = 1;
        if (manning > 0 && h > 0) {
          const deep = Math.max(h, eps);
          drag +=
            (dt * g * manning * manning * Math.sqrt(u * u + v * v)) / (deep * Math.cbrt(deep));
        }
        this.p[k] = (h * u) / drag;
        this.q[k] = (h * v) / drag;
        // A front that rises faster than a third of the wave speed is breaking (Kennedy et al.
        // 2000 start at 0.65 and stop at 0.15).
        const rise = (h - this.h0[k]!) / dt / Math.sqrt(g * Math.max(h, eps));
        const white = h > 4 * eps ? Math.min(1, Math.max(0, (rise - 0.2) / 0.25)) : 0;
        this.foam[k] = Math.max(white, this.foam[k]! * fade);
      }
    }
    this.halo();
  }

  // ---------------------------------------------------------------- halo

  /** Fill the halo by reflection; `sx`, `sy` = −1 for the component normal to that wall. */
  private mirror(a: Float64Array, sx: 1 | -1, sy: 1 | -1): void {
    const s = this.stride;
    const { nx, ny } = this;
    for (let j = 0; j < ny; j++) {
      const l = this.at(0, j);
      const r = this.at(nx - 1, j);
      for (let m = 0; m < G; m++) {
        a[l - 1 - m] = sx * a[l + Math.min(m, nx - 1)]!;
        a[r + 1 + m] = sx * a[r - Math.min(m, nx - 1)]!;
      }
    }
    const top = (ny - 1 + G) * s;
    for (let m = 0; m < G; m++) {
      const inside = Math.min(m, ny - 1) * s;
      for (let i = 0; i < s; i++) {
        a[(G - 1 - m) * s + i] = sy * a[G * s + inside + i]!;
        a[top + (1 + m) * s + i] = sy * a[top - inside + i]!;
      }
    }
  }

  private halo(): void {
    this.mirror(this.h, 1, 1);
    this.mirror(this.p, -1, 1);
    this.mirror(this.q, 1, -1);
    const inc = this.incoming;
    if (!inc) return;
    // Characteristics at the open side: the incoming one belongs to the wave sent in, the
    // outgoing one to the water inside, so waves from inside leave.
    for (let j = -G; j < this.ny + G; j++) {
      const row = Math.min(this.ny - 1, Math.max(0, j));
      const k = this.at(0, j);
      const still = Math.max(this.eps, -this.z[k]!);
      const h = this.h[k]!;
      const c = Math.sqrt(this.g / still);
      const etaIn = inc.eta(row, this.t);
      const enter = (inc.speed / still + c) * etaIn;
      const leave = this.velocity(this.p[k]!, h) - c * (h + this.z[k]!);
      const u = (enter + leave) / 2;
      const eta = (enter - leave) / (2 * c);
      for (let m = 1; m <= G; m++) {
        this.h[k - m] = Math.max(0, eta - this.z[k - m]!);
        this.p[k - m] = this.h[k - m]! * u;
        this.q[k - m] = 0;
      }
    }
  }

  // ---------------------------------------------------------------- shallow-water fluxes

  private fluxes(): void {
    for (let j = 0; j < this.ny; j++)
      this.sweep(this.at(0, j), 1, this.nx, this.dx, this.p, this.q, this.rp, this.rq);
    for (let i = 0; i < this.nx; i++)
      this.sweep(this.at(i, 0), this.stride, this.ny, this.dy, this.q, this.p, this.rq, this.rp);
  }

  /** Fluxes along one grid line of `n` cells from `start`; `pn`, `pt`: normal, along the face. */
  private sweep(
    start: number,
    s: number,
    n: number,
    dx: number,
    pn: Float64Array,
    pt: Float64Array,
    rn: Float64Array,
    rt: Float64Array,
  ): void {
    const { h: H, z: Z, line: l } = this;
    const { eta, h, u, v } = l;
    const m = n + 2 * G;
    for (let i = 0, k = start - G * s; i < m; i++, k += s) {
      h[i] = H[k]!;
      eta[i] = H[k]! + Z[k]!;
      u[i] = this.velocity(pn[k]!, H[k]!);
      v[i] = this.velocity(pt[k]!, H[k]!);
    }
    reconstruct(l, m, this.eps);
    this.faces(start - G * s, s, n, dx, rn, rt);
  }

  /** Flux through each face of the line from its reconstructed values, added to the rates. */
  private faces(
    k0: number,
    s: number,
    n: number,
    dx: number,
    rn: Float64Array,
    rt: Float64Array,
  ): void {
    const { g, rh, flux } = this;
    const { etaL, etaR, hL, hR, uL, uR, vL, vR } = this.line;
    for (let i = G - 1; i < n + G; i++) {
      // Face between cells i and i + 1, with the higher bed of the two sides.
      const a = i + 1;
      const zf = Math.max(etaR[i]! - hR[i]!, etaL[a]! - hL[a]!);
      const ha = Math.max(0, etaR[i]! - zf);
      const hb = Math.max(0, etaL[a]! - zf);
      hll(g, ha, uR[i]!, hb, uL[a]!, flux);
      const fh = flux[0]!;
      const fn = flux[1]!;
      const ft = fh >= 0 ? fh * vR[i]! : fh * vL[a]!;
      if (i >= G) {
        const k = k0 + i * s;
        rh[k]! -= fh / dx;
        rn[k]! -= (fn + 0.5 * g * (hR[i]! * hR[i]! - ha * ha)) / dx;
        rt[k]! -= ft / dx;
      }
      if (a < n + G) {
        const k = k0 + a * s;
        rh[k]! += fh / dx;
        rn[k]! += (fn + 0.5 * g * (hL[a]! * hL[a]! - hb * hb)) / dx;
        rt[k]! += ft / dx;
        // Bed slope inside the cell.
        const rise = etaR[a]! - hR[a]! - (etaL[a]! - hL[a]!);
        rn[k]! -= (0.5 * g * (hL[a]! + hR[a]!) * rise) / dx;
      }
    }
  }

  // ---------------------------------------------------------------- dispersion

  /** Where the dispersive terms act: not where a wave breaks, nor next to the water's edge. */
  private markBreaking(): void {
    const { on, broken, d, h, z, stride: s, nx, ny } = this;
    on.fill(1);
    const shallow = 10 * this.eps;
    for (let j = -G; j < ny + G; j++) {
      for (let i = -G; i < nx + G; i++) {
        const k = this.at(i, j);
        const dk = d[k]!;
        const level = dk > 0 ? (h[k]! + z[k]!) / dk : Infinity;
        broken[k] = level > (broken[k] ? BREAK_OFF : BREAK_ON) ? 1 : 0;
        if (this.incoming && i < OPEN_STRIP) on[k] = 0;
        if (!broken[k] && dk > shallow && h[k]! > shallow) continue;
        for (let b = Math.max(-G, j - G); b <= Math.min(ny + G - 1, j + G); b++)
          for (let a = Math.max(-G, i - G); a <= Math.min(nx + G - 1, i + G); a++)
            on[k + (b - j) * s + (a - i)] = 0;
      }
    }
  }

  /** The part of M that the other component's discharge makes (its cross derivatives). */
  private cross(k: number, other: Float64Array): number {
    const s = this.stride;
    const d = this.d[k]!;
    const xy =
      (other[k + 1 + s]! - other[k - 1 + s]! - other[k + 1 - s]! + other[k - 1 - s]!) /
      (4 * this.dx * this.dy);
    const ox = (other[k + 1]! - other[k - 1]!) / (2 * this.dx);
    const oy = (other[k + s]! - other[k - s]!) / (2 * this.dy);
    const slope = this.dDx[k]! * oy + this.dDy[k]! * ox;
    return (MS_B + 1 / 3) * d * d * xy + (d * slope) / 6;
  }

  /** M from the discharges. */
  private combine(): void {
    const { p, q, mx, my, d, dDx, dDy, on, dx, dy, stride: s } = this;
    const a = MS_B + 1 / 3;
    for (let j = 0; j < this.ny; j++) {
      let k = this.at(0, j);
      for (let i = 0; i < this.nx; i++, k++) {
        mx[k] = p[k]!;
        my[k] = q[k]!;
        if (!on[k]) continue;
        const dk = d[k]!;
        mx[k]! -=
          (a * dk * dk * (p[k + 1]! - 2 * p[k]! + p[k - 1]!)) / (dx * dx) +
          (dk * dDx[k]! * (p[k + 1]! - p[k - 1]!)) / (6 * dx) +
          this.cross(k, q);
        my[k]! -=
          (a * dk * dk * (q[k + s]! - 2 * q[k]! + q[k - s]!)) / (dy * dy) +
          (dk * dDy[k]! * (q[k + s]! - q[k - s]!)) / (6 * dy) +
          this.cross(k, p);
      }
    }
  }

  /** The discharges from M. */
  private separate(): void {
    // The halo of the discharges follows the new depths and time before it bounds the solve.
    let sideways = false;
    for (let j = 0; j < this.ny && !sideways; j++)
      for (let i = 0; i < this.nx; i++)
        if (Math.abs(this.my[this.at(i, j)]!) > 1e-12) {
          sideways = true;
          break;
        }
    const rounds = sideways ? COUPLING_ROUNDS : 1;
    for (let r = 0; r < rounds; r++) {
      for (let j = 0; j < this.ny; j++)
        this.solveLine(
          this.at(0, j),
          1,
          this.nx,
          this.fx,
          this.mx,
          this.p,
          sideways ? this.q : null,
        );
      this.mirror(this.p, -1, 1);
      if (!sideways) {
        this.q.set(this.my);
        return;
      }
      for (let i = 0; i < this.nx; i++)
        this.solveLine(this.at(i, 0), this.stride, this.ny, this.fy, this.my, this.q, this.p);
      this.mirror(this.q, 1, -1);
    }
  }

  /**
   * Factorise the tridiagonal matrices of every grid line (Thomas algorithm). They hold for the
   * whole step: only where the dispersive terms act changes them.
   */
  private factorise(): void {
    for (let j = 0; j < this.ny; j++)
      this.factoriseLine(this.at(0, j), 1, this.nx, this.dx, this.dDx, this.fx);
    for (let i = 0; i < this.nx; i++)
      this.factoriseLine(this.at(i, 0), this.stride, this.ny, this.dy, this.dDy, this.fy);
  }

  private factoriseLine(
    start: number,
    s: number,
    n: number,
    dx: number,
    slope: Float64Array,
    f: Factors,
  ): void {
    const { d, on } = this;
    let above = 0;
    for (let i = 0, k = start; i < n; i++, k += s) {
      let lower = 0;
      let diag = 1;
      let upper = 0;
      if (on[k]) {
        const dk = d[k]!;
        const a = ((MS_B + 1 / 3) * dk * dk) / (dx * dx);
        const b = (dk * slope[k]!) / (6 * dx);
        lower = b - a;
        diag = 1 + 2 * a;
        upper = -a - b;
        // Beyond a wall the discharge is the mirror image. (An open side has no dispersion.)
        if (i === 0) diag -= lower;
        if (i === n - 1) diag -= upper;
      }
      const scale = 1 / (i > 0 ? diag - lower * above : diag);
      above = i < n - 1 ? upper * scale : 0;
      f.lower[k] = lower;
      f.upper[k] = above;
      f.scale[k] = scale;
    }
  }

  /** Solve for one discharge along one grid line. */
  private solveLine(
    start: number,
    s: number,
    n: number,
    { lower, upper, scale }: Factors,
    m: Float64Array,
    x: Float64Array,
    other: Float64Array | null,
  ): void {
    const { on } = this;
    let k = start;
    let before = 0;
    for (let i = 0; i < n; i++, k += s) {
      const rhs = other && on[k] ? m[k]! + this.cross(k, other) : m[k]!;
      before = (rhs - lower[k]! * before) * scale[k]!;
      x[k] = before;
    }
    k -= 2 * s;
    for (let i = n - 2; i >= 0; i--, k -= s) x[k]! -= upper[k]! * x[k + s]!;
  }

  /** The surface-curvature terms that go with the dispersive discharges. */
  private dispersiveForcing(): void {
    const { eta, exx, eyy, h, z, d, dDx, dDy, on, dx, dy, g, rp, rq, stride: s } = this;
    const n = eta.length;
    const ix = 1 / (dx * dx);
    const iy = 1 / (dy * dy);
    for (let k = 0; k < n; k++) eta[k] = h[k]! + z[k]!;
    for (let k = s; k < n - s; k++) {
      const e2 = 2 * eta[k]!;
      exx[k] = (eta[k + 1]! - e2 + eta[k - 1]!) * ix;
      eyy[k] = (eta[k + s]! - e2 + eta[k - s]!) * iy;
    }
    const hx = 1 / (2 * dx);
    const hy = 1 / (2 * dy);
    const gB = MS_B * g;
    for (let j = 0; j < this.ny; j++) {
      let k = this.at(0, j);
      for (let i = 0; i < this.nx; i++, k++) {
        if (!on[k]) continue;
        const dk = d[k]!;
        const ex = exx[k]!;
        const ey = eyy[k]!;
        const xy =
          (eta[k + 1 + s]! - eta[k - 1 + s]! - eta[k + 1 - s]! + eta[k - 1 - s]!) * hx * hy;
        // (∇²η)_x and (∇²η)_y.
        const lx = (exx[k + 1]! + eyy[k + 1]! - exx[k - 1]! - eyy[k - 1]!) * hx;
        const ly = (exx[k + s]! + eyy[k + s]! - exx[k - s]! - eyy[k - s]!) * hy;
        const f = gB * dk * dk;
        rp[k]! += f * (dk * lx + dDx[k]! * (2 * ex + ey) + dDy[k]! * xy);
        rq[k]! += f * (dk * ly + dDy[k]! * (2 * ey + ex) + dDx[k]! * xy);
      }
    }
  }
}

/** Koren's limited slope, third order where the data are smooth; `a` upstream of the face. */
function koren(a: number, b: number): number {
  if (a * b <= 0) return 0;
  const third = (a + 2 * b) / 3;
  return a > 0 ? Math.min(2 * a, third, 2 * b) : Math.max(2 * a, third, 2 * b);
}

interface Factors {
  lower: Float64Array;
  upper: Float64Array;
  scale: Float64Array;
}

const LINE_FIELDS = [
  'eta',
  'h',
  'u',
  'v',
  'etaL',
  'etaR',
  'hL',
  'hR',
  'uL',
  'uR',
  'vL',
  'vR',
] as const;
type Line = Record<(typeof LINE_FIELDS)[number], Float64Array>;

function makeLine(n: number): Line {
  return Object.fromEntries(LINE_FIELDS.map((f) => [f, new Float64Array(n)])) as Line;
}

/** Values at the left (L) and right (R) face of each of the `m` cells of a line. */
function reconstruct(line: Line, m: number, dry: number): void {
  const { eta, h, u, v, etaL, etaR, hL, hR, uL, uR, vL, vR } = line;
  for (let i = 1; i < m - 1; i++) {
    if (h[i - 1]! < dry || h[i]! < dry || h[i + 1]! < dry) {
      etaL[i] = etaR[i] = eta[i]!;
      hL[i] = hR[i] = h[i]!;
      uL[i] = uR[i] = u[i]!;
      vL[i] = vR[i] = v[i]!;
      continue;
    }
    const e0 = eta[i]! - eta[i - 1]!;
    const e1 = eta[i + 1]! - eta[i]!;
    etaR[i] = eta[i]! + 0.5 * koren(e0, e1);
    etaL[i] = eta[i]! - 0.5 * koren(e1, e0);
    const h0 = h[i]! - h[i - 1]!;
    const h1 = h[i + 1]! - h[i]!;
    hR[i] = h[i]! + 0.5 * koren(h0, h1);
    hL[i] = h[i]! - 0.5 * koren(h1, h0);
    const u0 = u[i]! - u[i - 1]!;
    const u1 = u[i + 1]! - u[i]!;
    uR[i] = u[i]! + 0.5 * koren(u0, u1);
    uL[i] = u[i]! - 0.5 * koren(u1, u0);
    const v0 = v[i]! - v[i - 1]!;
    const v1 = v[i + 1]! - v[i]!;
    vR[i] = v[i]! + 0.5 * koren(v0, v1);
    vL[i] = v[i]! - 0.5 * koren(v1, v0);
  }
}

/**
 * HLL flux of water and momentum between depths `ha` and `hb` moving at `ua` and `ub`, into `out`.
 * Next to a dry side the wave speed is that of the front of a dam break.
 */
function hll(g: number, ha: number, ua: number, hb: number, ub: number, out: Float64Array): void {
  out[0] = 0;
  out[1] = 0;
  if (!(ha > 0 || hb > 0)) return;
  const ca = Math.sqrt(g * ha);
  const cb = Math.sqrt(g * hb);
  const sa = ha > 0 ? (hb > 0 ? Math.min(ua - ca, ub - cb) : ua - ca) : ub - 2 * cb;
  const sb = hb > 0 ? (ha > 0 ? Math.max(ua + ca, ub + cb) : ub + cb) : ua + 2 * ca;
  const qa = ha * ua;
  const qb = hb * ub;
  const na = qa * ua + 0.5 * g * ha * ha;
  const nb = qb * ub + 0.5 * g * hb * hb;
  if (sa >= 0) {
    out[0] = qa;
    out[1] = na;
  } else if (sb <= 0) {
    out[0] = qb;
    out[1] = nb;
  } else {
    const w = 1 / (sb - sa);
    out[0] = w * (sb * qa - sa * qb + sa * sb * (hb - ha));
    out[1] = w * (sb * na - sa * nb + sa * sb * (qb - qa));
  }
}
