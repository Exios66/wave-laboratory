# Ship close-up detail: design

Date: 2026-12-15 · Branch: `claude/ship-closeup` (stacked on `claude/hero-water`) · Status:
approved by the owner

## Intent

The owner wants the lab to look **reminiscent of a Blender or Unreal Engine render**. This is the
third of three projects in a close-up quality push:

1. underwater (pull request 85)
2. hero water around the ship (pull request 88)
3. close-up ship detail (this document)

Today every ship is a generated hull plus boxes. Close up, it gives itself away:

- the bridge and deckhouses are plain white blocks;
- there is no funnel shape, no lifeboats, no mooring fittings and no anchors;
- every edge is knife-sharp, and nothing darkens where surfaces meet.

The ship's shadow on the water steps along its length. That is the real outline of container
stacks of two heights, not a fault in the shadow, so it is left alone.

The owner approved this design as proposed ("Go ahead -- I like your ideas"). It has three layers:

1. **All ships, on High and Ultra:** softly rounded edges on deckhouses and containers, darkening
   where surfaces meet, a sharper ship shadow near the camera, and slightly worn paint on
   deckhouses, as the hull already has.
2. **The cargo ship in depth**, because it is the default ship and the first one people see:
   - a real accommodation block, with stepped decks, bands of windows, bridge wings and a funnel;
   - lifeboats on their davits, mooring bollards, anchors in their pockets, and lashing
     walkways between the container bays;
   - all built in the browser the way the railings are, with no download.
3. **Cinematic:** sharper shadows and finer surface detail, on top of Ultra.

## Standing rules (owner's decisions, carried over)

- **High and Ultra** get the new detail. **Cinematic** (Ultra only, opt-in) may add more.
- **Low and Medium are unchanged.** Their programs, draw calls and triangle counts stay the same,
  and tests assert it.
- **Frame time:** at most **+25% on High** and **+50% on Ultra** in total for this project,
  measured under SwiftShader against the base of this branch.
- **Download:** the entry chunk stays under 520 kB. Detail is generated in the browser.
- **Physics is untouched.** The boxes in `VesselDefinition.superstructure` stay the physical truth
  for hydrostatics and windage. Everything here is render-only dressing, like
  `src/render/vessel/detail.ts`. Where a dressed shape replaces a box's look, it stays inside, or
  close to, that box's outline, so what you see still matches what the wind pushes on.
- Blender work on Modal needs the owner's go-ahead and is not part of this design.

## Goals

- Close up, the cargo ship reads as a modelled ship rather than a stack of boxes.
- Every ship type looks less like a set of boxes on High and Ultra, with no per-type work.
- The owner judges the look from before and after shots at fixed views.

## Non-goals

- New detail for the ship types other than the cargo ship (they get layer 1 only).
- Background traffic ships (`src/render/scenery/traffic.ts`), aircraft, islands and scenery
  models.
- Interiors, crew, or anything that moves apart from what already moves (the radar scanner).
- Changing hull shapes, the physics, or the vessel definitions.

## Anti-goals (a failure even if it works)

- Any change on Low or Medium.
- Detail that shimmers or crawls as the camera moves (edges, small fittings and their shadows).
- Fittings that float off the deck, sink into it, or poke through railings or containers.
- A stowed anchor still showing in its pocket while the anchor is down on the seabed.
- Water darkened by the contact-shadow effect. It belongs on the ship, not on the open sea.

## Approaches considered

1. **Procedural dressing in the browser (chosen).** Shapes and textures are generated from pure
   functions at build time, as the railings, radar and container textures already are. Nothing
   to download; the dressing follows each ship's own dimensions; it can be tested like
   `detail.ts`. It costs code and careful work to reach a modelled look.
2. **A cargo ship model built in Blender (on Modal).** The biggest step in looks, but it needs the
   owner's go-ahead. It adds a download of a few megabytes, has to be fitted to the generated
   hull and the physics boxes, and helps one ship only. Kept as a later option if the procedural
   result is not enough.
3. **Ready-made free models for fittings** (as the tall ship came from Poly Haven). This session
   cannot reach Poly Haven, and mixed sources would clash in style. Rejected.

Within approach 1, two calls on how (mine, which the owner handed over):

- **Rounded edges are drawn in the shader, not modelled.** Each box carries its own centre and
  half-size as vertex attributes. The fragment shader bends the normal near an edge, which gives
  the rounded highlight, and puts paint wear on edges. This works for hundreds of containers at
  no geometry cost. Silhouettes stay straight, which is acceptable at the sizes involved.
  Modelled bevels were rejected: several times the triangles across every container.
- **Contact darkening is layered.** On High, it is computed per vertex when the ship is built,
  darker toward the foot of each box and where boxes meet the deck (as `paintBox` already does
  for containers). On Ultra, the screen-space ambient occlusion pass the underwater project added
  (`UnderwaterAoPass`) also runs above water, with the water masked out. A full-frame
  ambient-occlusion pass on High was rejected for its cost against the +25% limit.

## The pieces (each ships alone, in this order)

**H** = High, **U** = Ultra, **C** = Cinematic (on top of Ultra).

