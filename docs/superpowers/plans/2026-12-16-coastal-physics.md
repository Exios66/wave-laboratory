# Coastal Interaction Physics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A coast saved in the experiment (none, home reef, islands) shelters, shoals and breaks the sea that ships, gauges and the view all share, and ships ground on the seabed it brings.

**Architecture:** A pure, deterministic coastal transfer field, baked in 256 m tiles of 8 m cells in the sim worker, holds per cell the seabed depth, one height factor for each FFT cascade band and a breaking strength. `OceanField` multiplies each cascade term and each analytic wave by the factor at the wave's world label point. The worker posts a camera-centred window of the same cells to the renderer, which samples it in the ocean shaders under a `COAST` define, so with `coast: none` every program and number is the open-sea branch's.

**Tech Stack:** TypeScript, zod, Three.js r186 (WebGL2 GLSL ES 3), Vitest (unit and validation projects), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-coastal-physics-design.md` (with the owner's builder-check answers and my calls in its "Builder check" section).

## Global Constraints

- Coast setting: `environment.coast = { kind: 'none' | 'homeReef' | 'islands', version: 1 }`, default `{ kind: 'none', version: 1 }`. Old files load as `none`. New experiments and every scenario stay `none`.
- Height only: shelter, shoaling and breaking scale heights; no wavelength or direction change.
- Shoaling K_s = √(c_g(env.depth) / c_g(h)) for the band's period (relative to the open sea's depth, so it is exactly 1 at env.depth).
- Breaking: Hs ≤ 0.55·h for the sea as a whole (individual-wave γ_b = 0.78 is not modelled separately: analytic waves share their band's factor).
- Lee: behind an island 200 m across, one radius (100 m) behind its downwave shore, the factor at the peak period is at most 0.5. Short wind waves recover faster than long swell.
- Field factor exactly 1 where the seabed is the open sea's (beyond every shelf and more than 2 km downwave of any coast).
- Home reef with `coast: homeReef`: a ring, rim crest 4 m at 250 m radius, inside at today's sunk crest (≥ 21 m, ≥ 3 × deepest draft), one pass 60 m wide at the bottom on bearing 225° (south-west), as deep as the inside. Under `none` and `islands` the home reef is today's sinking scenery.
- Every quality reads the coast field (Low and Medium included).
- With `coast: none`: shader sources byte-identical (heroWater and reef pins unchanged) and every CPU number identical.
- Deterministic: no `Math.random`; same coast and sea give the same field.
- Bake off the frame: in the sim worker. Frame budget: +3 % on High against the open-sea branch with islands in view, measured alone.
- Grounding stops the hull dead and reports it (`grounded` in telemetry).
- Repo rules: no AI footers or session links in commits or PRs; PR fills `.github/pull_request_template.md` with screenshots and alt text.

## Review Focus

1. A ship that starts inside a coast tile (the home-reef lagoon) must feel the coastal sea from the first physics step, not after a bake catches up. Pinned in Task 7.
2. A shallow experiment (env.depth 12 m) with a coast: factors must stay finite, exactly 1 at env.depth, and the breaking limit must not cut the open sea itself. Pinned in Tasks 4 and 6.
3. Calm or empty seas (Hs 0, wind 0, an empty cascade band on Low): no NaN, factor 1 where nothing is blocked. Pinned in Tasks 4, 5 and 6.
4. Switching the coast at runtime (inspector change, reload) must drop the old window and define: no stale shelter drawn on an open sea. Pinned in Task 9.
5. A ship or gauge far from the camera window still feels the coast at its own position (tiles bake lazily on demand). Pinned in Task 7.

---

### Task 1: The coast setting

**Files:**

- Modify: `src/schema/experiment.ts` (EnvironmentSchema, around :138-163)
- Test: `src/schema/experiment.test.ts`

**Interfaces:**

- Produces: `export const CoastKindSchema = z.enum(['none', 'homeReef', 'islands'])`; `export type CoastKind`; `export const CoastSchema = z.object({ kind: CoastKindSchema.default('none'), version: z.literal(1).default(1) })`; `EnvironmentSchema.coast: CoastSchema.default({ kind: 'none', version: 1 })`; `export type Coast`.

- [ ] **Step 1: Failing tests** in `experiment.test.ts`, describe 'coast setting':
  - `env({}).coast` equals `{ kind: 'none', version: 1 }`.
  - An experiment JSON whose environment has no `coast` key parses to `kind: 'none'`.
  - `{ kind: 'islands' }` parses with `version: 1`; `{ kind: 'reef' }` and `{ kind: 'islands', version: 2 }` throw.
  - Every entry of `PRESETS` and `SECRET_PRESETS` has `environment.coast.kind === 'none'`.
- [ ] **Step 2:** `npx vitest run src/schema/experiment.test.ts` — Expected: FAIL (`coast` undefined).
- [ ] **Step 3:** Add the schema as above.
- [ ] **Step 4:** Same command — Expected: PASS. Then `npx tsc -b --noEmit` — Expected: clean.
- [ ] **Step 5:** Commit `Save the coast an experiment has: none, the home reef or the islands`.

### Task 2: A worker-safe island layout, pinned

**Files:**

- Create: `src/world/islandLayout.ts`
- Modify: `src/render/scenery/islands.ts` (re-export, keep callers working)
- Test: `src/world/islandLayout.test.ts`

**Interfaces:**

- Produces: `IslandSpec` (moved, same fields), `ISLAND_CELL`, `ISLAND_CLEAR_RADIUS`, `ISLAND_FOOTPRINT`, `islandInCell`, `islandsNear(x, y, radius): IslandSpec[]`, and `islandShoreRadius(spec: IslandSpec, theta: number): number` (the shoreline radius `coastRadius(makeShape(spec), theta)` gives today, with `THREE.MathUtils.clamp` replaced by a local clamp). No import of `three` or `./models`.

- [ ] **Step 1: Failing tests:**
  - `islandLayout.ts?raw` does not match `/from 'three'|models/`.
  - Pin: SHA-256 of `JSON.stringify(islandsNear(0, 0, 6000))` equals the value printed from today's `islands.ts` (run once on the branch before moving, paste it in).
  - Pin: SHA-256 of the 64×64 grid of `islandShoreRadius(spec, θ)` (first 8 islands of that list, 8 angles) rounded to 1e-6 equals today's.
  - Pin (design Q6): SHA-256 of `floorDepthAt(x, y, 4000, reefs)` on a 64×64 grid over 3 km round the first island, with today's `reefsNear` output for that point.
- [ ] **Step 2:** Run — Expected: FAIL (module missing).
- [ ] **Step 3:** Move the pure layout code; `islands.ts` imports and re-exports it.
- [ ] **Step 4:** Run the new test plus `src/render/scenery` and `src/render/underwater` tests — Expected: PASS, pins equal.
- [ ] **Step 5:** Commit `Lay islands out without Three.js, and pin the world's seabed`.

