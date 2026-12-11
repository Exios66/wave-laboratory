# Cinematic underwater: design

Date: 2026-12-03 · Branch: `claude/loving-planck-jf5rho` · Status: approved by the owner

## Intent

The owner wants the Underwater camera to look **reminiscent of a Blender or Unreal Engine render**.
It should feel like being under the sea, not like looking at a diagram of it. This is the first of
three projects in a close-up quality push. The other two, each designed separately later, are:

- the water surface and its shading
- close-up ship detail

Distant traffic ships are out of scope.

The earlier standing goal still holds: the lab must run comfortably on ordinary laptops and phones.
The owner chose to reconcile the two like this (their decision):

- **High and Ultra** get the cinematic effects, wherever the device's automatic cap allows those
  levels.
- **A new opt-in "Cinematic" setting above Ultra** is for screenshots and recordings. It may run at
  20–30 fps even on good GPUs, and nobody gets it by accident.
- **Low and Medium stay exactly as light as today.**

## What exists today (for the builder)

- **Renderer:** Three.js r186 on WebGL2, forward rendering, with a post chain:
  - `src/render/post/PostStack.ts`: bloom, grade, TAA (skipped underwater), lens drops.
  - `UnderwaterPass` (`src/render/underwater/UnderwaterPass.ts`):
    - per-channel absorption `T = exp(−K_d·d)` from the depth buffer
    - depth colour grade
    - volumetric god rays when `rays` is non-null, which `LabRenderer` sets for `high`/`ultra`
      (around `LabRenderer.ts:2583`)
- **Scenery** (`src/render/underwater/scenery.ts`):
  - Seabed, plants, coral/rock heads, wrecks and particles, with draw-call caps per tier in
    `UNDERWATER_BUDGET`.
  - Tier: `low → lite`, `medium → mid`, `high`/`ultra → full`.
  - Materials are vertex-coloured `MeshStandardMaterial`s (seabed, plants, hard) patched by
    `uwMaterials.ts` with world-space caustics and plant sway.
  - There are no textures, so the sand is flat colour.
  - Zero cost when surfaced; this is tested in `src/render/scenery/budget.test.ts`.
- **Marine life** (`marineLife.ts`): one `InstancedMesh` per species with `MeshLambertMaterial` and
  vertex wiggle.
- **Sun shadow map:** 2048 on High, 4096 on Ultra, none below (`BUDGET` in `LabRenderer.ts`).
  It is **switched off while submerged** (`updateShadows()`, `size = 0` when `this.underwater`),
  and it is aimed along the in-air sun direction, not the refracted one the god rays use.
- **Quality:**
  - `OceanQuality` (`low|medium|high|ultra`) is part of the saved **experiment schema**. It also
    drives the FFT resolution in the sim worker.
  - Device caps are in `src/ui/deviceProfile.ts`.
  - Display preferences are in localStorage `wave-lab:display` (`DisplaySettings`, sanitised for old
    saves).
- **Seen in a current screenshot:**
  - one-colour cyan sand
  - flat single-green kelp ribbons
  - fish as dark silhouettes
  - the hull from below as a dark, untextured mass
  - little sense of depth layering

## Goals

1. **Surfaces with real material detail:**
   - sand with ripples, grain and colour variation
   - rock and coral with surface detail
   - kelp and seagrass that vary blade to blade and glow when back-lit
   - a hull bottom that reads as painted steel with a light growth of slime near the waterline
2. **Light you can see:**
   - God rays that read as shafts.
   - The vessel's hull casts dark shafts through them, using the existing sun shadow map.
   - Suspended particles that sparkle where they cross a shaft.
   - Soft contact shadowing (ambient occlusion) where plants, rocks and wrecks meet the seabed.
3. **Depth and atmosphere:** clear layering, so near things are crisp and saturated while far things
   go blue and soft. Fish read as lit, countershaded animals: darker back, pale belly, with caustics
   on them.
4. **Cinematic setting:**
   - depth-of-field blur
   - denser plants and more fish
   - more god-ray samples
   - full-resolution rendering, with the dynamic-resolution governor allowed to stay at 1.0

## Non-goals

- the water surface seen from above
- ship close-up detail, apart from the hull bottom as seen from below
- distant traffic
- any physics change: scenery never touches the wave field or hydrostatics (`docs/AMBIENCE.md`
  rule 1)
- switching to the WebGPU renderer
- server-side or streamed rendering

