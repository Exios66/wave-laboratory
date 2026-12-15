# Ship Close-up Detail Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On High, Ultra and Cinematic, make ships read as modelled close up: rounded and worn edges, contact darkening, finer shadows near the camera on every ship, and a fully dressed cargo ship (accommodation, funnel, lifeboats, deck gear, anchors).

**Architecture:** One shader patch for box materials (`boxDetail.ts`) adds bevel, wear and foot darkening behind a `SHIP_DETAIL` define (plus `SHIP_CINEMATIC`), reading per-vertex box frames. Low and Medium compile no define, so their programs stay byte-identical. Pure tier decisions live in `shipDetail.ts`. A `ShipAoPass` reuses `UnderwaterAoPass` above water, masked to the ships by a vessel-only depth prepass. The cargo ship gets a second, dressed set of box meshes built by `cargoDress.ts`, shown on High and up in place of today's set.

**Tech Stack:** TypeScript, Three.js r186 (WebGL2, `onBeforeCompile` patches, `EffectComposer` passes), Vitest, Playwright with SwiftShader for views and benchmarks.

**Spec:** `docs/superpowers/specs/2026-12-15-ship-closeup-design.md` (read its "Corrections found while planning" too)

## Global Constraints

- Branch `claude/ship-closeup` (stacked on `claude/hero-water`); push each commit as it lands. Do not open a pull request without the owner's ask.
- Commit messages and pull request text carry no AI attribution (no Co-Authored-By or Claude-Session trailers, no "Generated with" footers), per the repo's CLAUDE.md. No model identifiers anywhere.
- Base for every comparison: `c71853f` (the head of `claude/hero-water`).
- Low and Medium: programs, draw calls and triangle counts identical to the base. Tests assert the programs; Task 0's recorded counts are compared in Task 9.
- Frame time, as a total for this project, under SwiftShader at the Bridge, Follow and accommodation views, measured hero, base, base, hero: **High at most +25%, Ultra at most +50%**. The eight-ship benchmark from PR 88 stays inside the same limits. Cinematic has no limit. A piece that breaks its limit gets cheaper, or moves up to Ultra or Cinematic only.
- Cargo dressing: at most **12 draw calls and 80,000 triangles**; other ship types add no draw calls.
- New generated textures under **4 MB** on the GPU. No new asset files. Entry chunk under 520 kB (`pnpm run check`).
- Render-only: nothing under `src/vessel/` or `src/schema/` changes.
- Nothing shimmers: every new edge or fitting detail fades as a pixel grows.
- After each piece: post before/after images and the running frame-time total to the owner, then commit, push and continue without waiting.
- Modal is not used.

## Review Focus

1. **Quality and Cinematic switching at runtime** (Medium → High → Low → Ultra → Cinematic on/off → Medium): defines, the AO mode, the shadow span and the dressed meshes follow each switch, and GPU counts return. Owned by Task 9 (`e2e/shipDetail.spec.ts`).
2. **A cargo ship added or removed while on High**, and one added while on Medium then switched to High: the dressed set builds lazily and is disposed with the vessel. Owned by Task 5 (unit test of `CargoDress.dispose`) and Task 9 (e2e: add and remove a cargo ship on High; the Medium → High switch builds the dressed set).
3. **Anchor let go and weighed again:** the starboard stowed anchor hides while the chain view shows an anchor on the bottom, and comes back when weighed. Owned by Task 7.
4. **Underwater camera and the Plane view:** no ship AO pass runs submerged (the underwater AO owns that) and nothing new breaks the Plane view's TAA rule. Owned by Task 3 (`PostStack` unit test: AO off while underwater).
5. **Damage tint and selection highlight** on a dressed cargo ship: the dressed materials are in `view.materials`, so the damage tint and highlight reach them. Owned by Task 5 Step 3, which pushes `dress.materials` into `view.materials` and its meshes into the pick tags; no browser test reaches the highlight, so the final review checks it by reading.

---

## File map

