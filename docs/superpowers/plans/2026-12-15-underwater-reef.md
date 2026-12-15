# Underwater Reef and Glow Nights Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make diving on High and Ultra an earthly-but-heightened reef by day and, on rare clear
nights, a glowing bloom that looks like the Milky Way, with Low and Medium unchanged.

**Architecture:** New reef kinds and their glow join the seabed life mesh (one draw call). The colour
lift and the glow night's veil ride on the underwater absorption pass behind a `UW_VIVID` define;
sand patches and kelp tint ride on the existing full-tier `UW_DETAIL` material path; the bloom's
starfield rides on the particle layer's full-tier `UW_PARTICLE_DETAIL` path; stars through Snell's
window ride on the ocean shader's `HERO_WATER` define. Schedules and colour maths are pure,
unit-tested TypeScript; GLSL mirrors them.

**Tech Stack:** TypeScript, Three.js r186 (`onBeforeCompile` patches, `ShaderPass`), Vitest,
Playwright (SwiftShader).

**Spec:** `docs/superpowers/specs/2026-12-15-underwater-reef-design.md`

## Global Constraints

- High and Ultra only (scenery tier `full`); Low and Medium underwater and ocean programs stay
  byte-identical (pinned in Task 1 and `heroWater.test.ts`) and their draw calls unchanged.
- Full-tier underwater budget stays `UNDERWATER_BUDGET.full === 7`; no new draw call anywhere.
- Frame time at the Underwater camera on High and Ultra within **+5%** of the base (head of
  `claude/sea-events`, 6723d4d), measured branch, base, base, branch under SwiftShader, over the home
  reef by day, by an ordinary night and on a glow night.
- No new textures or asset files. Nothing in `src/vessel`, `src/schema` or `src/sim` changes.
- Earthly species only; every glow has a real cause; nothing glows by day (daylight ≥ 0.6 ⇒ 0).
- Glow night: night only, cloud under 0.3, about one suitable night in six, about one in two on a
  calm night (wind under 5 m/s) after a squall within the last six clock hours; fades, never pops.
- Placement and schedules are pure functions of position, seed and time; no geometry or program
  leaks over repeated dives or quality switches.
- Commits carry no AI trailers; PR text follows `.github/pull_request_template.md` with evidence.

## Review Focus

1. Quality switched Ultra → Medium → Ultra underwater during a glow night: Medium shows exactly the
   base look (no glow, no reef kinds, no `UW_VIVID`), and nothing leaks (Task 10 browser test).
2. Time scrubbed through dusk and dawn during a bloom: glow and starfield fade in and out smoothly and
   are zero by day (Task 6 continuity test, Task 4 `reefGlow` test).
3. Repeated dives and surfacing over the home reef with the larger life mesh: geometry count steady,
   vertex count within budget (Task 3 vertex budget test, Task 10 browser test).
4. Glow night with the camera over blue water (no floor): the starfield still shows, no reef is
   drawn, budget holds (Task 7 test on the particle count and look by floor mode).
5. Cloud thickens mid-bloom: the glow fades over about a minute rather than vanishing in one frame
   (Task 6 easing test).

---

### Task 0: Branch, before images, draft PR

**Files:**

- Create: `docs/screenshots/underwater-reef/before-*.jpg`

- [ ] **Step 1:** Build the base (`claude/sea-events` head, 6723d4d) and capture at 1280×720, High,
      `?gfx=full`, Underwater camera over the home reef (default start): 11:00 clear, 19:30 dusk,
      23:30 clear night (Calm weather), and 23:30 from Orbit looking at the sea. Save as
      `before-high-{day,dusk,night,surface-night}.jpg`.
- [ ] **Step 2:** Commit the spec, this plan and the images; push `claude/underwater-reef`; open a
      draft PR against `claude/sea-events` with the template filled in, a progress table and the
      before images under Evidence.

### Task 1: Pin the Low and Medium underwater programs

**Files:**

- Create: `src/render/underwater/reefPins.test.ts`

**Interfaces:**

