# Cinematic Underwater Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Underwater camera read like an offline render on High and Ultra, with an opt-in Cinematic setting above Ultra, leaving Low/Medium and the surfaced view untouched.

**Architecture:**

- Every new effect is a shader **define** switched on per tier, so Low/Medium programs stay
  byte-identical.
- Material detail goes into the existing `patchUnderwaterMaterial` patch and the hull's
  `applyHullWeathering` patch.
- Light goes into `UnderwaterPass`, plus a new hull-only shadow map and two new post passes
  (AO, DOF).
- Cinematic is a display preference resolved into `PostSettings` and `SceneryFrame`.

**Tech Stack:** TypeScript, Three.js r186 (WebGL2, GLSL via `onBeforeCompile`), React settings UI,
vitest, Playwright under SwiftShader.

**Spec:** `docs/superpowers/specs/2026-12-03-cinematic-underwater-design.md`

## Global Constraints

- Low and Medium: no new defines, uniforms-in-use, passes or draw calls. Their shader source must
  not change.
- Surfaced: zero added draws or passes, **with Cinematic on as well as off**.
- Frame-time limits, as totals across all pieces, measured under SwiftShader at the fixed views
  against the baseline build:
  - High at most **+25%**
  - Ultra at most **+50%**
  - Cinematic unlimited

  Over a limit: fewer samples, or move the piece up a tier.

- Entry chunk stays under 520 kB (`pnpm run check-bundle`). No new texture or model files.
- Physics untouched. Scenery reads `SceneryFrame` only (`docs/AMBIENCE.md` rule 1).
- Cinematic is active only when resolved quality (`effectiveQuality()`) is `ultra`. Unavailable
  reason text: **"Needs Ultra graphics"**. A saved `true` is ignored, not cleared.
- Every task ends with `pnpm run check` passing, then a commit and a push to
  `claude/loving-planck-jf5rho`. Commit messages end with the session's two attribution lines. No
  model identifiers anywhere. No PR.
- Every visual task posts before/after images of the three fixed views to the owner (Task 0
  scripts).
- TAA is off underwater: any stochastic effect (ray-march jitter, AO) must be blurred or stable
  frame to frame.

## Review Focus

1. **Tier switching while submerged** (Ultra → Medium in Settings): all detail defines come off and
   programs recompile, with no stale shadow map or AO pass left running. _Test: Task 2 Step 1,
   Task 5 Step 1._
2. **Night and dusk underwater:** sparkle, translucency and shadowed shafts scale to zero with
   `daylight`, never glowing in the dark (bioluminescence excepted). _Test: Task 3 Step 1, Task 6
   Step 1._
3. **Blue water (no floor):** seabed and plant work costs nothing, and the hull shadow and rays
   still behave. _Test: Task 5 Step 1._
4. **No vessel, or a vessel type with no hull weathering** (Wigley, submarine): the hull shadow
   renders nothing and fouling does not apply where weathering is off. _Test: Task 4 Step 1,
   Task 5 Step 1._
5. **Cinematic on, then quality capped below Ultra** (or leaving the water): the render-scale pin
   releases and DOF switches off. _Test: Task 1 Step 1, Task 9 Step 1._

---

### Task 0: Baseline views and benchmark (scratchpad only)

**Files:**

- Create: `$SCRATCH/prof/views.cjs`, `$SCRATCH/prof/bench-uw.cjs`, where `$SCRATCH` is the
  session scratchpad. These are not committed.

**Interfaces:**

- Produces: `node views.cjs <url> <outPrefix> <perf>` writes `<outPrefix>-seabed.png`,
  `-hull.png` and `-kelp.png`. `node bench-uw.cjs <url> <perf>` prints `fps <n>` for the seabed
  view. `<perf>` is `high` or `ultra`.

- [ ] **Step 1:** Write `views.cjs` (Playwright, SwiftShader args as in `prof/zoom.cjs`):
  - URL `?gfx=full`.
  - `localStorage` `wave-lab:performance` = `<perf>`, and `wave-lab:ambience` =
    `{dayNight:true,startHour:15,dayLengthMin:600}`.
  - Click radio `Underwater`.
  - Seabed: default pose. Hull: drag up (pitch toward the surface) until the hull fills the upper
    half. Kelp: drag down and wheel in toward the nearest kelp.
  - Fix the drag amounts in the script so every run is identical.
