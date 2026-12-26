# Physics reference & conventions

This document is the single source of truth for conventions shared by the CPU physics
(`src/ocean`, `src/vessel`) and the GPU renderer (`src/render`). If code and this file disagree,
that is a bug.

## Frames and units

- SI units internally. Display conversions live in `src/core/units.ts`.
- **World frame:** right-handed, **z up**, x east, y north, origin on the mean water level (MWL).
  The Three.js scene uses y-up; the renderer maps world (x, y, z) → three (x, z, −y).
- **Vessel body frame:** x forward, y to port, z up, origin at the centre of gravity (CoG).
  Roll + = starboard side down, pitch + = bow down, yaw + = counter-clockwise from above.
- **Compass conventions (experiment file / UI):** wave & wind directions are bearings the
  energy comes **from**; vessel headings are bearings the bow points **toward**.
  - propagation angle θ₀ = (−90° − from) (mathematical, CCW from +x);
  - yaw = 90° − heading.

## Linear wave theory

Dispersion (finite depth h, surface tension σ, density ρ):

    ω² = (g k + (σ/ρ) k³) · tanh(k h)

Dynamic-pressure depth attenuation: `A(k, z) = cosh(k(z+h)) / cosh(kh)`.

## Spectral synthesis (shared CPU/GPU)

The surface is a sum of `C = 4` periodic cascades with sizes `L = [1024, 256, 64, 16] m`.
Cascade _i_ owns wavenumbers `kLow_i ≤ |k| < kHigh_i` with `kHigh_i = kLow_{i+1} = 6·2π/L_{i+1}`.
The last cascade extends to the grid Nyquist and is **visual only**; the first three are
evaluated by the CPU physics on 128² grids (no components are lost, as each band fits within
|m| ≤ 24 cells).

**Grid convention.** For an N×N grid, texel/array index `(ix, iy)` (row-major, row ↔ y) holds
wavenumber `k = (2π/L)·(m(ix), m(iy))`, `m(i) = i < N/2 ? i : i − N`. Spatial sample `(px, py)`
is at `x = px·L/N`, `y = py·L/N`. The inverse transform is unnormalised with a **positive**
exponent: `f(x) = Σ_k F(k) e^{+i k·x}`.

**Initial amplitudes** `h₀(k)` (computed once on the CPU, uploaded to the GPU as RGBA32F
`(Re h₀, Im h₀, ω, 0)`):

    h₀(k) = ½ (ξ_r + i ξ_i) √(S(k) Δk²),   S(k) = S(ω) D(θ; ω) (dω/dk) / k

with ξ standard normals from a counter-based hash of (system seed, cascade, mx, my), so every
grid resolution sees the same sea.

**Time evolution** (waves travel along +k):

    e₁ = h₀(k) e^{−iωt},   e₂ = conj(h₀(−k)) e^{+iωt}
    ĥ(k, t)  = e₁ + e₂                       → η = Σ ĥ e^{ik·x}  (real)
    ∂ĥ/∂t    = −iω e₁ + iω e₂

**Derived spectra** (k̂ = k/|k|, λ = choppiness, coth = 1/tanh(kh)):

| Field                            | Spectrum                                             |
| -------------------------------- | ---------------------------------------------------- |
| η                                | ĥ                                                    |
| ∂η/∂x, ∂η/∂y                     | i kₓ ĥ, i k_y ĥ                                      |
| Horizontal displacement Dₓ, D_y  | λ · i k̂ₓ coth(kh) ĥ, λ · i k̂_y coth(kh) ĥ            |
| ∂Dₓ/∂x, ∂D_y/∂y, ∂Dₓ/∂y          | −λ kₓ k̂ₓ coth ĥ, −λ k_y k̂_y coth ĥ, −λ k_y k̂ₓ coth ĥ |
| ∂η/∂t                            | ∂ĥ/∂t                                                |
| Surface orbital velocity uₓ, u_y | i k̂ₓ coth(kh) ∂ĥ/∂t, i k̂_y coth(kh) ∂ĥ/∂t            |
| Dynamic pressure head at depth z | A(k, z) ĥ                                            |

A surface particle with label x₀ is displayed at `x₀ + D(x₀)` with height `η(x₀)`. Point
queries at a world position invert this by fixed-point iteration `x₀ ← x − D(x₀)`.
For a single Airy wave this produces the exact Gerstner trochoid. Its Eulerian mean level (the
average of η over fixed world points) is `−λ k a²/2`: −0.0805 m for a = 2 m, T = 10 s at λ = 1
and −0.0403 m at λ = 0.5, with or without the Stokes harmonic below (both measured in
`src/ocean/oceanField.test.ts`). The particles are spread evenly in label, so they bunch under
the crests and thin out under the troughs, and the troughs fill more of the horizontal.

**Jacobian / folding:** the drawn surface uses `J = (1 + ∂Dₓ/∂x)(1 + ∂D_y/∂y)`, without the
cross term `(∂Dₓ/∂y)²` of the full determinant (`OCEAN_FRAG` in `src/render/ocean/shaders.ts`;
the overlays in `src/ocean/overlays.ts` use the same form). For long-crested waves the cross
term is small, and leaving it out keeps the foam, the overlay and the colour legend on one
number. `J < 0` means the surface has folded; the Jacobian overlay marks J below 0.3 as breaking.

Vessel forces sample the sea on a moving patch of up to 280 columns (minimum spacing
max(0.25 m, 0.012 L)), so waves of a few hull-breadths contribute to the pressure integral instead of
being averaged away.

**What the GPU actually draws.** `render/ocean` inverse-FFTs η and the packed horizontal
displacement (Dx + i Dy) only. Slope and Jacobian for shading and the scientific overlays are
finite differences of that displaced surface, not extra spectral FFTs. Pressure, orbital
velocity and the other rows of the table above stay on the CPU. Foam is described under
**Whitecaps** in the Open sea section below.