- Consumes: `resolveIfdefs(src, defined: Set<string>, names: Set<string>)` from
  `src/render/ocean/glslPreprocess.ts`; `UnderwaterShader` (export it from `UnderwaterPass.ts` if it
  is not exported); `patchUnderwaterMaterial`; the particle `VERT`/`FRAG` (export them as
  `PARTICLE_VERT`/`PARTICLE_FRAG`).
- Produces: `REEF_DEFINES = new Set(['UW_VIVID', 'UW_DETAIL', 'UW_PARTICLE_DETAIL', 'UW_SEABED', 'UW_PLANT', 'UW_HARD'])`
  used by later tasks' tests.

- [ ] **Step 1: Write the pin test** `keeps the Low and Medium underwater programs byte-identical to the base`:
      for the absorption pass fragment, each `patchUnderwaterMaterial`-patched standard material
      (seabed, plant with sway, hard; run its `onBeforeCompile` on a copy of
      `THREE.ShaderLib.standard`), and the particle vertex and fragment shaders, hash
      `resolveIfdefs(src, new Set(), REEF_DEFINES)` with SHA-256 and compare with literals.
- [ ] **Step 2: Run** `pnpm exec vitest run src/render/underwater/reefPins.test.ts` at the base with
      placeholder literals. Expected: FAIL, printing the actual hashes.
- [ ] **Step 3:** Paste the base hashes into the test (comment: "pinned at 6723d4d, before the reef").
- [ ] **Step 4: Run** it again. Expected: PASS. It stays green through every later task.
- [ ] **Step 5: Commit** "Pin the Low and Medium underwater programs".

### Task 2: Heightened colour in the absorption pass

**Files:**

- Create: `src/render/underwater/reefLook.ts`, `src/render/underwater/reefLook.test.ts`
- Modify: `src/render/underwater/UnderwaterPass.ts`, `src/render/LabRenderer.ts`

**Interfaces:**

- Produces: `interface VividGrade { gain: [number, number, number]; nearRange: number; saturation: number; veilSaturation: number; shallowTint: [number, number, number]; shallowMix: number; glow: number }`;
  `vividGrade(kd: readonly [number, number, number], depth: number, daylight: number, glow: number): VividGrade`;
  `UnderwaterParams.vivid?: VividGrade | null` (non-null sets define `UW_VIVID`).

- [ ] **Step 1: Write failing tests** in `reefLook.test.ts`:
  - `keeps near reds: a white balance toward the water's tint` — for oceanic K_d `[0.245, 0.052, 0.02]`:
    `gain[1] === 1`, `gain[0] > 1.5`, every gain in `[1, 3]`.
  - `keeps colour in the deep` — `saturation >= 0.85` at depth 30 (the base grade falls to ~0.62).
  - `fades far water to a saturated blue, not grey` — `veilSaturation > 1`.
  - `turns the sunlit shallows turquoise and leaves the deep alone` — `shallowMix` at depth 2,
    daylight 1 is > 0.25; at depth 30 or daylight 0 it is < 0.05; `shallowTint` has `g, b > r`.
  - `passes the glow-night strength through` — `vividGrade(..., glow 0.7).glow === 0.7`.
- [ ] **Step 2: Run** `pnpm exec vitest run src/render/underwater/reefLook.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `vividGrade`**: `gain_i = clamp((T_g/T_i)^0.6, 1, 3)` with `T_i = exp(-kd_i·6)`;
      `nearRange = 15` m; `saturation = 1 − 0.15·(1 − exp(−depth/25))`; `veilSaturation = 1.25`;
      `shallowTint = [0.1, 0.78, 0.82]`; `shallowMix = 0.35·exp(−depth/12)·clamp(daylight)`.
- [ ] **Step 4: Shader** (`#ifdef UW_VIVID`, new uniforms `uVGain`, `uVNear`, `uVSat`, `uVVeilSat`,
      `uVShallow`, `uVShallowMix`, `uVGlow`): object term `c·T·mix(1, uVGain, exp(−d/uVNear))`; veil
      `mix(veil, uVShallow·lum(veil)/lum(uVShallow), uVShallowMix)` then saturated by `uVVeilSat`;
      final saturation `uVSat` instead of `uSat`. `UnderwaterPass.set` toggles `UW_VIVID` only on change.
      `LabRenderer.applyUnderwater` passes `vivid` on `high`/`ultra` only (glow 0 until Task 6).