- [ ] **Step 2:** Write `bench-uw.cjs`: the same setup, seabed view, then count RAF frames over 15 s
      as `prof/bench.cjs` does.
- [ ] **Step 3:** Build the current HEAD to `$SCRATCH/prof/base`, serve it with
      `vite preview --outDir`, and run both scripts for `high` and `ultra`. Record the fps in
      `$SCRATCH/prof/baseline.txt`. Expected: six PNGs and two fps lines.

---

### Task 1: Cinematic setting

**Files:**

- Modify: `src/ui/deviceProfile.ts` (`DisplaySettings`, `DEFAULT_DISPLAY`, `sanitizeDisplay`,
  `resolvePostSettings`)
- Modify: `src/render/api.ts` (`PostSettings`, `DEFAULT_POST`)
- Modify: `src/render/scenery/types.ts` (`SceneryFrame`)
- Modify: `src/render/LabRenderer.ts` (`setPost` stores it; the frame build near `tier:` at about
  line 1840 passes it)
- Modify: `src/ui/runtime.ts` (`configureGovernor`, `tick`)
- Modify: `src/ui/components/Dialogs.tsx` (toggle under the graphics setting)
- Test: `src/ui/deviceProfile.test.ts`, `src/ui/store.test.ts`

**Interfaces:**

- Produces:
  - `DisplaySettings.cinematic: boolean`, default `false`.
  - `PostSettings.cinematic: boolean`, true only when `display.cinematic && quality === 'ultra'`.
  - `SceneryFrame.cinematic?: boolean`.
  - `LabRenderer` private field `cinematic: boolean`, set in `setPost`.
  - `renderScaleFloor(budgetMin: number, pinned: boolean): number` in `deviceProfile.ts`.
  - `cinematicAvailable(quality: OceanQuality): boolean`.

- [ ] **Step 1: Failing tests** in `deviceProfile.test.ts`:

```ts
it('reads old display settings as not cinematic', () => {
  expect(sanitizeDisplay({ bloom: 'on' }).cinematic).toBe(false);
  expect(sanitizeDisplay({ cinematic: 'yes' }).cinematic).toBe(false);
});
it('resolves cinematic only at ultra', () => {
  const d = { ...DEFAULT_DISPLAY, cinematic: true };
  const gpu = { software: false, mobile: false };
  expect(resolvePostSettings(d, 'ultra', gpu).cinematic).toBe(true);
  expect(resolvePostSettings(d, 'high', gpu).cinematic).toBe(false);
  expect(cinematicAvailable('ultra')).toBe(true);
  expect(cinematicAvailable('medium')).toBe(false);
});
it('pins the render scale only while cinematic underwater', () => {
  expect(renderScaleFloor(0.5, true)).toBe(1);
  expect(renderScaleFloor(0.5, false)).toBe(0.5);
});
```

- [ ] **Step 2:** Run `npx vitest run --project unit src/ui/deviceProfile.test.ts`. Expected:
      FAIL (missing exports or fields).
- [ ] **Step 3:** Implement the fields and helpers above.
  - Runtime: keep `private scalePinned = false`. Each `tick`, compute
    `pinned = post.cinematic && renderer.stats.underwater`. On change, call `configureGovernor()`,
    which sets `g.minScale = renderScaleFloor(budget.minScale, this.scalePinned)`.
  - Settings UI: a checkbox labelled "Cinematic (for screenshots: slow)", with help text "Richer
    underwater light and depth of field. Can drop to 20–30 fps." When
    `!cinematicAvailable(targetQuality)`, disable it and show "Needs Ultra graphics".
- [ ] **Step 4:** Run the unit tests and `pnpm exec tsc --noEmit`. Expected: PASS.
- [ ] **Step 5:** Run `pnpm run check`, then commit "Add the Cinematic display setting" and push.

---

### Task 2: Detail plumbing and the seabed material

**Files:**

- Modify: `src/render/underwater/uwMaterials.ts`
- Modify: `src/render/underwater/scenery.ts` (pass `surface`, call `setDetail`)
- Create: `src/render/underwater/ripples.ts`
- Test: `src/render/underwater/ripples.test.ts`, `src/render/scenery/budget.test.ts`