## Anti-goals (a failure even if it works)

- Low or Medium gets slower, or changes in look.
- Any cost when the camera is above water. Underwater work must keep the existing zero-cost-when-
  surfaced guarantee.
- A noticeably bigger download for the procedural work: stay within the existing 520 kB entry
  budget, with no new texture files.
- Cinematic switching itself on, or persisting into a state where the app feels broken (for example
  sticking on a device that can't run Ultra).
- Effects that shimmer or crawl in motion, since TAA is off underwater. Anything noisy, such as AO
  or ray marching, must be stable frame to frame or blurred.

## Constraints

- **Testing hardware:** the dev container has only SwiftShader (software GL), so there are no real
  GPU frame rates.
  - Cost is judged by relative frame time against the current build under SwiftShader, and by draw
    counts.
  - The owner checks real frame rates on their own machine.
- **Visual checks:** each piece is verified with before/after screenshots at three fixed views.
  _(My call.)_
  - **Scene:** the app's default experiment (the feeder container ship over the home reef,
    `HOME_REEF` at the origin, 8–14 m crest), with ambience `startHour: 15`.
  - **Settings:** loaded with `?gfx=full` (SwiftShader otherwise caps to Low) and performance mode
    set explicitly to `high`, and separately to `ultra`.
  - **Views:** after selecting the Underwater camera:
    1. its default pose, looking along the seabed
    2. orbited to look up at the container ship's hull
    3. orbited and zoomed toward the nearest kelp patch

    The builder writes one Playwright script in the scratchpad that drives these with fixed mouse
    drags, and takes the **before** set from commit `6ab61ec` before any piece lands.
- **Commits:** each piece ships as its own commit on `claude/loving-planck-jf5rho`, with
  `pnpm run check` passing.
- **Repo rules:** no model identifiers in code or commits. No PR unless asked.

## Approaches considered

1. **Upgrade in place, layer by layer** (chosen by the owner): keep the current WebGL renderer and
   add shader detail, lighting and post effects piece by piece, each gated per tier. It costs nothing
   on Low and Medium and adds no download size.
2. **Move to Three.js's WebGPU renderer:** better built-in AO, SSR and DOF, but every shader
   (the ocean alone is about 1,450 lines of GLSL) would need rewriting, and browser support is
   uneven. Rejected: weeks of risk before any visible gain.
