# Open-sea water physics alignment — design

Status: **approved by the owner as written** (2026-12-16). Branch `claude/open-sea-physics`, from
`main`.

## Intent

The owner asked for "a realistic water engine & physic alignment to ensure that the water remains
valid & realistic & idealistic for our simulator and environmental configurations +
worldbuilding", and chose to take it in two projects: **open sea first**, then a close follow-up
on **coastal interaction physics**. This document is the first project.

The wave engine itself is sound. It uses Tessendorf FFT in four cascades (1024, 256, 64 and 16 m)
with JONSWAP, Pierson–Moskowitz and TMA spectra, Mitsuyasu spreading and finite-depth dispersion,
and the CPU and GPU share the spectral data and the clock. What drifts from reality is everything
_around_ the engine:

- the weather and the sea can disagree;
- the growth curve runs away in extreme wind;
- the whitecap, spray and calm-water look is tuned by eye rather than tied to the sea it sits on;
- a few limits are silent.

The aim is that any configuration a person can reach (a weather preset, a scenario, a hand-built
experiment) shows a sea that a seafarer or an oceanographer would accept for that wind, and that
the docs say what the code does.

## Goals

1. **Wind and sea agree.**
   - Applying a weather preset gives a sea that matches its wind. When no wave system follows the
     weather, applying a preset adds one (the existing "Weather sea": `followWeather`, 200 km
     fetch), so the sea is never left behind.
   - A hand-built experiment whose wind and sea disagree shows a notice in the inspector, with a
     one-click fix. "Disagree" means the wind sea is more than a Beaufort step below what the mean
     wind raises over its fetch, or the wind is under 3 m/s while a wind sea is driven harder.
   - The scenarios that pair a strong wind with swell alone gain a weather-following wind sea:
     **Agulhas Current** (12 m/s, Bft 6) and **At anchor** (14 m/s, Bft 7).

2. **Growth stays within the record.**
   - Wind-sea height is held to observed extremes. The largest buoy-measured significant wave
     heights are about 19–20 m, and hurricane seas are fetch- and duration-limited by the moving
     storm.
   - At long fetch a 42 m/s wind must not give the present Hs ≈ 38 m. The Hurricane scenario
     (200 km fetch) already resolves to about 9.6 m, which matches its "10 m sea" summary, and it
     must stay there.
   - Hs and Tp are continuous and never fall as wind or fetch rises, including across the
     fully-developed limit. Today γ jumps from 3.3 to 1 there and Tp steps.

3. **Whitecaps measured against Monahan.**
   - The breaking gate is driven by the mean wind over the whole sea (or the squall's wind inside
     a squall), not the gusty wind at the camera.
   - The gate never exceeds 1. Today it does above about 32 m/s, where flat water (J ≈ 1) foams.
   - The foam coverage the renderer draws is measured in a test against the Monahan fraction
     W = 3.84·10⁻⁶ U^3.41 and lands within a factor of two of it from 5 to 25 m/s.

4. **Spray and spindrift ride the crests.**
   - Crest spray spawns at the local surface height of a crest, from the same ocean field the
     ships use.
   - Spindrift streaks leave from wave tops downwind.
   - Neither appears at random heights in mid-air or under the water.

5. **Calm is glassy; swell is clean.**
   - With no wind, the surface is a mirror carrying only the swell. Today a ripple roughness floor
     of 0.35 at U = 0 (`OCEAN_FRAG`, the `rough` term) keeps a wind-roughened look.
   - Sub-grid slope variance falls to the slick-sea value (Cox–Munk slick) rather than
     `0.002 + 0.0011 U`.
   - A swell system has no wind-sea tail. Its spectrum is tapered above about twice its peak
     frequency, because a swell that has travelled from a distant storm has lost its short waves.

6. **Silent limits speak.**
   - The GPU draws at most 48 analytic (regular and focused) components. Beyond that the
     inspector says so and the GPU keeps the 48 most energetic, while the CPU, which feels all of
     them, is unchanged.
   - Swells longer than the largest cascade can carry cleanly (Tp above about 18 s, λ ≳ 500 m in
     the 1024 m tile) are drawn without visible tiling. My call: render them as analytic
     components, since a long swell is narrow-banded anyway.

7. **The docs match the code.** PHYSICS.md is reconciled with the code on:
   - the Jacobian cross term;
   - the foam gate's range: it says "about 0.45 to 0.75", but the code is 0.5 + 0.7√W (+0.15 in
     a squall);
   - the mean-level statements for Gerstner and Stokes components.