**Interfaces:**

- Produces:
  - `UwUniforms` gains `uUwRipple: { value: THREE.Vector3 }` (x, z direction across the crests,
    wavelength in metres) and `uUwSunTravel: { value: THREE.Vector3 }` (refracted sun travel,
    y-up).
  - `patchUnderwaterMaterial(material, uniforms, opts: { sway?: boolean; surface?: 'seabed' | 'plant' | 'hard' })`.
  - `setUnderwaterDetail(material: THREE.Material, on: boolean): void` toggles define `UW_DETAIL`
    and sets `needsUpdate`. The cache key must include the define state.
  - `UnderwaterSceneryLayer.setDetail` is private, called from `update` with `tier === 'full'`.
  - `UnderwaterSceneryLayer.uniforms` becomes `readonly uniforms` (public), for Tasks 4, 5 and 8.
  - `sandRipple(windFromDeg: number, wavePeriod: number | undefined): { dirX: number; dirZ: number; wavelength: number }`.
- Decision recorded here: `SceneryFrame` carries no wave direction, so ripples use
  `windDirectionDeg` as the swell proxy. The crests run perpendicular to it.

- [ ] **Step 1: Failing tests.** `ripples.test.ts`:
  - The direction is a unit vector, in Three.js axes (x east, z = −north), pointing along the wind
    travel.
  - `wavelength` lies in [0.08, 0.3] m, increases with period, and is 0.12 for an undefined
    period.

  In `budget.test.ts`:
  - For tiers `mid` and `lite`, no underwater scenery material has `UW_DETAIL` in `defines`.
  - For `full`, the seabed, plant and hard materials do.
  - Switching `full → mid` removes it again.

- [ ] **Step 2:** Run both tests. Expected: FAIL.
- [ ] **Step 3:** Implement. Under `#if defined(UW_DETAIL) && defined(UW_SEABED)` in the fragment:
  - Sand ripples: noise-warped `sin` across `uUwRipple.xy` at `uUwRipple.z`, as a normal
    perturbation through `normal_fragment_maps`, converting the world-space gradient to view space
    with `viewMatrix`.
  - Grain at about 3 cm.
  - Albedo variation of ±12% over about 4 m.

  Under `UW_HARD`: a detail normal from 3D value noise at about 0.4 m.

  Each frame, `update` sets `uUwRipple` from `sandRipple(frame.windDirectionDeg, frame.wavePeriod)`
  and `uUwSunTravel` from `refractedSunDirection` (in `seafloor.ts`).

- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Build, run `views.cjs` for `high` and `ultra` against Task 0, and post the
      seabed comparison to the owner. Run `bench-uw.cjs`. Record the running totals in
      `$SCRATCH/prof/budget.txt`.
- [ ] **Step 6:** Run `pnpm run check`, then commit "Give the seabed sand ripples, grain and rock
      detail" and push.

---

### Task 3: Plants

**Files:**

- Modify: `src/render/underwater/uwGeometry.ts` (`buildPlantGeometry` adds the attribute
  `aAcross`, −1 to 1 across each ribbon)
- Modify: `src/render/underwater/uwMaterials.ts` (the `UW_PLANT` branch)
- Test: `src/render/underwater/scenery.test.ts`

**Interfaces:**

- Consumes: `uUwSunTravel` and `setUnderwaterDetail` from Task 2.
- Produces: the plant geometry has `aAcross`.

- [ ] **Step 1: Failing tests:**
  - `buildPlantGeometry()` has an `aAcross` attribute with one value per vertex, and its min and max
    are −1 and 1.
  - A test that the translucency gain is 0 when `uUwCaustic` is 0. Expose the gain as the pure
    helper `backlitGain(daylightCaustic: number, towardSun: number): number` in `uwMaterials.ts`,
    mirrored in GLSL.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement under `UW_DETAIL && UW_PLANT`:
  - Per-instance hue shift, ±8% green/yellow, hashed from `instanceMatrix[3].xz`.
  - A midrib darkening of 0.75 at `abs(aAcross) < 0.12`.
  - Back-lit emission: `diffuse * vec3(0.9,1.0,0.55) * backlitGain(...)`, where `towardSun` is
    `pow(max(dot(viewDir, uUwSunTravel), 0), 4)`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Post the kelp view comparison. Run the benchmark and update `budget.txt`.
