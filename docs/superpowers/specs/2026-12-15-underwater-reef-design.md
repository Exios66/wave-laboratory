# Underwater reef: earthly but heightened

Owner request: "ensure that our underwater environment is 3D Subnautica stylized and reminiscent of
that atmosphere and environmental world building". Owner decision: **earthly but heightened** —
real reef species and real optics, drawn bolder and brighter than life. "Run with it" approved the
design as laid out in the conversation; this document writes it down.

## Intent

Diving today reads as muted blue-green haze over flat sand with ribbon seagrass and a scatter of
small creatures: believable, but subdued. The owner wants the mood of a lush, luminous ocean world:
bright turquoise shallows, rich colour, swaying light, and life that glows as the light fades. The
simulator is physically grounded, so everything stays plausible on Earth: the species are real, the
glow is real bioluminescence and biofluorescence, and the colour lift has a physical story (a
diver's or camera's white balance). This is our own look, built from our own shapes and palette;
it borrows a mood, not any game's creatures, art, places or names.

## Goals

1. **Shallows by day:** clear turquoise water, a reef of colourful sea fans, tube sponges, brain
   coral, table coral and soft coral around the existing seabed life, caustics strong on the sand.
2. **Colour that survives:** near objects keep their reds and oranges (white balance toward the
   water's own tint over the first ~10 m, as a diver's eye or a camera does), saturation stays
   high, and distance fades to deep saturated blue rather than grey.
3. **Depth:** turquoise near the surface shifting to deep blue below; existing kelp reads taller and
   golden-olive where it stands on rock.
4. **Dusk and night:** biofluorescent corals glow green and orange under the dimming blue light,
   sea fan and anemone tips glow faint cyan, comb jellies shimmer, and the plankton sparkles where
   the camera moves through it. The glow fades in with the night factor; nothing glows at noon.
5. **Ground:** rock outcrops and a few small arches break up the sand on the reef; the sand itself
   carries soft colour patches (pale coral sand, green algal film, darker rubble).

## Glow nights (owner addition)

Owner request, after the design above: "a variant of the underwater environment that is activated
especially at night and under rare weather circumstances where the underwater environment mimics a
neon-rich and slightly alien ambient environment reminiscent of Subnautica at night especially, and
one that mimics the beauty of the stellar nebula and Milky Way galaxy that is visible in clear night
skies on the simulator."

Its real basis is the bioluminescent plankton bloom (and, at its rarest, the "milky sea" seen from
satellites), when whole stretches of ocean glow. A glow night is such a bloom:

- **When:** only at night and under a clear sky (cloud under 0.3, so the Milky Way is out). It is
  rare: about one suitable night in six, decided per night as a pure function of the sim's date and
  seed, and likelier (about one in two) on a calm night (wind under 5 m/s) after a squall or storm
  has passed in the last six hours, which stirs up the nutrients. It fades in over the evening
  twilight and out before dawn; nothing pops.
- **The water as a starfield:** dense pinpoints of light in cyan, teal, violet and magenta, drifting
  in slow nebula-like clouds of colour through the water; the specks flare where fish and the camera
  move; the far water fades to deep indigo rather than black; looking up, the stars and the Milky Way
  show through Snell's window.
- **Neon reef:** the biofluorescent corals glow lime and orange, fan and anemone tips cyan and
  magenta, and jellyfish and comb jellies pulse and shimmer, all brighter than on an ordinary night.
- **From the surface (proposed, droppable):** a faint milky glow on the sea and bright sparks in ship
  wakes and breaking crests, on High and Ultra only.
- Same limits as the reef: High and Ultra only, no new draw call, Low and Medium unchanged; the
  frame-time limit is measured on a glow night as well.

## Non-goals

- No alien or invented species; no change to the wave physics or the sky. The glow night may look
  "slightly alien", as the owner asked, but every glow in it has a real cause.
- No new textures or asset files; everything is procedural geometry and shader colour.
- Nothing in `src/vessel`, `src/schema` or `src/sim` changes.

## Anti-goals (a failure even if it works)

- Cartoon look: flat neon colours, outlines, or glow by day.
- Low and Medium change: their underwater programs and draw calls must stay byte-identical.
- Breaking the physics story: the absorption (Jerlov K_d) model stays; the heightening is a grade on
  top, documented as such.

## Constraints

- High and Ultra only (scenery tier `full`). The full-tier underwater budget stays **7** draw calls:
  no new draw call.
- Frame time at the Underwater camera on High and Ultra within **+5%** of the base (head of
  `claude/sea-events`), measured branch, base, base, branch under SwiftShader, over the home reef by
  day and by night.
- Every placement and schedule is a pure, unit-tested function; no geometry or program leaks over
  repeated dives (the browser test from sea events extends to cover the reef).
- Thin features (fan lattices, sponge rims) fade as they shrink below a pixel, as elsewhere.

## Approaches

1. **Extend the seabed life mesh (picked).** The seabed life layer already merges five low-poly
   creatures into one vertex-coloured mesh, rebuilt as the camera moves 10 m, with sway in its vertex
   shader. Corals, fans, sponges, outcrops and arches become more kinds in the same mesh and the same
   draw call; fans sway like the anemones; the night glow is one more term in its shader. Costs some
   vertices per rebuild; no new draw call, nothing on Medium.
2. **New kinds in the instanced coral/rock mesh.** One geometry per instanced mesh means either a new
   draw call per shape or every instance carrying every shape's vertices. The mesh is also drawn on
   Medium, which must not change. Rejected.
3. **A `BatchedMesh` reef.** One draw for many geometries, but it relies on multi-draw support that
   SwiftShader and older mobile GPUs fall back from, and it adds a new rendering path to maintain.
   Rejected.

The colour work rides on the existing underwater absorption pass (white balance, saturation floor,
saturated far colour) and the shared scenery material patch (sand patches, stronger shallow
caustics), each gated to the full tier by a uniform or define so the Low and Medium programs stay
byte-identical. The plankton sparkle extends the existing particle layer.

## Decided

- Earthly species only: gorgonian sea fans, tube and barrel sponges, brain coral, table coral, soft
  coral, giant kelp (existing), comb jellies (existing jellyfish layer), dinoflagellate plankton.
- Glow is physical in kind: biofluorescence (green and orange) on corals, bioluminescence (cyan) on
  fan and anemone tips, plankton sparkle on motion; strength follows the existing night factor.
- Reef colour palette leans warm (orange, purple, yellow, pink) so it contrasts with the blue water.
- Reef density follows the existing reef influence (home reef seamount crest, island lagoons); none
  in blue water or deeper than the 60 m shelf.

## Left to the builder

- Exact shapes, vertex counts and per-kind densities, within the frame-time limit.
- The white-balance curve and saturation floor, judged against before and after images.
- Which existing tests extend and which new ones are added, provided the constraints above are each
  pinned by a test.