### Task 3: The home reef as a ring

**Files:**

- Modify: `src/render/underwater/seafloor.ts` (ReefSource kind, reefDepthAt)
- Create: `src/world/coastSeabed.ts`
- Modify: `src/render/underwater/scenery.ts` (`reefsNear` takes the coast)
- Test: `src/world/coastSeabed.test.ts`, existing `seafloor.test.ts`

**Interfaces:**

- Consumes: `islandsNear`, `islandShoreRadius` (Task 2), `Coast` (Task 1).
- Produces:
  - `ReefSource.kind` gains `'ring'`; `HOME_RING = { radius: 250, crest: 4, passBearingDeg: 225, passWidth: 60 }`.
  - `coastReefs(x: number, y: number, coast: CoastKind, draft: number): ReefSource[]` — `homeReef`: the ring (inside crest `homeReefCrest(draft)`); `islands`: today's island reefs plus the sinking home reef; `none`: exactly today's `reefsNear` list.
  - `coastDepthAt(x: number, y: number, coast: CoastKind, envDepth: number, draft: number): number` — `floorDepthAt` over `coastReefs`, `envDepth` where that is null, 0 on island land (inside `islandShoreRadius`).

- [ ] **Step 1: Failing tests** (`coastSeabed.test.ts`), with draft 7 and 21:
  - `coastDepthAt(0, 0, 'homeReef', 4000, d) >= max(21, 3 * d)`.
  - Minimum of `coastDepthAt` over r = 230..270 m on bearings 0°, 90°, 180° (away from the pass) is within 0.5 m of 4.
  - Along bearing 225° from r = 0 to 400 m every sample is `>= max(21, 3 * d)`.
  - `coastDepthAt(x, y, 'none', 4000, d)` equals today's `floorDepthAt(x, y, 4000, reefsNear(...)) ?? 4000` on a 32×32 grid (the reef keeps sinking).
  - On the first island of `islandsNear(0, 0, 6000)`: its centre is 0 under `islands`; a point 2 km from every island is 4000.