**Regular (Airy) components** are analytic, not in the FFT, and identical on CPU and GPU:

    θ = k (d̂·x₀) − ω t + φ,   η = a cos θ,   D = −λ a coth(kh) sin θ · d̂

When choppiness λ > 0 a second-order Stokes harmonic is added to single regular waves (not to
the members of a focused group or a long swell), a₂ cos 2θ, with
a₂ = (k a² / 4) (3 − σ²) / σ³ and σ = tanh(kh), held at a/4. That raises crests and
lifts troughs. The cap is where the harmonic would put a second crest in the trough, the
shallow-water regime (Ursell number ≳ 26) where Stokes theory no longer applies.
It is omitted for λ = 0 so a pure Airy wave stays linear. The harmonic averages to zero over
world points too (it raises the crest of a 2 m, 10 s wave to 2.08 m), so the Eulerian mean level
of the choppy wave is still −λ k a²/2.

## Pressure and kinematics (CPU)

Total gauge pressure below the surface uses Wheeler stretching:

    p(x, z) = ρ g (−z + head(ζ)),   ζ = (z − η)·h/(h + η)

where `head(ζ)` is the sum over cascades of the depth-attenuated dynamic head. Each cascade
evaluates it exactly at three levels `k_ref·|ζ| = 0.5, 1.5, 3.5` (k_ref = energy-weighted mean
wavenumber of the cascade), interpolates linearly between levels and decays as `e^{k_ref ζ}`
below. Particle velocities use the surface orbital velocity attenuated by `e^{k_ref ζ}`
(deep-water approximation per cascade). Regular components are evaluated exactly, with
vertical velocity attenuated by sinh(k(z+h))/sinh(kh) so it vanishes at the seabed.

Fields are evaluated at snapshot instants (default every 1/20 s) and interpolated linearly in
time. η uses bicubic Hermite interpolation with spectrally exact derivatives (< 0.5 % error at
the shortest physics wavelength); other fields use Catmull–Rom.

## Uniform surface current

The environment can carry a uniform current **U** (speed and the bearing it flows toward). Every
wave system is specified in the frame of the moving water, and the whole sea is advected:

    η(x, t) = η_water(x − U t, t),   u(x, z, t) = u_water(x − U t, z, t) + U

so each component seen from a fixed point has the Doppler-shifted frequency ω = σ(k) + k·U, and
∂η/∂t at a fixed point gains −U·∇η. The CPU field and the GPU renderer apply the same shift
(the shader samples at `worldXY − U t`), so the FFT textures and their agreement check are
unchanged. Vessels feel the current through their hull forces, which act on the velocity
through the water: resistance, cross-flow drag, manoeuvring derivatives, rudder inflow and the
autopilot's speed through the water. A drifting hull is therefore carried along, and a ship
holding a heading is set across its track.

Not modelled: refraction by current gradients, current shear with depth, and the shortening and
steepening of waves against an opposing current. The inspector warns when an opposing current
exceeds half the peak group velocity, and when it exceeds the group velocity (wave blocking).

## Loading condition

`loadFactor` scales the displacement relative to the design. The draft is found by bisection on
the hull mesh so that the immersed volume equals `loadFactor · ∇_design` (capped just below the
deck), and all hydrostatics, inertia and the strip model are built at that draft. KG stays
`kgFactor · D`, so a light ship gains GM from its wider relative waterplane and a deep-loaded one
loses freeboard. The boot-top paint stays at the design waterline.

## Spectra

- **JONSWAP** `S(ω) = α g² ω⁻⁵ exp(−5/4 (ω_p/ω)⁴) γ^r`, σ = 0.07/0.09, normalised so 4√m₀ = H_s.
- **Pierson–Moskowitz / Bretschneider**: JONSWAP with γ = 1, normalised to H_s.
- **TMA**: multiplied by the Kitaigorodskii depth factor when depth < 1000 m; H_s re-normalised.
- **Wind sea** (`windSeaParameters`): Hasselmann et al. (1973) fetch-limited growth,
  ω_p = 22 (g²/(U F))^⅓ with α = 0.076 (U²/(F g))^0.22 and γ = 3.3, capped by the fully
  developed Pierson–Moskowitz limit (ω_p = 0.877 g/U, H_s ≈ 0.209 U²/g): a longer fetch never
  gives a smaller sea. The peak enhancement does not jump from 3.3 to 1 at full development: it
  blends as γ = 1 + 2.3·smoothstep(1, 1.5, ω_p,fetch / ω_p,PM), so H_s and T_p are continuous and
  never fall as the wind or the fetch grows.
- **Growth cap**: H_s is then held below `HS_MAX = 20 m`, about the largest significant height a
  buoy has measured, by Hs' = Hs / (1 + (Hs/20)⁴)^¼. A 10 m sea loses 1.5 %; the Hurricane
  weather preset (42 m/s over the 200 km weather fetch) gives 10.97 m (11.23 m before the cap). A
  real hurricane sea stays below the fixed-wind, fixed-fetch answer because the storm moves; the
  cap stands in for that. T_p is left as the growth law gives it, so a capped extreme sea keeps a
  long peak: 42 m/s over 5000 km gives H_s 19.6 m at T_p 30.7 s, a peak wave of about 1470 m,
  longer than the 1024 m cascade, which then draws about 18.3 m of it.
- **Swell taper**: a system marked `swell` (the travelled swells in the presets) keeps its
  spectrum up to 1.5 ω_p and falls on a raised cosine to nothing at 2.5 ω_p, then is
  re-normalised to its H_s. A swell from a distant storm has lost the short waves its wind once
  raised; without the taper a JONSWAP swell drew a wind sea's chop on top. The inspector's
  "Travelled swell" switch sets the mark on any spectrum.
- **Spreading**: cos-2s, Mitsuyasu (frequency-dependent s), Donelan–Banner sech², all
  normalised to ∫D dθ = 1.

## Nonlinear steady waves (`src/ocean/nonlinear.ts`)