## Non-goals

- **Anything at the coast.** That covers sheltering behind islands, refraction, shoaling,
  depth-induced breaking over reefs and lagoons, and ships feeling a depth-varying sea. This is
  the follow-up project (below). Islands and reefs stay scenery to the wave field here.
- A third-generation spectral wave model (time-stepped wind input, whitecapping dissipation and
  four-wave transfer).
- New wave theories, CFD, or plunging-breaker geometry.
- Currents beyond the existing uniform Doppler shift. Wave–current steepening on the Agulhas edge
  stays out of scope and is already noted in that scenario.
- Changing the visual-only status of the 16 m cascade for ship forces.

## Anti-goals

These would make the project a failure even if it technically works:

- A preset or scenario whose character the owner knows changes without the PR saying so. Every
  scenario whose resolved Hs, Tp or foam changes is listed in the PR with before and after
  numbers and images.
- The CPU sea (what ships feel and what gauges read) and the GPU sea (what is drawn) drift apart.
- Runs stop being deterministic for a seed.
- Low and Medium quality change shader bytes without that being intended and re-pinned.
- Frame time rises noticeably. The budget is +2% on High against `main`, measured alone.

## Constraints

- Pure functions for every new rule (growth cap, γ blend, swell taper, gate, mismatch check),
  unit-tested, with the shader side mirroring them as `foamSim.ts` does today.
- `ocean.validation.ts` stays green. New validation cases cover:
  - Hs and Tp monotone in U and fetch;
  - Hs ≤ the cap;
  - the gate ≤ 1;
  - Monahan coverage within a factor of two;
  - a glassy calm at U = 0;
  - the swell tail removed.
- Shader pins in `heroWater.test.ts` are re-pinned only for the variants a change is meant to
  touch, and the PR says which.
- Saved experiments still load. Any new schema field has a default that reproduces the old
  behaviour where the old behaviour was right.

## Approaches

1. **Targeted corrections inside the current engine** (recommended, my call). Each goal is a
   bounded change to the function that owns it:
   - `windSeaParameters` for growth;
   - `resolveSea` and the inspector for agreement;
   - `whitecapGate`, `foamGate` and the wind they are fed for whitecaps;
   - the spray and particle spawners;
   - the ocean fragment roughness terms;
   - `GpuOcean` for the limits.

   It keeps the engine that already works and lets each change be checked against a number. It
   cannot model a sea growing and decaying over hours.

2. **A time-stepped parametric sea.** The weather sea integrates a growth equation in simulated
   time (duration-limited growth, decay after the wind drops) and re-scales the FFT amplitudes as
   it goes. It is more alive and realistic in changing weather. But it puts a state machine in the
   middle of a deterministic sea, makes CPU/GPU agreement harder, and is a much larger project.

3. **Handbook lookup tables.** Hs and Tp are taken from tabulated Coastal Engineering Manual
   curves by wind, fetch and duration. It is simple and matches the handbook, but it is jumpy
   between table cells and loses the continuous spectral shape the renderer relies on.

Approach 1 delivers every goal. Duration growth is the one thing it does not give; I propose it
as a droppable last task (an effective-fetch reduction for a stated storm duration, CEM
gt/U = 68.8 (gx/U²)^⅔), not as a time-stepped sea.

## Decided so far

- Scope: open sea first; coastal physics next (owner).
- Approach 1 (my call; confirmed by the owner with this document).
- Applying a weather preset with no weather-following sea adds one (my call; the inspector
  already offers it as a button).
- Long swells go analytic rather than adding a fifth cascade (my call; a fifth 4 km cascade costs
  a full FFT pass for a few components).

## Left to the builder

- How the growth cap is shaped. A smooth saturation such as Hs_max·tanh(Hs/Hs_max) with
  Hs_max = 20 m keeps Tp from the same steepness, or a drag-saturated effective wind could do it.
  Either meets goal 2 if its tests pass.
- How γ and α blend across the fully-developed limit.
- The exact swell taper shape and where it starts (between 1.5 and 2.5 ωp).
- How the mean-wind field reaches the shader. Today `uWind` is the camera's gusty wind.

## Builder's questions, settled

A fresh reader planned from this document and asked the questions below. Each answer is my call,
marked so the owner can check it.

