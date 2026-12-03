# Hero Water Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On High, Ultra and Cinematic, make the water around the ship read like an offline render: foam with its own relief and wet sparkle, crisp near ripples, a foam collar and a curling bow wave on the hull, and backlit mist. Also check that whitecap coverage matches Monahan.

**Architecture:** Every visual change lives in the existing single ocean draw (`OCEAN_FRAG`) and the spray system, behind two shader defines: `HERO_WATER` (High and Ultra) and `HERO_CINEMATIC` (Ultra with Cinematic). Low and Medium compile no define, so their programs stay byte-identical. Hash tests pin that against `82d9961`. Per-vessel inputs for the collar and bow wave ride in today's unused slots of the wake uniforms. They are computed on the CPU by pure, tested functions. Mist is a second small `GpuSprayPool` with a `MIST` define.

**Tech Stack:** TypeScript, Three.js r186 (WebGL2, `ShaderMaterial.defines`), Vitest, Playwright with SwiftShader for views and benchmarks.

**Spec:** `docs/superpowers/specs/2026-12-03-hero-water-design.md`

## Global Constraints

- Branch `claude/loving-planck-jf5rho`; push each commit as it lands (it carries PR Exios66/wave-laboratory#85). No new PR.
- Commit messages end with the session's attribution lines. Use no model identifiers anywhere in code, commits or docs.
- Low and Medium: the ocean, spray and mist programs must be byte-identical to `82d9961`, and draw counts must be identical; tests assert it.
- Frame-time limits, as a fresh total for this project at the Bridge and Follow views under SwiftShader against `82d9961`: **High at most +25%, Ultra at most +50%**. Cinematic has no limit. A piece that breaks its limit gets cheaper, or moves up to Ultra or Cinematic only.
- No new texture files. The entry chunk stays under 520 kB (`check-bundle`, part of `pnpm run check`).
- No cost underwater or on cameras far from the ship: near-ship work is gated by the wake bounding boxes, by distance or by a uniform branch.
- Fine detail fades as a pixel grows; nothing shimmers or crawls.
- Rendering never touches the wave field or hydrostatics.
- Underwater fixed views are unchanged, apart from foam seen from below.
- Whitecap tolerance: measured coverage within a factor of 1.5 of `whitecapFraction(U10)` at 8, 11 and 15 m/s, on High and Ultra.
- After each piece: post before/after images and the running frame-time total to the owner in the conversation, then commit, push and continue without waiting.
- Modal is not used.

## Review Focus

1. **Quality switch at runtime** (Medium → High → Low → Ultra, Cinematic on and off): the defines, the 512² foam texture and the mist pool must follow each switch, without a stale program or leaked GPU resources. Owned by Task 2 (defines and texture) and Task 6 (mist pool); each adds a `setQuality` sequence test.
2. **Ship stopped, going astern, or drifting sideways** (speed ≤ 0, or heading opposite to the track): no collar streaming the wrong way, no bow wave, no NaN from a zero-length bow–stern segment. Owned by Task 4 and Task 5 (pure-function tests at speed 0, at −2 m/s, and with bow = stern).
3. **Night and full overcast:** wet sparkles and mist forward glow go dark with the sun, and foam relief keeps its moon and sky light without glowing. Owned by Task 2 (`sparkleGain` at sun below horizon) and Task 6 (`mistGlow` at `sunK` 0).
4. **Shores and the ship's own superstructure in the scene prepass:** the collar must appear only along hulls, not at island shores or behind the bridge wings. Owned by Task 4 (`collarMask` is 0 outside every vessel's hull band).
5. **Eight vessels in view (traffic):** collar and bow-wave cost must scale with the vessels whose box holds the pixel, not with all eight everywhere. Owned by Task 4 (the collar is computed inside the existing `uWakeBox` gate; the benchmark adds a traffic preset run).

---

## File map