- [ ] **Step 5: Test** in `reefLook.test.ts`: `UnderwaterPass sets UW_VIVID with a grade and only recompiles on a change`
      (construct the pass with a camera; `set` with and without `vivid`; count `material.version` bumps).
- [ ] **Step 6: Run** `pnpm exec vitest run src/render/underwater`. Expected: PASS, pins included.
- [ ] **Step 7: Commit** "Keep colour under water on High and Ultra"; push; update the PR table.

### Task 3: Reef kinds in the seabed life mesh

**Files:**

- Modify: `src/render/underwater/seabedLife.ts`, `src/render/underwater/seabedLife.test.ts`

**Interfaces:**

- Produces: `LifeKind` gains `'fan' | 'tube' | 'brain' | 'table' | 'softcoral' | 'outcrop' | 'arch'`
  with `LIFE_CODE` 5–11 (existing 0–4 unchanged); `REEF_KINDS: readonly LifeKind[]`;
  `LIFE_CAP = 1300`; `LIFE_VERTEX_BUDGET = 260_000`.

- [ ] **Step 1: Write failing tests:**
  - `grows a reef only on the reef: fans, sponges, brain, table and soft coral` — over the 40×40
    cells around the home reef, reef kinds occur only where `onReef` holds; none in blue water or
    deeper than `SHELF_MAX_DEPTH`.
  - `puts table coral only in the shallows` — every `table` stands where the floor is < 15 m deep.
  - `keeps arches rare and outcrops common` — arches ≤ 1 per 20 reef cells on average; outcrops on
    ≥ 20% of reef cells and occasionally (> 0, < 10%) on open sand.
  - `leaves the existing creatures where they were` — the specs of kinds 0–4 for a fixed set of cells
    equal those of the base (snapshot of the base output, committed in this step).
  - `stays within the vertex budget at the cap` — `buildLifeGeometry` on the 1300 nearest specs
    around the home reef crest has ≤ `LIFE_VERTEX_BUDGET` vertices.
  - `sways fans and soft coral, scuttles only crabs` — sway weight > 0 on some fan and soft coral
    vertices and none on brain, table, tube, outcrop, arch; the GLSL `lifeMotion` treats only code 4
    as a crab (assert on the source: the crab branch tests `kind > 3.5 && kind < 4.5`).
  - `paints the reef warm against the blue` — fan, tube and soft coral palettes have red > blue.
  - `builds a thin fan` — a fan's extent across its face is < 0.15 of its width.
