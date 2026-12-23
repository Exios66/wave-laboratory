# Open-Sea Physics Alignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every reachable sea (weather preset, scenario, hand-built experiment) one a seafarer would accept for its wind, without changing the wave engine.

**Architecture:** Bounded corrections at the functions that own each rule (approach 1 of the spec): wind-sea growth in `spectra.ts`, sea resolution in `systems.ts`, wind/sea agreement in a new `seaAgreement.ts`, the whitecap gate in `foamSim.ts` and its GLSL mirror, crest spray fed by the sim worker's ocean, the calm-water terms in the ocean fragment shader, and the GPU component cap in `gpuData.ts`. Every rule is a pure, unit-tested function; shaders mirror them as `foamSim.ts` does today.

**Tech Stack:** TypeScript, Three.js r186 (WebGL2), Vitest, Playwright, Zod schema.

**Spec:** `docs/superpowers/specs/2026-12-15-open-sea-physics-design.md` (approved as written, 2026-12-16).

## Global Constraints

- Hs_max = 20 m; the cap only bites at long fetch: Hurricane (42 m/s, 200 km, about 9.6 m today) and every other preset's resolved Hs change by less than 5%.
- Hs and Tp continuous and non-decreasing in wind speed and in fetch, including across the fully-developed limit.
- Breaking gate ≤ 1 at every wind speed.
- Foam injection coverage within a factor of two of Monahan W = 3.84·10⁻⁶ U^3.41 at U = 5, 10, 15, 20, 25 m/s.
- `swell: boolean` on `spectrum` systems, default `false`; saved experiments load unchanged.
- Ripple roughness `smoothstep(0, 3, U)·(0.35 + 0.05 U)` (keeping today's clamp to [.., 2.5] and gust/squall factors); sub-grid slope variance meets today's `0.002 + 0.0011 U` at 3 m/s and falls to 0.0008 at U = 0.
- GPU draws at most 48 analytic components (`MAX_REGULAR`); it keeps the 48 most energetic; the CPU keeps all.
- A `swell: true` system with Tp ≥ 18 s becomes 12 analytic components on CPU and GPU, m0 preserved within 2%.
- Mismatch notice: largest wind-sea Hs < ½ × expected Hs (mean wind over 200 km) with wind ≥ 8 m/s; or wind < 3 m/s while a `wind` system with its own speed is driven above 8 m/s. The fix adds a weather-following sea and never retunes a person's system.
- Deterministic for a seed; CPU (ships, gauges) and GPU (drawn) seas stay in agreement.
- Frame time budget +2% on High in Gale against `main`, measured branch, base, base, branch, run alone; report the spread.
- Shader pins in `heroWater.test.ts` re-pinned only for the variants a change is meant to touch; the PR says which.
- PR follows `.github/pull_request_template.md` and CLAUDE.md: evidence images with alt text, no AI footers or session links, validated with `scripts/check-pr-body.mjs`.

## Review Focus

1. A saved experiment whose `spectrum` system has no `swell` field: loads with `swell: false` and resolves byte-identically (Task 2 test).
2. Wind speed 0 or below 0.5 m/s in a weather-following sea: growth stays finite, Hs ≥ 0, no NaN reaches the GPU (Task 1 test at U = 0).
3. A hand-built sea with more than 48 regular waves plus a long swell: the GPU keeps the most energetic 48, the inspector warns, the CPU still feels all (Task 4 test with 50 regulars + one Tp 20 s swell).
4. Applying a weather preset twice, or to an experiment that already follows the weather: no second weather sea is added (Task 5 test).
5. Crest spray when the sim worker sends no crest spots (paused, worker restarting, calm sea): no bursts, no throw (Task 8 test).

---

### Task 0: Baselines

**Files:**

- Create (scratch, not committed): `$S/sea-table.test.ts` run from the worktree, writing `$S/sea-before.txt`.

- [ ] **Step 1:** Write a scratch Vitest file that, for every entry of `PRESETS` and `SECRET_PRESETS` and for every `WEATHER_PRESETS` entry applied to a blank experiment with a 200 km weather sea, prints `id, system id, Hs, Tp, fullyDeveloped` from `resolveSea` and the Monahan `W` at that wind. Run it on this branch before any change. Expected: a table with Hurricane's weather sea at Hs ≈ 9.6 m.
- [ ] **Step 2:** Build `main` (`vite build`) into `$S/os-base`, and capture High screenshots of Calm, Breeze, Gale, Hurricane, Agulhas Current and At anchor at the default Orbit camera with `$S/prof/capture.cjs`. Expected: six PNGs.
- [ ] **Step 3:** Ledger: record both in `<workspace>/progress.md`. No commit.

### Task 1: Continuous, capped wind-sea growth

**Files:**

- Modify: `src/ocean/spectra.ts` (`windSeaParameters`)
- Modify: `src/ocean/systems.ts` (wind case already passes `p.gamma`; keep it)
- Test: `src/ocean/spectra.test.ts`, `src/ocean/ocean.validation.ts`

**Interfaces:**

- Produces: `export const HS_MAX = 20;` and `export function capWindSeaHeight(hs: number, tp: number): { hs: number; tp: number }` in `spectra.ts`; `windSeaParameters` keeps its signature and `WindSeaParameters` shape.

- [ ] **Step 1: Write the failing tests**
  - `windSeaParameters` Hs and Tp non-decreasing over U = 0.5…45 m/s in 0.05 m/s steps at fetches 10, 200, 1000, 5000 km, and over fetch 0.1…5000 km (log steps, 400 points) at U = 5, 12, 25, 42.
  - No step between neighbouring samples larger than 1% of the value (continuity across the fully-developed limit).
  - `hs ≤ HS_MAX` everywhere; `windSeaParameters(42, 5e6, 9.81).hs` between 18 and 20.
  - `windSeaParameters(42, 2e5, 9.81).hs` within 5% of today's value (pin the Task 0 number).
  - `windSeaParameters(0, 2e5, 9.81)` finite, `hs ≥ 0`.
  - `gamma` is 3.3 when `ωp,fetch ≥ 1.3 ωp,PM` and 1 when fully developed, continuous between.
  - Validation cases in `ocean.validation.ts`: monotone, ≤ cap, continuous.
- [ ] **Step 2:** Run `npx vitest run src/ocean/spectra.test.ts`. Expected: FAIL on monotone Tp at the PM limit, the cap, and continuity.
- [ ] **Step 3: Implement.**
  - ωp = max(ωp,fetch, 0.877 g/U), so Tp is continuous.
  - γ = 1 + 2.3·smoothstep(1, 1.3, ωp,fetch / ωp,PM).
  - Hs before the cap = min(Hs of the fetch-limited JONSWAP at γ = 3.3, Hs of PM) — both already built by `build()`; `alpha` is then whatever normalises the blended-γ shape to that Hs.
  - `capWindSeaHeight`: Hs' = Hs / (1 + (Hs/HS_MAX)⁴)^¼; Tp is left as the growth law gives it (changed while building: any shortening tied to the height made the period fall as the wind rose).
- [ ] **Step 4:** Run the spectra tests, `src/ocean`, and `ocean.validation.ts`. Expected: PASS. If an existing test pins a value across the old γ jump, update it with a ledger ruling naming the old and new value.
- [ ] **Step 5:** Commit `Hold wind-sea growth to the observed record, with no step at full development`.

### Task 2: Swell systems lose their wind-sea tail

**Files:**

- Modify: `src/schema/experiment.ts` (`SpectrumSystemSchema`), `src/ocean/spectra.ts` (`makeSpectrum`, `ShapeOptions`), `src/ocean/systems.ts`, `src/schema/presets.ts`, `src/ui/factories.ts` if it builds spectrum systems
- Test: `src/ocean/spectra.test.ts`, `src/schema/presets.test.ts`, `src/schema/experiment.test.ts` (or the schema's existing test file)

**Interfaces:**

- Produces: `swell: z.boolean().default(false)` on `SpectrumSystemSchema`; `ShapeOptions.swell?: boolean`; `export function swellTaper(omega: number, omegaPeak: number): number` (1 ≤ 1.5 ωp, raised cosine to 0 at 2.5 ωp, 0 above).

- [ ] **Step 1: Failing tests**
  - `swellTaper` is 1 at 1.5 ωp, 0 at 2.5 ωp, monotone between.
  - A swell spectrum has density 0 at 3 ωp and the same Hs (m0 within 0.5%) as the untapered one; a non-swell spectrum is byte-identical to today's.
  - An old experiment JSON (no `swell` key) parses with `swell: false`.
  - Every preset `spectrum` system whose name contains "swell" (case-insensitive) has `swell: true`; others false.
- [ ] **Step 2:** Run them. Expected: FAIL (`swellTaper` undefined, schema strips key).
- [ ] **Step 3:** Implement; `resolveSea` passes `swell: w.swell`. Mark Agulhas "Southern Ocean swell", "SW swell", shallow-swell "Swell", At anchor "Swell".
- [ ] **Step 4:** Run `src/ocean src/schema`. Expected: PASS.
- [ ] **Step 5:** Commit `Mark swells, and taper away the short waves a travelled swell has lost`.

### Task 3: Long swells drawn analytically

**Files:**

- Modify: `src/ocean/systems.ts`
- Test: `src/ocean/systems.test.ts` (create if absent), `src/ocean/ocean.validation.ts`

**Interfaces:**

- Consumes: `swell` from Task 2.
- Produces: `export const LONG_SWELL_TP = 18; export const LONG_SWELL_COMPONENTS = 12;` and `export function swellComponents(w: { id: string; hs: number; tp: number; spreading: Spreading; seed: number }, spectrum: FrequencySpectrum, theta0: number, dispersion: DispersionParams): ResolvedRegularWave[]`.

- [ ] **Step 1: Failing tests**
  - A `swell: true`, Tp 20 s, Hs 3 m system resolves to 0 spectral and 12 regular entries; Tp 17.9 s stays spectral.
  - Σ a²/2 of the 12 equals the spectrum's m0 within 2%.
  - Same seed → identical components; another seed → different phases.
  - Mean propagation direction (amplitude-weighted) within 2° of θ0.
  - An `OceanField` gauge over 30 min at the origin reads Hs within 5% of 3 m (validation file).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement: 12 equal-energy frequency bins of the tapered spectrum between 0.7 ωp and 2.5 ωp; each component's direction drawn from the system's spreading with a `mulberry32(seed)` stream; random phase from the same stream; `stokes: false`; `cothKh` from depth as the regular case does.
- [ ] **Step 4:** Run `src/ocean`. Expected: PASS.
- [ ] **Step 5:** Commit `Draw swells too long for the largest cascade as analytic waves`.

### Task 4: The GPU keeps the 48 most energetic components, and says so

**Files:**

- Modify: `src/ocean/gpuData.ts`, `src/render/ocean/GpuOcean.ts`, `src/sim/diagnostics.ts`
- Test: `src/ocean/gpuData.test.ts`, `src/sim/diagnostics.test.ts`

**Interfaces:**

- Produces: `export function gpuRegular(regular: readonly ResolvedRegularWave[], max: number): ResolvedRegularWave[]` (the `max` with largest amplitude, in their original order); `MAX_REGULAR` moves to `gpuData.ts` and is re-exported from `GpuOcean.ts`.

- [ ] **Step 1: Failing tests**
  - 50 regulars with amplitudes 1…50 → kept amplitudes 3…50 in input order.
  - ≤ 48 → the same array contents.
  - `seaDiagnostics` warns "The view draws the 48 largest of N analytic waves; ships feel all of them." when N > 48 and not otherwise.
  - 50 regulars plus a Tp 20 s swell (Task 3): kept set holds the 48 largest across both.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement; `GpuOcean.setData` uploads `gpuRegular(data.regular, MAX_REGULAR)`.
- [ ] **Step 4:** Run `src/ocean src/sim src/render/ocean`. Expected: PASS.
- [ ] **Step 5:** Commit `Draw the 48 largest analytic waves, and warn when there are more`.

### Task 5: Wind and sea agree

**Files:**

- Create: `src/ocean/seaAgreement.ts`
- Modify: `src/ui/components/Inspector.tsx` (`applyPreset`, `addWeatherSea`, a notice in the sea inspector)
- Test: `src/ocean/seaAgreement.test.ts`

**Interfaces:**

- Produces:
  - `export const WEATHER_SEA_FETCH_KM = 200;`
  - `export function weatherFollowingSea(index: number): WindSeaSystem` (what `addWeatherSea` builds today: `newWaveSystem('wind', index)`, name "Weather sea", `followWeather`, 200 km).
  - `export function expectedWindSeaHs(env: Environment): number` (`windSeaParameters(env.windSpeed, 200 km, g, TMA depth).hs`).
  - `export type SeaMismatch = { kind: 'sea-too-low'; expectedHs: number; seaHs: number } | { kind: 'wind-too-low'; systemId: string };`
  - `export function seaMismatch(waves: readonly WaveSystem[], env: Environment): SeaMismatch | null`.
  - `export function applyWeatherPreset(draft: Experiment, preset: WeatherPreset): void`.

- [ ] **Step 1: Failing tests**
  - Agulhas and At anchor (as on `main`) → `sea-too-low`; Moderate sea, Hurricane, North Sea storm → null.
  - Wind 2 m/s with a `wind` system at its own 12 m/s → `wind-too-low` naming it; at 7 m/s → null.
  - A `spectrum` system with `swell: true` does not count as wind sea; one with `swell: false` does.
  - `applyWeatherPreset` on an experiment with no follower adds exactly one weather sea; applying it again adds none; it never changes an existing system.
- [ ] **Step 2:** Run. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement; Inspector uses `applyWeatherPreset` and `weatherFollowingSea`; the waves panel shows the notice with one button, "Add a weather sea", hidden when `seaMismatch` is null.
- [ ] **Step 4:** Run `src/ocean src/ui`. Expected: PASS.
- [ ] **Step 5:** Commit `Keep the sea with the wind: a weather preset brings its sea, and a mismatch says so`.

### Task 6: Scenario seas

**Files:**

- Modify: `src/schema/presets.ts`
- Test: `src/schema/presets.test.ts`

- [ ] **Step 1: Failing test:** `seaMismatch` is null for every entry of `PRESETS` and `SECRET_PRESETS`.
- [ ] **Step 2:** Run. Expected: FAIL for `agulhas-current` and `at-anchor`.
- [ ] **Step 3:** Add `weatherSea('agulhas-sea', 'Wind sea', 300, 1866, 8)` to Agulhas Current and `weatherSea('anchor-sea', 'Wind sea', 20, 1818, 8)` to At anchor; update their descriptions to mention the wind sea.
- [ ] **Step 4:** Run `src/schema src/sim`. Expected: PASS; re-run the Task 0 table and ledger the before and after Hs and Tp.
- [ ] **Step 5:** Commit `Give the Agulhas and anchorage scenarios the wind sea their wind raises`.

### Task 7: Whitecaps from the mean wind, gated at 1, measured against Monahan

**Files:**

- Modify: `src/render/ocean/foamSim.ts` (`whitecapGate`, new `gateWind`), `src/render/ocean/shaders.ts` (`FOAM_GLSL` `foamGate`), `src/render/LabRenderer.ts` (`updateWeather`)
- Create: `src/test/foamCoverage.ts`
- Test: `src/render/ocean/foamSim.test.ts`, `src/render/ocean/monahan.test.ts`

**Interfaces:**

- Produces: `export function gateWind(mean: number, local: number, squall: number): number` = mean + (local − mean)·clamp(squall, 0, 1); `export function foamCoverage(u10: number, n?: number): number` (test helper).

- [ ] **Step 1: Failing tests**
  - `whitecapGate(w, s, 1, 0) ≤ 1` for w in 0…1, s in 0…1; GLSL source contains `min(gate, 1.0)`.
  - `gateWind(10, 16, 0) === 10`, `gateWind(10, 16, 1) === 16`.
  - Renderer source feeds `whitecapFraction(gateWind(` (regex).
  - `foamCoverage(u)` in [W/2, 2W] for U = 5, 10, 15, 20, 25.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Clamp the gate in both copies.
  - Ruling (deviation from the spec's builder answer 9): the spec adds a `uWindMean` uniform. The shader only uses the mean wind through the gate, and `uWhitecap` is already computed on the CPU from a wind, so feeding it `gateWind(...)` carries the same value with no new uniform and no extra shader bytes. Cost if wrong: one uniform added later.
  - `updateWeather`: `uWhitecap = whitecapFraction(gateWind(wf.meanSpeed, windSample.speed, windSample.squall))`; `uWind` keeps the gusty value.
  - `foamCoverage`: resolve one weather sea (200 km) at `u10`; `buildCascadeSpectrum` for the 1024, 256 and 64 m cascades at `n` (default 256); synthesise Dx, Dy, η at t = 0 with `FFT`; per cascade J = (1 + ∂Dx/∂x)(1 + ∂Dy/∂y) by spectral derivatives; `foamShares` from the cascades' slope variance; inject with `whitecapGate(W, 0, share, FOAM_MARGIN[i])` and `foamInject(J, gate, share, onCrest(η))`; coverage = fraction of texels where the largest injection over cascades exceeds 0.5.
  - If coverage misses the band, tune in this order and ledger each change with before/after coverage: `FOAM_MARGIN`, then the √W coefficient (0.7). Change the GLSL mirror with it.
- [ ] **Step 4:** Run `src/render/ocean`; re-pin `heroWater.test.ts` pins for every variant that contains `FOAM_GLSL` and ledger which. Expected: PASS.
- [ ] **Step 5:** Commit `Break crests by the mean wind, never past a gate of 1, at Monahan's rate`.

### Task 8: Spray and spindrift from real crests

**Files:**

- Create: `src/sim/crestSpots.ts`
- Modify: `src/sim/types.ts` (`CameraProbe`, `SimFrame`), `src/sim/Simulation.ts` (`frame`), `src/render/scene/sprayMath.ts` (`scheduleCrestBursts`), `src/render/scene/particles.ts` (spindrift spawn), `src/render/LabRenderer.ts`
- Test: `src/sim/crestSpots.test.ts`, `src/render/scene/sprayMath.test.ts`

**Interfaces:**

- Produces:
  - `export interface CrestSpot { x: number; y: number; eta: number }` (world, z up).
  - `export function crestSpots(surface: (x: number, y: number) => { eta: number }, cx: number, cy: number, hs: number, slot: number, count?: number): CrestSpot[]` — 64 candidates on a seeded ring 14–200 m from (cx, cy), squared radius draw as today, seed = `slot` (the 0.25 s time slot); keeps those with η ≥ 0.35·Hs.
  - `SimFrame.crests?: CrestSpot[]`, filled when the camera probe asks.
  - `scheduleCrestBursts(wind, spots: readonly CrestSpot[], focus: {x: number; y: number}, dt, carry, budget, rng)`: each burst sits on a spot, `height = spot.eta`; no spots → no bursts.
- [ ] **Step 1: Failing tests**
  - On a regular 2 m wave, every spot has η ≥ 0.35·Hs and lies within 200 m; same slot → same spots.
  - Every burst's position and height equal one spot's (±1e-9); an empty spot list gives no bursts and no error.
  - Spindrift particles are born at a spot's η and move downwind (their horizontal velocity has a positive dot product with the wind).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement; the renderer passes the latest frame's `crests` to both emitters.
- [ ] **Step 4:** Run `src/sim src/render/scene`. Expected: PASS.
- [ ] **Step 5:** Commit `Throw spray and spindrift from crests the ships' sea really has`.

### Task 9: Glassy calm

**Files:**

- Create: `src/render/ocean/calmWater.ts`
- Modify: `src/render/ocean/shaders.ts` (`OCEAN_FRAG` `rough` and `mss` lines)
- Test: `src/render/ocean/calmWater.test.ts`, `src/render/ocean/heroWater.test.ts`

**Interfaces:**

- Produces: `export function rippleRoughness(u: number): number` = smoothstep(0, 3, u)·clamp(0.35 + 0.05u, 0.2, 2.5); `export function subgridSlopeVariance(u: number): number` = mix(0.0008, 0.002, smoothstep(0, 3, u)) + 0.0011u (before gust factors). The GLSL lines are built from these constants.
- [ ] **Step 1: Failing tests:** roughness 0 at 0 m/s and equal to today's at ≥ 3 m/s; variance 0.0008 at 0 and today's at ≥ 3 m/s; both continuous and non-decreasing; shader source contains the new expressions.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement; re-pin every ocean variant's hash in `heroWater.test.ts` (this changes the shared fragment) and ledger it.
- [ ] **Step 4:** Run `src/render`. Expected: PASS.
- [ ] **Step 5:** Commit `Let a windless sea go glassy`.

### Task 10: PHYSICS.md matches the code

**Files:**

- Modify: `docs/PHYSICS.md`
- Test: `src/ocean/oceanField.test.ts` (mean-level cases)

- [ ] **Step 1: Failing or pinning tests:** measure on `OceanField` the Eulerian mean level of one Gerstner component (λ = 1, no Stokes) and one with the Stokes harmonic, and assert each equals the value PHYSICS.md will state (−k a²/2 if that is what is measured; otherwise the measured value).
- [ ] **Step 2:** Run; ledger the measured values.
- [ ] **Step 3:** Edit PHYSICS.md:
  - The drawn Jacobian has no cross term: J = (1 + ∂Dx/∂x)(1 + ∂Dy/∂y), as `OCEAN_FRAG` computes it. The CPU formula, if it differs, is stated separately.
  - The foam gate is 0.5 + 0.7√W (+0.15 in a squall), clamped to 1, driven by the mean wind (squall gust inside a squall).
  - The mean-level statements, with the measured values.
  - New sections: the growth cap and γ blend; swell systems and the taper; long swells as analytic components; the 48-component GPU limit; the wind–sea notice; glassy calm.
- [ ] **Step 4:** Run `pnpm run format:check`. Expected: PASS.
- [ ] **Step 5:** Commit `Bring PHYSICS.md in line with the sea the code draws`.

### Task 11: Evidence and PR

- [ ] **Step 1:** Re-run the Task 0 table on the branch. Before/after Hs, Tp for every preset and weather preset → one terminal image.
- [ ] **Step 2:** Branch build → the six High screenshots at the same cameras → before/after pairs.
- [ ] **Step 3:** `foamCoverage` table (U, W, coverage, ratio) → image.
- [ ] **Step 3b:** Browser sanity check (spec builder answer 7): on the branch build at 15 m/s, read back the foam channel of the first cascade's foam map (`readRenderTargetPixels`) and report the fraction above 0.5 next to `foamCoverage(15)` → image.
- [ ] **Step 4:** Frame time with `$S/prof/bench-water.cjs` in Gale on High at the default Orbit camera, branch, base, base, branch, alone → table with spread.
- [ ] **Step 5:** `pnpm run check` → image. Commit images to `docs/screenshots/open-sea/`.
- [ ] **Step 6:** Final whole-branch review (fresh reviewer, most capable model), one fix pass.
- [ ] **Step 7:** Open the PR from `claude/open-sea-physics` to `main` with the template filled, validated by `scripts/check-pr-body.mjs`.

### Task 12 (droppable): Duration-limited growth

Drop unless Tasks 0–11 finish within budget. If kept: an optional `durationH` on `wind` systems (absent = unlimited), turned into an effective fetch by CEM gt/U = 68.8 (gx/U²)^⅔ and applied as min(fetch, effective fetch); tests that absent duration changes nothing and a 6 h, 20 m/s storm gives the CEM height within 5%.