| File                                           | Change                                                                                                                                |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `src/render/ocean/heroWater.ts` (new)          | `oceanDefines`, `foamTextureSize`, `fineRippleWeight`, `sparkleGain`; the CPU mirrors of the hero GLSL constants                      |
| `src/render/ocean/heroWater.test.ts` (new)     | Tests for the above, plus program-identity hash tests                                                                                 |
| `src/render/ocean/glslPreprocess.ts` (new)     | `resolveIfdefs(src, defined)`: evaluates `#ifdef`/`#ifndef`/`#else`/`#endif` for given names only. Used by tests                      |
| `src/render/ocean/shaders.ts`                  | `#ifdef HERO_WATER` / `HERO_CINEMATIC` blocks in `OCEAN_FRAG`; `#ifdef MIST` in `GPU_SPRAY_VERT/FRAG`                                 |
| `src/render/scene/textures.ts`                 | `rippleSlopes` band fixed at 256-tile cells, so a 512² texture keeps the same ripple spectrum                                         |
| `src/render/ocean/GpuOcean.ts`                 | `setSurfaceDetailSize(size)`                                                                                                          |
| `src/render/scene/wakes.ts`                    | `collarWidth`, `bowWaveStrength`; `WakeSource.pitchRate?`; pack them into `ship.z` and `info.y`                                       |
| `src/render/scene/particles.ts`                | `MIST_STYLE`, `mistPuffs`                                                                                                             |
| `src/render/scene/gpuSpray.ts`                 | constructor option `{ mist?: boolean }` (sets the `MIST` define)                                                                      |
| `src/render/LabRenderer.ts`                    | apply the defines in `setQuality` and on Cinematic changes; `BUDGET.mist`; mist emission in `emitSpray`; pitch rate into `WakeSource` |
| `src/render/ocean/foamSim.ts`                  | only if Task 1 retunes: `foamTuning(quality)`                                                                                         |
| `src/ui/runtime.ts`, `src/ui/deviceProfile.ts` | Task 7: render-scale pin above water with Cinematic                                                                                   |
| `docs/ARCHITECTURE.md`, `docs/AMBIENCE.md`     | one paragraph each in Task 8                                                                                                          |

Scratch only, not committed: `$P = /tmp/claude-0/-home-user-wave-laboratory/d8d92832-e63d-59c6-be03-7ce430f3b563/scratchpad/prof`.

---

### Task 0: Views, benchmark and whitecap measurement (scratch, no commit)

**Files:**

- Create: `$P/water.cjs`, `$P/bench-water.cjs`, `$P/whitecap.cjs`, `$P/water-budget.txt`

**Interfaces:**

- Produces:
  - `node $P/water.cjs <url> <prefix> <perf> [bridge|follow|bow|top]` writes `<prefix>-<perf>-<view>.png`. With env `CINEMATIC=1` it turns Cinematic on. It exits non-zero on any console error or page error.
  - `node $P/bench-water.cjs <url> <perf>` prints `bridge <fps> follow <fps>` (median of 3 × 20 s windows after warm-up, render scale pinned by `?gfx=full` and a fixed viewport).
  - `node $P/whitecap.cjs <url> <perf> <u10>` prints `coverage <x> monahan <w> ratio <r>`.
  - `$P/before/` holds the before set from the `82d9961` build.

- [ ] **Step 1: Build the baseline.** `pnpm exec vite build --outDir $P/cur --emptyOutDir` at `82d9961`. The tree's `src/` is unchanged since then: `git diff --stat 82d9961 -- src` is empty. Serve it with `pnpm exec vite preview --outDir $P/cur --port 4181 --strictPort` in the background.
- [ ] **Step 2: Write `water.cjs`** from `surf.cjs`:
  - **Setup:** viewport 1280×800, `deviceScaleFactor` 1; localStorage performance `<perf>` and ambience `{dayNight:true,startHour:16.5,dayLengthMin:600}`; `?gfx=full`.
  - **bridge:** the Bridge radio.
  - **follow:** the Follow radio.
  - **bow:** the Orbit camera with fixed mouse drags that bring the eye to about 3 m above the water, about 25 m off the port bow, looking aft along the hull. Record the drag offsets in the script.
  - **top:** the Top radio, after a 60 s warm-up.
  - **Warm-up** is 20 s on High and 40 s on Ultra, as in `surf.cjs`. It takes a canvas screenshot.