- [ ] **Step 6:** Run `pnpm run check`, then commit "Light the kelp from behind and vary each
      blade" and push.

---

### Task 4: Hull bottom fouling and caustics

**Files:**

- Modify: `src/render/vessel/weathering.ts`
- Modify: `src/render/underwater/uwMaterials.ts` (export `CAUSTIC_GLSL`)
- Modify: `src/render/LabRenderer.ts` (`buildVessel` passes the scenery layer's `uniforms`;
  `setQuality` toggles fouling on all hull materials)
- Test: `src/render/vessel/weathering.test.ts`

**Interfaces:**

- Consumes: `UnderwaterSceneryLayer.uniforms` (Task 2).
- Produces:
  - `applyHullWeathering(mat, waterline, w, deck, uw?: UwUniforms)`.
  - `setHullFouling(mat: THREE.MeshStandardMaterial, on: boolean): void` toggles define
    `HULL_FOULING`. It is a no-op on a material that `applyHullWeathering` left unpatched.

- [ ] **Step 1: Failing tests:**
  - With fouling on, the compiled fragment contains `HULL_FOULING` code and the uniforms include
    `uUwCaustic`.
  - `setHullFouling` on a Wigley hull's material leaves `defines` without `HULL_FOULING`.
  - Toggling it changes `customProgramCacheKey()`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement under `HULL_FOULING`, below the waterline only:
  - A green-brown film (linear `vec3(0.16,0.2,0.09)`) fading from the boot top to 1.5 m below,
    with a ragged noise edge.
  - Speckle at about 5 cm.
  - Caustics on downward-facing bottom paint, scaled by `uUwCaustic` (which is 0 when surfaced, so
    the branch costs one uniform test above water).

  `setQuality` enables fouling for `high` and `ultra`.

- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Post the hull view comparison. Run the benchmark and update `budget.txt`.
- [ ] **Step 6:** Run `pnpm run check`, then commit "Foul the hull bottom and let caustics play on
      it" and push.

---

### Task 5: Hull-shadowed god rays and caustics

**Files:**

- Create: `src/render/underwater/hullShadow.ts`
- Modify: `src/render/underwater/UnderwaterPass.ts`
- Modify: `src/render/underwater/uwMaterials.ts`
- Modify: `src/render/post/PostStack.ts`
- Modify: `src/render/LabRenderer.ts`
- Test: `src/render/underwater/hullShadow.test.ts`, `src/render/scenery/budget.test.ts`

**Interfaces:**

- Produces:
  - `HULL_SHADOW_LAYER = 3`. Every vessel hull and superstructure mesh enables this layer in
    `buildVessel`.
  - `class HullShadow`, with:
    - `constructor(size: number)`
    - `setSize(size: number): void`
    - `render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, center: THREE.Vector3, travel: THREE.Vector3): void`,
      which renders only `HULL_SHADOW_LAYER` with a depth override material from an orthographic
      camera looking along `travel`, covering 160 m × 160 m around `center`
    - `readonly texture: THREE.Texture`
    - `readonly matrix: THREE.Matrix4` (world → shadow UV and depth)
    - `dispose(): void`
  - `hullShadowSize(quality: OceanQuality, cinematic: boolean): number`, which returns 0, 0, 1024,
    2048 for low, medium, high, ultra, and 2048 when cinematic.
  - `UwUniforms` gains `uUwShadow: { value: THREE.Texture | null }` and
    `uUwShadowMatrix: { value: THREE.Matrix4 }`, plus define `UW_SHADOW` on the patched materials
    while active.
  - `UnderwaterParams.shadow?: { texture: THREE.Texture; matrix: THREE.Matrix4 } | null`.
  - `UnderwaterParams.raySteps: number`. `UnderwaterPass` sets define `UW_RAY_STEPS` and recompiles
    only when it changes (12 on High, 20 on Ultra, 32 on Cinematic).