| File                                        | Change                                                                                              |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `src/render/vessel/shipDetail.ts` (new)     | `shipDetailOn`, `shipAoMode`, `shadowSpan`, `bevelRadius`: pure tier decisions                      |
| `src/render/vessel/boxDetail.ts` (new)      | `setBoxFrame` (vertex attributes), `applyBoxDetail` (shader patch), `setShipDetail` (defines)       |
| `src/render/vessel/cargoDress.ts` (new)     | `cargoRoles`, `CargoDress` and its pure geometry builders                                           |
| `src/render/post/ShipAoPass.ts` (new)       | Above-water AO for ships, masked by a vessel depth prepass                                          |
| `src/render/underwater/UnderwaterAoPass.ts` | constructor option `{ scale?: 0.5 \| 1 }`                                                           |
| `src/render/post/PostStack.ts`              | `setShipAo(mode)`, the pass in the chain, `active` includes it                                      |
| `src/render/vessel/weathering.ts`           | export `WEATHER_NOISE_GLSL` (the noise the hull already uses)                                       |
| `src/render/LabRenderer.ts`                 | box frames, patches and toggles; box batches factored out; dressed set; shadow span; AO mode; stats |
| `src/render/api.ts`                         | `RendererStats.ship: ShipStats`                                                                     |
| `e2e/shipDetail.spec.ts` (new)              | Quality switching, dressing and GPU counts                                                          |
| `docs/ARCHITECTURE.md`, `docs/AMBIENCE.md`  | one paragraph each in Task 9                                                                        |

Scratch only, not committed: `$P = /tmp/claude-0/-home-user-wave-laboratory/d8d92832-e63d-59c6-be03-7ce430f3b563/scratchpad/prof`.

---

### Task 0: Views and measurement (scratch, no commit)

**Files:** Create `$P/ship.cjs`, `$P/bench-ship.cjs`, `$P/ship-budget.txt`; `$P/shipbase/` (build), `$P/ship-before/`.

**Interfaces — Produces:**

- `node $P/ship.cjs <url> <prefix> <perf> [bow|follow|bridge|accom ...]` writes `<prefix>-<perf>-<view>.png`; `CINEMATIC=1` turns Cinematic on; exits non-zero on any console or page error. Copy `water.cjs`; `accom` is the Orbit camera with fixed drags that put the eye about 25 m off the port quarter, level with the bridge deck, looking at the accommodation block. Record the offsets in the script.
- `node $P/bench-ship.cjs <url> <perf>` prints `bridge <fps> follow <fps> accom <fps> draws <n> tris <n>` (median of 3 × 40 s windows; draws and triangles from `__waveLab.stats()` at the Bridge view, paused).

- [ ] **Step 1:** Build `c71853f` into `$P/shipbase` (`pnpm exec vite build --outDir $P/shipbase --emptyOutDir` in a worktree) and serve it on port 4187.
- [ ] **Step 2:** Write `ship.cjs` and capture the before set at High and Ultra, plus Ultra with `CINEMATIC=1`, into `$P/ship-before/`.
- [ ] **Step 3:** Write `bench-ship.cjs`. Record base fps at High and Ultra, and base draws and triangles at Low and Medium, in `$P/ship-budget.txt`.
      Expected: three images per tier, no console errors, and a budget file with base numbers.

---

### Task 1: Tier decisions, box frames and the bevel (piece 1)

**Files:** Create `src/render/vessel/shipDetail.ts`, `shipDetail.test.ts`, `src/render/vessel/boxDetail.ts`, `boxDetail.test.ts`. Modify `src/render/LabRenderer.ts`, `src/render/api.ts`.

**Interfaces — Produces:**

