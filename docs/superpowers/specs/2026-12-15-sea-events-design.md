# Sky and sea events, and life on the seabed — design

Project 4 of the graphics push (after the underwater atmosphere, hero water and ship close-up).
The lab already has weather (gusts, squalls, rain, cloud, visibility, lightning), distant rain
curtains, lost-plane flights, dolphins, whales, turtles and leaping fish, seabirds, island reefs,
kelp, coral, wrecks and six kinds of fish. What it lacks are the rare, unscripted moments that
make an open sea feel alive, and anything living on the seabed itself. This project adds four.

## What changes

1. **Rainbows on passing showers.** When the sun is out (above the horizon, below 42°, cloud cover
   under 0.85) and rain curtains stand opposite it, a primary bow (40.6°–42.4° from the antisolar
   point, red outside) and a faint secondary (50.2°–53.6°, colours reversed, Alexander's dark band
   between) appear **on the curtains themselves**: the curtain shader adds the bow's colour where
   its own fragment's view direction falls in the band. The bow is only ever as strong as the rain
   it lies on and the sunlight behind the camera, so it comes and goes with the showers and the
   clouds. No new draw call, no new texture. Low has no curtains, so no bow.
2. **Shooting stars.** On clear nights (sun below −6°, cloud cover under 0.5, visibility over
   10 km) a meteor streaks across the sky about every 20–60 s (wall clock), more around 3–5 a.m.;
   a rare bright fireball (1 in 12) leaves a fading train. Scheduling and paths are pure functions
   of (seed, time), like the lost planes. One small additive line mesh, drawn only while a meteor
   is in the sky: one draw call at most, Medium and up.
3. **Waterspouts.** While a squall is blowing with rain over 4 mm/h and cloud cover over 0.6, a
   waterspout may form 1.5–4 km away under the cloud base: a slender, slowly twisting, translucent
   funnel that thickens into a spray sheath at the sea, drifts with the wind and dissolves after
   2–5 minutes. At most one at a time; on average one per squall at most. Visual only (no wind or
   wave effect on the vessels). One draw call while present, High and up.
4. **Seabed life.** Where there is a floor (shelves, island reefs, the home reef), the sand and
   rocks carry starfish, sea urchins, sea cucumbers, anemones that sway, and crabs that scuttle a
   few metres and stop. Placement is a deterministic hash grid snapped to the floor (as the plants
   are); motion is closed-form in time. One instanced mesh of merged, vertex-coloured shapes: one
   draw call on the full underwater tier (`UNDERWATER_BUDGET.full` 6 → 7), none on mid and lite,
   none in blue water and none above the surface.

## Budgets and rules

- Low and Medium programs and draw calls unchanged, except the meteor's one draw at night on
  Medium. Nothing above runs at all in blue water (seabed life) or by day (meteors).
- Frame time on High and Ultra at the Bridge, Follow and an orbit view: within +5% of the base
  (base = head of `claude/ship-closeup`), measured hero, base, base, hero under SwiftShader.
- No new textures or asset files. Render-only: nothing under `src/vessel`, `src/schema` or
  `src/sim` changes; nothing reads back into physics.
- Nothing shimmers: thin features (meteor streaks, spout edges, anemone tentacles) fade as they
  shrink below a pixel.
- Every schedule and placement is a pure, unit-tested function; each layer's budget is asserted
  in `render/scenery/budget.test.ts` style tests against the real layer.

## Testing

- Pure tests: bow colour against angle (red outermost on the primary, reversed on the
  secondary, zero inside Alexander's band and outside 54°); no bow when the sun is down or above
  42°; meteor schedule density, night/cloud gating and path bounds; waterspout gating on squall,
  rain and cloud, lifetime and spacing; seabed placement on the floor only, deterministic, inside
  the per-tier caps, nothing in blue water.
- Shader tests: the curtain program without a bow uniform resolves to the same source as before.
- Browser: an e2e test in the style of `e2e/heroWater.spec.ts` drives a showery afternoon (bow
  visible in `stats()`), a clear night (meteor layer present at most one draw), a squall
  (waterspout appears and goes) and the underwater camera over the home reef (seabed life drawn
  once); GPU counts return after each.
- Evidence: before/after images of each event, the frame-time table and test output under
  `docs/screenshots/sea-events/`.