- [ ] **Step 2: Run** `pnpm exec vitest run src/render/underwater/seabedLife.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** placement with a second RNG stream per cell
      (`mulberry32(cellSeed(ix, iy) ^ 0x2eef)`), so kinds 0–4 do not move. Reef cell counts: fan 0–2,
      tube 0–2, brain 0–1, table 0–1 (floor < 15 m), softcoral 0–2, outcrop with p 0.3, arch with
      p 0.04; open sand: outcrop with p 0.05. Sizes (before the ×2 life scale where it applies — not
      for outcrop and arch): fan 0.6–1.0 m wide lattice, tube 3–5 tubes 0.4–0.8 m, brain dome
      0.4–0.7 m, table plate 0.8–1.4 m on a stalk, softcoral 0.4–0.7 m branching, outcrop 2–5 m, arch
      span 6–10 m. Flat-shaded, vertex-coloured, as the existing builders.
- [ ] **Step 4: Run** the life tests and `pnpm exec vitest run src/render/underwater`. Expected: PASS.
- [ ] **Step 5: Commit** "Grow a reef of fans, sponges and corals on High and Ultra"; push; update the PR.

### Task 4: Biofluorescence and bioluminescence on the reef

**Files:**

- Modify: `src/render/underwater/seabedLife.ts`, `src/render/underwater/scenery.ts`,
  `src/render/underwater/reefLook.ts` (+ tests)

**Interfaces:**

- Consumes: Task 3 kinds.
- Produces: attribute `aGlow` (vec3, linear RGB, 0 where a vertex does not glow) from
  `buildLifeGeometry`; `reefGlow(daylight: number, bloom: number): number` in `reefLook.ts`; uniform
  `uLifeGlow` on the life material.

- [ ] **Step 1: Write failing tests:**
  - `glows only where the kind does`: brain and table glow green-lime, tube orange, fan and
    anemone tips cyan or magenta, softcoral tips magenta; starfish, urchin, cucumber, crab, outcrop
    and arch have `aGlow` all zero.
  - `reefGlow` `never glows by day and fades through dusk`: 0 for daylight ≥ 0.6; non-decreasing as
    daylight falls 0.6 → 0; `reefGlow(0, 0) ≈ 0.6`; `reefGlow(0, 1) ≥ 2`.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement**: `reefGlow = smoothstep(0.6, 0.1, daylight)·(0.6 + 1.6·bloom)`; in
      `patchSeabedLife`, `attribute vec3 aGlow; varying vec3 vLifeGlow;` and
      `totalEmissiveRadiance += vLifeGlow·uLifeGlow` (after the caustics chunk); scenery sets
      `uLifeGlow` each frame from `reefGlow(frame.daylight, bloom)` (bloom 0 until Task 6).
- [ ] **Step 4: Run** `pnpm exec vitest run src/render/underwater`. Expected: PASS.
- [ ] **Step 5: Commit** "Let the reef glow as the light fades"; push; update the PR.

### Task 5: Coloured sand, brighter shallows and golden kelp

**Files:**

- Modify: `src/render/underwater/uwMaterials.ts`, `src/render/underwater/scenery.ts`,
  `src/render/underwater/reefLook.ts` (+ tests)

**Interfaces:**

- Produces: `sandPatch(x: number, y: number): [number, number, number]` (multiplier on the sand
  colour, GLSL twin `uwSandPatch`), `shallowCaustic(depth: number): number`,
  `kelpLook(rocky: boolean): { scale: number; rgb: [number, number, number] }`.

- [ ] **Step 1: Write failing tests:** `sandPatch` stays within `[0.75, 1.25]` per channel and over a
      200 m square shows all three looks (a pale-pink patch with r ≥ g, a green film with g > r, a
      darker rubble patch with all < 0.95); `shallowCaustic` is 1.6 at 0 m, > 1.3 at 4 m, → 1 by
      30 m; `kelpLook(true)` is ≥ 1.4 tall and golden-olive (r > b, g > b), `kelpLook(false)` is
      `{ scale: 1, rgb: [1, 1, 1] }`.
- [ ] **Step 2: Run** `pnpm exec vitest run src/render/underwater/reefLook.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**: `sandPatch` from two octaves of value noise at ~30 m; GLSL twin inside
      `#if defined(UW_DETAIL) && defined(UW_SEABED)`; scenery multiplies `uUwCaustic` by
      `shallowCaustic(cameraDepth)` on the full tier only; the full tier's kelp instances (rocky
      ground: relief below −0.35, as `seabedColor`'s `rocky`) take `kelpLook`.
- [ ] **Step 4: Run** `pnpm exec vitest run src/render/underwater`. Expected: PASS (pins included).
- [ ] **Step 5: Commit** "Colour the sand, brighten the shallows and gild the kelp on rock"; push; update the PR.

### Task 6: The glow night schedule

**Files:**

- Create: `src/render/underwater/glowNight.ts`, `src/render/underwater/glowNight.test.ts`
- Modify: `src/render/LabRenderer.ts`, `src/render/api.ts`

**Interfaces:**

