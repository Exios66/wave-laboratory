/**
 * The Peregrine breather: the rational solution of the nonlinear Schrödinger equation (NLS) for
 * deep-water waves, "a wave that appears from nowhere and disappears without a trace" (Peregrine
 * 1983; observed in a wave tank by Chabchoub, Hoffmann & Akhmediev 2011). A regular wave of
 * amplitude a₀ grows a single crest of 3 a₀ at the focus and returns to a regular wave.
 *
 * With s along the propagation direction and t measured from the focus,
 *   η = Re{ q(s, t) e^{i(k s − ω t)} },
 *   q = −a₀ e^{−iT/2} [1 − 4 (1 − iT) / (1 + X² + T²)],
 *   X = 2√2 k² a₀ (s − c_g t),  T = k² a₀² ω t,  c_g = ω / 2k.
 * The sign puts a crest, not a trough, at the focus.
 */

/**
 * Largest background steepness k a₀ drawn. The peak is three times as steep: at 0.12 it reaches
 * 0.36, near which breathers were seen to break in the tank.
 */
export const BREATHER_MAX_STEEPNESS = 0.12;

export interface BreatherSolution {
  /** Background amplitude [m]. */
  a0: number;
  k: number;
  omega: number;
  /** Group velocity [m/s]. */
  cg: number;
  notice?: string;
}

/** Deep-water breather on a background wave of crest-to-trough `height` and `period`. */
export function solveBreather(input: {
  height: number;
  period: number;
  gravity: number;
}): BreatherSolution {
  const omega = (2 * Math.PI) / input.period;
  const k = (omega * omega) / input.gravity;
  const wanted = Math.max(input.height, 1e-6) / 2;
  const a0 = Math.min(wanted, BREATHER_MAX_STEEPNESS / k);
  return {
    a0,
    k,
    omega,
    cg: omega / (2 * k),
    ...(a0 < wanted
      ? {
          notice:
            `Background height reduced from ${(2 * wanted).toFixed(2)} m to ` +
            `${(2 * a0).toFixed(2)} m: the peak, three times as steep, would break.`,
        }
      : {}),
  };
}

export interface BreatherEnvelope {
  /** −[1 − 4 (1 − iT) / D], the envelope over a₀ without the phase turn. */
  re: number;
  im: number;
  /** Phase lag T/2 of the nonlinear carrier [rad]. */
  turn: number;
  /** Derivatives along s [1/m] and in t [1/s]. */
  reS: number;
  imS: number;
  reT: number;
  imT: number;
  turnT: number;
}

/** Envelope at distance `s` [m] along the propagation direction and time `t` [s] from the focus. */
export function breatherEnvelope(
  b: Pick<BreatherSolution, 'a0' | 'k' | 'omega' | 'cg'>,
  s: number,
  t: number,
): BreatherEnvelope {
  const eps = b.k * b.a0;
  const xs = 2 * Math.SQRT2 * eps * b.k;
  const tt = eps * eps * b.omega;
  const X = xs * (s - b.cg * t);
  const T = tt * t;
  const D = 1 + X * X + T * T;
  const f = 4 / D;
  // d(4/D) = −(4/D²) dD
  const fS = (-f / D) * 2 * X * xs;
  const fT = (-f / D) * 2 * (T * tt - X * xs * b.cg);
  return {
    re: f - 1,
    im: -T * f,
    turn: T / 2,
    reS: fS,
    imS: -T * fS,
    reT: fT,
    imT: -T * fT - tt * f,
    turnT: tt / 2,
  };
}
