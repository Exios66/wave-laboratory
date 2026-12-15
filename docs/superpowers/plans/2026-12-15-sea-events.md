# Sky and Sea Events, and Seabed Life — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add rainbows on rain curtains, shooting stars, waterspouts under squalls and animated seabed life, all render-only and within budget.

**Architecture:** Each event is a pure, unit-tested schedule or shape function plus one small render object. The sky events (`src/render/sky/`) are owned by `LabRenderer` and updated in `updateWeather` next to the rain curtains, because they need the weather field and sun that `SceneryFrame` does not carry. Seabed life is a single merged, vertex-animated mesh owned by `UnderwaterSceneryLayer`, so the underwater budget counts it.

**Tech Stack:** Three.js r186 (WebGL2, ShaderMaterial), TypeScript, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-15-sea-events-design.md`

## Checkpointing

The owner reviews this work incrementally. The spec and plan are the branch's first commit, and a draft pull request opens straight after it (stacked on `claude/ship-closeup`, filled in from the template). Every task ends with a push, and the pull request's step table and Evidence are updated with that task's commit, test output and images before the next task starts.

## Global Constraints

- Low and Medium programs and draw calls unchanged, except the meteor's one draw at night on Medium.
- Seabed life draws nothing in blue water or above the surface; meteors draw nothing by day.
- Frame time on High and Ultra at Bridge, Follow and an orbit view within +5% of the base (head of `claude/ship-closeup`), measured hero, base, base, hero under SwiftShader.
- No new textures or asset files. Nothing under `src/vessel`, `src/schema` or `src/sim` changes.
- Thin features fade as they shrink below a pixel.
- Every schedule and placement is a pure, unit-tested function.

## Review Focus

1. Time of day scrubbed across dusk while a meteor or rainbow is showing: it fades rather than pops, and nothing stays lit by day.
2. Weather switched from "Squall line" to "Calm" while a waterspout stands: it dissolves within seconds and the layer stops drawing.
3. Camera dives and surfaces repeatedly over the home reef: seabed life appears only under water, rebuilds without leaking geometry, and the underwater draw count never exceeds `UNDERWATER_BUDGET`.
4. Quality switched Low ↔ Ultra at night in rain: the curtain program, meteor and spout layers follow the tier with no leaked programs or geometries.
5. Paused simulation: meteors (wall clock) keep streaking; waterspouts (sim time) freeze in place rather than jump when unpaused.

---

### Task 1: Rainbows on rain curtains

**Files:** Create `src/render/sky/rainbow.ts`, `src/render/sky/rainbow.test.ts`. Modify `src/render/sky/rainCurtainLayer.ts`, its test, `src/render/LabRenderer.ts` (curtain update call).

**Interfaces:**

- Produces: `RAINBOW = { primary: [40.6, 42.4], secondary: [50.2, 53.6] }` (degrees from the antisolar point); `rainbowColor(angleDeg: number, out?: [number, number, number]): [number, number, number]`; `rainbowStrength(sunElevationDeg: number, cloud: number): number` (0..1); `RainCurtainInput` gains `sunDir: THREE.Vector3` and `cloud: number`; `RainCurtainLayer.bowStrength` (last strength, for stats).

- [ ] **Step 1: Failing tests** in `rainbow.test.ts`: `rainbowColor(42.2)` is redder than `rainbowColor(40.8)` (r − b larger); on the secondary `rainbowColor(53.4)` is bluer than `rainbowColor(50.4)`; `rainbowColor(46)` (Alexander's band), `(38)` and `(55)` are all `[0,0,0]`; secondary peak < 0.5 × primary peak. `rainbowStrength(-2, 0) === 0`, `rainbowStrength(45, 0) === 0`, `rainbowStrength(20, 0.9) === 0`, `rainbowStrength(20, 0.2) > 0.5`, and it is continuous (no step over 0.1 for 0.5° steps across 0°, 42°).
- [ ] **Step 2: Run** `pnpm exec vitest run src/render/sky/rainbow.test.ts` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `rainbow.ts`: hue across each band by smoothstep edges; strength = smoothstep(0, 4, elev) × (1 − smoothstep(38, 42, elev)) × (1 − smoothstep(0.7, 0.85, cloud)). Export `RAINBOW_GLSL`, a GLSL string with `vec3 rainbowColor(float angleDeg)` built from the same constants (template string), so shader and TS cannot drift.
- [ ] **Step 4: Run** the test — Expected: PASS.
- [ ] **Step 5: Failing layer test** in `rainCurtainLayer.test.ts`: after `update({..., sunDir: (0, sin 20°, cos 20°), cloud: 0.2})` the material's `uAntiSun` equals −sunDir and `uBow` > 0 with rain 30; with the sun at −5° `uBow` is 0; fragment shader contains `rainbowColor(`.
- [ ] **Step 6: Implement**: add `vWorld` varying (`modelMatrix * instanceMatrix * vec4(position,1)`), uniforms `uAntiSun`, `uBow`; in the fragment, `angle = degrees(acos(dot(normalize(vWorld - cameraPosition), uAntiSun)))`, add `rainbowColor(angle) * uBow * a` before tonemapping (curtain alpha `a` so the bow is only as strong as the rain). In `LabRenderer.updateWeather`, pass `sunDir: this.lightState.sunDir` and `cloud`.
- [ ] **Step 7: Run** `pnpm exec vitest run src/render/sky` — Expected: PASS.
- [ ] **Step 8: Commit** "Rainbows on passing showers".

### Task 2: Shooting stars

**Files:** Create `src/render/sky/meteors.ts`, `meteors.test.ts`, `meteorLayer.ts`, `meteorLayer.test.ts`. Modify `LabRenderer.ts`.

**Interfaces:**

- Produces: `interface Meteor { start: number; duration: number; from: [number,number,number]; to: [number,number,number]; brightness: number; fireball: boolean }` (unit sky directions, Three axes, y up); `METEOR_SLOT_S = 10`; `meteorAt(seed: number, wallT: number, hours: number): Meteor | null`; `meteorsAllowed(sunElevationDeg: number, cloud: number, visibilityKm: number): number` (0..1 fade); `class MeteorLayer { object: THREE.Mesh; update(input: { wallT; hours; sunElevationDeg; cloud; visibilityKm; tier: SceneryTier; camera: THREE.Camera }): void; get active(): boolean; dispose(): void }`.

- [ ] **Step 1: Failing tests** (`meteors.test.ts`): over 6 h of wall time at 22:00 the mean gap between meteors is 20–60 s, and the 03:00–05:00 rate is at least 1.3× the 21:00 rate; about 1 in 12 are fireballs (between 1/20 and 1/7 over 5000 meteors); same seed and time give the same meteor, different seeds differ; every path starts above 20° elevation, ends above 5°, and spans 8°–40°; `meteorsAllowed(-3, 0, 20) === 0`, `(-12, 0.6, 20) === 0`, `(-12, 0.2, 5) === 0`, `(-12, 0.2, 20) === 1`.
- [ ] **Step 2: Run** — Expected: FAIL, module not found.
- [ ] **Step 3: Implement** with slot hashing like `WeatherField.lightning`: slot `k = floor(wallT / METEOR_SLOT_S)`, `deriveSeed(seed, k)` decides presence (probability scaled by an hour weight peaking at 04:00), start offset, path and fireball (duration 0.4–1.2 s; fireball 2–3 s plus a 4 s train).
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Failing layer tests** (`meteorLayer.test.ts`): invisible by day, on `lite`, and between meteors; visible during a meteor at night on `mid` and `full`; exactly one mesh; geometry and material are the same objects across updates (no per-frame allocation).
- [ ] **Step 6: Implement** `MeteorLayer`: one camera-facing ribbon (`PlaneGeometry(1, 1, 16, 1)`), additive `ShaderMaterial` (`depthWrite:false`, `fog:false`), placed in the vertex shader from uniforms `uFrom`, `uTo`, `uHead` (0..1), `uTrain`, at radius 0.9 × camera far; width in pixels with alpha scaled by `min(1, widthPx)` so it fades rather than shimmers. Wire in `LabRenderer`: construct, add to scene, update in `updateWeather` with `this.wallT`, `this.timeOfDay`, sun elevation from `lightState.sunDir`, `cloud`, `rainVisibilityKm`, `this.sceneryTier`; dispose.
- [ ] **Step 7: Run** `pnpm exec vitest run src/render/sky` — Expected: PASS.
- [ ] **Step 8: Commit** "Shooting stars on clear nights".

### Task 3: Waterspouts

**Files:** Create `src/render/sky/waterspout.ts`, `waterspout.test.ts`, `waterspoutLayer.ts`, `waterspoutLayer.test.ts`. Modify `LabRenderer.ts`.

**Interfaces:**

- Produces: `SPOUT_SLOT_S = 600`; `spoutGate(squall: number, rainMmH: number, cloud: number): number` (0..1); `interface Spout { start: number; life: number; bearingRad: number; distanceM: number; twist: number }`; `spoutAt(seed: number, t: number): Spout | null` (sim time); `spoutPhase(s: Spout, t: number): number` (0 forming → 1 → 0 dissolving); `class WaterspoutLayer { object: THREE.Mesh; update(input: { t; gate: number; windFromRad; windSpeed; camera; tier: SceneryTier; light: number }): void; get active(): boolean; dispose(): void }`.

- [ ] **Step 1: Failing tests**: `spoutGate` is 0 without a squall (squall < 0.3), with rain ≤ 4 mm/h, or cloud ≤ 0.6, and 1 at (0.8, 10, 0.8); over 100 h at most one spout at a time and lives are 120–300 s; at most one start per slot (mean ≤ one per 10 min); distances 1.5–4 km; `spoutPhase` is 0 at start and end and 1 mid-life; deterministic per seed.
- [ ] **Step 2: Run** — Expected: FAIL, module not found.
- [ ] **Step 3: Implement** with slot hashing on sim time (probability 0.5 per slot).
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Failing layer tests**: hidden on `mid` and `lite`, hidden with gate 0, visible with a spout and gate 1 on `full`; one mesh; the base sits at y = 0 and the top at the cloud base (600 m) ± 10%; position drifts downwind between t and t + 60 s.
- [ ] **Step 6: Implement**: `CylinderGeometry` (open, 20 × 40 segments) shaped in the vertex shader: radius profile thin funnel (8 m) flaring to a spray sheath (60 m) in the bottom 8%, twist by height and time; translucent grey-white fragment with edge fade (view-angle) and alpha × phase × gate; drift with the wind from the start position. Wire in `LabRenderer.updateWeather` with `gate = spoutGate(this.windSample.squall, rain, cloud)`, eased over 5 s.
- [ ] **Step 7: Run** `pnpm exec vitest run src/render/sky` — Expected: PASS.
- [ ] **Step 8: Commit** "Waterspouts under squalls".

### Task 4: Seabed life

**Files:** Create `src/render/underwater/seabedLife.ts`, `seabedLife.test.ts`. Modify `src/render/underwater/seafloor.ts` (budget, `underwaterDraws`), `src/render/underwater/scenery.ts` (layer), `src/render/scenery/budget.test.ts`.

**Interfaces:**

- Produces: `type LifeKind = 'starfish' | 'urchin' | 'cucumber' | 'anemone' | 'crab'`; `interface LifeSpec { kind: LifeKind; x: number; y: number; yaw: number; scale: number; phase: number }`; `LIFE_CAP = 900`; `seabedLifeInCell(ix: number, iy: number, envDepth: number, reefs: Reef[]): LifeSpec[]`; `seabedLifeNear(x, y, radius, envDepth, reefs): LifeSpec[]`; `buildLifeGeometry(specs: LifeSpec[], depthAt: (x, y) => number): THREE.BufferGeometry` (attributes position, normal, color, `aAnim` vec4 = (kind code, phase, anchor x, anchor z)); `crabOffset(phase: number, t: number): [number, number]`; `UNDERWATER_BUDGET.full` 7 and `underwaterDraws(...).life`.

- [ ] **Step 1: Failing tests**: deterministic per cell; none where `floorDepthAt` is null (blue water) or deeper than 60 m; every kind appears around the home reef; `seabedLifeNear` around the home reef within `LIFE_CAP`; anemones and urchins favour reef cells (more per cell than plain sand); `crabOffset` stays within 3 m and is still (zero speed) at least half the time.
- [ ] **Step 2: Run** — Expected: FAIL, module not found.
- [ ] **Step 3: Implement** placement with `hash2`-style cells (`UW_CELL`), `mulberry32`, and low-poly vertex-coloured shapes per kind (starfish 5 arms, urchin spiked icosahedron, cucumber capsule, anemone column with tentacle ring, crab body with legs), each placed on the floor with `seabedDepthAt`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Failing budget test** edits in `budget.test.ts`: table equals `{ full: 7, mid: 3, lite: 1 }`; on full at the Avenger site `calls === budget − 1` still holds; the life mesh is drawn only on full, not in blue water, not when surfaced; `plantCount` unchanged.
- [ ] **Step 6: Implement**: `underwaterDraws` gains `life` (full, shelf only); `UnderwaterSceneryLayer` owns one `THREE.Mesh` with a `MeshStandardMaterial` patched by `onBeforeCompile` (`SEABED_LIFE` define) that sways anemone tentacles and moves crabs by `aAnim` and a `uTime` uniform (wall time), rebuilt in `rebuildInstances` (dispose the old geometry); `activeDrawCalls` counts it; `lifeCount` getter.
- [ ] **Step 7: Run** `pnpm exec vitest run src/render` — Expected: PASS.
- [ ] **Step 8: Commit** "Life on the seabed".

### Task 5: Stats, browser test, evidence

**Files:** Modify `src/render/api.ts`, `src/render/LabRenderer.ts`, `docs/ARCHITECTURE.md`, `docs/AMBIENCE.md`. Create `e2e/seaEvents.spec.ts`, `docs/screenshots/sea-events/`.

**Interfaces:**

- Produces: `RendererStats.events: { rainbow: number; meteor: boolean; spout: boolean }`, `RendererStats.seabedLife: number`.

- [ ] **Step 1: Failing e2e** `e2e/seaEvents.spec.ts` (pattern of `heroWater.spec.ts`, Ultra): Squall line preset at 16:00 with the sun behind the camera → `events.rainbow > 0` within 60 s; the Calm preset → `events.spout` false within 30 s; at 23:00 clear → `events.meteor` true at some point within 120 s; Underwater camera → `seabedLife > 0` and underwater draw calls ≤ 7; back above → `seabedLife` counted 0 drawn; geometries return to their count after each.
- [ ] **Step 2: Run** against the build — Expected: FAIL (`events` undefined).
- [ ] **Step 3: Implement** the stats fields and fill them in `render()`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Evidence**: before/after images of each event; frame-time table hero/base/base/hero at High and Ultra (Bridge, Follow, orbit), limit +5%; docs bullets. Commit "Test sea events in the browser and document them" and push.