A `regular` wave system has a `theory` option, and there is a separate `solitary` system. All of
them are steady profiles, so the CPU field, the shader and vessel forces share one definition.
Elevation is measured from the mean water level (the environment depth is the mean depth), every
periodic profile has zero mean, and the mean Eulerian current is zero (Stokes' first definition
of wave speed): there is no return flow under the wave and a Stokes wave carries a net forward
mass transport.

- **Airy** is the linear wave. **Stokes 2** (the default, and what every earlier file means) adds
  the second-order harmonic described above when choppiness is above zero.
- **Stokes 5** is Fenton's (1985) fifth-order solution, with S = sech 2kd and
  ε = kH/2: `kη = kd + ε cos θ + ε² B22 cos 2θ + ε³ B31 (cos θ − cos 3θ) + ε⁴ (B42 cos 2θ +
B44 cos 4θ) + ε⁵ (−(B53 + B55) cos θ + B53 cos 3θ + B55 cos 5θ)`, so the crest-to-trough
  height is exactly H. The speed is `c = √(g/k) (C0 + ε² C2 + ε⁴ C4)` and k is solved from
  ω = c k for the given H, T and depth. The coefficients B, C are transcribed from Fenton's
  published STOKES program and checked in the tests against Table 2 of the paper (kd = 0.753982)
  and its deep-water limits. Height is reduced to the Miche limit H/L = 0.142 tanh kd, and the
  where the Stokes–Ursell number (kH/2)/(kd)³ exceeds 1/2 the series diverges (0.7 m waves of 18 s
  in 3 m of water would stand 42 m high), so the cnoidal wave of the same height and period is
  drawn instead and the inspector says so.
- **Cnoidal** is the first-order KdV wave (Korteweg & de Vries 1895, Wiegel 1960):
  `η = η_t + H cn²(2Kξ/L | m)`, `L = 4K √(m h³ / 3H)`,
  `c = √(g h) [1 + (H / m h)(1 − m/2 − 3E/2K)]`, `η_t = (H/m)(1 − m − E/K)`. The elliptic
  parameter m is solved so that L/c = T. The Jacobi functions and K, E are in
  `src/ocean/elliptic.ts` (AGM, tested against tabulated values and the Legendre relation). The
  profile is carried as a 24-term cosine series on both CPU and GPU; the series error is reported
  (below 0.05 % of H for Ursell numbers of 200 and more, larger for very peaked waves). The Ursell
  number H L² / h³ is shown, and below about 20 the inspector says Stokes theory is the better
  model. Height is limited to 0.78 h.
- **Solitary** is the Boussinesq wave `η = H sech²(κ ξ)`, `κ = √(3H / 4h²(h + H))`,
  `c = √(g (h + H))`. It is evaluated analytically for the nearest hump, so there is no series
  truncation; humps repeat every `spacing` metres because the lab is periodic. The horizontal
  displacement is the integral of the long-wave velocity u = c η / h, minus a linear ramp so it is
  periodic (a real solitary wave leaves a permanent forward shift).

Kinematics are linear per harmonic: harmonic n has wavenumber n k, frequency n ω, pressure
attenuation cosh(nk(z + h))/cosh(nkh) and orbital ratio coth(nkh). The elevation is exact to the
stated theory; velocities and pressure are first-order accurate in each harmonic, not the
rotational stream-function kinematics of the full theory. The solitary wave is hydrostatic with
u = c η / h.

Validation (V4): the Stokes 5 profile matches an independent numerical stream-function Fourier
solution (Rienecker & Fenton 1981, 24 modes, `src/test/fentonReference.ts`) to within 1 % of H
for kd from about 0.9 to deep water at steepnesses up to H/L = 0.09 (the test tolerance). Cnoidal
profiles matched it to within 0.5–3.3 % of H for Ursell numbers of 200 to 800 (tests allow 5 %,
the error grows with H/h because the theory is first order), and the solitary profile to within
5 % at H/h = 0.15.

## Second-order bound waves (`src/ocean/secondOrder.ts`)

With `environment.secondOrder` on, the waves of an irregular sea also force each other. Every pair
of free waves (i, j) carries two bound waves, one at the sum and one at the difference of their
wavenumbers and frequencies:

    η₂ = Σ_{i<j} a_i a_j [S⁺ cos(θ_i + θ_j) + S⁻ cos(θ_i − θ_j)] + ½ Σ_i a_i² S⁺_ii cos 2θ_i

S^± is the finite-depth kernel of Sharma & Dean (1981) and Dalzell (1999). The choppy surface
already carries +C on the sums and −C on the differences, so only S^± ∓ C is added and nothing
counts twice. The pairs are summed inside each of the two longest cascades, over at most 512 of
their most energetic waves, and added to that cascade's spectrum before the inverse FFT, by the
physics and the view alike. The inspector says what share of the sea's energy those waves hold (95 %
in the `second-order-storm` preset, where η₂ is 8 % of η₁ in rms).

**Limits.** Regular waves, focused groups, long swells, Stokes 5, cnoidal and solitary waves take no
part. Horizontal water velocities and the surface overlays stay linear. A coast scales the bound
waves with their band. η₂ is held at a quarter of η₁ in rms: beyond that the sea is too steep or too
shallow for the expansion, and the inspector says so.

## Focused (rogue) waves

A `focused` wave system is a NewWave group (Tromans, Anaturk & Hagemeijer 1991): 40 linear
components between 0.6 ω_p and 3 ω_p with amplitudes `a_n = A_c S(ω_n)Δω / Σ S(ω_m)Δω`
(JONSWAP shape, γ = 3.3) and phases chosen so every crest coincides at the focus point and time
(`k·x_f − ω t_f + φ = 0`). Frequencies are jittered inside their bins so the group does not
refocus periodically. The components are evaluated exactly like regular waves and add to the
spectral sea, so the crest height at the focus is A_c above the background sea.
The inspector treats the equivalent steepness `2A_c / λp` as the H/L of a sinusoid
with the same crest elevation, and compares it to the Miche limit `0.142 tanh(kh)`.
A NewWave crest past that limit would break; linear theory then under-predicts the shape.
Recorded rogue crests are typically 1.2–1.6 Hs (Draupner 18.5 m / 11.9 m = 1.55).

