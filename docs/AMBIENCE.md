# Ambient World & Underwater Scenery (`#43`)

Wave Laboratory populates the horizon and underwater column with deterministic, seeded ambient layers that never perturb the wave field or vessel hydrostatics. Every layer is controlled by viewer preferences (`wave-lab:ambience`, edited in **Settings → Scenery**) and scaled by `SceneryTier` (`SceneryFrame.tier`), which the renderer resolves from the device-capped quality: `low` → `lite`, `medium` → `mid`, anything higher → `full`.

## Layers & Toggles

| Toggle (`AmbienceSettings`) | Default | Module                                                                      | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------- | ------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `islands`                   | `true`  | `src/render/scenery/islands.ts`                                             | Procedural island & key chains on a 1.5 km grid outside `ISLAND_CLEAR_RADIUS` (450 m), with beaches, palms, huts, docks, and lighthouses.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `traffic`                   | `true`  | `src/render/scenery/traffic.ts`                                             | Working fishing fleets (2–3 stern trawlers circling grounds on a 1.8 km grid, hauling nets in rough weather), merchant cargo ships, cruise liners, VLCC oil tankers, patrol boats, and rare aircraft carriers with patrol escorts. Seen inside 5.2 km.                                                                                                                                                                                                                                                                                                                                                                  |
| `structures`                | `true`  | `src/render/scenery/traffic.ts`                                             | Hash-grid navigation buoys (CC0 buoy and lateral sea marker models, alternating; flashing beacon at night). The box-built oil rigs and wind turbines were removed; the key keeps its name so saved preferences load.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `underwater`                | `true`  | `src/render/underwater/` (`scenery.ts`, `seafloor.ts`, `UnderwaterPass.ts`) | Seafloor that follows `env.depth` (≤ 60 m: a floor at that depth with relief and the camera clamped above it; deeper: "blue water", no floor, drifting marine snow, except over the home reef at the origin, which stays visible with islands off and follows only this toggle), dense kelp forests, seagrass, coral and rocks (sway in the vertex shader), sunken trawlers and the Flight 19 TBM Avenger (shelf only), world-space animated caustics on everything, volumetric god rays toward the refracted sun (full tier, in the absorption pass), depth colour grading from the Jerlov K_d, night bioluminescence. |
| `wildlife`                  | `true`  | `src/render/scenery/wildlife.ts` & `birds.ts`                               | Dolphins bow-riding player and passerby ships, humpback whales, sea turtles, flying fish, and seabirds (gulls trailing working trawlers, plunge-diving terns, gliding albatrosses). Visible from below when submerged.                                                                                                                                                                                                                                                                                                                                                                                                  |
| `sailors`                   | `true`  | `src/render/scenery/sailors.ts`                                             | Sculpted crews (ten people for each kind of vessel, dressed from 42 parts) walking, waving, pointing and looking out on decks and bridges in fair weather. Painted billboards stand in until the pack has loaded.                                                                                                                                                                                                                                                                                                                                                                                                       |
| `planes`                    | `true`  | `src/render/scenery/planes.ts`                                              | Lost Bermuda Triangle flights (TBM Avengers, PBM Mariner, DC-3, C-54) with navigation lights and propeller discs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `hostiles`                  | `false` | `src/render/scenery/traffic.ts` & `planes.ts`                               | Opt-in encounters: a square-rigged pirate lugger (`stepHostileEncounter`: `idle → approaching → paralleling → peeling`, hard despawn at 500 m) and low two-circle recon passes (`planReconPass`).                                                                                                                                                                                                                                                                                                                                                                                                                       |

## Tier Budgets

| Tier   | Resolved from                 | Max Traffic Hulls (`TRAFFIC_BUDGET`) | Max Structure Cells (`STRUCTURE_BUDGET`) | Max Underwater Draw Calls (`UNDERWATER_BUDGET`) |
| ------ | ----------------------------- | ------------------------------------ | ---------------------------------------- | ----------------------------------------------- |
| `full` | Quality `high` / `ultra`      | 12                                   | 3                                        | 7                                               |
| `mid`  | Quality `medium` (phones)     | 8                                    | 2                                        | 3                                               |
| `lite` | Quality `low` or software GPU | 4                                    | 0                                        | 1                                               |

Underwater draws: full = seabed, plants, coral/rock, wrecks, seabed life, particles, and the god-ray shafts (one draw in the absorption pass); mid = seabed, plants, coral/rock; lite = seabed. In blue water the floor layers go: every tier draws the particles, and the full tier also draws the shafts (2 draws on full, 1 on mid and lite). Surfaced cost is 0.

