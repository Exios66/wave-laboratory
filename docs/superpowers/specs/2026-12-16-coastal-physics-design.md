# Coastal interaction physics — design

Status: **approved by the owner** (2026-12-16): option 1, the coast saved in the experiment, and
the four builder-check answers below. It follows the open-sea physics design
(`2026-12-15-open-sea-physics-design.md`) and builds on its branch.

## Intent

The owner asked for "a realistic water engine & physic alignment" for the simulator, its
environments and its worldbuilding. They chose two projects: open sea first, then "a close
follow-up on the coastal interaction physics". This is the second project.

Today the sea does not know the coast exists:

- **The wave field is the same everywhere.** The FFT cascades and analytic components are
  homogeneous, with a single still-water depth (`environment.depth`, default 4000 m). A 6 m sea
  rolls unchanged across a 2 m lagoon, through an island and out of its lee.
- **Islands and reefs are scenery only.** They are placed procedurally (`islandsNear`, 1.5 km
  cells, radii 20 to 230 m, lagoons to 1.8 radii, shelves falling 1:8 to 60 m). The home reef
  under the start (`HOME_REEF`) sinks with the deepest hull, its crest at 21 to 27 m for the
  default fleet, so the ships never meet it. The seabed functions (`floorDepthAt`, `reefDepthAt`) are pure and already shared by the
  underwater view.
- **Surf is drawn by eye.** Island shoreline foam and rock rings follow `surfBand(hs)`: a band
  0.8·Hs wide wherever the shore is, not where waves break.
- **Islands are a viewer preference.** "Islands" sits beside the day cycle and wildlife in the
  ambience settings and is not saved in experiment files. So anything a ship or gauge feels from
  an island would change an experiment's results with a viewer switch. That is why the decision
  below is the owner's.

The aim: near any coast a person can see, waves look and behave as a seafarer would expect. They
are sheltered in the lee, they grow steeper over the shelf, and they break where the water
is too shallow to carry them, with surf foam on the reef edge and not in deep water.

## Decided by the owner

**Should the coast change what ships and gauges feel, or only what is drawn?** The owner chose
option 1, the coast saved in the experiment.

1. **Drawn and felt, with the coast saved in the experiment (chosen).** A new
   environment setting, `coast`, says which coast the experiment has: none, the home reef, or the
   procedural islands. The ships, gauges and drawn sea all read the same coastal sea.
   - Old files load with `coast: none`, so their results reproduce exactly.
   - The viewer's Islands switch still hides or shows island scenery. Where the experiment has a
     coast, it is always drawn, so the sea is never shaped by something invisible.
   - Cost: a schema field, a migration default, and a clear rule in the UI.
2. **Drawn only.** The drawn sea shelters, shoals and breaks at the coast, while the ships and
   gauges keep the open sea. It is simpler and changes no result. But it breaks the open-sea
   design's anti-goal that "the CPU sea and the GPU sea [must not] drift apart": a gauge in a
   lagoon would read 6 m waves while 1 m waves are drawn.
3. **Felt only at the home reef.** The coast stays scenery, except that the home reef stops
   sinking with the draft and becomes a fixed, saved shoal that ships can meet. It is the smallest
   change, but islands stay unphysical.

The rest of this document builds option 1.

## Builder check: the owner's answers (2026-12-16)

1. **Height only.** Waves grow, shelter and break by the local depth; their wavelength stays the
   open sea's. Approach 2 and goal 4 are dropped.
2. **A fixed shallow home reef.** With `coast: homeReef` the reef no longer sinks with the
   deepest draft: its crest is a fixed, saved 4 m, so surf breaks on it and a ship can ground.
   - My call, because the ships start over the home reef at (0, 0): the felt home reef is a ring.
     Its rim rises to the 4 m crest about 250 m out; inside, the water keeps today's sunk depth
     (three drafts, at least 21 m), so no ship grounds at load. One pass, 60 m wide at the
     bottom and 3 drafts deep, opens the ring to the south-west, where the default sea comes
     from, so ships can leave and swell can enter.
   - With `coast: none` or `islands` the home reef is the sinking scenery of today, drawn and not
     felt, exactly as on the open-sea branch.
3. **No coast by default.** New experiments and every scenario keep `coast: none`; the coast is a
   setting a person turns on. No scenario's numbers change.
4. **Every quality follows the coast.** Low and Medium read the same coastal field as High and
   Ultra, so the drawn sea never differs from the felt one.

**My calls on the builder's other questions:**

- **Seabed shape (Q3):** only the home-reef ring and pass are new. Islands keep today's seabed
  (`floorDepthAt`) and shoreline; island land counts as depth 0 in the field.
- **Stability (Q6):** the island placement, `WORLD_SALT`, the relief noise and the reef constants
  are pinned by tests that hash a grid of `floorDepthAt` values, and the coast setting carries a
  `version` (1), so a later seabed change can keep old files reproducible.
- **Field granularity (Q7):** one height factor per cell for each FFT cascade, at that cascade's
  energy-weighted period and direction. An analytic wave takes the factor of the cascade band
  nearest its period, which keeps the field to two textures; a crossing swell is sheltered as its
  band's mean direction is (revised in the plan from one factor per analytic wave).
- **Lee reach (Q8):** the field covers each coast out to 2 km downwave and 600 m elsewhere, at
  8 m cells. A diffraction shadow fills in only as 1/√distance, so the shelter is tapered to
  nothing between 1.5 and 2 km rather than left to end abruptly.