1. **What "right" means for the strong-wind seas.** The growth model plus the cap decides; nothing
   is hand-tuned to a target.
   - Hs_max = 20 m.
   - The cap only bites at long fetch. The Hurricane, Storm and Gale scenarios (fetch-limited)
     change by less than 5%, and a test pins that.
   - Fetch stays as each scenario sets it.
2. **What counts as swell.** A new optional field on `spectrum` systems, `swell: boolean`,
   defaulting to `false`, so saved experiments and hand-built wind-sea spectra are untouched.
   - The taper applies only when it is true.
   - Scenario systems named as swells (Southern Ocean swell, At anchor's swell, and any other
     system whose name says swell) set it.
3. **The mismatch rule.**
   - The "wind sea" is every enabled `wind` system plus every `spectrum` system not marked swell.
   - Expected Hs is the fully-developed-or-fetch-limited Hs that the mean wind raises over 200 km.
   - The notice shows when the largest wind-sea Hs is below half the expected Hs and the wind is
     at least 8 m/s (Bft 5). That catches a swell-only sea under a strong wind, as in Agulhas and
     At anchor.
   - It also shows when the wind is under 3 m/s while a `wind` system with its own wind speed is
     driven at more than 8 m/s.
   - The one-click fix adds a weather-following wind sea (as the existing button does) and never
     retunes a system the person built.
4. **The scenario seas.** Each scenario gains the `weatherSea` helper's system with spread s = 8:
   - Agulhas Current: 300 km fetch, seed 1866;
   - At anchor: 20 km fetch, seed 1818. Its 28 m depth limits it through TMA, which is right.

   Their before and after Hs and Tp go in the PR table.

5. **Long swell.**
   - A `swell: true` system with Tp ≥ 18 s is represented, on both the CPU and the GPU, by 12
     analytic components drawn from its own spectrum and spreading (same seed, same data).
   - It then leaves the FFT. Its m0, and so its Hs and Tp at a gauge, are preserved within 2%
     (tested).
   - The 12 count toward the GPU's 48.
6. **Low-wind curve.**
   - Ripple roughness becomes `smoothstep(0, 3, U)·(0.35 + 0.05 U)`. It is a mirror at 0, unchanged
     from 3 m/s, and still multiplied by the gust terms.
   - Sub-grid slope variance becomes `0.0008 + 0.0011 U` below 3 m/s, joining the present curve
     at 3 m/s. 0.0008 is the slick-sea intercept scaled by the same ratio the present curve uses
     against clean Cox–Munk.
   - `FINE_WIND` stays.
7. **The Monahan test.**
   - It runs on the CPU mirror (`foamSim.ts` gate and injection), over a Jacobian field built
     from the same spectral data the GPU gets, for a weather-following sea over 200 km.
   - It counts the fraction of texels injecting foam at U = 5, 10, 15, 20 and 25 m/s.
   - The shader is kept equal to the mirror by the existing mirror tests.
   - One browser check reads back foam coverage at 15 m/s as a sanity check.
8. **Frame time.** It is measured with the existing bench, branch, base, base, branch, run alone at
   the default Orbit camera on High in Gale. It is reported with the spread of the runs. If the
   noise is larger than 2%, the PR says so rather than claiming the budget.
9. **The squall gate.**
   - Inside a squall the gate uses that squall's gust wind, as the weather model already computes
     it at the camera.
   - Elsewhere it uses the mean wind. A new `uWindMean` uniform carries it, and `uWind` keeps the
     gusty value for ripples and spray.
   - The existing `+0.15·squall` term stays, and the gate is clamped to ≤ 1.

## Evidence the PR will carry

- Before and after images at High for Calm, Breeze, Gale, Hurricane, Agulhas Current and At anchor.
- A table of resolved Hs and Tp per weather preset and scenario, before and after.
- The Monahan coverage test output.
- A frame-time table against `main`.

## Follow-up project: coastal interaction physics

Separate design, drafted in `2026-12-16-coastal-physics-design.md` (awaiting the owner, with one
question only they can answer). The outline it started from:

- the sea feels bathymetry: islands shelter their lee; waves refract round headlands and shoal
  onto reefs;
- depth-limited breaking (H/h ≈ 0.78) on the reef crest and in the lagoon mouth, with surf foam
  where it breaks;
- ships and gauges near the coast read the same depth-varying sea that is drawn.