Those are the draws of the simple shapes shown until the seabed sprite pack has loaded. With it, each layer is one draw per look (three plants, two rocks, five corals, two wrecks) and detail level, so the limits become `UNDERWATER_SPRITE_BUDGET`: 26 (full), 11 (mid) and 1 (lite). The materials are shared.

## Sprite packs

The figures, animals and plants are sculpted by scripts in this repository, not downloaded: `scripts/build-sprites.mjs` runs the builders in `scripts/sprites/` and writes one compressed `.glb` per pack into `public/models/`. The packs load after the first picture; until then, and if one fails to load, the older simple shapes are drawn. `scripts/check-models.mjs` keeps their sizes in budget, and [`public/models/CREDITS.md`](../public/models/CREDITS.md) lists what each holds.

Submerged extras by quality (`underwaterExtras` in `render/underwater/hullShadow.ts`; all off when surfaced):

| Setting       | Material detail (sand ripples, plant back-light, hull fouling, lit fish) | Hull shadow map | God-ray steps | Ambient occlusion | Depth of field | Plants (`MAX_PLANTS`) / fish caps |
| ------------- | ------------------------------------------------------------------------ | --------------- | ------------- | ----------------- | -------------- | --------------------------------- |
| High          | yes                                                                      | 1024²           | 12            | –                 | –              | ≤ 2800 / `MARINE_BUDGET`          |
| Ultra         | yes                                                                      | 2048²           | 20            | half-res SAO      | –              | as High                           |
| **Cinematic** | yes                                                                      | 2048²           | 32            | half-res SAO      | 16-tap gather  | doubled (≤ 5600) / caps ×2        |

Cinematic is a display preference (**Settings → Display**) that applies only at Ultra. It adds no draw calls: the denser kelp and fish are more instances on the same meshes. The depth of field (`UnderwaterDofPass`) focuses on the centre of the screen, eased over 0.3 s on the GPU, with a 12 px largest blur.

Above water the same settings shade the sea and its spray (`render/ocean/heroWater.ts`, `render/scene/particles.ts`; Low and Medium are unchanged):

| Setting       | Foam relief and sparkle | Fine ripple octaves (near, in a wind) | Bow-wave crest tilt | Surface detail texture | Spray / mist particles (`MIST_BUDGET`) |
| ------------- | ----------------------- | ------------------------------------- | ------------------- | ---------------------- | -------------------------------------- |
| High          | yes                     | 1                                     | yes                 | 256²                   | as before / 160                        |
| Ultra         | yes                     | 1                                     | yes                 | 512²                   | as before / 240                        |
| **Cinematic** | yes                     | 2                                     | yes                 | 512²                   | doubled / 480                          |

Mist adds one draw call on High and Ultra (a second spray pool); Cinematic adds none.

Ships close up follow the same settings (`render/vessel/shipDetail.ts`; Low and Medium are unchanged):

| Setting       | Rounded, worn box edges, rust streaks, wall-foot darkening | Ship ambient occlusion | Sun shadow fitted to the nearest ship | Dressed cargo ship |
| ------------- | ---------------------------------------------------------- | ---------------------- | ------------------------------------- | ------------------ |
| High          | yes                                                        | –                      | yes                                   | yes                |
| Ultra         | yes                                                        | half-res SAO           | yes                                   | yes                |
| **Cinematic** | yes, with a finer wear octave and a sharper bevel fade     | full-res SAO           | yes, tighter                          | yes                |

The dressed cargo ship (stepped accommodation with walkways and galleries, bridge wings, a banded funnel, lifeboats on davits, deck gear, lashing walkways and anchors) adds 9 draw calls on High and up; no other ship type adds any. The ship AO pass costs one vessel depth prepass and one SAO pass on Ultra, and does not run under water.

Island reefs: when `islands` is on and the sea is deep, `reefsNear` turns each island into a `ReefSource`; `floorDepthAt(x, y, envDepth, reefs)` gives a 1.5 to 4 m lagoon floor, then a 1:8 shelf (60 m deep roughly 430 m past the lagoon edge, influence ends at 600 m). The floor, plants, coral, rocks and wrecks draw only where that floor exists (`floorModeAt`); the camera clamp over a reef is `maxCameraDepthAt`. Far from every island, or with islands off, ordinary deep water is blue water with no floor (draws: particles, plus the shafts on full). The one exception is the home reef below, which stays visible with islands off. Islands start at least 450 m from the origin, so the default start gets its own **home reef** (`HOME_REEF`): a submerged seamount centred on the origin with a 21 to 27 m crest (radius 250 m), sunk further to three times the deepest hull's draft when a deeper ship is in the experiment (`homeReefCrest`), but no deeper than a 48 m crest so the reef keeps its life (a VLCC still has more than a draft of water under its keel), and flanks shelving at 1:6 into blue water by about 800 m, dressed with the same kelp, coral, rocks and the Flight 19 Avenger. It is scenery only: no island above water, so islands, traffic and navigation clear zones ignore it, and physics keeps `env.depth` (the wave field and hull hydrostatics never see it). It follows the `underwater` toggle and is independent of the `islands` toggle.