- Produces: `nightNumber(clockHours: number): number` (nights run noon to noon);
  `glowNightChance(calm: boolean, stormHoursAgo: number | null): number`;
  `isGlowNight(night: number, seed: number, chance: number): boolean`;
  `glowNightTarget(i: { clockHours: number; daylight: number; cloud: number; windSpeed: number; stormHoursAgo: number | null; seed: number }): number` (0–1);
  `easeGlow(current: number, target: number, dt: number): number` (60 s either way, NaN-safe like
  `easeSpoutGate`); `RendererStats.events.glowNight: number`.

- [ ] **Step 1: Write failing tests:**
  - `happens on about one clear night in six` — over nights 0–2999 with `chance(false, null)`, the
    share of `isGlowNight` is in `[0.13, 0.21]`.
  - `is likelier on a calm night after a squall` — `glowNightChance(true, 3) === 0.5`; `(true, 8)`
    and `(false, 3)` give `1/6`.
  - `is the same for a night and seed, and differs between seeds`.
  - `never by day and never under cloud` — target 0 for daylight ≥ 0.35 or cloud ≥ 0.3.
  - `fades through twilight` — target is continuous in `clockHours` across dusk and dawn (no step
    > 0.05 per simulated minute).
  - `fades over about a minute when the cloud comes` — `easeGlow` from 1 to 0 takes 45–75 s; a NaN
    target or dt leaves the value a number.
