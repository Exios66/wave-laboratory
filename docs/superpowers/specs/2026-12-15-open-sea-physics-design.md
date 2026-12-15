# Open-sea water physics alignment — design

Status: draft for the owner's approval. Branch `claude/open-sea-physics`, from `main`.

## Intent

The owner asked for "a realistic water engine & physic alignment to ensure that the water remains
valid & realistic & idealistic for our simulator and environmental configurations +
worldbuilding", and chose to take it in two projects: **open sea first**, then a close follow-up
on **coastal interaction physics**. This document is the first project.

The wave engine itself is sound. It uses Tessendorf FFT in four cascades (1024, 256, 64 and 16 m)
with JONSWAP, Pierson–Moskowitz and TMA spectra, Mitsuyasu spreading and finite-depth dispersion,
and the CPU and GPU share the spectral data and the clock. What drifts from reality is everything
*around* the engine:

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
   - The 42 m/s Hurricane preset must not give the present Hs ≈ 38 m.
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
- Approach 1 (my call; for the owner to confirm with this document).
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

## Evidence the PR will carry

- Before and after images at High for Calm, Breeze, Gale, Hurricane, Agulhas Current and At anchor.
- A table of resolved Hs and Tp per weather preset and scenario, before and after.
- The Monahan coverage test output.
- A frame-time table against `main`.

## Follow-up project: coastal interaction physics

Separate design, started as soon as this one is merged or ready for review. The outline to brainstorm:

- the sea feels bathymetry: islands shelter their lee; waves refract round headlands and shoal
  onto reefs;
- depth-limited breaking (H/h ≈ 0.78) on the reef crest and in the lagoon mouth, with surf foam
  where it breaks;
- ships and gauges near the coast read the same depth-varying sea that is drawn.