- `shipDetailOn(q: OceanQuality): boolean`: true on `high` and `ultra`.
- `bevelRadius(material: VisualMaterial, modelled: boolean, yawed: boolean): number`: 0.02 for `cargo`; 0.04 for `superstructure` and `accent` boxes without a modelled bevel; 0 otherwise (modelled, yawed or any other material).
- `setBoxFrame(geo: THREE.BufferGeometry, half: THREE.Vector3, bevel: number): void`. Call it before the geometry is rotated or translated. It sets `aBoxLocal` (vec3: the vertex position in the box's frame) and `aBoxHalf` (vec4: the half-size, and the bevel radius in w).
- `applyBoxDetail(mat: THREE.MeshStandardMaterial, opts: { grime: number; rust: number }): void`: chains onto any existing `onBeforeCompile` (as `applyHullWetting` does). Every addition sits inside `#ifdef SHIP_DETAIL`, so with no define the program resolves to the unpatched source. The cache key adds `-ship` and `-cine` per define.
- `setShipDetail(mat: THREE.Material, on: boolean, cinematic: boolean): void`: sets or clears `SHIP_DETAIL` and `SHIP_CINEMATIC` (the latter only with `on`), with `needsUpdate` only on a change. A no-op on unpatched materials (`userData.boxDetail !== true`).
- `RendererStats.ship: ShipStats` with `{ detail: boolean; ao: ShipAoMode; dressed: number; shadowSpan: number }`. `ShipAoMode` is exported from `shipDetail.ts` as `'off' | 'half' | 'full'`.

- [ ] **Step 1: Write the failing tests.**
  - `shipDetail.test.ts`: `shipDetailOn` is false for `low` and `medium` and true for `high` and `ultra`. `bevelRadius('cargo', false, false)` is `0.02`, `('superstructure', false, false)` is `0.04`, `('superstructure', true, false)` is `0`, `('cargo', false, true)` is `0`, and `('glass', false, false)` is `0`.
  - `boxDetail.test.ts`:
    - "sets a box frame on every vertex": after `setBoxFrame` on `new THREE.BoxGeometry(2,4,6)` with half `(1,2,3)` and bevel `0.02`, every `aBoxLocal` equals the position, and every `aBoxHalf` is `(1,2,3,0.02)`.
    - "leaves Low and Medium programs unchanged": run the patched `onBeforeCompile` on `{ vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader, uniforms: {} }`. `resolveIfdefs(src, new Set(), new Set(['SHIP_DETAIL','SHIP_CINEMATIC']))` must equal the unpatched source for both stages, with and without `applyWindows` chained first.
    - "switches the defines and recompiles only on change": `setShipDetail(mat, true, false)` sets `SHIP_DETAIL` and bumps `mat.version`; a second identical call leaves the version unchanged; `(false, true)` clears both.
- [ ] **Step 2:** Run `pnpm exec vitest run src/render/vessel/shipDetail.test.ts src/render/vessel/boxDetail.test.ts`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement both modules.** The bevel, in the fragment stage: take the distances to the box's faces, `d = aBoxHalf.xyz - abs(aBoxLocal)`. Where the two smallest are both under the radius, bend the normal toward the second face's outward normal, with weight `1 - smallest / radius`. The bend fades by `clamp(radius / (1.5 * fwidth(edgeDist)), 0.0, 1.0)`, so it disappears before it would shimmer. With `aBoxHalf.w == 0`, nothing bends.
- [ ] **Step 4: Wire it into `LabRenderer.buildVessel`.**
  - Call `setBoxFrame` on every box geometry and on every container geometry before they are moved, so that each merged batch has the same attributes.
  - Patch the `cargo`, `superstructure` and `accent` materials with `applyBoxDetail`, passing the type's `hullWeathering` grime and rust.
  - Call `setShipDetail` for every view material in `setQuality` and on Cinematic changes, and once at build.
  - Fill `stats.ship.detail`.
- [ ] **Step 5:** Run the two test files and `pnpm exec vitest run src/render`. Expected: PASS.
- [ ] **Step 6:** Capture `ship.cjs` at High and Ultra, post before/after to the owner, and bench High and Ultra. Commit "Round the edges of ship boxes on High and Ultra" and push.

---

### Task 2: Worn paint on deckhouses (piece 2)

**Files:** Modify `src/render/vessel/boxDetail.ts`, `boxDetail.test.ts`, `src/render/vessel/weathering.ts`.

**Interfaces:**

- Consumes `applyBoxDetail` opts `{ grime, rust }` from Task 1.
- Produces `export const WEATHER_NOISE_GLSL` in `weathering.ts`: the hull's existing `wNoise` function, moved verbatim. The hull's program stays byte-identical; test it.

- [ ] **Step 1: Write failing tests.**
  - "the hull weathering program is unchanged by the noise export": the sha256 of the patched hull fragment shader, taken before the move, is pinned in the test.
  - "puts no wear on clean types": `applyBoxDetail(mat, { grime: 0, rust: 0 })` with `SHIP_DETAIL` gives a shader whose wear uniform is `(0,0)`; checked through `mat.userData.boxDetailUniforms.uBoxWear.value`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement**, inside `#ifdef SHIP_DETAIL`:
  - Grime over the lowest 0.8 m of each box (`aBoxLocal.y + aBoxHalf.y`), scaled by `grime`.
  - Rust streaks weeping down up to 2 m from the top edge (`aBoxHalf.y - aBoxLocal.y`), broken up by `wNoise`, scaled by `rust`.
  - Edge wear within 6 cm of an edge (the same edge distance as Task 1, including modelled-bevel boxes): paint lighter on clean types and rust-tinted where `rust > 0`.
  - Roughness rises with grime and rust, as on the hull.
- [ ] **Step 4:** Run `pnpm exec vitest run src/render/vessel`. Expected: PASS.
- [ ] **Step 5:** Images and bench as in Task 1. Commit "Wear the paint on deckhouses" and push.

---

### Task 3: Contact darkening (piece 3)

**Files:** Create `src/render/post/ShipAoPass.ts`, `ShipAoPass.test.ts`. Modify `src/render/vessel/boxDetail.ts`, `src/render/vessel/shipDetail.ts` (+test), `src/render/underwater/UnderwaterAoPass.ts`, `src/render/post/PostStack.ts` (+`PostStack.test.ts`), `src/render/LabRenderer.ts`.

**Interfaces — Produces:**

- `shipAoMode(q: OceanQuality, cinematic: boolean): ShipAoMode`: `'half'` on Ultra, `'full'` on Ultra with Cinematic, `'off'` otherwise.
- `new UnderwaterAoPass(camera, { scale?: 0.5 | 1 })`. The default of 0.5 keeps today's behaviour.
- `class ShipAoPass extends Pass`:
  - constructor `(scene: THREE.Scene, camera: THREE.PerspectiveCamera)`; `mode: ShipAoMode`; `needsSwap = false`.
  - Each render:
    1. Draws the scene's `HULL_SHADOW_LAYER` alone, with `MeshDepthMaterial` as the override, into its own depth target at the AO scale.
    2. Runs an inner `UnderwaterAoPass` (radius 0.6, strength 0.5) on the scene depth.
    3. A mask pass writes `mix(1, ao, ship)` into that target, where `ship` is 1 where the scene depth matches the vessel depth (`abs(sceneZ - shipZ) < 0.01 * sceneZ + 0.05`).
    4. Multiplies the result into `readBuffer` with a full-screen quad, blending `ZeroFactor`/`SrcColorFactor`, with no depth test. It never samples a texture attached to the buffer it draws into.
- `PostStack.setShipAo(mode: ShipAoMode): void`. The pass sits right after `sceneDone`. `active` is true while `shipAoRunning` (supported, mode not `'off'`, not underwater).

- [ ] **Step 1: Write failing tests.**
  - `shipAoMode` gives `'off'` on low, medium and high (with and without Cinematic), `'half'` on ultra, and `'full'` on ultra with Cinematic.
  - `PostStack.test.ts`: `setShipAo('half')` makes `active` true with every user effect off; `setUnderwater(params)` turns the ship pass off while submerged; `setShipAo('off')` leaves `active` false.
  - `ShipAoPass.test.ts`: with mode `'full'`, `setSize(800,600)` sizes the inner and depth targets to 800×600, and with `'half'` to 400×300.
  - `boxDetail.test.ts`: "darkens the foot of deckhouse walls only with the define". The foot-darkening line appears only in the `SHIP_DETAIL` branch (`resolveIfdefs` with and without it).
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - High: in the box patch, darken up to 35% over the lowest 0.8 m of `superstructure` and `accent` boxes. Containers keep `paintBox`'s existing gradient.
  - Ultra: `ShipAoPass`. `LabRenderer` calls `post.setShipAo(this.vessels.size ? shipAoMode(q, cine) : 'off')` in `setQuality`, on Cinematic changes and when vessels are added or removed, and fills `stats.ship.ao`.
- [ ] **Step 4:** Run `pnpm exec vitest run src/render`. Expected: PASS.
- [ ] **Step 5:** Images (Ultra and Cinematic must show no darkening on open water; check a crop at the hull's waterline) and the bench. If Ultra breaks its limit, move the pass to Cinematic only and ledger it. Commit "Darken ship creases on High and Ultra" and push.

---

### Task 4: Sharper shadow up close (piece 4)

**Files:** Modify `src/render/vessel/shipDetail.ts` (+test), `src/render/LabRenderer.ts`.

**Interfaces — Produces:** `shadowSpan(camDistance: number, shipLength: number | null, cinematic: boolean): number`, which returns `min(260, max(shipLength + (cinematic ? 20 : 40), (cinematic ? 2.5 : 3) * camDistance))`, or 260 when `shipLength` is null.

- [ ] **Step 1: Write failing tests:**
  - `shadowSpan(400, 118, false)` is `260`;
  - `shadowSpan(30, 118, false)` is `158`;
  - `shadowSpan(30, 118, true)` is `138`;
  - `shadowSpan(5, 8, false)` is `48`;
  - `shadowSpan(30, null, false)` is `260`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement and use it in `updateShadows`.** It replaces `SHADOW_SPAN` on High and Ultra (Low and Medium have no shadow map).
  - `shipLength` is the length of the vessel nearest the orbit centre, if it is within 200 m.
  - The span snaps to 10 m steps, so the texel grid does not change every frame.
  - The texel snapping uses the current span.
  - Fill `stats.ship.shadowSpan`.
- [ ] **Step 4:** Run `pnpm exec vitest run src/render`. Expected: PASS.
- [ ] **Step 5:** Images (accom and bow), bench, and an eight-ship benchmark run (`bench-traffic.cjs`) at High. Commit "Fit the sun's shadow to the ship up close" and push.

---

### Task 5: Dressed cargo ship: accommodation and funnel (piece 5)

**Files:** Create `src/render/vessel/cargoDress.ts`, `cargoDress.test.ts`. Modify `src/render/LabRenderer.ts`.

**Interfaces — Produces:**

- `interface CargoRoles { accommodation: number; bridge: number; glass: number[]; funnel: number; lifeboats: number[] }`, holding indices into `def.superstructure`.
- `cargoRoles(def: VesselDefinition): CargoRoles | null`; null unless `def.type === 'cargo-ship'`.
  - **accommodation:** the largest-volume `superstructure` box.
  - **bridge:** the `superstructure` box wider (y) than the accommodation, with its top highest.
  - **glass:** every `glass` box.
  - **funnel:** the largest `accent` box with x and y at least 2 m.
  - **lifeboats:** `superstructure` boxes no more than 1.5 m wide (y) and at least 4 m long (x).
- `class CargoDress`:
  - constructor `(def: VesselDefinition, id: string, roles: CargoRoles, shared: { superstructure: THREE.MeshStandardMaterial; accent: THREE.MeshStandardMaterial; glass: THREE.MeshStandardMaterial })`;
  - members: `group: THREE.Group`, `materials: THREE.MeshStandardMaterial[]` (its own, not the shared ones), `replaced: ReadonlySet<number>`, `draws: number`, `triangles: number`, `setAnchorDown(down: boolean): void`, `dispose(): void`.
- `LabRenderer` refactor: the box loop becomes `private boxMeshes(def, id, palette, skip: ReadonlySet<number>, shared: Map<string, THREE.MeshStandardMaterial>, materials, textures): THREE.Mesh[]`, with unchanged output for an empty `skip`.
- `VesselView` gains:
  - `plain: THREE.Group`: today's box meshes;
  - `dressed: { group: THREE.Group; dress: CargoDress } | null`: the box meshes without the replaced ones, plus `dress.group`; built on the first `applyShipDetail(view)` with `shipDetailOn`;
  - `applyShipDetail` sets `plain.visible` and `dressed.group.visible` from the quality. `stats.ship.dressed` counts the dressed views shown.

- [ ] **Step 1: Write failing tests** in `cargoDress.test.ts`:
  - "finds the cargo ship's roles": on `createVesselDefinition('cargo-ship')`, the accommodation box is 10×16×15.5, the bridge is 5×20×1.8, the funnel is 3.5×3.5×5, there are two lifeboats at y = ±7.2, and there is one glass box. `cargoRoles(createVesselDefinition('trawler'))` is null.
  - "keeps each replacement inside its box": every replaced role's dressing piece has a bounding box inside that role's box grown by 0.5 m. Each builder tags its meshes with `userData.role` and the box index.
  - "stays within the draw and triangle budget": `dress.draws <= 12` and `dress.triangles <= 80000` (counted from the index counts of its meshes).
  - "owns and frees its materials": `dress.materials` are not the shared ones, and after `dispose()` every geometry and material it made reports disposed (count the `dispose` events).
  - In `mergeBoxes.test.ts` or a new `LabRenderer` pure test, "factored box meshes are unchanged": for every vessel type, `boxMeshes` with an empty skip gives the same vertex count per material as before the refactor (pin the counts in the test first, from the current code).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement the accommodation and the funnel.**
  - **Accommodation:** decks of 2.8 m, each stepping in 0.8 m at the front from the second deck up, with an open walkway and a railing (`railGeometry`) along each step. Window bands use the existing window texture and `WALL_UV` mapping and wrap round the front.
  - **Bridge:** the bridge deck with bridge wings out to the full 20 m and wing bulwarks. The glass becomes a window band wrapping the bridge front and sides.
  - **Funnel:** tapered (top 85% of the base), with rounded corners, a coloured band in the palette's `accent` colour, two exhaust pipes and soot darkening over the top 15% (vertex colour).
  - Share the patched materials: `superstructure` and `accent` are the vessel's own shared ones, so Tasks 1–3 apply to them.
  - Push `dress.materials` into `view.materials` (damage tint, highlight, disposal) and tag every dressed mesh with `pickKind`/`pickId` and `HULL_SHADOW_LAYER`, like the other vessel meshes.
- [ ] **Step 4:** Run `pnpm exec vitest run src/render`. Expected: PASS.
- [ ] **Step 5:** Images (accom, bow, follow) at High and Ultra, and the bench. Commit "Dress the cargo ship's accommodation and funnel" and push.

---

### Task 6: Lifeboats and deck gear (piece 6)

**Files:** Modify `src/render/vessel/cargoDress.ts`, `cargoDress.test.ts`.

**Interfaces:** Consumes `CargoRoles.lifeboats` and `deckRing(def, inset)` from `detail.ts`. Produces nothing new outside the module.

- [ ] **Step 1: Write failing tests:**
  - "seats deck gear on the deck": every bollard, fairlead and winch has its lowest point within 5 cm of the deck height at its x (from `deckRing(def, 1)`). None sits within 0.3 m of a container box or the accommodation.
  - "puts lifeboats in their boxes": each lifeboat and its davits lie inside its box grown by 0.5 m.
  - "lashing walkways stand between the bays": one walkway per gap between adjacent first-tier cargo bays, at the first tier's top height, within the gap.
  - The budget test from Task 5 still passes.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Lifeboats: enclosed, orange (`0xf26a1b`), round-ended hull and canopy, on two davit arms each.
  - Bollard pairs: at four places on the forecastle and four on the poop deck, along the deck edge 1.2 m inboard.
  - Fairleads at the bow and stern, and a mooring winch on each end deck.
  - Lashing walkways with railings, in steel.
  - Bollards and winches are instanced or merged, so the whole piece adds at most 3 draws.
- [ ] **Step 4:** Run `pnpm exec vitest run src/render/vessel`. Expected: PASS.
- [ ] **Step 5:** Images and bench. Commit "Add lifeboats and deck gear to the cargo ship" and push.

---

### Task 7: Anchors (piece 7)

**Files:** Modify `src/render/vessel/cargoDress.ts`, `cargoDress.test.ts`, `src/render/LabRenderer.ts`.

**Interfaces:** `CargoDress.setAnchorDown(down)` hides the starboard stowed anchor. `LabRenderer.updateVessel` calls it with `state.mooring.deployed && state.mooring.kind === 'anchor'`.

- [ ] **Step 1: Write failing tests:**
  - "stows an anchor in a pocket on each bow": two anchor meshes at y = ±(the half-breadth at their x, within 0.3 m), below the deck edge, forward of 85% of the length.
  - "hides the starboard anchor while it is down": after `setAnchorDown(true)`, the starboard one is invisible and the port one visible; after `setAnchorDown(false)`, both are visible.
  - "runs the chain from the windlass to the hawse pipe": a chain mesh whose ends lie within 0.2 m of the windlass and of the starboard hawse pipe.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement** the pocket (a dark recess plate), the stockless anchor shape, the windlass, and the chain on deck as a row of merged links. It adds at most 2 draws.
- [ ] **Step 4:** Run `pnpm exec vitest run src/render`. Expected: PASS.
- [ ] **Step 5:** Images (bow, with the anchor up, and with it let go through the inspector) and the bench. Commit "Stow anchors on the cargo ship's bow" and push.

---

### Task 8: Cinematic (piece 8)

**Files:** Modify `src/render/vessel/boxDetail.ts` (+test). `shipAoMode` and `shadowSpan` already handle Cinematic.

- [ ] **Step 1: Write a failing test:** "adds finer detail only with the Cinematic define". Under `SHIP_CINEMATIC` the bevel fade uses `1.0 * fwidth` in place of `1.5 * fwidth`, and wear adds a second, finer noise octave. Checked by `resolveIfdefs` with both defines against `SHIP_DETAIL` alone (they must differ). With neither, the source is unchanged.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `pnpm exec vitest run src/render/vessel`. Expected: PASS.
- [ ] **Step 5:** Images with `CINEMATIC=1`. Commit "Finer ship detail with Cinematic" and push.

---

### Task 9: Browser test, docs and final measurements

**Files:** Create `e2e/shipDetail.spec.ts`. Modify `docs/ARCHITECTURE.md`, `docs/AMBIENCE.md`. Add `docs/screenshots/ship-closeup/`.

- [ ] **Step 1: Write `e2e/shipDetail.spec.ts`** on the pattern of `e2e/heroWater.spec.ts`: paused, day–night frozen, Settings dialog.
  - One round: Medium → High → Low → Ultra → Cinematic on → Cinematic off → High → Medium. After each switch, check `stats().ship`:

    | Step              | detail | ao     | dressed |
    | ----------------- | ------ | ------ | ------- |
    | Medium or Low     | false  | 'off'  | 0       |
    | High              | true   | 'off'  | 1       |
    | Ultra             | true   | 'half' | 1       |
    | Ultra + Cinematic | true   | 'full' | 1       |

  - Medium's `drawCalls` and `triangles` after the round equal Medium's before it.
  - Three rounds; the GPU counts of round 3 equal those of round 2.
  - Then, on High, add a second cargo ship and remove it: the counts return. There are no console errors.
- [ ] **Step 2:** Run it against the base build first (by temporarily pointing the config's server at `$P/shipbase`) and watch it fail on the missing `ship` stats. Then run it on this branch. Expected: PASS.
- [ ] **Step 3:** Final measurements:
  - High and Ultra frame time at the three views, hero, base, base, hero;
  - the eight-ship benchmark;
  - Low and Medium draws and triangles against `$P/ship-budget.txt` (must be equal);
  - the GPU texture count at Ultra against the base (no new textures are planned; any new one is sized and kept under 4 MB in all);
  - `pnpm run check` (the entry chunk under 520 kB);
  - the full `pnpm run test:e2e` with the local Chromium config.
- [ ] **Step 4:** Docs: one paragraph each in `ARCHITECTURE.md` (box detail patch, ship AO pass, dressed set) and `AMBIENCE.md` (what changes on High, Ultra and Cinematic).
- [ ] **Step 5:** Commit the evidence images (before/after sheets, frame-time table, test output) under `docs/screenshots/ship-closeup/`, with the docs. Commit "Test ship detail across quality switches and document it" and push. Report to the owner and ask whether to open the pull request.