- [ ] **Step 2:** Run — Expected: FAIL.
- [ ] **Step 3:** Implement the ring in `reefDepthAt` (rim depth rising from 4 m with distance from r = 250, the inside and pass at the sunk crest, outside falling as the seamount does) and the two functions.
- [ ] **Step 4:** Run with `src/render/underwater` — Expected: PASS; existing `seafloor.test.ts` home-reef tests unchanged and passing; reef shader pins unchanged.
- [ ] **Step 5:** Commit `Give a home-reef coast a ring of shallow reef with a pass to the sea`.

### Task 4: Coastal wave physics

**Files:**

- Create: `src/ocean/coast/coastPhysics.ts`
- Test: `src/ocean/coast/coastPhysics.test.ts`

**Interfaces:**

- Consumes: `wavenumberOf`, `groupVelocity`, `phaseVelocity` (`src/ocean/dispersion.ts`).
- Produces:
  - `shoalingCoefficient(period: number, depth: number, refDepth: number, g: number): number`
  - `breakingLimit(depth: number, hsOpen: number, envDepth: number): number` = 0.55·h + max(0, hsOpen − 0.55·envDepth)
  - `diffractionWidth(wavelength: number, distance: number): number` = √(λ·s / 2)
  - `windRegrowth(distance: number, wavelength: number, phaseSpeed: number, wind: number): number` = 1 − exp(−s / (20 λ)) when c < 1.2 U, else 0
  - `export const BREAKING_RATIO = 0.55`