| #   | Piece                    | On      | What it adds                                                                                                                                                                                                                                                                                                |
| --- | ------------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | Views and measurement    | n/a     | Scratch only. Fixed views: the close bow orbit, Follow, Bridge, and a new close orbit of the accommodation block. A before set at High and Ultra, and frame-time baselines at Bridge, Follow and the accommodation orbit.                                                                                   |
| 1   | Rounded edges            | H, U, C | Shader bevel on superstructure, deckhouse and container boxes: a rounded highlight along each edge, about 4 cm wide on deckhouses and 2 cm on containers, and faded with distance so it never shimmers.                                                                                                     |
| 2   | Worn paint on deckhouses | H, U, C | The hull's weathering carried to the deckhouses and superstructure: grime collecting at the foot of walls, rust weeping from edges and fittings, and wear along the bevelled edges. The amount follows each type's `hullWeathering` (none on the validation hull and the submarine).                        |
| 3   | Contact darkening        | H, U, C | High: per-vertex darkening toward the foot of each box and where boxes meet the deck. Ultra: the screen-space AO pass also runs above water, at half resolution, on the ships and nothing else (water masked out). Cinematic: that pass at full resolution.                                                 |
| 4   | Sharper shadow up close  | H, U, C | The sun's shadow map covers less ground when the camera is close: its span shrinks from 260 m toward the ship's own length plus a margin, so the same map gives finer shadows. Distant ships may lose their shadow on the water while the camera is close; that is accepted. Cinematic tightens it further. |
| 5   | Accommodation and funnel | H, U, C | The cargo ship's accommodation box is drawn as stepped decks with open walkways and railings at each level, bands of windows that wrap round the front, and bridge wings with bulwarks. The funnel box becomes a tapered, rounded funnel with a coloured band, exhaust pipes and soot at the top.           |
| 6   | Lifeboats and deck gear  | H, U, C | The cargo ship's two side boxes beside the accommodation become enclosed orange lifeboats on davits. Pairs of mooring bollards and fairleads along the forecastle and poop deck, mooring winches, and lashing walkways with railings between the container bays.                                            |
| 7   | Anchors                  | H, U, C | Stowed anchors in pockets on each side of the bow, with the chain running from the windlass to the hawse pipe on the forecastle. The anchor on the side the simulation uses hides while it is down, and the chain view already draws it on the seabed.                                                      |
| 8   | Cinematic                | C       | Full-resolution contact darkening, the tighter shadow, and the finer bevel and paint detail. Cinematic changes nothing on Low, Medium, High, or Ultra without the flag.                                                                                                                                     |

Pieces 5 to 7 apply only to the cargo ship and are built by one new module for it, in the style of
`detail.ts`. Where a dressed shape replaces a box's look, that box is not drawn, but it stays in
the vessel definition.

## Success criteria

- **Looks:** the owner judges before and after shots at the fixed views, posted after each piece.
- **Low and Medium:** programs, draw calls and triangle counts identical to the base of this
  branch; frame time within noise.
- **Frame time:** in total, High at most +25% and Ultra at most +50% at the Bridge, Follow and
  accommodation views against the base of this branch, under SwiftShader, in hero, base, base,
  hero order. The eight-ship benchmark from pull request 88 is repeated and stays inside the same
  limits.
- **Draws and triangles:** the cargo ship's dressing adds at most 12 draw calls and 80,000
  triangles at High and Ultra; other ship types add no draw calls.
- **Memory:** new generated textures total under 4 MB on the GPU. Switching quality back and forth
  frees what it leaves, checked as in `e2e/heroWater.spec.ts`.
- **Download:** the entry chunk stays under 520 kB.
- **Physics:** the vessel definitions and their tests are unchanged.

## Left to the builder

- Exact shapes, proportions and colours of each fitting, within the anti-goals above.
- How the bevel fades with distance, and how the water is masked out of the AO pass.
- The formula for the shadow span, within piece 4's limits.
- Which shared textures to generate, and their sizes, within the memory limit.
- How the cargo-ship module tells the renderer which boxes it replaces.

## Corrections found while planning (my calls)

- **Deckhouses and funnels already have modelled rounded edges** on every tier
  (`RoundedBoxGeometry` in `LabRenderer.buildVessel`). So piece 1's shader bevel covers the
  containers and the plain boxes too small for a modelled bevel. Deckhouses get edge wear from
  piece 2 instead.
- **Piece 3's High contact darkening is drawn in the shader**, at the foot of each deckhouse wall,
  not in vertex colours. Vertex colours are shared by every tier, so changing them would change
  Low and Medium.
- **The Ultra contact-shadow pass turns the post chain on** whenever ships are in the scene.
  On software GPUs the chain is otherwise off above water, so its cost counts toward the Ultra
  limit, and the pass moves to Cinematic only if it breaks that limit.
- **The cargo ship's dressing is a second set of meshes.** It is built the first time the quality
  reaches High. Low and Medium keep drawing today's meshes, untouched.
- Boxes turned about the vertical (the carrier's angled deck) get no shader bevel.
- The stowed anchor that hides while the anchor is down is the starboard one. The chain is drawn
  from the bow point.
