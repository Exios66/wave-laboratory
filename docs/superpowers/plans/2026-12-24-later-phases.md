# Later phases: section view, split screen, second order, events, basin, scripts

The six items `docs/PLAN.md` still listed as later phases, in the order they are built. Each one
follows the repository's rules: a CPU model that is the truth, the view drawing that same state,
SI units, old experiment files unchanged, Low and Medium ocean programs byte-identical while a
feature is off.

## 1. Cross-section view (`src/sim/section.ts`, `src/render/section/`)

- The renderer asks for a slice with its camera probe; the worker samples `OceanField.column` on a
  vertical plane and returns surface height, dynamic pressure head and velocity. So the section
  shows every wave model, the current and the basin without a second implementation.
- The sea on the camera's side of the plane is not drawn (`SECTION` define, one `discard`), the
  cut face is a mesh coloured by dynamic pressure or water speed, and tracer particles leave
  trails, so the circles of deep water and the flat ellipses of shallow water can be seen.
- The plane follows the ship or the map point; it lies along the waves, along the ship or across
  the view. View state, not saved in experiments.

## 2. Second-order bound waves (`src/ocean/secondOrder.ts`)

- `environment.secondOrder` (default off). Pair kernel derived from the second-order free-surface
  conditions in finite depth (equal to Sharma & Dean 1981 / Dalzell 1999).
- The choppy (Lagrangian) surface already carries part of the second order. The field adds only
  the difference between the exact kernel and what choppiness gives, so nothing counts twice.
- Interactions inside each of the two longest cascades. The worker sums them per snapshot on the
  128² physics grid and adds them to the spectrum; the view receives and adds the same spectrum.

## 3. Event schedule (`src/sim/schedule.ts`)

- `experiment.events` (default empty): wind ramps, wave-system height ramps, a rogue wave at a time
  and place, ship orders, weather ramps. Pure function of time, so runs stay reproducible.
- Sea changes rebuild h₀ with the same seeds: phases carry on, only amplitudes move.

## 4. Shallow-water basin (`src/ocean/basin/`)

- `experiment.basin` (absent by default): a walled rectangle of the world solved on a grid.
  Tier A: nonlinear shallow water, finite volumes with hydrostatic reconstruction (Audusse et al. 2004) and HLL fluxes, wet/dry, Manning friction, SSP-RK2.
  Tier B: Madsen–Sørensen 1992 Boussinesq terms on the same grid (Tonelli & Petti 2009 hybrid),
  switched off where waves break.
- One-way: ships and gauges inside feel the basin; it can be driven by a wavemaker or by the open
  sea at its edge; ships do not push the water back.
- V5 (Ritter dam break), V6 (Synolakis run-up), solitary wave, seiche period and lake at rest are
  tests. V7 (Berkhoff) needs the published transect data, which the repository does not have.

## 5. Scripting (`src/script/`)

- `lab` API over `Simulation` in its own worker, with network and storage globals removed; Stop
  terminates it. Scripts live in the browser's storage, never in share links.
- Script tab: editor, examples, log, results table, chart, CSV. `pnpm lab file.js` runs the same
  API in Node.

## 6. Split screen (`src/ui/compare.ts`)

- A second worker and renderer run a variant of the open experiment (linear waves, second order,
  light or deep loading, no coast, or a pinned copy), advanced by the same clock, with the camera
  shared. As built it can also turn the ships, raise the waves and swap the basin's water model.

## Order and checks

Each part lands as its own commit with unit tests written first, then a browser test. At the end:
the full `pnpm check`, `pnpm validate`, `pnpm test:e2e`, screenshots, and the docs.