- [ ] **Step 1: Failing tests:**
  - K_s at T = 10 s, refDepth 4000, g 9.81: depth 4000 → exactly 1; 100 → 0.9978; 30 → 0.9165; 10 → 0.9835; 4 → 1.1626 (each to 1e-3). T = 14 s at 4 m → 1.3484.
  - K_s is finite for depth 0.2 and returns 1 when depth ≥ refDepth.
  - `breakingLimit(h, 3, 4000) === 0.55 * h`; `breakingLimit(12, 8, 12) >= 8` (a shallow experiment's own sea is not cut).
  - `diffractionWidth(156, 200)` ≈ 124.9; `windRegrowth(500, 10, 4, 10)` ≈ 0.918; `windRegrowth(500, 156, 15.6, 10) === 0`; `windRegrowth(s, λ, c, 0) === 0`.
- [ ] **Step 2:** Run — Expected: FAIL. **Step 3:** Implement. **Step 4:** Run — Expected: PASS.
- [ ] **Step 5:** Commit `Shoaling, breaking, diffraction and wind regrowth as pure rules`.

### Task 5: Wave bands for the field

**Files:**

- Create: `src/ocean/coast/bands.ts`
- Test: `src/ocean/coast/bands.test.ts`

**Interfaces:**

- Consumes: `CascadeSpectrum` (`src/ocean/cascades.ts`), `ResolvedRegularWave`.
- Produces:
  - `interface CoastBand { period: number; wavelength: number; dirX: number; dirY: number; energy: number }` (energy = share of total variance, cascades plus analytic waves).
  - `coastBands(cascades: readonly CascadeSpectrum[], regular: readonly ResolvedRegularWave[], depth: number, g: number): CoastBand[]` — one per cascade; period from the energy-weighted mean ω; direction the energy-weighted mean of k/|k| (propagation); an empty cascade gives energy 0, period 1, direction (1, 0). Analytic waves add their energy to the band of nearest period (log scale).
  - `regularBand(period: number, bands: readonly CoastBand[]): number` (index of nearest period on log scale among bands with energy > 0; 0 if none).

- [ ] **Step 1: Failing tests:**
  - For a JONSWAP Tp 10 s sea toward 90°, the band holding the peak has period within 15 % of 10 s and direction within 5° of the sea's; energies sum to 1 within 1e-9.
  - An empty cascade (Low quality's fourth) yields energy 0 and no NaN.
  - `regularBand(18, bands)` picks the longest-period band; a 12-component long swell (Task 3 of open sea) adds its energy there.
- [ ] **Step 2–4:** Run (FAIL), implement, run (PASS).
- [ ] **Step 5:** Commit `Describe each cascade by its period and direction for the coast field`.

### Task 6: The coastal transfer field

**Files:**

- Create: `src/ocean/coast/coastField.ts`
- Test: `src/ocean/coast/coastField.test.ts`

**Interfaces:**

- Consumes: Tasks 3, 4, 5.
- Produces:
  - `export const COAST_CELL = 8; export const COAST_TILE = 256; export const LEE_REACH = 2000; export const SIDE_REACH = 600;`
  - `interface CoastFieldOptions { depthAt(x: number, y: number): number; envDepth: number; g: number; bands: readonly CoastBand[]; hsOpen: number; wind: number; near?(x: number, y: number, reach: number): boolean }` (`near` says whether any coast lies within `reach`; tiles where it is false are open: factor 1).
  - `class CoastField { constructor(o: CoastFieldOptions); factor(x: number, y: number, band: number): number; breaking(x: number, y: number): number; depth(x: number, y: number): number; tile(i: number, j: number): CoastTile; window(cx: number, cy: number, tiles: number): CoastWindow }`
  - `interface CoastTile { i: number; j: number; open: boolean; factors: Float32Array /* 32·32·4 */; aux: Float32Array /* 32·32·2: breaking, depth */ }`
  - `interface CoastWindow { originX: number; originY: number; cells: number; factors: Float32Array; aux: Float32Array }` (RGBA and RG texel data, row-major, row ↔ y, cell centres at origin + (i + ½)·8).
  - `coastFieldFor(coast: Coast, env: Environment, bands: CoastBand[], hsOpen: number, draft: number): CoastField | null` (null for `none`).
- Algorithm (the tests do not determine it): for each cell centre P and band b (propagation u, normal n, wavelength λ): march upwave s = 16, 32 … 2000 m; at each s take 9 lateral samples Q = P − s·u + k·(w/2)·n, k = −4…4, w = `diffractionWidth(λ, s)`, Gaussian weights exp(−(k/2)²); a sample is blocked 1 on land (depth ≤ 0.5) or 1 − C₀(Q) over water, C₀ the open-forced breaking cap there; occlusion O = max over s of the weighted mean, times smoothstep(LEE_REACH, 0.75·LEE_REACH, s) at the s where it peaks. Shelter S_b = max(1 − O, `windRegrowth`(distance to the first blocked centre sample)). Shoaling K_b = `shoalingCoefficient`. Local Hs = hsOpen·√Σ e_b (S_b K_b)²; cap C = min(1, `breakingLimit` / local Hs) (1 when local Hs is 0); factor F_b = S_b·K_b·C, 0 on land; breaking = 1 − C. Cells sample bilinearly from cell centres.

- [ ] **Step 1: Failing tests** (synthetic `depthAt` for exact geometry, plus one real coast):
  - Open: with `depthAt = () => 4000`, `factor` is exactly 1 and `breaking` exactly 0 everywhere, for any band.
  - Lee (spec goal 1): an island disk of radius 100 (land inside, 4000 outside), band T 10 s heading +x, at (200, 0) from its centre: factor ≤ 0.5. At (600, 0): a T 2.5 s band with wind 10 m/s exceeds the T 10 s band.
  - Reach: at (2200, 0) behind that island every band's factor is exactly 1.
  - Breaking (goal 3): over a 1:30 slope from 40 m to 0 with hsOpen 4, every cell has local Hs ≤ 0.55·depth + 1e-6, and breaking > 0.2 somewhere with depth < 8 m; with hsOpen 0 there is no NaN and factor equals S·K.
  - Shallow experiment (Review Focus 2): envDepth 12, depthAt 12 everywhere, hsOpen 8: factor exactly 1.
  - Land: factor 0 on land cells.
  - Home reef (Task 3's `coastDepthAt`, draft 7, Gale band T 9.7 s, hsOpen 5.55): breaking > 0.3 on the rim on bearing 270°; the mean factor inside r < 150 m is below 0.8; on the pass line at r = 200 m the factor exceeds the rim's.
  - Determinism: two fields from the same options give equal tile arrays.
  - Window: `window(cx, cy, 4)` cells equal `tile` cells at the same world cells; a bilinear sample of the window at a random point equals `factor()` within 1e-6.
- [ ] **Step 2:** Run — Expected: FAIL. **Step 3:** Implement with a tile cache (`Map` keyed `i,j`, at most 512 tiles, oldest dropped). **Step 4:** Run — Expected: PASS. Print the median tile bake time; record it in the ledger.
- [ ] **Step 5:** Commit `Bake a coastal transfer field: shelter, shoaling and breaking by the cell`.

### Task 7: The CPU sea feels the coast

**Files:**

- Modify: `src/ocean/oceanField.ts`, `src/sim/Simulation.ts`
- Test: `src/ocean/oceanField.test.ts`, `src/sim/Simulation.test.ts`

**Interfaces:**

- Consumes: `CoastField`, `coastBands`, `regularBand`, `coastFieldFor`.
- Produces: `OceanFieldOptions.coast?: CoastField`; `OceanField.seabedDepth(x: number, y: number): number` (coast depth or env.depth); `OceanField.coastBands: CoastBand[] | null`. In `displacement`, `surface`, `fluid` and `column`, each cascade term c is multiplied by `coast.factor(X, Y, c)` and each analytic wave by `coast.factor(X, Y, regularBand(r.period))`, where (X, Y) is the label point in world space (label + current drift). No multiply when `coast` is absent. Simulation builds the field on load from `environment.coast`, the deepest draft and the open-sea Hs, before the first step.

- [ ] **Step 1: Failing tests:**
  - With `coast: none` the field's `surface`, `fluid` and `column` at 20 points and 3 times are bit-equal to a field built without the option.
  - Home reef, Gale sea: `surface` η variance sampled over 600 s at (0, 0) is below 0.8× the open sea's at (3000, 3000) (Review Focus 1: the first step already uses it — the Simulation's first frame vessel heave at (0, 0) matches the coastal field, not the open one).
  - Island land point: η is exactly 0.
  - A gauge 5 km from the camera focus near an island reads the sheltered sea (Review Focus 5): `Simulation.probeReadings` there differs from the open sea.
- [ ] **Step 2–4:** FAIL, implement, PASS; then `npx vitest run src/ocean src/sim src/vessel` — Expected: PASS.
- [ ] **Step 5:** Commit `Let ships and gauges feel the coastal sea`.

### Task 8: The worker sends the coast to the view

**Files:**

- Modify: `src/sim/types.ts`, `src/sim/Simulation.ts`, `src/sim/worker.ts`, `src/ocean/gpuData.ts`
- Test: `src/sim/Simulation.test.ts`, `src/ocean/gpuData.test.ts`

**Interfaces:**

- Produces: `FromWorker { type: 'coast'; window: CoastWindow | null }`, posted after load and whenever the camera probe's focus moves into a different centre tile (window 8 × 8 tiles = 2048 m, 256 × 256 cells); `GpuOceanData.regularBand: Uint8Array` (band per analytic wave, in the kept order); `Simulation.coastWindow(cx, cy): CoastWindow | null`.

- [ ] **Step 1: Failing tests:** a `none` experiment posts `window: null`; a home-reef experiment's window at focus (0, 0) covers (−1024…1024) and its cells equal the field's tiles; moving the focus 300 m posts a new window, moving 100 m does not; `regularBand` has one entry per kept analytic wave.
- [ ] **Step 2–4:** FAIL, implement, PASS.
- [ ] **Step 5:** Commit `Send the coast field round the camera to the renderer`.

### Task 9: The drawn sea follows the coast

**Files:**

- Create: `src/render/ocean/coastWater.ts` (GLSL and the CPU sampling mirror)
- Modify: `src/render/ocean/shaders.ts`, `src/render/ocean/GpuOcean.ts`, `src/render/LabRenderer.ts`, `src/render/vessel/hullWettingMaterial.ts`, `src/render/api.ts`
- Test: `src/render/ocean/coastWater.test.ts`, `heroWater.test.ts`, `reefPins.test.ts`

**Interfaces:**

- Produces: `COAST_GLSL` with `float coastFactor(vec2 world, int band)`, `float coastBreaking(vec2 world)`; uniforms `uCoastA` (RGBA float, 4 band factors), `uCoastB` (RG float: breaking, depth), `uCoastOrigin: vec2`, `uCoastCells: float`, `uRegBand: vec4[12]` (band per analytic wave, 4 per vec4); `GpuOcean.setCoast(window: CoastWindow | null)` adds or removes the `COAST` define (material `needsUpdate`) and disposes old textures; `LabRenderer.setCoast(window)`; `sampleCoastWindow(w: CoastWindow, x, y, band): number` (CPU mirror of the shader's texel-centre bilinear).
- Shader rules, all inside `#ifdef COAST`: in `seaDisplacement` each `cascadeSample` and each analytic wave is scaled by its band factor at `waterXY + uDrift`; the factor fades to 1 over the window's outer 128 m and is 1 outside, so no seam shows where the window ends. In `OCEAN_FRAG` cascade slopes are scaled the same way and `foamAcc = max(foamAcc, smoothstep(0.05, 0.4, coastBreaking(world)))` before coverage. Hull wetting gets the same uniforms (shared objects).

- [ ] **Step 1: Failing tests:**
  - With no `COAST` define, the non-hero `OCEAN_VERT` and `OCEAN_FRAG` hashes in `heroWater.test.ts` and the reef pins are unchanged (no re-pin).
  - `resolveIfdefs(OCEAN_VERT, {COAST})` contains `coastFactor(` in every cascade and analytic-wave term (count equals cascades + 1).
  - `sampleCoastWindow` equals `CoastField.factor` within 1e-6 at 200 random points inside the window's inner 1792 m, fades to 1 across its outer 128 m, and returns 1 outside.
  - `setCoast(window)` then `setCoast(null)` leaves no `COAST` define and disposed textures (Review Focus 4).
- [ ] **Step 2–4:** FAIL, implement, PASS. Then `pnpm run build` — Expected: success.
- [ ] **Step 5:** Commit `Draw the coastal sea: shelter, shoaling and surf from the shared field`.

### Task 10: Ships run aground

**Files:**

- Modify: `src/vessel/vessel.ts`, `src/vessel/api.ts`
- Create: `src/vessel/grounding.ts`
- Test: `src/vessel/grounding.test.ts`, `src/vessel/vessel.test.ts`

**Interfaces:**

- Consumes: `OceanField.seabedDepth`.
- Produces: `keelClearance(bottomZ: readonly number[], seabed: readonly number[]): number` (min of bottomZ + seabed over hull bottom points); `VesselTelemetry.grounded: boolean`. When clearance < 0 the vessel is grounded: velocities zeroed and position held for the rest of the run.
- [ ] **Step 1: Failing tests:** `keelClearance([-7], [6]) === -1`; a 7 m-draft ship placed at the home-reef rim (bearing 90°, r = 250) in calm water reports `grounded: true` within 1 s and its position changes by < 0.01 m over the next 10 s; the same ship at (0, 0) never grounds over 60 s in a Gale; with `coast: none` `grounded` is always false.
- [ ] **Step 2–4:** FAIL, implement, PASS.
- [ ] **Step 5:** Commit `Run ships aground where the coast's seabed meets the keel`.

### Task 11: Choosing the coast

**Files:**

- Modify: `src/ui/components/Inspector.tsx` (Water fieldset), `src/ui/components/ScenePanel.tsx` (meta), `src/ui/runtime.ts`, `src/render/LabRenderer.ts` (islands always drawn under `islands`; underwater `reefsNear` gets the coast), `src/ui/components/Dialogs.tsx` (Islands switch hint)
- Test: `e2e/app.spec.ts`, `src/ui/*.test.ts` as fits

**Interfaces:**

- Produces: a "Coast" `SelectField` with options None, Home reef, Islands, hint "Shelters, shoals and breaks the sea that ships feel and you see. A home reef is a ring of shallow reef round the start, with a pass to the south-west."; reload on change. The tree item's meta adds the coast when it is not None. The viewer Islands switch is disabled with hint "This experiment's coast is the islands" when `coast.kind === 'islands'`; the telemetry panel shows "Aground" when `grounded`.
- [ ] **Step 1: Failing e2e** 'chooses a coast, and the sea and the ships keep it': open "Water, wind & sun", select Coast → Home reef, expect the tree meta `/Home reef/`, export the experiment JSON and find `"coast":{"kind":"homeReef","version":1}`, no page errors.
- [ ] **Step 2–4:** FAIL, implement, PASS (`pnpm exec playwright test -g "chooses a coast" --trace off`).
- [ ] **Step 5:** Commit `Let a person choose the coast, and show when a ship is aground`.

### Task 12: Validation and documentation

**Files:**

- Modify: `src/ocean/ocean.validation.ts`, `docs/PHYSICS.md`
- [ ] **Step 1:** Add validation cases (design Constraints): K_s against the Task 4 table at 4 depths; Hs ≤ 0.55·h over a home-reef field in a Storm; the lee of a 200 m island at one radius ≤ 0.5 × open; factor exactly 1 on a 1 km ring 4 km from every coast. Run `pnpm validate` — Expected: PASS, and save the output for the PR.
- [ ] **Step 2:** PHYSICS.md: new "## Coast" section (the setting, the field, each rule with its formula, the home-reef ring, grounding, limits: no refraction, no wavelength change, individual-wave breaking folded into the sea's).
- [ ] **Step 3:** Commit `Validate the coast against linear theory and describe it`.

## Closing checks (before the final review)

- `pnpm run check` — Expected: exit 0.
- Frame time: islands in view (coast `islands`, Gale, High, Orbit at an island lee), branch vs open-sea branch, alone, order branch, base, base, branch; noise stated if over 2 %. Budget +3 %.
- Evidence: before/after of an island lee, the home-reef pass and the ring in a Gale; validation output; the bench table; the e2e run.