3. **Bake assets offline in Blender on cloud GPUs (Modal):** a hand-made look for sand, rocks,
   coral and kelp, but bigger downloads and a bake step for every new piece. **Kept in reserve**
   (owner's decision); see "Reserve: baked hero assets".

## The pieces (each ships alone, in this order)

Tier names: **H** = High, **U** = Ultra, **C** = Cinematic, a flag on top of Ultra. Unless a piece
says otherwise, H and U behave the same (both are the `full` scenery tier).

| #   | Piece                        | On      | What it adds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | ---------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Cinematic setting            | C       | A display preference, off by default. See "Cinematic setting".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2   | Seabed material              | H, U, C | In the seabed's shader, from world xz with no textures: (a) sand ripples, value-noise ridges running across the swell direction (the experiment's dominant wave direction), so their wavelength and look follow the sea state; (b) grain at a few cm and colour variation over metres; (c) darker, rougher patches near rocks and plants. Rock and coral get a detail normal from 3D noise.                                                                                                                                                                                                                                                                                |
| 3   | Plants                       | H, U, C | Per-blade hue and brightness variation; a darker midrib; back-lit translucency, a transmission term toward the refracted sun direction, so blades glow green-gold with the light behind them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 4   | Hull bottom from below       | H, U, C | On the vessel hull shader (`src/render/vessel/weathering.ts`), only below the waterline: a band of light green-brown slime up to about 1.5 m below the waterline, fine speckle, and caustics on the bottom paint. Visible from above too, faintly through the water; that's correct.                                                                                                                                                                                                                                                                                                                                                                                       |
| 5   | Hull-shadowed god rays       | H, U, C | While submerged, render a **hull-only** shadow depth map (vessel meshes only; 1024 on High, 2048 on Ultra and Cinematic) aimed along the **refracted** sun direction and centred on the camera. `UnderwaterPass` samples it at each ray-march step so the hull carves dark shafts. The same map masks the **caustics** on the seabed, plants and fish (caustics are the direct sun underwater), so the sand under the hull goes dark too. Steps per tier are the builder's call (rough guide: H 12, U 20, C 32). God rays already run on High; this piece adds the shadowing and tunes their look. _(My call, after the review found the existing map is off underwater.)_ |
| 6   | Lit particles                | H, U, C | Marine snow gets per-particle size and brightness, a sparkle where a particle sits inside a lit shaft (the same shaft term as piece 5), and soft round sprites.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 7   | Ambient occlusion underwater | U, C    | A half-resolution screen-space AO pass (SAO or GTAO style), only while submerged, blurred so it doesn't crawl without TAA.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 8   | Fish                         | H, U, C | Switch from Lambert to a lit material with countershading (dark back, pale belly by local normal), caustics from the shared patch, and slight specular. Keep one draw call per species.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 9   | Cinematic extras             | C       | Depth-of-field (bokeh) focused on what's at screen centre, ramping in over about 0.3 s; plant and fish counts doubled; more god-ray steps; render scale pinned at 1.0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Low and Medium get none of the above. Their shaders and draw counts must be unchanged, and the
budget tests should assert it.

## Cinematic setting (my call: the builder may refine the UI wording)

- **Where it lives:** a boolean `cinematic` in `DisplaySettings` (`wave-lab:display`), **not** a
  new `OceanQuality` value. `OceanQuality` is saved inside experiments and drives the sim worker's
  FFT size, so a fifth level would ripple into the schema, saved files and physics budgets.
  Cinematic is purely a viewing preference.
- **When it applies:** whenever the **resolved** quality (`effectiveQuality()`) is Ultra. That
  includes Ultra picked by hand on a device whose automatic cap is lower: that user has already
  chosen the cost. Otherwise the toggle shows as unavailable with the reason "Needs Ultra graphics",
  and a saved `true` is ignored (not cleared). _(My call.)_
- **Scope in this project:** Cinematic changes **only the submerged view**. Above water it does
  nothing, so the zero-cost-when-surfaced test must also pass with Cinematic on. The surface and
  ship projects will decide later what Cinematic adds above water. _(My call.)_
- **UI:** a toggle under the existing graphics setting in Settings. Suggested label "Cinematic
  (for screenshots: slow)", with help text saying it can drop to 20–30 fps.
- **Old saves:** settings without the field read as `false`, via `sanitizeDisplay`, with a test.
- **Pacing:** Cinematic does not change the frame cap logic. On battery with the cap on Auto it
  still caps at 30, which is fine.

## Success criteria

- **Looks:** at the three fixed views, the after-screenshot reads as a rendered underwater scene.
  The owner judges this from before/after images posted after each piece.
- **Low/Medium:** draw counts and shader programs are identical to before (budget tests), and
  frame time under SwiftShader stays within noise.
- **Surfaced:** zero added draws or passes above water (existing budget test, extended).
- **High/Ultra underwater:** a **total** frame-time budget across all pieces together, measured
  under SwiftShader at the fixed views against `6ab61ec`. **Limits (owner's decision): High at
  most 25% slower in total, Ultra at most 50%.** Cinematic has no limit.
  The builder tracks the running total after each piece. A piece that would push the total over
  its tier's limit gets fewer samples, or moves up to Ultra or Cinematic only.
- **Cinematic:** no frame-rate target beyond "usable for framing a shot". The owner checks it on
  their GPU.
- **Download:** the entry chunk stays under the 520 kB budget (`check-bundle`).

## Reserve: baked hero assets (approach 3)

**When:** only if, after pieces 2 and 3, the owner still sees the sand, rocks, coral or kelp as
procedural.

**What:**

1. Model a small hero set in Blender (a few coral heads, rocks, a kelp frond), rendered or baked
   headless on Modal GPUs using the owner's free credits.
2. Export as compressed GLB with baked normal and AO maps.
3. Load them through the existing model library (`src/render/scenery/models.ts`, checked by
   `check-models`).

**Needs:**

- the owner's Modal token, entered through the environment's secure credential form, never in chat
- network access to Modal's API host
- a decision on raising the 300 kB per-model limit for these assets

Not started without the owner's go-ahead.

## Left to the builder

- exact noise functions and constants
- ray-march step counts
- the AO technique
- DOF implementation details
- how per-tier switches are plumbed (uniforms versus shader defines; prefer defines where they keep
  Low/Medium programs byte-identical)
- test structure for pure helpers

Any piece whose look turns out wrong in the screenshots can be retuned or dropped before moving on.
