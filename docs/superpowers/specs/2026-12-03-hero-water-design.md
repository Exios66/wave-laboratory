# Hero water: design

Date: 2026-12-03 · Branch: `claude/loving-planck-jf5rho` · Status: draft for the owner (builder check folded in)

## Intent

The owner wants the water to look **reminiscent of a Blender or Unreal Engine render**, with "a
critical emphasis on water quality and shader quality". This is the second of three projects in a
close-up quality push:

1. underwater (done)
2. the water surface (this document)
3. close-up ship detail (later)

Of the surface, the owner chose to focus on **the hero water around the ship**, seen from the
Bridge and Follow cameras and close orbits. It is the biggest step toward the look they want, and it
sets up the ship close-up project. Added to that is a check of whitecap coverage, which shows from
every camera. Wide-shot sea state and storm drama are not the focus. _(The owner said "go with your
pick" to: A, hero water, plus the whitecap check.)_

The standing rules from the underwater project still hold (owner's decisions):

- **High and Ultra** get the new effects.
- **Cinematic** (an opt-in display setting that applies only at Ultra) may add more for
  screenshots.
- **Low and Medium stay exactly as light as today.**
- **Frame-time limits:** High at most +25% in total, Ultra at most +50%. Cinematic has no limit.
- **Cloud baking (Modal)** stays in reserve and only starts with the owner's go-ahead.

## What exists today (for the builder)

- **The sea:**
  - Up to four FFT cascades, with the grid at 64/128/256/512 by quality (`visualGridSize`), drawn
    on a radial mesh (`OCEAN_SLICES`).
  - Shaded in one large fragment shader: `OCEAN_FRAG` in `src/render/ocean/shaders.ts`, about
    1,450 lines in the file.
- **Already in that shader:**
  - GGX sun and moon glitter, with roughness from the slope variance the pixel cannot resolve.
  - Lagarde-roughened Fresnel.
  - Subsurface light through thin crests.
  - Two ripple octaves from a tileable slope texture, with tiles of 5.3 m and 1.37 m.
  - Refraction of hulls, shores and the seabed via a scene prepass (`ScenePrepass.ts`),
    absorbed along the real path.
  - Planar reflections of ships.
  - A **contact foam line** where the sea meets geometry (`contact` term).
  - Kelvin and turbulent **ship wakes** from recorded tracks (`wakes.ts`, `WAKE_GLSL`).
  - Wind streaks above 16 m/s, gust patches, squall lines and rain.
- **Whitecaps:**
  - Persistent foam maps per cascade (`foamSim.ts`), injected where the Jacobian falls below a
    gate derived from the **Monahan whitecap fraction**, `W = 3.84e-6 · U10^3.41`
    (`whitecapFraction`, about 1.4% at 11 m/s). The maps decay with τ = 5/3.5/2 s, plus a "fresh"
    channel.
  - The foam is shown as a **flat Lambert-lit colour** mixed over the water at 0.95, eroded by a
    procedural lace texture (`surfaceDetailData`, 256², generated in the browser).
- **Spray:**
  - A GPU particle pool (`gpuSpray.ts`, with `GPU_SPRAY_FRAG` already motion-stretched and soft
    against the scene depth).
  - Fed by bow spray, slams, green water and gale spindrift (`emitSpray` in `LabRenderer.ts`).
  - Budget: 2,600 particles on High and 4,000 on Ultra (`BUDGET`).
- **Quality plumbing:** `BUDGET[quality]` in `LabRenderer.ts` (octaves, detail cascades, foam
  cascades, scene prepass, IBL, shadow size). `setQuality` rebuilds the mesh and the particle
  pools.
- **Cinematic:** a resolved display flag (`PostSettings.cinematic`, true only at Ultra). Today it
  changes only the submerged view.
- **Default experiment:** "Moderate sea · container ship". MV Meridian (120 m) heads into a JONSWAP
  wind sea (Hs 2.5 m, about Bf 6) at **12 knots**, so the bow wave, hull collar and wake all
  appear by default.
- **Seen in a current screenshot** (Bridge, High, 16:30):
  - The water is convincing in colour, but foam reads as flat white paint.
  - There is little crisp detail within the first 20 m.
  - The middle distance is soft. That is largely the SwiftShader render scale and is not a design
    target.

## Goals

1. **Foam that looks like foam:**
   - bubbly relief that catches the sun
   - wet sparkle on fresh foam
   - darker hollows between bubbles
   - thin edges that let the water's blue-green show through
2. **Crisp near water:** fine ripples within about 15 m of the camera, so the surface stays sharp
   under the bow and alongside the hull.
3. **The ship sits in the water:**
   - a churning foam collar along the waterline that streams aft with the ship's speed
   - a curling bow wave whose foam crest grows with speed
4. **Air over the water:** mist that hangs after a bow burst or slam and glows when it is
   backlit by the sun.
5. **Right amount of white:** whitecap coverage that matches the Monahan fraction at the wind
   speed, checked by measurement rather than by eye.
6. **Cinematic above water:**
   - the finest ripple octave
   - twice the spray and mist
   - render scale pinned at 1.0 above water too

## Non-goals

- Geometric bow waves or a separate high-detail mesh around the ship (approach 2): the bow wave
  and collar are shaded, not displaced.
- Wide-shot sea state: the horizon glitter path, distant wave definition and haze tuning.
- Storm-specific drama beyond what the pieces give for free.
- Depth of field above water (left to the ship close-up project).
- Any physics change: rendering never touches the wave field or hydrostatics.
- The underwater view: it must look the same, apart from foam seen from below, which may pick up
  the new foam density.
- WebGPU, or server-side rendering.

## Anti-goals (a failure even if it works)

- Low or Medium gets slower or changes in look. That includes piece 1: a whitecap retune applies to
  High and Ultra only, through their own per-tier values, and Low and Medium keep today's
  constants. Low has no foam maps at all, and Medium has one cascade, so one set of constants could
  not fit every tier anyway. _(My call, after the builder check.)_
- Foam everywhere. White water beyond what the wind justifies reads as cartoonish.
- Glints, ripples or foam detail that shimmer or crawl in motion. Fine detail must fade out as a
  pixel grows, as the existing ripple octaves already do.
- A bigger download: no new texture files, and the entry chunk stays under the 520 kB budget
  (`check-bundle`).
- Any cost on the underwater view or on cameras far from the ship (the Plane view, high orbits):
  the near-ship pieces must cost nothing where the hull is off screen or far away.

## Constraints

- **Testing hardware:** SwiftShader only, so cost is judged by relative frame time against the
  build before this project, and by draw counts. The owner checks real frame rates on their own
  machine.
- **Baseline:** commit `82d9961` (the tip of the underwater project).
- **Visual checks:** before/after screenshots at four fixed views. _(My call.)_
  - **Setup:** the default experiment, ambience `startHour: 16.5` (a low sun for glints,
    translucency and backlit mist), `?gfx=full`, and performance mode set to `high`, and
    separately to `ultra`.
  - **Views:**
    1. the Bridge camera's default pose, looking over the bow
    2. the Follow camera's default pose, with the ship and wake
    3. an orbit close to the bow at near-water level (fixed drags), showing the collar and bow
       wave
    4. the Top camera after a 60 s warm-up, for whitecap coverage
  - The builder writes one Playwright script in the scratchpad for these views, and takes the
    **before** set from `82d9961` before any piece lands.
- **Whitecap measurement** (pieces 0 and 1). _(My call, after the builder check.)_
  - Monahan's formula describes a sea in balance with its wind, so each run uses a single wind-sea
    system that follows the weather, with its spectrum built from that wind. The default preset's
    fixed 2.5 m sea is not used for this.
  - Gustiness is set to 0, so the gate uses the mean wind (W grows with U^3.41, and ±10 % gusts
    would be ±35 % in W).
  - Measured on High and on Ultra (2 and 3 foam cascades), each against `whitecapFraction(U10)`.
- **Owner review:** as in the underwater project, the builder works through the pieces without
  stopping for approval. Before/after images and the running frame-time total go to the owner in
  the conversation after each piece. Each commit is pushed as it lands. _(Owner's earlier
  decision, carried over.)_
- **Commits:** each piece ships as its own commit on `claude/loving-planck-jf5rho`, with
  `pnpm run check` passing. That branch carries the open PR
  ([Exios66/wave-laboratory#85](https://github.com/Exios66/wave-laboratory/pull/85)), so this work
  shows up there as well.
- **Repo rules:** no model identifiers in code or commits. No new PR unless asked.

## Approaches considered

1. **Upgrade the existing water and spray shaders piece by piece, each gated per tier** (chosen;
   the owner handed the how to me). This adds foam material, ripples, collar, bow wave and mist
   inside `OCEAN_FRAG` and the spray system behind defines. It costs nothing on Low and Medium,
   adds no download and keeps one ocean draw.
2. **A separate high-detail patch of geometry and an extra FFT cascade around the ship.** Real 3D
   small waves near the hull, but an extra simulation every frame, a blend seam, and the heaviest
   cost against the +25% High limit. Rejected.
3. **Pre-made, higher-resolution foam and ripple textures.** Finer close-up foam, but more memory
   and download, for little gain over generating them in the browser (they could be made on CPU
   here, without Modal). Rejected for now; the foam texture can grow in the browser instead (piece
   2).

## The pieces (each ships alone, in this order)

**H** = High, **U** = Ultra, **C** = Cinematic (on top of Ultra).

| #   | Piece                 | On              | What it adds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | --------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | Views and measurement | n/a             | Scratch only: the view script, the before set, and a whitecap-coverage measurement. Coverage is the fraction of water pixels in the foam overlay (`uOverlay` 3) above 0.5 in the Top view after a 60 s warm-up, at 8, 11 and 15 m/s, compared with `whitecapFraction`.                                                                                                                                                                                                                                                     |
| 1   | Whitecap coverage     | H, U, if needed | Only if piece 0 finds measured coverage off from Monahan by more than a factor of 1.5 at any of the three winds: retune the gate or decay constants (`foamSim.ts` and `FOAM_GLSL` together) until it is within that factor. Otherwise record "within tolerance" and skip.                                                                                                                                                                                                                                                  |
| 2   | Foam material         | H, U, C         | Foam stops being flat paint. (a) A height derived from the lace texture gives the foam its own normal, lit by the sun with wrap. (b) Cavities between bubbles darken (AO from the same height). (c) Fresh foam gets small wet specular sparkles, LOD-faded so they never shimmer. (d) Thin foam over water is tinted by the water's scatter colour instead of pure white. (e) Foam respects the sun shadow map, as the water already does. On Ultra the foam texture is generated at 512² instead of 256², in the browser. |
| 3   | Fine ripples          | H, U, C         | A third ripple octave (tile about 0.37 m), wind-aligned. It fades by pixel footprint, like the existing octaves, and is also cut off beyond about 60 m from the camera to bound its cost; beyond that it folds into the roughness. The Bridge eye is about 20 m above the water, so the nearest water it sees is already about 20–40 m away. It gets no weight below about 2 m/s of wind. On C, a fourth octave at about 0.1 m. _(Fade rule: my call, after the builder check.)_                                           |
| 4   | Hull collar           | H, U, C         | Along the waterline (where the existing `contact` term is), a band of churned foam whose width grows with speed and pitch motion. Its texture streams aft at the ship's speed relative to the water. Read from the existing wake track for each vessel (speed and heading); no new geometry.                                                                                                                                                                                                                               |
| 5   | Bow wave              | H, U, C         | At speeds above about 4 kn: a foam-crested wave curling away from each side of the stem, shaded with a normal tilt so it catches light. Its length and foam grow with speed (Froude scaling), and it joins the Kelvin arms already drawn by the wake shader. No displacement.                                                                                                                                                                                                                                              |
| 6   | Mist                  | H, U, C         | With each bow burst, slam or green water already emitted: a few large, soft, long-lived mist puffs. They scatter forward, so they glow when backlit by the sun and grey under cloud, and they are soft against the scene depth like the spray. They count toward the spray budget, or a small separate pool.                                                                                                                                                                                                               |
| 7   | Cinematic above water | C               | Piece 3's fourth octave, spray and mist budgets ×2, and the render-scale pin extended above water. Cinematic still changes nothing on Low, Medium, High, or Ultra without the flag.                                                                                                                                                                                                                                                                                                                                        |

Low and Medium get none of pieces 2–7. Their ocean and spray programs must be byte-identical, and
tests must assert it, as the underwater budget tests do.

## Success criteria

- **Looks:** at the four fixed views, the after-screenshots read as rendered water. The owner judges
  this from before/after images posted after each piece. The fine ripples (piece 3) are judged in
  the Bridge view and the close bow orbit.
- **Whitecaps:** on High and on Ultra, measured coverage within a factor of 1.5 of Monahan at 8, 11
  and 15 m/s, with the measurement set up as in Constraints.
- **Low/Medium:** programs and draw counts identical; frame time within noise.
- **High/Ultra above water:** a **total** frame-time budget across this project's pieces, measured
  under SwiftShader at the Bridge and Follow views against `82d9961`: **High at most +25%, Ultra
  at most +50%** (owner's limits, carried over). This is a fresh total for this project; it does
  not add to the underwater one, which measured a different view. A piece that would push the
  total over its tier's limit gets cheaper or moves up to Ultra or Cinematic only.
- **Underwater:** the three underwater fixed views are unchanged apart from foam seen from below.
- **Download:** the entry chunk stays under 520 kB.

## Reserve: baked assets

Not expected for this project. Foam and ripple textures are generated in the browser. If the owner
still sees the foam as procedural after piece 2, the fallback is a larger generated texture, then
textures generated offline on CPU here. Modal is only needed for Blender work, which is more likely
in the ship close-up project, and still only with the owner's go-ahead.

## Left to the builder

- exact noise, height and normal construction for the foam
- octave tiles and fade distances, within the ranges above
- how collar and bow wave read their inputs from the wake data
- whether mist shares the spray pool or has its own
- plumbing per tier (prefer shader defines that keep Low and Medium programs byte-identical)
- test structure for pure helpers
- limiting the collar to hulls (the `contact` term also fires at shores), and whether pitch feeds
  it
- pinning the render scale while benchmarking
- retuning or dropping any piece whose look turns out wrong in the screenshots, before moving on