The focus point is a place in the world, where a gauge can wait for it. The waves live in the
moving water, so with a current the phases are set for the point of the water that the current
brings to the focus at t_f. The same holds for the breather below.

## Peregrine breather (`src/ocean/breather.ts`)

A `breather` wave system is the other classic model of a rogue wave: not a chance meeting of many
waves but one regular wave train that focuses itself. In deep water a regular wave is unstable,
and its envelope obeys the nonlinear Schrödinger equation. Peregrine's (1983) rational solution,
seen in a wave tank by Chabchoub, Hoffmann & Akhmediev (2011), grows a single crest and forgets it:

    η = Re{ q e^{i(ks − ωt)} },   q = −a₀ e^{−iT/2} [1 − 4(1 − iT) / (1 + X² + T²)]
    X = 2√2 k² a₀ (s − c_g t),   T = k² a₀² ω t,   c_g = ω/2k

with s and t measured from the focus. The crest there is exactly 3 a₀; far away the background
wave is left with amplitude a₀. The sharpening of its crests comes from the choppy displacement, as
for every wave here, so no second harmonic is added. Particle velocities and pressure are those of
the local linear wave, which is accurate while the envelope changes little over a wavelength. The
background steepness k a₀ is limited to 0.12, near which the peak was seen to break. The solution
is for deep water: below k h = π the inspector says so, and below 1.363 no breather exists.
`breather.test.ts` puts q back into the Schrödinger equation by finite differences and compares the
shader's mirror with the CPU field.

## Response sweep (`src/sim/raoSweep.ts`)

The Response tab measures a ship's response amplitude operators. She runs alone, with no wind,
current or coast, through regular Airy waves of steepness ka = 0.03 (amplitude at most 1 m) at 14
wavelengths from a third of her length to five times it. After 8 encounters (at least 40 s) to
settle, heave, pitch and roll over 6 more are fitted to cos θ and sin θ, where θ is the wave's phase
at the ship, so neither her speed nor its wobble matters. A ship with no engine is measured at rest,
since there is no wind to drive her, and a period whose waves she keeps pace with (less than one
passes her) is left out. Heave is divided by a, pitch and roll by
the wave slope ka: 1 is a ship that follows the water. At rest a ship may swing a few degrees off
the chosen heading, because the rudder has nothing to work with, and shows a little pitch in beam
seas.

The sweep found an error in the ship model, now corrected. The sway added mass sits at the CoG in
the mass matrix, but the water's push on it was applied at the depth of each hull strip, which
heeled a ship against every long beam wave. She now leans with the surface, as she must when the
water beside her accelerates just as she does:

| Beam seas, roll / ka             | before | after |
| -------------------------------- | ------ | ----- |
| Box barge, 18 s                  | 0.35   | 1.09  |
| Trawler at 6 kn, 18 s            | 0.51   | 1.11  |
| Trawler at 6 kn, 6.5 s (at peak) | 1.94   | 4.26  |
| Cargo ship at 8 kn, 20 s         | 1.54   | 1.40  |
| Cargo ship at 8 kn, 11.6 s       | 5.41   | 5.20  |

## Weather (`src/weather`)

Everything is a pure function of (seed, x, y, t), so the worker, the renderer and the tests see
the same weather.