- [ ] **Step 1: Failing tests:**
  - `hullShadowSize` covers the table above.
  - In `budget.test.ts`, with the camera surfaced, the renderer-level helper
    `underwaterExtras(quality, cinematic, underwater)` (exported from `hullShadow.ts`, returning
    `{ shadow: number, ao: boolean, dof: boolean }`) is all zero or false, for cinematic on and off.
  - Mid and lite get `shadow: 0`.
  - `HullShadow.render` with no layer-3 objects leaves the texture cleared to "no occluder"
    (headless, with a mocked renderer).
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - LabRenderer: while submerged, with a size above 0 and daylight, call `hullShadow.render(...)`
    before the main render, using `travel = refractedSunDirection`.
  - `UnderwaterPass`'s ray march multiplies each sample by `1.0 - occluded(p)`.
  - The patched materials (seabed, plants, hard, and the hull via Task 4's uniforms) multiply their
    caustic term by the same test.
  - When surfaced or below High, skip the shadow render and remove `UW_SHADOW`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Post the hull and seabed comparisons (the shafts and the dark sand under the hull
      should show). Run the benchmark and update `budget.txt`. If High is over +25% in total, drop High
      to 512 or 8 steps before moving on.
- [ ] **Step 6:** Run `pnpm run check`, then commit "Let the hull cast its shadow through the god
      rays and caustics" and push.

---

### Task 6: Lit particles

**Files:**

- Modify: `src/render/underwater/uwParticles.ts`
- Modify: `src/render/underwater/scenery.ts`
- Test: `src/render/underwater/scenery.test.ts`

**Interfaces:**

- Consumes: `uUwSunTravel`, plus the shadow uniforms from Task 5.
- Produces:
  - `MarineParticles.setDetail(on: boolean)` toggles define `UW_PARTICLE_DETAIL`.
  - `update()` params gain `sunTravel: readonly [number, number, number]` and `sparkle: number`,
    which is 0 at night: `sparkle = daylight * causticStrength`.

- [ ] **Step 1: Failing tests:**
  - `setDetail(false)` leaves no `UW_PARTICLE_DETAIL`.
  - The pure helper `particleSparkle(daylight: number, caustic: number, bio: boolean): number` is 0
    at night and with bioluminescence active, and at most 1.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement under the define:
  - Per-particle size 0.6–1.6× and brightness 0.5–1.2×, hashed from the vertex index.
  - Soft round sprites using a smooth radial falloff.
  - Sparkle of up to 3× brightness where the particle lies in a lit, unshadowed shaft, using the
    same `surfaceLight` term as `UnderwaterPass`. Move `surfaceLight` into a shared GLSL string
    exported from `uwMaterials.ts`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Post the seabed view comparison. Run the benchmark and update `budget.txt`.
- [ ] **Step 6:** Run `pnpm run check`, then commit "Make marine snow sparkle in the shafts" and
      push.

---

### Task 7: Underwater ambient occlusion (Ultra, Cinematic)

**Files:**

- Create: `src/render/underwater/UnderwaterAoPass.ts`
- Modify: `src/render/post/PostStack.ts` (insert before `UnderwaterPass`)
- Modify: `src/render/LabRenderer.ts`
- Test: `src/render/underwater/UnderwaterAoPass.test.ts`, `budget.test.ts`

**Interfaces:**

- Consumes: `underwaterExtras(...).ao` (Task 5).
- Produces:
  - `class UnderwaterAoPass extends Pass`, with:
    - `constructor(camera: THREE.PerspectiveCamera)`
    - `setSize(w, h)`, which allocates targets at half resolution
    - `enabled`
    - `radius = 0.8` m
    - `strength = 0.6`
  - `UnderwaterParams.ao: boolean`.

- [ ] **Step 1: Failing tests:**
  - `underwaterExtras('high', false, true).ao === false`.
  - `underwaterExtras('ultra', false, true).ao === true`.
  - Surfaced: false.
  - `new UnderwaterAoPass(cam)` allocates half-size targets on `setSize(800, 600)`, giving 400×300.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement SAO-style sampling with 8 taps and a rotating per-pixel pattern on the
      half-res depth, then a 4×4 depth-aware blur, then a multiply into the colour. Skip it in the sky,
      at the far plane.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Post the kelp and seabed comparisons for `ultra`. Run the benchmark: Ultra total
      must stay at most +50%.
- [ ] **Step 6:** Run `pnpm run check`, then commit "Ground the seabed scenery with ambient
      occlusion on Ultra" and push.

---

### Task 8: Fish

**Files:**

- Modify: `src/render/underwater/marineLife.ts`
- Modify: `src/render/LabRenderer.ts` (hand it the scenery layer's `uniforms`)
- Test: `src/render/underwater/marineLife.test.ts`

**Interfaces:**

- Consumes: `UwUniforms` (Task 2), `CAUSTIC_GLSL` (Task 4) and the shadow uniforms (Task 5).
- Produces: `MarineLifeLayer.setUnderwaterUniforms(u: UwUniforms): void`. On the `full` tier each
  species uses a `MeshStandardMaterial` (roughness 0.45) with the existing wiggle, countershading
  and caustics. On `mid`/`lite` it keeps the current Lambert material unchanged.

- [ ] **Step 1: Failing tests:**
  - After `update` with `tier: 'full'`, every species mesh's material is a `MeshStandardMaterial`.
  - With `tier: 'mid'`, it is the original `MeshLambertMaterial` (the same instance as before).
  - The draw count per species is unchanged.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement:
  - Countershading: `mix(0.55, 1.25, smoothstep(-0.6, 0.6, worldNormal.y))` on the diffuse.
  - Caustics on the upper surfaces through the shared function.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Post the seabed and kelp comparisons. Run the benchmark and update `budget.txt`.
- [ ] **Step 6:** Run `pnpm run check`, then commit "Light the fish: countershading and caustics"
      and push.

---

### Task 9: Cinematic extras

**Files:**

- Create: `src/render/underwater/UnderwaterDofPass.ts`
- Modify: `src/render/post/PostStack.ts` (after `UnderwaterPass`)
- Modify: `src/render/underwater/scenery.ts` (`MAX_PLANTS` becomes 5600; feature counts ×2 when
  `frame.cinematic`)
- Modify: `src/render/underwater/marineLifeModel.ts` (`planMarineLife(..., cinematic = false)`
  doubles the caps)
- Modify: `src/render/LabRenderer.ts`
- Modify: `docs/AMBIENCE.md`, `docs/ARCHITECTURE.md` (a Cinematic row and the new passes)
- Test: `src/render/underwater/UnderwaterDofPass.test.ts`, `marineLifeModel.test.ts`,
  `budget.test.ts`

**Interfaces:**

- Consumes: `SceneryFrame.cinematic` (Task 1) and `underwaterExtras(...).dof` (Task 5).
- Produces:
  - `class UnderwaterDofPass extends Pass`, with:
    - `constructor(camera)`
    - `setSize(w, h)`
    - `maxCoc = 12` px
    - `focusTime = 0.3` s
  - The focus distance is the screen-centre depth, eased over `focusTime` through a 1×1 ping-pong
    target, so there is no CPU readback.
  - `focusBlend(prev: number, target: number, dt: number, tau: number): number` is a pure,
    exported helper.

- [ ] **Step 1: Failing tests:**
  - `focusBlend` reaches 63% of the gap after `tau`.
  - `planMarineLife(..., true)` returns at most twice the instances of `false` and never more than
    `2 × marineInstanceCap(tier)`.
  - `underwaterExtras('ultra', true, true).dof === true`.
  - `underwaterExtras('ultra', true, false).dof === false`.
  - `underwaterExtras('high', true, true).dof === false`.
  - The plant count with `cinematic` is at most `MAX_PLANTS`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement:
  - A gather DOF with 16 taps (golden-angle disc) and a circle of confusion from the depth
    difference.
  - Ray steps go to 32 via Task 5's `raySteps` when cinematic.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Post all three views with Cinematic on, next to Ultra. Run the benchmark (for
      information only; Cinematic has no limit). Write the final totals for High and Ultra into
      `budget.txt` and report them to the owner.
- [ ] **Step 6:** Run `pnpm run check`, then commit "Cinematic underwater: depth of field, denser
      life, richer rays" and push.

---

### Task 10: Close-out

- [ ] **Step 1:** Run the full e2e suite with `--trace off` against the local Chromium (temporary
      config, as before). Expected: no new failures beyond the two known SwiftShader timeouts.
- [ ] **Step 2:** Report to the owner:
  - final before/after sheets
  - High and Ultra totals against the limits
  - anything moved up a tier
  - whether the reserve (baked Modal assets) looks needed, as their call