- [ ] **Step 2: Run** `pnpm exec vitest run src/render/underwater/glowNight.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**; in the renderer, absolute clock hours come from the ambience start
      hour, day length and sim time; `stormHoursAgo` from the weather field's squall at the camera,
      sampled every 10 clock minutes over the last 6 clock hours and cached per simulated minute;
      the eased value feeds `vividGrade(...).glow`, `reefGlow(..., bloom)` and the stats.
- [ ] **Step 4: Run** `pnpm exec vitest run src/render`. Expected: PASS.
- [ ] **Step 5: Commit** "Schedule glow nights"; push; update the PR.

### Task 7: The bloom under water: starfield and nebula

**Files:**

- Modify: `src/render/underwater/uwParticles.ts`, `src/render/underwater/scenery.ts`,
  `src/render/underwater/UnderwaterPass.ts`, `src/render/underwater/reefLook.ts` (+ tests)

**Interfaces:**

- Consumes: Task 6's eased glow (0–1) as `bloom`.
- Produces: `bloomParticles(blue: boolean, bloom: number): number` (full tier pool in use);
  particle uniforms `uBloom`, `uCamSpeed`, `uFlarePts[4]`; pass uniform `uVGlow` drives the indigo far colour and the
  nebula veil.

- [ ] **Step 1: Write failing tests:** `bloomParticles(false, 0) === 600` and `(true, 0) === 1500`
      (the base); `(false, 1) === 1500` and `(true, 1) === 1500` (the pool's size, no new draw);
      `starfield palette` — `bloomHue(seed)` over 1000 seeds yields cyan, teal, violet and magenta,
      each 15–35%; `nebulaVeil(glow)` returns indigo (b > r > g at glow 1) and black at glow 0.
- [ ] **Step 2: Run** `pnpm exec vitest run src/render/underwater/reefLook.test.ts src/render/underwater/uwParticles.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** inside `UW_PARTICLE_DETAIL`: per-speck hue from `bloomHue`, brightness
      × `(1 + 3·uBloom·cloud)` where `cloud` is low-frequency 3-D noise (~25 m) so the specks gather
      in drifting nebulae, and a flare `1 + 2·uBloom·clamp(uCamSpeed/2)·exp(−dist/4)` near a moving
      camera, and the same flare around the centres of the four nearest fish schools (uniform
      `uFlarePts[4]`, from `marineLife`'s school plan); in the pass (`UW_VIVID`), the far veil mixes toward `nebulaVeil(uVGlow)` and gains a
      faint violet-teal cloud from two noise samples along the ray.
- [ ] **Step 4: Run** `pnpm exec vitest run src/render/underwater`. Expected: PASS (pins included).
- [ ] **Step 5: Commit** "Fill the water with a starfield on glow nights"; push; update the PR.

### Task 8: Stars and the Milky Way through Snell's window

**Files:**

- Modify: `src/render/ocean/shaders.ts`, `src/render/ocean/heroWater.test.ts` (or a new test)

**Interfaces:**

- Consumes: the sky's `milkyWay(...)` and star-frame uniforms (move them into a shared chunk used by
  `SKY_FRAG` and, under `#ifdef HERO_WATER`, `OCEAN_FRAG`'s `underwaterSurface`).

- [ ] **Step 1: Write failing test** `shows the night sky through Snell's window on High and Ultra`:
      `resolveIfdefs(OCEAN_FRAG, new Set(['HERO_WATER']), HERO)` contains a call to the star/Milky
      Way chunk inside `underwaterSurface`; the existing Low/Medium pin stays unchanged.
- [ ] **Step 2: Run** `pnpm exec vitest run src/render/ocean/heroWater.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**; the ocean material receives the same star uniforms as the sky dome;
      the sky dome's output is unchanged (assert its source hash after `resolveIfdefs`).
- [ ] **Step 4: Run** `pnpm exec vitest run src/render`. Expected: PASS.
- [ ] **Step 5: Commit** "Show the night sky through the surface from below"; push; update the PR.

### Task 9: The glowing sea from above (proposed, droppable)

**Files:**

- Modify: `src/render/ocean/shaders.ts`, `src/render/LabRenderer.ts`, `src/render/ocean/heroWater.test.ts`

- [ ] **Step 1: Write failing test:** with `HERO_WATER`, the ocean fragment adds `uBloomSea·…` to the
      surface emission from foam (wakes and breaking crests) and a faint body glow; without it the
      Low/Medium pin is unchanged; `uBloomSea` is 0 unless a glow night is on.
- [ ] **Step 2: Run**. Expected: FAIL.
- [ ] **Step 3: Implement**: emission = `uBloomSea·(0.02·cyan + 0.6·foam·cyan-white)`, cyan
      `(0.25, 0.9, 1.0)`; the renderer sets `uBloomSea` from the eased glow on High and Ultra.
- [ ] **Step 4: Run** `pnpm exec vitest run src/render`. Expected: PASS.
- [ ] **Step 5: Commit** "Light the wakes and crests on glow nights"; push; update the PR. If the
      owner drops the surface glow, revert this task's commit and say so in the PR.

### Task 10: Stats, browser test, docs, evidence

**Files:**

- Modify: `e2e/seaEvents.spec.ts` (or create `e2e/underwaterReef.spec.ts`), `docs/AMBIENCE.md`,
  `docs/ARCHITECTURE.md`

- [ ] **Step 1: Write the browser test** `e2e/underwaterReef.spec.ts`:
  - reef kinds drawn on High over the home reef (`stats().seabedLife` > base count), none on Medium;
  - a forced glow night (debug-free: a preset night chosen from `isGlowNight` for the default seed)
    shows `stats().events.glowNight > 0.5` at 23:30 under a clear sky and 0 at noon;
  - Ultra → Medium → Ultra underwater at night: draw calls on Medium equal the base's, geometries
    and programs return to their counts, `UNDERWATER_BUDGET` holds.
- [ ] **Step 2: Run** `pnpm exec playwright test e2e/underwaterReef.spec.ts --trace off`. Expected: PASS.
- [ ] **Step 3: Evidence:** after images matching Task 0's four, plus a glow night underwater and a
      blue-water glow night; frame-time table branch/base/base/branch at High and Ultra (day, night,
      glow night), limit +5%; `pnpm run check` and the full e2e output.
- [ ] **Step 4: Docs:** an AMBIENCE.md section on the reef and glow nights (when, how rare, what
      glows and why); ARCHITECTURE.md budget line unchanged at 7.
- [ ] **Step 5: Commit** "Test the reef and glow nights in the browser and document them"; push;
      update the PR; final whole-branch review; mark ready.