- [ ] **Step 3: Write `bench-water.cjs`.** It uses the same setup, reads the in-app fps readout (as `bench-uw.cjs` does) at the Bridge and Follow views, and prints medians.
- [ ] **Step 4: Write `whitecap.cjs`.**
  - **Experiment:** the default experiment with its wave systems replaced by one `kind:'wind'` system with `followWeather:true`, `fetchKm` 500, `windSpeed` `<u10>`; environment wind `<u10>`; `weather.gustiness` 0.
  - **Loading:** encode it with the app's `encodeExperiment` into `#exp=…`. Generate the three hashes once, with a throw-away Vitest file in the scratchpad that prints them, and paste them into the script.
  - **Measuring:** Top view, 60 s warm-up, foam overlay (`uOverlay` 3 via the app's overlay control). Coverage is the share of water pixels whose overlay value is above 0.5. A pixel's value is its blend fraction between the overlay's two end colours (`#08306b` → `#f7fbff` in sRGB); drop pixels that are not on that line, such as the ship and sky.
  - **Reference:** `whitecapFraction(u10)`.
- [ ] **Step 5: Run the before set.** Run `water.cjs` for all four views at `high` and `ultra` into `$P/before/`, and `bench-water.cjs` at `high` and `ultra`.
      Expected: eight images, no console errors, two fps lines per tier. Write them to `water-budget.txt` as `BASE high bridge … follow …` and `BASE ultra …`.
- [ ] **Step 6: Measure whitecaps.** Run `whitecap.cjs` at `high` and `ultra` for 8, 11 and 15. Write six lines to `water-budget.txt`.
      Expected: a ratio per run. The decision for Task 1: every ratio within [1/1.5, 1.5] means skip; any outside means retune.
- [ ] **Step 7: Post** the before sheet (`sheet.py`) and the whitecap table to the owner.

### Task 1: Whitecap coverage (only if Task 0 found a ratio outside [0.667, 1.5])

**Files:**

- Modify: `src/render/ocean/foamSim.ts` (`FOAM_TAU` use at ~189 becomes per tier), `src/render/LabRenderer.ts` (`applyQualityUniforms` sets `uFoamMargin`). Both knobs are already uniforms (`uDecay` in the sim, `uFoamMargin` in the ocean), so no shader text changes.
- Test: `src/render/ocean/foamSim.test.ts`

**Interfaces:**

- Produces: `foamTuning(quality: OceanQuality): { tau: readonly [number, number, number]; margin: readonly [number, number, number] }`. Low and Medium return today's `FOAM_TAU [5, 3.5, 2]` and `FOAM_MARGIN [0.3, 0.16, 0.1]`; High and Ultra return their own values.

- [ ] **If every ratio is in tolerance:** add the ledger line `Task 1: complete (within tolerance: <six ratios>)` and go to Task 2. Do not commit.
- [ ] **Step 1: Write the failing tests** in `foamSim.test.ts`:
  - `keeps Low and Medium on today's foam constants`: `expect(foamTuning('low')).toEqual({ tau: [5, 3.5, 2], margin: [0.3, 0.16, 0.1] })`, and the same for `'medium'`.
  - `tunes High and Ultra separately`: the High and Ultra values equal the ones chosen in Step 3 (write them after the measurement).
- [ ] **Step 2: Run them.**
      Run: `pnpm exec vitest run src/render/ocean/foamSim.test.ts`
      Expected: FAIL, `foamTuning` is not exported.
- [ ] **Step 3: Implement `foamTuning`.** Feed it to the foam sim's per-cascade decay (`uDecay`), and to `uFoamMargin` through `applyQualityUniforms`.
  - Tune only `margin` first (it moves coverage most directly); then `tau`.
  - Re-run `whitecap.cjs` on the fresh build after each change until all six ratios are in tolerance.
- [ ] **Step 4: Run the tests** and `git diff --stat -- src/render/ocean/shaders.ts`.
      Expected: tests PASS; the shader diff is empty; six ratios in tolerance written to `water-budget.txt`.
- [ ] **Step 5: Wrap up.** Post the top view before and after, then run `pnpm run check`, commit "Match whitecap coverage to the wind on High and Ultra" and push.

### Task 2: Hero tiers plumbing and the foam material

**Files:**

- Create: `src/render/ocean/heroWater.ts`, `src/render/ocean/heroWater.test.ts`, `src/render/ocean/glslPreprocess.ts`
- Modify: `src/render/ocean/shaders.ts` (`OCEAN_FRAG` foam shading, about lines 1024–1123), `src/render/scene/textures.ts:99-124` (`rippleSlopes`), `src/render/scene/textures.test.ts`, `src/render/ocean/GpuOcean.ts:101,293`, `src/render/LabRenderer.ts` (`setQuality` ~905, Cinematic change ~852, the ocean material at 677)

**Interfaces:**

- Produces:
  - `oceanDefines(quality: OceanQuality, cinematic: boolean): Record<string, string>`: `{}` for low/medium; `{ HERO_WATER: '' }` for high and ultra; adds `HERO_CINEMATIC: ''` for ultra with cinematic only. A cinematic flag on High is ignored.
  - `foamTextureSize(quality: OceanQuality): 256 | 512`: 512 only on ultra.
  - `sparkleGain(sunElevation: number, foot: number): number`: 0 when the sun is below the horizon (`sunElevation ≤ 0`, where `sunElevation` is `L.y`), and fades to 0 as `foot` (pixel footprint in m) grows past the sparkle size.
  - `resolveIfdefs(src: string, defined: ReadonlySet<string>, names: ReadonlySet<string>): string`: resolves only directives naming a member of `names`, leaving every other preprocessor line untouched.
  - `GpuOcean.setSurfaceDetailSize(size: 256 | 512): void`: regenerates `uSurfaceTex` in place and disposes the old texture data.
  - `LabRenderer.applyOceanDefines()`: private; sets `oceanMesh.material.defines` and `needsUpdate` only when the define set changed.

- [ ] **Step 1: Write the program-identity tests** (`heroWater.test.ts`), before any shader edit:
  - `keeps the Low and Medium ocean programs byte-identical to 82d9961`: `sha256(resolveIfdefs(OCEAN_FRAG, new Set(), HERO))` equals a constant, and likewise for `OCEAN_VERT`, `GPU_SPRAY_VERT` and `GPU_SPRAY_FRAG` (with `HERO = {HERO_WATER, HERO_CINEMATIC, MIST}`).
  - Record the four constants by running the hash once now; the shaders are unchanged since `82d9961`.
  - `resolves only the named directives`: a 6-line source with `#ifdef HERO_WATER … #else … #endif` and an unrelated `#ifdef USE_FOO` block. The named block resolves both ways; `USE_FOO` stays verbatim.
- [ ] **Step 2: Write the behaviour tests:**
  - `oceanDefines`: `('low', true)` → `{}`; `('medium', true)` → `{}`; `('high', true)` → `{ HERO_WATER: '' }`; `('ultra', false)` → `{ HERO_WATER: '' }`; `('ultra', true)` → `{ HERO_WATER: '', HERO_CINEMATIC: '' }`.
  - `foamTextureSize`: low/medium/high → 256; ultra → 512.
  - `sparkleGain`:
    - `sparkleGain(-0.01, 0.01) === 0`
    - `sparkleGain(0.3, 0.01) > 0.9`
    - `sparkleGain(0.3, 0.2) === 0` (a 20 cm pixel cannot resolve a sparkle)
    - monotone non-increasing in `foot`
  - In `textures.test.ts`, `keeps the ripple spectrum when the texture is 512²`: the mean of `sx² + sy²` over `surfaceDetailData(512)` decoded equals the 256² value within 10%, and `surfaceDetailData(256)` is byte-identical to its current output (hash constant recorded now).
- [ ] **Step 3: Run them.**
      Run: `pnpm exec vitest run src/render/ocean/heroWater.test.ts src/render/scene/textures.test.ts`
      Expected: identity hashes PASS (shaders untouched). `oceanDefines`, `foamTextureSize`, `sparkleGain` and `resolveIfdefs` FAIL as not exported, and the 512² spectrum test FAILS, because the band grows with size today (`mMax = size / 5`).
- [ ] **Step 4: Implement the pure functions** in `heroWater.ts` and `glslPreprocess.ts`. In `rippleSlopes`, replace `size / 5` with the constant `256 / 5`. This keeps 256² byte-identical, and gives 512² the same physical band.
- [ ] **Step 5: Implement the plumbing:**
  - `setSurfaceDetailSize` in `GpuOcean`.
  - In `LabRenderer`, `applyOceanDefines()` and `ocean.setSurfaceDetailSize(foamTextureSize(q))` are called from `setQuality`. The defines are also applied when `this.cinematic` changes (~852).
  - The ocean `ShaderMaterial` starts with `defines: oceanDefines(this.quality, false)`.
- [ ] **Step 6: Implement the foam material in `OCEAN_FRAG`.** Everything sits inside `#ifdef HERO_WATER`, with the `#else` branch being today's exact lines.
  - **(a) Relief:** foam height `h = lace*0.6 + body*0.4` from `fa1`/`fa2`. Its slope comes from `dFdx`/`dFdy` of `h` scaled by `1/footAniso`, faded to 0 by `texFar`. That tilts `N` into a foam normal `Nf`, used in the wrap term.
  - **(b) AO:** `ao = mix(0.55, 1.0, smoothstep(0.15, 0.6, h))` multiplies the foam colour.
  - **(c) Sparkle:** fresh foam gets `ggx(Nf, V, L, 0.002) * sunE * sunVis * fresh * step(0.75, lace)`, scaled by the GLSL mirror of `sparkleGain(L.y, foot)`. Use the same constants as the TS.
  - **(d) Thin foam:** where `foam < 0.5`, mix the foam albedo toward `scatter * 6.0` by `(1 - smoothstep(0.15, 0.5, foam)) * 0.5`.
  - **(e) Shadow:** multiply the foam's sun term by `oceanShadow(vThreePos)` (already computed for the water as `sunVis`; reuse it, no second lookup).
- [ ] **Step 7: Run the tests.**
      Run: `pnpm exec vitest run src/render/ocean src/render/scene`
      Expected: all PASS; the identity hashes still PASS, because every change is inside `HERO_WATER`.
- [ ] **Step 8: Check views and benchmark.**
  - Rebuild to `$P/cur2`, serve it on 4182, and run `water.cjs` for all four views at high and ultra into `$P/t2-*`, plus `bench-water.cjs` at both.
  - Expected: no console errors; foam with visible relief and darker hollows in the bridge and bow views.
  - Write `T2 …` with the frame-time change in % against BASE to `water-budget.txt`. Totals must stay under +25% (High) and +50% (Ultra).
  - Post the before/after sheet and the totals to the owner.
- [ ] **Step 9: Run `pnpm run check`.**
      Expected: all checks pass, including `check-bundle` under 520 kB.
- [ ] **Step 10: Commit** "Foam with relief, hollows and wet sparkle on High and Ultra" and push.

### Task 3: Fine ripples

**Files:**

- Modify: `src/render/ocean/heroWater.ts`, `heroWater.test.ts`, `src/render/ocean/shaders.ts` (ripples, about lines 848–890)

**Interfaces:**

- Consumes: `oceanDefines` (Task 2).
- Produces: `fineRippleWeight(distance: number, wind: number): number`. It is 1 within 40 m and 0 beyond 60 m (smoothstep between), times `smoothstep(1.0, 2.5, wind)`, so it is 0 at or below 1 m/s, negligible near 2 m/s and full above 2.5 m/s. Exported constants: `FINE_TILE_C = 0.37`, `FINE_TILE_D = 0.1` (Cinematic).

- [ ] **Step 1: Write the failing tests:**
  - `fineRippleWeight(10, 11) === 1`
  - `fineRippleWeight(70, 11) === 0`
  - `fineRippleWeight(10, 1) === 0`
  - `0 < fineRippleWeight(50, 11) < 1`
  - monotone non-increasing in distance
- [ ] **Step 2: Run them.**
      Run: `pnpm exec vitest run src/render/ocean/heroWater.test.ts`
      Expected: FAIL, not exported.
- [ ] **Step 3: Implement it,** then the GLSL inside `#ifdef HERO_WATER`:
  - A third octave `qc` at `FINE_TILE_C`, rotated about 37° against `qb` and drifting at `uTime * 0.18 / FINE_TILE_C`, with amplitude `ampC = 0.035 * rough * w`, where `w` is the GLSL mirror of `fineRippleWeight(dist, uWind)`.
  - The texture lookup is skipped when `w == 0` (a branch on distance, coherent per region).
  - Add `2.0 * ampC*ampC * smoothstep(0.8, 5.9, lodC)` to `mss`. This also folds the filtered-away share into roughness where `w` is 0. Use `ampC` computed without `w` for that share, so the roughness stays continuous across the 60 m cutoff.
  - `#ifdef HERO_CINEMATIC`: the same for a fourth octave at `FINE_TILE_D`, with `ampD = 0.02 * rough * w`.
- [ ] **Step 4: Run the tests and the identity hashes.**
      Run: `pnpm exec vitest run src/render/ocean`
      Expected: PASS.
- [ ] **Step 5: Check views and benchmark.** Run them as in Task 2 Step 8 (`t3-*`, line `T3`), with the bridge and bow views judged for crisp near water and no crawl. Then run `water.cjs` with `CINEMATIC=1` for the bow view on ultra.
      Expected: no errors; totals within limits. Post to the owner.
- [ ] **Step 6: Wrap up.** Run `pnpm run check`, commit "Fine ripples near the camera on High and Ultra" and push.

### Task 4: Hull collar

**Files:**

- Modify: `src/render/scene/wakes.ts` (`WakeSource`, `pack` ~208–257), `src/render/scene/wakes.test.ts`, `src/render/ocean/shaders.ts` (`wakeFoam` ~586–680 and the coverage line ~1090), `src/render/LabRenderer.ts` (where `WakeSource`s are built)

**Interfaces:**

- Produces:
  - `WakeSource.pitchRate?: number` [rad/s], absent → 0.
  - `collarWidth(speed: number, pitchRate: number, beam: number): number` [m]: `0.15·beam`-scaled base `max(0.6, 0.06·beam)` plus `0.35·max(speed,0)` plus `1.5·|pitchRate|·beam·0.1`, clamped to `[0, 0.6·beam]`. It is 0 for `beam ≤ 0`, and finite for any finite input.
  - `collarMask(lat: number, along: number, length: number, beam: number, width: number): number`: 1 inside the band from `0.5·beam` to `0.5·beam + width` beside the bow–stern segment (`0 ≤ along ≤ length`), 0 elsewhere, with soft edges. `lat` is the distance from the centreline, `along` the distance aft of the bow. The GLSL mirrors it.
  - Packing: `ship.z = collarWidth(...)` (today 0).

- [ ] **Step 1: Write the failing tests** in `wakes.test.ts`:
  - `collarWidth grows with speed and pitch`: strictly larger at 6 m/s than at 2 m/s; larger at `pitchRate` 0.2 than 0.
  - `collarWidth is calm when stopped or astern`: `collarWidth(0,0,20) === collarWidth(-2,0,20)`, and that value is `≥ 0.6`.
  - `collarWidth stays inside the hull band`: `≤ 0.6·beam` at 30 m/s.
  - `collarMask lies only beside the hull`: 1 at `lat = 0.5·B + 0.5·width`, `along = L/2`; 0 at `along = -5` (ahead of the bow), at `along = L + 5`, at `lat = 0.5·B + 3·width`, and at `lat = 0` (under the hull).
  - `packs the collar width into ship.z`: a `WakeField` updated with one source at 6 m/s has `ship[0].z === collarWidth(6, 0, beam)`.
  - `survives a zero-length hull segment`: bow = stern packs a finite `ship.z`, and `collarMask` with `length` 0 returns 0, not NaN.
- [ ] **Step 2: Run them.**
      Run: `pnpm exec vitest run src/render/scene/wakes.test.ts`
      Expected: FAIL, not exported.
- [ ] **Step 3: Implement the CPU side.**
  - Implement `collarWidth` and `collarMask`, and pack `ship.z`.
  - In `LabRenderer`, fill `pitchRate` from the vessel state's angular velocity about its transverse axis, where the `WakeSource` list is built.
- [ ] **Step 4: Implement the GLSL** inside `#ifdef HERO_WATER`.
  - In `wakeFoam`'s per-vessel loop, already inside the `uWakeBox` gate: take the bow `texelFetch(uWakeTex, ivec2(0, 2i))` and stern `ivec2(1, 2i)` points, and compute `lat` and `along` against that segment.
  - `collar = collarMask(...) * churn`. `churn` is two `vnoise` octaves of `(along + u·uTime, lat)`, so the texture streams aft at the speed through the water `u`. Fade them by `fine` as the wake foam does.
  - Return the collar through a new `out float collarOut` parameter of `wakeFoam`, so the call site adds `collarOut * 0.8` to `coverage` and to `solid`.
  - The shore `contact` term stays as today. The collar replaces it only where `collarOut > 0`: `contact *= 1.0 - step(0.01, collarOut)`.
- [ ] **Step 5: Run the tests.**
      Run: `pnpm exec vitest run src/render/scene src/render/ocean`
      Expected: PASS, identity hashes included.
- [ ] **Step 6: Check views and benchmark.**
  - Run them as in Task 2 Step 8 (`t4-*`, line `T4`). Add one `bench-water.cjs` run on a traffic preset, recorded as `T4 traffic` against a BASE traffic run taken now from `$P/cur`.
  - Expected: a churned band along the waterline in the bow, bridge and follow views; none at island shores; totals within limits.
  - Post to the owner.
- [ ] **Step 7: Wrap up.** Run `pnpm run check`, commit "Churned foam collar along the waterline" and push.

### Task 5: Bow wave

**Files:**

- Modify: `src/render/scene/wakes.ts`, `wakes.test.ts`, `src/render/ocean/shaders.ts` (`wakeFoam`, and normal tilt at the call site)

**Interfaces:**

- Consumes: the bow and stern texels and `ship.z` from Task 4.
- Produces:
  - `bowWaveStrength(speed: number, length: number): number` in [0, 1]. It is 0 at or below 4 kn (2.06 m/s), then rises with the Froude number `Fn = speed/√(g·length)` as `smoothstep(0.05, 0.3, Fn)`, and is 0 for `length ≤ 0`.
  - `bowWaveLength(speed: number): number` [m] = `0.6 · 2π·speed²/g` (a fraction of the bow's transverse wavelength).
  - Packing: `info.y = bowWaveStrength(...)` (today 0). The shader derives the length from the speed texel.

- [ ] **Step 1: Write the failing tests:**
  - `bowWaveStrength(2.0, 120) === 0`
  - `bowWaveStrength(-3, 120) === 0`
  - `bowWaveStrength(6.2, 120) > 0` (12 kn)
  - `bowWaveStrength(6.2, 120) < bowWaveStrength(9, 120)`
  - `bowWaveStrength(5, 0) === 0`
  - `bowWaveLength(6.2) ≈ 14.8` (within 0.2)
  - `packs the bow wave strength into info.y`
- [ ] **Step 2: Run them.**
      Run: `pnpm exec vitest run src/render/scene/wakes.test.ts`
      Expected: FAIL, not exported.
- [ ] **Step 3: Implement the CPU side and pack `info.y`.**
- [ ] **Step 4: Implement the GLSL** inside `#ifdef HERO_WATER`, in the per-vessel loop, only when `info.y > 0`:
  - **Placement:** in the bow frame (`along` from the stem, `lat` from the centreline), a crest line leaving each side of the stem at a widening angle. It starts at about 30° and bends toward the Kelvin 19.47° at `along = bowWaveLength`, then fades into the existing Kelvin arm.
  - **Foam:** a crest band about `0.15·bowWaveLength` wide, carrying foam `info.y * broken`. `broken` is a vnoise along the crest, `fine`-faded.
  - **Lift:** a slope term `tilt` (vec2, the outward normal of the crest line × `0.25·info.y`), returned through a second `out vec2` of `wakeFoam`. The call site adds it to `cap` before the normal is built, so the curl catches light.
  - No displacement.
- [ ] **Step 5: Run the tests.**
      Run: `pnpm exec vitest run src/render/scene src/render/ocean`
      Expected: PASS.
- [ ] **Step 6: Check views and benchmark.** Run them as in Task 2 Step 8 (`t5-*`, line `T5`).
      Expected: a foam-crested wave curling off each side of the stem in the bow and bridge views, meeting the Kelvin arms; totals within limits.
      Post to the owner.
- [ ] **Step 7: Wrap up.** Run `pnpm run check`, commit "Curling bow wave that grows with speed" and push.

### Task 6: Mist

**Files:**

- Modify: `src/render/scene/particles.ts`, `src/render/scene/particles.test.ts`, `src/render/scene/gpuSpray.ts`, `src/render/scene/gpuSpray.test.ts`, `src/render/ocean/shaders.ts` (`GPU_SPRAY_VERT/FRAG`), `src/render/ocean/heroWater.test.ts`, `src/render/LabRenderer.ts` (`BUDGET` 171–215, `setQuality` ~905, `emitSpray` ~1098–1260), `src/render/budget.test.ts`

**Interfaces:**

- Produces:
  - `MIST_STYLE: ParticleStyle`: gravity −0.01, drag 0.4, colour `[0.9, 0.92, 0.94]`, night 0.35, alpha 0.12, growth 5.
  - `mistPuffs(kind: 'bow' | 'slam' | 'green', intensity: number, budget: number): number`: an integer ≥ 0. It is 0 when `intensity < 0.2` or `budget === 0`, and is at most 6 per call.
  - `mistGlow(cosSun: number, sunK: number): number` = `0.8 + 0.9·HG(cosSun, g=0.7)·sunK`, normalised so that `mistGlow(1, 1) ≤ 2.4` (under the bloom threshold) and `mistGlow(x, 0) === 0.8`. The GLSL mirrors it under `#ifdef MIST`.
  - `GpuSprayPool` constructor gets a third argument `opts: { mist?: boolean } = {}`. With mist, the material has `defines: { MIST: '' }`.
  - `BUDGET[q].mist`: low 0, medium 0, high 160, ultra 240. With 0, no mist pool is created and nothing is drawn.
  - `LabRenderer.mist: GpuSprayPool | null`.

- [ ] **Step 1: Write the failing tests:**
  - `budget.test.ts`: `BUDGET.low.mist === 0`, `BUDGET.medium.mist === 0`, `BUDGET.high.mist > 0`, `BUDGET.ultra.mist >= BUDGET.high.mist`.
  - `particles.test.ts`:
    - `mistPuffs('bow', 0.1, 1) === 0`
    - `mistPuffs('slam', 1, 0) === 0`
    - `mistPuffs('slam', 1, 1) <= 6`
    - `mistPuffs('slam', 1, 1) >= mistPuffs('bow', 1, 1)`
    - `mistGlow(1, 1) <= 2.4`
    - `mistGlow(1, 1) > mistGlow(-1, 1)`
    - `mistGlow(0.3, 0) === 0.8`
  - `gpuSpray.test.ts`: `new GpuSprayPool(8, MIST_STYLE, { mist: true })` has `material.defines.MIST === ''`; a plain pool has no `MIST` define.
  - `heroWater.test.ts`: the identity hashes of `GPU_SPRAY_VERT/FRAG` still hold (written in Task 2).
- [ ] **Step 2: Run them.**
      Run: `pnpm exec vitest run src/render/scene src/render/budget.test.ts`
      Expected: FAIL on the new exports and budget fields.
- [ ] **Step 3: Implement.**
  - **Shaders:** under `#ifdef MIST` in `GPU_SPRAY_VERT`, the point-size clamp rises from 64 to 256, and `vLit` uses the `mistGlow` mirror. Under `#ifdef MIST` in `GPU_SPRAY_FRAG`, the falloff becomes `(1 - r)²` (softer), with no streak stretch.
  - **Pool:** expose `material` read-only for the test.
  - **`LabRenderer`:** create, dispose and add the mist pool in `setQuality` when `BUDGET[q].mist > 0`, and update and light it next to `spray`.
  - **Emission:** next to each bow-burst, slam and green-water `spray.emit` in `emitSpray`, emit `mistPuffs(...)` puffs. They have the burst's position, the ship velocity × 0.8 plus 1 m/s up, spread 1.5, size `2 + 0.04·beam`, and life 5–8 s.
- [ ] **Step 4: Run the tests.**
      Run: `pnpm exec vitest run src/render`
      Expected: PASS.
- [ ] **Step 5: Check views and benchmark.** Run them as in Task 2 Step 8 (`t6-*`, line `T6`). Also run one bridge view on a heavier preset with slamming, so mist appears; name the preset in the ledger.
      Expected: soft mist hanging after bursts, glowing against the low sun; totals within limits.
      Post to the owner.
- [ ] **Step 6: Wrap up.** Run `pnpm run check`, commit "Backlit mist after bow bursts and slams" and push.

### Task 7: Cinematic above water

**Files:**

- Modify: `src/render/LabRenderer.ts` (Cinematic change ~852, `setQuality`), `src/render/budget.test.ts`, `src/ui/runtime.ts:324-332`, `src/ui/deviceProfile.ts:280-288` and its test

**Interfaces:**

- Consumes: `oceanDefines` (Task 2), `BUDGET.mist` (Task 6).
- Produces:
  - `sprayBudget(quality: OceanQuality, cinematic: boolean): { spray: number; mist: number }`: the `BUDGET` values, ×2 only when `quality === 'ultra' && cinematic`.
  - `renderScaleFloor(budgetMin: number, pinned: boolean)`: unchanged. `pinned` now means Cinematic is resolved on, above water or below.

- [ ] **Step 1: Write the failing tests:**
  - `sprayBudget('ultra', true)` equals `{ spray: 8000, mist: 480 }`.
  - `sprayBudget('ultra', false)` equals `{ spray: 4000, mist: 240 }`.
  - `sprayBudget('high', true)` equals the High budget (no doubling).
  - `sprayBudget('low', true).mist === 0`.
  - In the runtime/device-profile test: `scalePinnedFor(cinematic: boolean, underwater: boolean): boolean` returns `cinematic`, whatever the value of `underwater`. Extract it from `runtime.ts:325` so it is testable.
- [ ] **Step 2: Run them.**
      Run: `pnpm exec vitest run src/render/budget.test.ts src/ui`
      Expected: FAIL, not exported.
- [ ] **Step 3: Implement.**
  - `setQuality` and the Cinematic change rebuild the spray and mist pools from `sprayBudget`. The Cinematic change rebuilds only if the budget actually changed.
  - `runtime.ts` uses `scalePinnedFor`.
  - The `HERO_CINEMATIC` octave already arrived in Task 3; verify it compiles here.
- [ ] **Step 4: Run the tests.**
      Run: `pnpm exec vitest run src/render src/ui`
      Expected: PASS.
- [ ] **Step 5: Check views.**
  - Run `water.cjs` with `CINEMATIC=1` at ultra, all four views (`t7-cine-*`), and `bench-water.cjs` ultra with Cinematic on (recorded, with no limit).
  - Re-run the three underwater views from `views.cjs` at ultra.
  - Expected: no errors; underwater views unchanged apart from foam seen from below.
  - Post to the owner.
- [ ] **Step 6: Wrap up.** Run `pnpm run check`, commit "Cinematic above water: finest ripples, twice the spray and mist, full resolution" and push.

### Task 8: Close-out

**Files:**

- Modify: `docs/ARCHITECTURE.md` (the ocean shading section: hero defines, collar and bow-wave packing, mist pool), `docs/AMBIENCE.md` (the extras table: Cinematic above water)

- [ ] **Step 1: Write the docs paragraphs** listed above.
- [ ] **Step 2: Run the final measurements.**
  - Final `bench-water.cjs` at high and ultra; write the `FINAL` line with totals against BASE to `water-budget.txt`.
  - Final `whitecap.cjs` at the three winds on both tiers.
  - Final Low and Medium `bench-water.cjs` against a BASE Low and Medium run from `$P/cur`.
  - Expected: High ≤ +25%, Ultra ≤ +50%; whitecaps in tolerance; Low and Medium within noise (±5%).
- [ ] **Step 3: Run the e2e suite.**
      Run: `npx playwright test -c $SCRATCH/pw.local.config.ts --trace off --reporter=line > $P/e2e.log 2>&1; tail -5 $P/e2e.log`
      Expected: all pass.
- [ ] **Step 4: Wrap up.** Run `pnpm run check`, commit "Document hero water" and push. Post the final before/after sheet and numbers to the owner.