## Goals

1. **Shelter.** Behind an island the sea is lower, with a shadow that widens and fills in with
   distance downwave, as diffraction does. In the lee of a 200 m island the height a radius behind
   it is at most half the open-sea height for waves at the peak period. Short wind waves recover
   faster than long swell.
2. **Shoaling.** Approaching a shelf, a wave's height follows the linear shoaling coefficient
   K_s = √(c_g,deep / c_g(h)) for its period and the local depth. The wavelength stays the open
   sea's (owner's answer 1, below): heights change near the coast, crest spacing does not.
3. **Depth-limited breaking.** No wave is taller than the water can carry: H ≤ γ_b·h with
   γ_b = 0.78 (individual waves), or Hs ≤ 0.55·h for the sea as a whole. Where waves are cut
   down, they break, so surf foam appears there, on the reef edge, in a lagoon mouth and on a
   shoal, and not along every shore regardless of depth.
4. **Refraction: dropped** (my call, following answer 1). Turning crests needs approach 2's
   analytic swell near the coast, which the owner declined for wavelength; it stays a non-goal.
5. **One sea for everyone.** The ships, gauges, recorder and drawn sea all read the same coastal
   sea. The CPU and GPU sample the same coastal data and stay within the agreement the existing
   tests set.
6. **Ships meet the bottom.** A ship whose keel reaches the local seabed is grounded. The sim
   reports it and stops the hull rather than letting it pass through the reef.

## Non-goals

- Shorter wavelengths and turned crests near the coast (answer 1): heights change, phases do not.
- A phase-resolving near-shore solver (Boussinesq, shallow-water equations or SPH).
- Wave set-up, rip currents, longshore currents, tides and run-up on a beach.
- Plunging-breaker geometry: breaking shows as foam and height loss, not as a curling lip.
- Sediment, erosion and changing coastlines.
- Reflection from cliffs and breakwaters (my call: no seawalls exist yet).

## Anti-goals

- **A saved experiment's results change.** Every scenario keeps its numbers unless the PR lists
  it with before and after values.
- **Visible tiling or seams** where the coastal sea meets the open sea.
- **Losing determinism.** A seed gives the same coastal sea on every run.
- **A frame cost without a ceiling.** The budget is +3% on High against the open-sea branch, with
  islands in view, measured alone. Low quality draws the same coast (answer 4).

## Approaches

1. **A coastal transfer field (recommended, my call).** For each coast within range, bake a
   coarse grid once per sea state, about 4 m cells over the shelf and the lee. Each cell holds:
   - the local depth, from the same `floorDepthAt` the underwater view uses;
   - a height factor (shelter × shoaling, capped by depth-limited breaking);
   - a breaking strength.

   The GPU reads the field as a texture in the ocean vertex and fragment shaders, scaling the
   displacement and adding surf foam where waves break. The CPU sampler reads the same grid, so
   ships and gauges feel what is drawn.

   It is cheap and testable against closed-form numbers, and it keeps the FFT engine. It cannot
   bend crests, because a homogeneous FFT tile can only be scaled locally, not turned.

2. **The transfer field, plus ray-traced refraction for the peak swell.** As approach 1, but near
   the coast the peak swell is drawn as an analytic wave whose phase follows rays traced over the
   bathymetry (an eikonal phase map baked with the field). Crests wrap round headlands. This adds
   one more baked map and one analytic component near each coast. It is goal 4.
3. **A near-shore height-field solver.** Run a GPU shallow-water simulation in a window round the
   camera, driven by the open sea at its edge. This is the most realistic option. But the CPU
   cannot feel it (it lives on the GPU), it is not deterministic across GPUs, and it is a much
   larger project.

**Recommendation: approach 1 for goals 1 to 3, 5 and 6, with approach 2's refraction as a
droppable last task for goal 4.** Approach 3 fails goal 5.

## Constraints

- Pure, tested functions for each rule: the shoaling coefficient, the shelter factor, the breaking
  cap, the grounding check and the field bake. The shader mirrors them, as `foamSim.ts` does
  today.
- `ocean.validation.ts` gains coastal cases:
  - K_s against the linear theory table at 4 depths;
  - Hs ≤ 0.55·h everywhere in the field;
  - the lee height a radius behind a 200 m island under the open-sea height × 0.5;
  - the coastal field factor exactly 1 beyond the shelf, so the open sea is untouched.
- The bake runs off the frame (the existing worker or idle time) and is deterministic for a seed.
- With `coast: none`, every shader and every number is byte-for-byte the open-sea branch's. The
  shader pins prove it.

## Left to the builder

- The shelter model: a geometric shadow smoothed by a Fresnel-like diffraction width
  √(λ·distance), or a tabulated Wiegel diffraction coefficient. Either meets goal 1 if its tests
  pass.
- Grid cell size and range, within the frame budget.
- How surf foam from breaking blends with the existing shoreline band, which stays for the swash
  on the beach itself.
- Whether grounding stops the hull dead or lets it pivot.

## Next steps once approved

1. A fresh reader checks this document (the builder check), and their questions come back to the
   owner once.
2. The implementation plan, on its own branch from the open-sea work.
3. The PR carries:
   - before and after images of an island lee, a lagoon mouth and the home reef in a gale;
   - the validation output;
   - a frame-time table.