Seabed life (`render/underwater/seabedLife.ts`, full tier only): starfish, sea urchins, sea cucumbers, anemones and crabs on every floor in reach (shelves, island lagoons, the home reef), none in blue water or below 60 m. Placement is an 11 m hash grid (about one creature per 30 m² on a reef) standing each creature on the seabed as drawn, with more urchins and anemones on a reef than on open sand. They are drawn about twice life size, like the plants, so they read from the Underwater camera; up to `LIFE_CAP` (1300) creatures and reef pieces within 70 m (and `LIFE_VERTEX_BUDGET`, 260,000 vertices) are merged into one vertex-coloured mesh, rebuilt as the camera moves 10 m. Anemone tentacles sway and crabs scuttle a metre or two and stop, both closed-form in wall time in the vertex shader. One draw call.

### The reef and glow nights

On High and Ultra the reef is earthly but heightened (`render/underwater/reefLook.ts`, `glowNight.ts`; Low and Medium are unchanged, their programs pinned in `reefPins.test.ts`):

- **Reef pieces** in the seabed life mesh (no new draw): sea fans, tube sponges, brain and table corals (tables only above 25 m), soft corals, rock outcrops on reef and sand, and rare rock arches. Fans, tubes and soft corals take warm reds, oranges and purples.
- **Colour that survives the water**: the absorption pass white-balances near objects toward the water's own tint, as a diver's eye and a red-filtered camera do, holds colour in the deep, fades far water to a saturated blue rather than grey and turns sunlit shallows turquoise (`vividGrade`, the `UW_VIVID` define).
- **Sand and shallows**: 30 m patches of pale-pink coral sand, green algal film and darker rubble; caustics up to 1.6× brighter on floors shallower than 30 m; kelp rooted on rock grows half again as tall and golden-olive.
- **Night fluorescence**: from dusk (daylight under 0.6) brain and table corals glow lime, tube sponges orange, fan and anemone tips cyan or magenta and soft-coral tips magenta, as real reef fluorescent proteins do under the night's blue light. Never by day.

**Glow nights** are the rare event under water. On about one clear night in six (one in two on a calm night, wind under 5 m/s, within six clock hours of a squall over the camera) a bloom of bioluminescent plankton fills the water:

| What                 | Where it shows                                                                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| A starfield          | The speck pool fills to 1500 (no new draw) in cyan, teal, violet and magenta, gathered into drifting nebulae about 25 m across                 |
| Stirred water flares | Specks flare around a moving camera and the four nearest fish schools                                                                          |
| An indigo far water  | The absorption pass leans the far veil to deep indigo with a faint violet-teal cloud                                                           |
| A brighter reef      | The fluorescence rises from 0.6 to 2.2                                                                                                         |
| The sky from below   | On any clear night the Milky Way and the brighter stars show through Snell's window (shared `STARS_GLSL`; the sky dome's program is unchanged) |
| The sea from above   | Wakes and breaking crests flash cyan-white and the sea body glows faintly (`seaGlow`)                                                          |

Only at night (daylight under 0.35) and under cloud below 0.3; it fades over a minute as cloud comes or dawn breaks, and a page that opens on a glow night starts lit. Nights run noon to noon, counted from the page's first clock night (the renderer counts the clock's midnight wraps); which nights glow is a fixed draw per night and seed (`isGlowNight`). `RendererStats.events.glowNight` reports the eased strength (0–1) on every tier.

### Chance events in the sky

Each is scheduled by a pure function of a fixed seed and the clock, so the same moment always holds the same event, and each costs nothing while absent (`RendererStats.events` reports them). A waterspout also depends on the camera and the weather: it stands where the camera was when it formed, plus its bearing and distance, and its strength follows the weather where it stands.

| Event          | Module                                           | When                                                                                                                                                                                                 | Tiers         | Draw calls                     |
| -------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------ |
| Rainbow        | `render/sky/rainbow.ts`                          | Rain over 2 mm/h and the sun 0°–42° up; fades under cloud from 0.6 to 0.85 cover. One extra curtain stands toward the bow, opposite the sun                                                          | Medium and up | none (on the rain curtains)    |
| Shooting stars | `render/sky/meteors.ts`, `meteorLayer.ts`        | Sun 10° down with the stars out (never under a fixed sun, whose sky has none), cloud under 0.4, visibility from 10 km; about one every 40 s, more before dawn; 1 in 12 a fireball with a green train | Medium and up | 1 while a meteor is in the sky |
| Waterspout     | `render/sky/waterspout.ts`, `waterspoutLayer.ts` | A squall over 0.3 with rain over 4 mm/h and cloud over 0.6 where the spout stands; half of the 10-minute slots hold one, 2–5 minutes long, 1.5–4 km away                                             | High and up   | 1 while standing               |