- **Mean wind** is the environment's U₁₀ and compass "from" direction.
- **Gusts:** longitudinal and lateral turbulence u′, v′ is a sum of 24 Fourier modes drawn
  from the von Kármán spectrum `S_u(f) = 4σ_u²(L/U) / (1 + 70.8 (fL/U)²)^(5/6)` with
  L = 180 m, σ_u = I·U (I = gustiness) and σ_v = 0.75 σ_u (ESDU 85020). The field is advected
  with the mean wind (Taylor's frozen turbulence) and varies across the wind, so gusts arrive
  as moving patches. The truncated band is rescaled so σ_u is exactly the requested value.
- **Squalls:** fronts move downwind at the mean wind speed (at least 2 m/s), arriving on
  average every `intervalMin`. Each has a sharp gust-front rise, a plateau, and a slower decay
  over `durationMin`. Inside a squall the wind is multiplied by up to `strength`, turbulence
  rises by half, the wind veers clockwise by up to `veerDeg`, rain rises by max(25, 2R) mm/h and
  cloud cover goes to 95 %.
- **Rain and visibility:** Koschmieder's law with rain extinction
  `β = 3.912/V_clear + 0.25 R^0.63 km⁻¹`.
- **Whitecaps:** coverage `W = 3.84·10⁻⁶ U₁₀^3.41` (Monahan & O'Muircheartaigh 1980), capped
  at 1.
- **Lightning:** a Poisson-like process (one hash per 0.25 s slot) whose rate rises with rain
  and squalls. It is visual only.
- **Wind sea following the weather:** a `wind` wave system with `followWeather` takes its U₁₀
  and direction from the environment, so the fetch-limited JONSWAP sea grows and turns with the
  wind you set. Gusts and squalls act on the vessels and the picture, not on the spectrum.

## Open sea

**Long swells** (`src/ocean/systems.ts`). The largest cascade is 1024 m, so it cannot hold a
swell much longer than about 600 m. A `swell` system with T_p ≥ 18 s (`LONG_SWELL_TP`, a 505 m
deep-water wave) is drawn as 12 analytic components instead of in the FFT. The band
0.7 ω_p – 2.5 ω_p of its tapered spectrum is cut into 12 bins of equal energy; each component
sits at its bin's energy-weighted mean frequency with amplitude √(2 m₀ / 12), m₀ = (H_s/4)².
Directions are the quantiles of the spreading at the peak frequency, dealt to the bins in a
seeded order, and phases are random. These components carry no Stokes harmonic. Ships and
gauges feel them exactly; a 30-minute gauge record gives H_s within 5 % (validation V5), and the
diagnostics list the system as "Drawn as 12 analytic waves".

**Analytic-wave limit.** The GPU draws at most 48 analytic waves (`MAX_REGULAR`), the 48 largest
by amplitude, in their original order. Ships and gauges feel all of them; when there are more,
the diagnostics say "The view draws the 48 largest of N analytic waves; ships feel all of them."

**Sea and wind agreement** (`src/ocean/seaAgreement.ts`). The scene panel warns when the sea
cannot be the one the wind would raise:

- wind below 3 m/s and a system on its own wind above 8 m/s: "Show it" opens that system, and
  the notice says to turn on "Follow the weather wind" or lower its wind speed;
- wind of 8 m/s or more and no wind sea at least half the height the wind would raise over
  200 km (`expectedWindSeaHs`): "Add a weather sea" adds a wind system that follows the weather.

An enabled system that follows the weather always counts as agreeing, whatever its fetch.
Choosing a weather preset adds such a system only when the experiment has no wind sea at all
(a wind system or a spectrum not marked swell); a hand-built wind sea is never doubled, and if it
is now too low for the wind the notice offers the weather sea. Every preset and the Draupner
experiment pass the check.

**Whitecaps** (`src/render/ocean/foamSim.ts`, mirrored in `FOAM_GLSL`). Each of the 1024, 256
and 64 m cascades keeps a foam map in its own label space, so foam rides the water:
foam' = max(foam·e^{−Δt/τ}, inject), with τ = 5, 3.5, 2 s, and a "fresh" channel on 0.8 s that
tells active breaking from the residue. A cascade injects where its Jacobian falls below a gate
taken from Monahan's coverage W:

    gate      = min(a + b √W + 0.15 · squall, 1)
    gate_i    = −1 + (2 − (1 − gate + m_i) s_i) · onset(W),
                m = [0.05, 0.02, 0],  s_i = √(mss_i / Σ mss)

s_i is the cascade's share of the slope variance and m_i an extra margin, so the long waves
whiten only their steepest groups instead of every crest. a and b are calibrated for each quality
(`WHITECAP_CAL`; 0.72 and 0.62 at High), because a finer grid resolves more of the short steep
waves that break. W follows the mean wind only: a gust under the camera never moves the gate, and
a squall adds its 0.15 where its front is. The gate never passes 1, because a surface that is not
compressed does not break. onset(W) slides a cascade's gate down to −1 as the wind drops from
4.5 to 3 m/s (`WHITECAP_ONSET_WIND`), and at or below 3 m/s nothing breaks at all, however folded
the surface, so a swell or a steep sea left over from an earlier wind does not whiten in calm air.
The constants live in `src/render/ocean/foamGate.ts` and are spliced into
both shaders.

What the view draws is more than the maps. OCEAN_FRAG combines the mapped cascades as
1 − Π(1 − fᵢ); a cascade the quality has no map for breaks instantly by the same rule (the 64 m
one at ×0.8); left-behind foam thins to 0.4 (`FOAM_STRETCH_FLOOR`) where the whole surface is
stretching again (J above 1.15); and a crest breaking this instant on the total Jacobian, with the
whole-sea gate, always shows.

The constants are calibrated so the foam the view draws for a weather sea covers W within a
factor of two. `src/render/ocean/monahan.test.ts` (High) and `monahanTiers.test.ts` (the others)
measure it with a CPU mirror of that composition (`src/test/foamCoverage.ts`): the share of a
512 m patch drawn with foam above ½, averaged over eight instants from 10 to 31 s of a spun-up sea
(three at Ultra), since a single instant varies up to threefold as wave groups pass. The mirror
stops at the combined foam. The shader then breaks it up with a fine texture, which fades out with
distance, so the measure is the foam seen from far off; close up the same patch has holes in it.

| U₁₀ [m/s]         | 3   | 5    | 10   | 15   | 20   | 25   |
| ----------------- | --- | ---- | ---- | ---- | ---- | ---- |
| Low: drawn / W    | 0   | 0.99 | 0.98 | 1.09 | 0.51 | 0.27 |
| Medium: drawn / W | 0   | 0.81 | 0.58 | 1.24 | 1.18 | 0.75 |
| High: drawn / W   | 0   | 1.60 | 0.71 | 1.56 | 1.31 | 1.32 |
| Ultra: drawn / W  | 0   | 1.54 | 0.78 | 1.87 | 1.50 | 1.59 |

Low has no foam maps and a 64² grid with gentle slopes. Its gate reaches the limit of 1 near
20 m/s, so in a storm it draws too little white. Calibrating on the foam maps alone (gate
0.62 + 0.45 √W) had left the drawn sea at 0.10 to 0.33 of W.

**Spray and spindrift from real crests** (`src/sim/crestSpots.ts`). When the wind is above
7 m/s or spindrift is on, the renderer asks the simulation for crests round the camera's focus.
Every 0.25 s the worker samples 64 seeded points on a ring 14–200 m out (squared-radius draw, so
nearer points are likelier) and keeps those at least 0.35 H_s above the mean level of the
surface the ships float on, H_s = 4√(represented variance). Crest spray bursts and spindrift
start from those spots, so they leave crests and not troughs.

**Glassy calm** (`src/render/ocean/calmWater.ts`). Below 3 m/s there is no wind to raise
capillary ripples. The close-range ripple normal fades out as smoothstep(0, 3, U) ·
clamp(0.35 + 0.05 U, 0.2, 2.5), and the sub-pixel slope variance that widens the sun glint falls
from 0.002 + 0.0011 U (3 m/s and up) to a floor of 0.0008 in still air. A windless sea
mirrors the sky with a tight glint; from 3 m/s up both are as before. In still air (U = 0) a
wind sea, weather-following or on its own wind, raises nothing at all.

## Coast

**The setting** (`environment.coast`, saved in the experiment). `none` (the default, and every
preset) is the open sea: nothing below changes a single number. `homeReef` makes the home reef
a ring round the start; `islands` makes the islands a coast that the sea and the ships meet.

**The field** (`src/ocean/coast/coastField.ts`). A deterministic transfer field baked in the sim
worker in 256 m tiles of 8 m cells. Each cell holds the seabed depth h, one height factor per
FFT cascade band (4) and a breaking strength. A band is described by its energy period, its
energy-weighted mean direction and its energy (`bands.ts`); analytic waves join the band nearest
their period. Focused groups are transient and shape the bands only when nothing steady does (a
sea of groups alone is described by the groups' own waves). `OceanField` multiplies each cascade
term and each analytic wave by its band's factor at the wave's label point (a regular wave's
Stokes second harmonic is the scaled wave's own, under the same a/4 cap as on the GPU), so ships,
gauges and the view read the same sea. Only heights change: wavelengths and directions do not.

The felt seabed (`src/world/coastSeabed.ts`) is exactly the experiment's depth on open water,
with no shelf relief, so a shallow experiment's own sea is never shoaled or broken by it. Relief
is added only where a coast's reef rises above that floor: the ring under `homeReef`, the
islands' reefs and land under `islands`. Past a reef's influence (600 m) its flank steepens toward
the deep, the depth growing by a factor e every 250 m until it meets the experiment's depth, so
neither a submarine nor a long swell meets a cliff. The drawn floor ends where the reef does, far
below what can be seen. The sunk home seamount is scenery only.

For a band the factor is f = S · K_s · c, bilinear between cell centres, exactly 1 where the
seabed is the open sea's and nothing is upwave within 2 km:

- **Shelter S.** March upwave from the cell to 2 km in 16 m steps, with 9 samples across the
  ray spread over the diffraction width w = √(λ s / 2) at distance s (at most 1200 m: a
  solitary wave's λ is its spacing, which can be thousands of kilometres). Each sample reads how
  blocked the water is (1 on land; over a shoal 1 − the breaking cap there), the samples are
  averaged with Gaussian weights, and the occlusion O is the largest of those values times a
  taper that falls from 1 at 1.5 km to 0 at 2 km. The wind regrows short waves behind the
  obstacle: R = 1 − exp(−s / (20 λ)) when the wind U > 0 and the band's phase speed c < 1.2 U,
  where s is the distance back to the obstacle. S = max(1 − O, R). Behind an island 200 m across,
  one radius behind its downwave shore, the peak band is at most 0.5 (validation V6).
- **Shoaling K_s** = √(c_g(env.depth) / c_g(h)) for the band's period, so it is exactly 1 at the
  experiment's depth (`coastPhysics.ts`; for a 10 s wave 0.9978, 0.9165, 0.9835 and 1.1626 at
  100, 30, 10 and 4 m).
- **Breaking c.** The sea as a whole is held to H_s ≤ 0.55 h + max(0, H_s,open − 0.55 · env.depth),
  so a shallow experiment's open sea is never cut. Where the shoaled, sheltered H_s
  (H_s,open · √(Σ e_b (S K_s)² / Σ e_b)) exceeds that limit every band is scaled by
  c = limit / H_s, and the breaking strength is 1 − c. Individual waves (γ_b = 0.78) are not
  broken separately: analytic waves share their band's factor. A sea of regular waves alone is
  held by its H_s = √2 H, so a regular wave is cut at H ≈ 0.39 h, about half the 0.78 h at which
  a single wave would break.
- **Nonlinear waves** (Stokes 5, cnoidal, solitary) follow the same bands: each takes the factor
  of the band its period falls in, on the CPU and in the shader, and counts toward the total H_s
  the depth holds. They keep their open-sea shape; only the height changes.
- **Slopes** of the drawn and felt surface are scaled by the factors but leave out the slope of
  the factors themselves (η ∂f/∂x). A factor changes over a tile's 8 m samples far more gently than
  a wave does, and both sides leave it out, so ships and view agree.

**The drawn sea** (`src/render/ocean/coastWater.ts`). The worker posts an 8 × 8-tile window
(2 km) round the camera, moved up to 500 m toward what it looks at (`coastFocus.ts`); the ocean shaders read it under a `COAST` define, scale the cascades,
the analytic waves and the cascade slopes by their bands' factors and lay surf foam where the
breaking strength passes 0.05 (full at 0.4). The foam maps grow from the open sea's waves, so
each map's whitecap trails are thinned by its band's factor (never raised), and the wind's foam
streaks by the bands' mean factor. The velocity and pressure overlays read the same coastal sea.
The factors ease to 1 over the window's outer 128 m, so the coast is drawn in full to at least
640 m from the camera (up to about 900 m) and the open sea beyond; the felt sea has no window. The first window arrives with the sea it belongs to, so a
reload never draws one experiment's sea with another's coast. With no coast the define is absent
and the programs are the open sea's byte for byte.

**The home reef ring.** Rim crest 4 m deep at 250 m from the start, walls of 1:2 into the
lagoon and an outer flank of 1:6; the lagoon is today's sunk crest (at least 21 m and three
times the deepest draft); one pass 60 m wide at its floor on bearing 225° (south-west), as deep
as the lagoon. Under `none` and `islands` the home reef is the sinking scenery it always was.

**Grounding** (`src/vessel/grounding.ts`). With a coast, five stations along the keel line are
checked against the seabed under them after each step. When one is below it the ship stops dead
for the rest of the run (velocities and thrust zeroed, position held) and its telemetry reads
`grounded` (the inspector shows "Aground"). The wind and the sea round her go on being read, and
another ship cannot push her off. A holed ship goes on flooding and pumping there, and
her keel rests on the seabed instead of in it. A submarine never sticks: her depth order is held
10 m above the seabed under her, and if her keel still meets it she is lifted clear and stops
sinking, aground only while she touches, and free to rise. A ship that founders settles on the
seabed under her (the coast's, not the experiment's depth) as a wreck, not aground.

**Limits.** No refraction (directions never turn toward the shore), no wavelength change in
shallow water (the drawn and felt waves keep their deep-water lengths), no set-up, run-up or
currents from breaking, and no refloating or damage when a surface ship is aground.

## Basin (`src/ocean/basin/`)

`experiment.basin` is a walled rectangle whose water is solved on a grid. For depth h, discharges
P and Q and a bed at height z:

    h_t + P_x + Q_y = 0
    P_t + (P²/h + g h²/2)_x + (PQ/h)_y = −g h z_x − friction      (and the same for Q)

They are solved by finite volumes: limited third-order reconstruction, hydrostatic reconstruction at
the faces (Audusse et al. 2004), HLL fluxes, Manning friction and wet and dry fronts. Water at rest
stays at rest over any bed. Time steps are SSP-RK2. The **Boussinesq** model adds the dispersive
terms of Madsen & Sørensen (1992) with B = 1/15 and steps with SSP-RK3; where a wave breaks
(η > 0.8 d) they are switched off and the front runs on as a shock (Tonelli & Petti 2009). One side
can be open: the sea outside comes in there and the basin's waves leave, with no dispersion in the
four cells next to it.

| Check                                           | Result                                                          |
| ----------------------------------------------- | --------------------------------------------------------------- |
| V5, dam break against Ritter, three grids       | L1 error 3.1, 1.5, 0.72 × 10⁻³ (first order, as a shock allows) |
| V6, run-up on a beach (Synolakis), cells 0.05 d | 3.8 % and 4.5 % low (9.4 % and 8.5 % at 0.2 d)                  |
| Wave period against Airy, k d = 0.5, 1, 2, 3    | 0.9998, 0.9997, 0.9946, 0.9765 (Boussinesq)                     |
| Solitary wave over 60 depths                    | keeps 97.7 % of its height (Boussinesq)                         |

**Limits.** One basin per experiment. The coupling goes one way: the sea outside does not feel the
basin, and ships do not push its water. Inside, pressure is hydrostatic and the flow the same at every
depth, so ships in short waves feel too much below the surface. Ships pass through the walls. The Berkhoff
shoal (V7) is not validated, because the repository does not have the published measurements.

## Event schedule (`src/sim/schedule.ts`)

`experiment.events` changes the run at set times: the mean wind and the weather go to new values
over a ramp, a wave system grows or falls to a multiple of its height, a rogue wave comes to a focus,
a ship gets an order. All but the orders are pure functions of time, so a run repeats exactly.
Waves keep their phases while they change height.

**Limits.** More wind does not raise the sea by itself; schedule the waves with it. The heights of
Stokes 5, cnoidal, solitary, focused and breather waves cannot be scheduled. Gust patterns and the speed
of squalls keep to the wind at the start. A change to the schedule starts the run again.

## Wind loads and sails (`src/vessel/windLoads.ts`)

Wind acts on every vessel at the air velocity relative to the ship, V_a, in the body frame.

- **Windage** (Isherwood/Blendermann-type drag, Fossen 2011 §10.1):
  `X = ½ρ_a C_X A_F |V_a| V_ax`, `Y = ½ρ_a C_Y A_L |V_a| V_ay` with C_X = 0.7, C_Y = 0.9.
  The lateral force acts at the centroid of the lateral area shifted 0.15 L toward the windward
  end (Hughes 1930), which gives the weather-vaning yaw moment. The heeling moment is that force
  times the centroid height. Frontal and lateral areas are rasterised from each hull and its
  superstructure.
- **Square sails:** one aerodynamic surface of area A_s set to a fraction `set` with
  `C_L(α) = 1.25 sin 2α · f(α)` and `C_D(α) = 0.08 + 1.2 sin² α`. f rises smoothly from 0 at
  α = 8° to 1 at 20° because a square sail luffs at small angles of attack. Lift is
  perpendicular and drag parallel to the apparent wind, and the force falls with cos² of heel.
  The crew braces the yards between a minimum angle and square to maximise drive, which
  reproduces a square-rigger's inability to point higher than about 60° off the wind. With the
  autopilot on, the crew reefs above 13 m/s apparent wind (about Beaufort 6).

- **Bermuda rig and fin keel (sloop yacht):** a main and a jib, each a lifting surface with
  its own aspect ratio, take lift and drag from the apparent wind; the sheets are trimmed every
  step for maximum drive and eased together once the heeling moment passes what the hull can
  carry. The fin keel is a lateral foil with a Helmbold lift slope that resists the side force
  (leeway), and telemetry reports jib sheet angle, main angle of attack, leeway and VMG. The
  boat points about 40° off the true wind (`vessel.upwind.test.ts`). Its auxiliary engine is
  driven by the same throttle as the sail plan.

## Damage and flooding (`src/vessel/damage.ts`, `src/vessel/flooding.ts`)

A breach lets sea water into one of 4–7 transverse watertight compartments (one per ~20 m of
hull; each is the box of the bay's length and height with the breadth that matches the hull's
mean section area, so a barge is exact). Triggers: a collision costing at least 2 % health
breaches the compartment nearest the contact point (area 0.1·B·D·damage), a heavy slam (3 % of
health lost in one slam) the forefoot (0.04·B·D·damage), and the inspector's "Flood compartment"
order opens a hole of 0.02·B·D. Only collision and slam breaches need the experiment's `damage`
switch.

- **Flow:** orifice law `Q = C_d A √(2 g |Δh|)`, C_d = 0.6, `Δh = max(η, z_b) − max(ζ, z_b)`,
  with η the local wave elevation at the breach, ζ the inside free surface and z_b the breach
  height. Water enters while the sea is higher and drains while it is lower. The volume moved in
  a step is capped at the volume that equalises the levels, so the inside level rises
  monotonically to the outside level without overshoot at any time step (tested to Δt = 1/30 s
  against the analytic Torricelli decay `Δh(t) = (√Δh₀ − k t / 2)²`). Pumps empty a bay in
  240 s after the crew plugs the holes (`pump` / `repair` commands).
- **Loads:** the floodwater in each bay is quasi-static with a world-horizontal free surface
  clipped by the box walls. Its weight `m_f g` acts at the centroid of that clipped volume in the
  six-degree-of-freedom equations, so end bays trim the ship and the added weight sinks it by
  `m_f / (ρ A_wp)` (verified against a box barge).
- **Free surface:** because the centroid is that of the tilted water body, it moves to the low
  side when the ship heels. For a wall-sided part-filled bay the heeling arm is `(i/V) tan φ` with
  `i = l b³ / 12`, which is the classical `GM_eff = GM − ρ i / Δ` (Biran & López Pulido 2014,
  ch. 8), reproduced here to large angles with no correction to GM. The telemetry reports
  `GM_eff = KB′ + BM′ − KG′ − ρ Σ i / Δ′` with `KB′ = (∇ KB + δ A_wp (T + δ/2)) / ∇′`,
  `BM′ = BM ∇/∇′`, `KG′ = (Δ KG + Σ m z) / Δ′` and `δ = m_f/(ρ A_wp)`. The simulated roll period
  of a flooded barge matches `2π √((I + A₄₄) / (Δ′ g GM_eff))` within 1 %.
- **Foundering:** when the hull is 98 % submerged with water aboard, health goes to 0 (cause
  "flooding"); the wreck falls at a bluff-body terminal speed and rests on the seabed. Capsize
  keeps using the existing path.
- **Simplifications:** full-width bays flood level, so a one-sided hole does not list the ship
  directly (list appears through lost GM); no sloshing dynamics, no cross-flooding time, 100 %
  permeability, floodwater adds weight but not inertia, one lumped breach per bay.

## Anchors and moorings (`src/vessel/mooring.ts`)

The anchor line is a quasi-static elastic catenary on a frictionless flat seabed, solved afresh at
every substep from the hawse pipe position (the bow reference point) and applied there as a force
and its moment about the CoG. With `h` the fairlead height above the anchor level, `X` its
horizontal distance from the anchor, `L` the unstretched line length, `w` the submerged weight per
metre and `EA` the axial stiffness, the horizontal tension `H` is uniform along the line and the
fairlead vertical tension `V` satisfies (Jonkman 2007, NREL/TP-500-41958, eqs. 2-28 to 2-31; Faltinsen 1990, ch. 8):

- **part on the bottom** (`V <= wL`): `X = (L - V/w) + (H/w) asinh(V/H) + H L / EA` and
  `h = (H/w)(sqrt(1 + (V/H)^2) - 1) + V^2 / (2 EA w)`; the hanging length is `V/w`. In the
  inextensible limit this reduces to `Ls^2 = h^2 + 2 h H / w` and fairlead tension `T = H + w h`.
- **fully lifted** (`V > wL`): the same with `asinh(V/H) - asinh((V - wL)/H)`; the anchor is pulled
  up with `V - wL`.
- **slack**: if `X <= L - s0` (`s0` the length that hangs vertically, `h = s0 + w s0^2 / (2 EA)`)
  the horizontal force is exactly zero and only the hanging weight `w s0` pulls the bow down.
  A line too short to reach the bottom is a straight elastic bar, `T = EA (D - L) / L`.

For given `H` the first `h` equation is a quadratic in `(V/H)^2`, so `V(H)` is explicit and `X(H)`
increases monotonically; `H` is found by a bracketed false-position/bisection search, which cannot
diverge at slack, near-vertical or over-stretched lines (tested over a grid of 1800 cases for
finite output). Chain scales with the ship: diameter `d = 5.5 (Delta/t)^(1/4)` mm, weight
`0.0219 d^2 (1 - rho/7850) g` N/m, `EA = 47.4e9 d^2` N (d in m; Jonkman 2007 chain), carried
length `90 + 1.2 L_ship` m; scope is line length over depth (3-7 from the inspector, limited by the
chain carried, and no anchoring where the water is deeper than the chain reaches). The anchor has
a mass `1.5 d^2` kg and holds `12` times its weight horizontally. Above that the anchor drags toward
the vessel at `30 (H/H_hold - 1)` m/s (at most 20 m/s) and the pull settles near the holding
limit. A mooring buoy (experiment `mooring.kind: "buoy"`) is a fixed point at the surface with
a lighter pennant (a quarter of the chain weight) and unlimited holding. The chain adds damping
of 8 % of critical for the surge/sway of the moored ship (line drag and bottom friction, from the
tangent stiffness and the ship plus added mass); hull drag, radiation damping and wind damp the rest.

- **Validation:** the unit tests reproduce a hand calculation (`H = 20 kN`, `w = 1 kN/m`, `h = 40 m`,
  `L = 200 m`: hanging length 56.57 m, reach 178.69 m, `T = H + w h = 60 kN`), compare the elastic
  solution with a direct numerical integration of the elastic-catenary ODEs for three stiffnesses,
  and the taut limit with `EA` times the strain. In the moored-ship validation a trawler in a
  15 m/s wind settles with a chain pull of 3.9 kN against a 3.8 kN wind load, a cargo ship in
  wind and a 2 m swell stays inside its watch circle with the wave drift adding to the pull, drags
  in a 45 m/s gale, and weighing the anchor lets it drift downwind.
- **Simplifications:** quasi-static line (no line inertia or snap loads), frictionless bottom, flat
  seabed at the still depth, the anchor sinks vertically from the hawse when dropped, current drag
  on the chain is lumped into the damping above, anchor holding does not depend on the line
  angle at the anchor.