Meteors and waterspouts are hidden while the camera is under water. A waterspout's weather is read where it stands, not at the camera: inside a squall's downpour visibility falls under 2 km and would hide it, so spouts are seen from the clearer air ahead of or behind a squall line.

Each cap lives in the module that enforces it (`render/scenery/traffic.ts`, `render/underwater/scenery.ts`).

## House Rules

1. **Zero physics feedback:** Scenery layers read `SceneryFrame` (`calm`, `daylight`, `hs`, `vessels`, `underwater`, `waterType`, `tier`) and export visual wake tracks (`WakeSource`) and wildlife anchors (`WildVessel`), never modifying `OceanField` or `Experiment`.
2. **Deterministic & Node-testable:** Placement, routing, weather gating, and encounter state machines are pure functions of `(ix, iy, t, calm, seed)` covered by Vitest unit tests (`traffic.test.ts`, `scenery.test.ts`, `islands.test.ts`, `wildlife.test.ts`, `birds.test.ts`, `planes.test.ts`).
3. **Instanced low-poly meshes:** Reuses parametric hulls (`src/vessel/hulls.ts`) and vertex-coloured procedural geometry with zero external textures or model assets. One `InstancedMesh` per hull class and per structure kind (10 meshes, empty ones skipped by the renderer, see "Draw calls"), plus one shared additive point pass for night lights.
4. **Deterministic routes, no teleporting:** a ship's pose is a pure function of its grid cell and the clock. `calm` only gates visibility and nets (it never rescales time), so dragging the weather slider cannot make ships jump. Routes stay inside their own 1.8 km cell, clear of the origin zone, islands and rigs; fishing fleets share one circle at even phase spacing, merchant lanes are racetracks with rounded ends, and heading is continuous round the ends (`traffic.test.ts`, "traffic route integrity").
5. **Budgets are tested against the real layers**, not just the constants: `src/render/scenery/budget.test.ts` counts hull instances and draw calls on `TrafficLayer` and `UnderwaterSceneryLayer` for all three tiers, and asserts zero underwater cost when surfaced or switched off.

## Draw calls

Traffic is one `InstancedMesh` per hull class (7: trawler, cargo, patrol, liner, tanker, carrier, pirate) and one for the buoys plus one additive points pass for night lights. Empty instanced meshes are skipped by the renderer, so a frame draws only the classes actually in view: a typical frame is 3 to 6 calls, the worst case 9. The issue's "8+ ships at 2 extra draw calls" holds when the ships share two or three classes (a fleet of trawlers plus one lane ship), but not in general.

## Default: fair-weather, quiet sea?

The issue's definition of done asks that "defaults stay a fair-weather, quiet sea". Today every family except `hostiles` ships **on** by default, including `traffic`, `structures` and `underwater`. Hostiles (pirates, recon passes) are off by default, which is the part of the plan that makes the sea less quiet. Trade-off for a decision:

- **Keep `traffic: true`** (current): the horizon is alive from the first load, the feature is visible to everyone, and the cost is bounded by the tier caps (at most 12 / 8 / 4 hulls). Ships start far away (the origin clear zone is about 630 m), but traffic is scenery only: it has no collision with the player's vessel and no avoidance, so a vessel sailed out of the clear zone can pass through a lane ship visually (nothing feeds back into physics).
- **Default `traffic: false`**: matches the issue wording literally and keeps the first-run scene minimal, but most users would never discover the feature or the wakes and wildlife it feeds (bow-riding dolphins, trailing gulls).

The default has not been changed; the setting is one line in `DEFAULT_AMBIENCE` (`src/render/scenery/types.ts`) plus the persisted-settings e2e expectation.

## Screenshots

| Traffic fleets by day                                                       | Merchant lane by day                                                               |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| ![Trawler fleet and patrol boats by day](screenshots/traffic-fleet-day.jpg) | ![Cargo ship on a deep-water lane with its wake](screenshots/traffic-lane-day.jpg) |

| Navigation lights at night                                                                  | Underwater seabed with the sunken Avenger                                                    |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| ![Trawlers with masthead and deck lamps at night](screenshots/traffic-nav-lights-night.jpg) | ![Seabed, marine snow and the sunken TBM Avenger](screenshots/underwater-seabed-avenger.jpg) |
