<div align="center">

<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/readme/hero-mobile.svg"/>
  <img src="docs/assets/readme/hero.svg" alt="Wind-driven spectra synthesise a chopped sea surface through four FFT cascades; ships integrate hull pressure in 6-DOF; gauges, spectra and statistics measure the response. Wave Laboratory." width="100%"/>
</picture>

# Wave Laboratory

[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](tsconfig.json)
[![Three.js / WebGL 2](https://img.shields.io/badge/Three.js-WebGL_2-2DD4BF?style=for-the-badge)](src/render)
[![Deterministic](https://img.shields.io/badge/sea-deterministic_seed-38BDF8?style=for-the-badge)](docs/PLAN.md)

[![1693 tests, unit and validation (Vitest)](https://img.shields.io/badge/tests-1693-informational)](#quickstart)
[![Live demo](https://img.shields.io/badge/demo-live_on_Pages-6C63FF)](https://exios66.github.io/wave-laboratory/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](src/ui)
[![Node](https://img.shields.io/badge/node-%E2%89%A5_22-339933?logo=node.js&logoColor=white)](package.json)
[![MIT](https://img.shields.io/badge/license-MIT-0EA5E9)](LICENSE)

**[Live demo](https://exios66.github.io/wave-laboratory/)** · **[Quickstart](#quickstart)** · **[The physics](#the-physics)** · **[Using the lab](#using-the-lab)** · **[Project layout](#project-layout)** · **[Docs](#documentation)**

</div>

---

## What this does

A real-time, scientifically grounded **3D ocean-wave sandbox** — and a working
seakeeping laboratory. Build a sea state from oceanographic wave spectra, drop
ships into it, and measure how they handle the waves with lab-grade
instruments. Every experiment is **deterministic**: the same experiment file
always produces the same sea, the same weather and the same ship response.

<div align="center">
<img src="docs/assets/readme/stats.svg" alt="11 parametric hull designs from a lifeboat to a Nimitz-class carrier; hull pressure integration over up to 280 water columns; four FFT cascades synthesize the surface from 1 km swell to centimetre ripples; 1693 unit and statistical physics tests." width="100%"/>
</div>

It runs entirely in your browser: a React 19 UI, a fixed-step physics kernel in
a Web Worker, and a Three.js/WebGL 2 renderer — no server, no install step
beyond `pnpm install`. The unit suite covers dispersion, spectra, hydrostatics,
flooding and mooring physics; a longer statistical validation suite checks the
simulator's distribution-level behaviour.

## The physics

<details open>
<summary><b>Waves — five spectral families</b></summary>

JONSWAP, Pierson–Moskowitz and Bretschneider spectra, the TMA finite-depth
correction, fetch-limited wind seas (Hasselmann et al. 1973) and regular Airy
waves. Directional spreading is Mitsuyasu, cos-2s or Donelan–Banner. A uniform
surface current Doppler-shifts the whole sea and sets the ships. The dispersion
relation includes finite depth and surface tension. The surface is synthesised
from four FFT cascades (1 km swells down to centimetre ripples) with choppy
(Lagrangian) displacement.

</details>

<details>
<summary><b>Rogue waves — focused groups and the Peregrine breather</b></summary>

A NewWave focused group (Tromans et al. 1991) can raise a Draupner-class crest
at a chosen place and time inside any sea. The Peregrine breather is the other
classic model: a regular deep-water swell that grows one crest three times its
amplitude, then forgets it.

</details>

<details>
<summary><b>Steep and shallow waves — Stokes 5, cnoidal, solitary</b></summary>

Regular waves can follow Fenton's fifth-order Stokes theory or, in shallow
water, the cnoidal solution of the Korteweg–de Vries equation; a solitary wave
rolls through a basin as a single hump.

</details>

<details>
<summary><b>Second-order waves — sharper crests in random seas</b></summary>

Waves in a real sea push on each other: crests get sharper, troughs flatter and
the water sinks a little under a group of high waves. Switch on second-order
waves in an irregular sea and the ships, the gauges and the picture all get them.

</details>

<details>
<summary><b>Basins — dam breaks, beaches, shoals and harbours</b></summary>

Add a walled basin and its water is solved on a grid, with the shallow-water
equations or a Boussinesq model that keeps short waves right. It can start as a
dam break or a sloshing tank, run a wave up a beach, bend waves over a shoal or
let the open sea into a harbour. Ships and gauges inside feel that water.

</details>

<details>
<summary><b>Coasts — reefs and islands the ships can feel</b></summary>

Turn the home reef or the islands into a coast and the sea shoals, shelters and
breaks by the local depth, for the ships and in the picture alike. A ship that
meets the bottom goes aground.

</details>

<details>
<summary><b>Weather — from calm to hurricane</b></summary>

Gusts drawn from the von Kármán turbulence spectrum and carried downwind as
moving patches; squall fronts with a wind jump, veer and downpour; rain, cloud,
fog and lightning. A wind sea can follow the weather so the sea builds and
turns with the wind, and whitecap coverage follows Monahan's law. One-click
situations go from calm to hurricane.

</details>

<details open>
<summary><b>Ships — 6-DOF rigid bodies</b></summary>

Forces come from pressure integration over the instantaneous wetted hull
(hydrostatics + Froude–Krylov), sampled on up to 280 water columns, plus added
mass, radiation and viscous damping, propulsion, rudder and autopilot. Wind
acts on every hull through its frontal and side areas, and the square-rigged
pirate ship sails on the wind alone, bracing and reefing as the wind changes.
The Bermuda-rigged sloop yacht trims its main and jib to the apparent wind,
heels, makes leeway that its fin keel resists and points about 40° off the
true wind.

The **11-hull parametric library** runs from an 8.5 m SOLAS lifeboat and a
15 m power catamaran (two demihulls and a bridge deck lofted as one closed
mesh — very high GM/B, righting arm peaking near 20° heel as the weather hull
lifts clear) to a 330 m VLCC oil tanker and a 333 m Nimitz-class aircraft
carrier, with the analytic box barge and Wigley-I hull as validation targets,
a feeder container ship, a stern trawler, a patrol boat and a cruising sloop.
A 70 m diesel-electric submarine runs at periscope depth: fully submerged and
neutrally buoyant, held at the ordered keel depth by bow and stern hydroplanes
and a ballast tank while the swell heaves and pitches her.

Slamming, green water and capsize are detected; a collision or heavy slam can
breach a watertight compartment that floods through the hole, costing
stability (free surface) and eventually sinking the ship. A ship can drop
anchor (or start moored to a buoy): an elastic catenary chain pulls at the
bow, she weathervanes into the wind, and the anchor drags if the load beats
its holding. The hull you see is lofted more finely than the physics mesh,
with antifouling below the waterline, deck cargo and a foam wake that does not
feed back into the forces. A loading setting (light ballast to overloaded)
sets the displacement, and the ship floats at the matching draft.

</details>

## Highlights

### What you see is what the ships feel

The GPU renderer inverse-FFTs the **same h₀ amplitudes the CPU physics uses**.
On each new sea it compares a texel with the CPU transform and logs an error
if they disagree; the browser tests fail when that error appears. The
instruments then prove the response: wave gauges, vessel motion recorders,
Welch spectra, zero-crossing statistics, motion-sickness incidence and CSV
export. The **Response** tab sweeps a ship through regular waves and plots her
heave, pitch and roll against wave period.

### Look inside, compare and automate

- **Cross-section** (<kbd>X</kbd>) cuts the sea open and shows the pressure or
  the speed of the water below, with drifting particles that trace the orbits.
  On a phone its settings fold into the colour scale; tap it to open them.
- **Split screen** (<kbd>S</kbd>) runs another version of the scene beside
  yours, on the same clock and camera: linear waves, a lighter or deeper ship,
  no coast, the other basin model, or the scene as it was when you pinned it.
- **Schedule** makes things happen at set times: the wind rises, a wave system
  grows, the weather turns, a ship gets an order, a rogue wave arrives.
- **Script** runs your own experiments in JavaScript, in the app or with
  `pnpm lab`, and gives a table, a chart and a CSV file.

<details>
<summary><b>Underwater view — Snell's window, depth-graded light</b></summary>

|                                                                                  |                                                               |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| ![Looking up into Snell's window](docs/screenshots/underwater-snells-window.jpg) | ![A hull from below](docs/screenshots/underwater-hull.jpg)    |
| ![Oceanic I water](docs/screenshots/underwater-oceanic-i.jpg)                    | ![Coastal 9 water](docs/screenshots/underwater-coastal-9.jpg) |

The Underwater camera hangs a few metres below the surface (scroll to change
the depth, drag up to look into Snell's window) and works with or without
vessels. Any camera that dips below the waves switches to the underwater look
automatically, with a live depth badge. Light fades per colour with depth
following the water type's K_d (red first in clear water, blue first in
turbid coastal water); from below, the surface shows the rippled sky inside
the 48.6° window and a mirror outside it, and hulls are seen from beneath.

The seafloor follows the experiment's water depth: a rippled floor with kelp
forests, seagrass, coral and rocks in 60 m or less. In deep water the floor
rises under the start as a submerged home reef (scenery only) and around
islands as a lagoon and a shelving reef with coral, kelp, rocks and wrecks,
while open blue water has a depth gradient and drifting marine snow. Animated
caustics, god rays toward the refracted sun and a depth colour grade complete
the look. With Wildlife on (Settings → Ambience) there is marine life too:
schools of baitfish, reef fish around coral and wrecks, tuna, rays and
jellyfish that glow at night, all instanced and budgeted per quality tier.

</details>

<details>
<summary><b>View, post-processing and overlays</b></summary>

Orbit, top, follow, bridge and underwater cameras. Drag to orbit and scroll or
pinch to zoom. Overlays colour the surface by elevation, slope, breaking and
foam, Jacobian, orbital velocity (with arrows), dynamic pressure or energy. Settings → Post-processing switches on bloom (sun, sun glint, lightning),
film grain and a vignette. They draw through an HDR target with ACES tone
mapping applied once at the end; bloom is automatic on medium quality and
above, but off on phones and software rendering.

</details>

<details>
<summary><b>World — a seeded seascape</b></summary>

A seeded, deterministic seascape that never disturbs the physics: island
chains and lighthouses, working fishing fleets (trawlers hauling nets),
merchant lanes with liners, cargo ships and tankers, patrol boats and
navigation buoys, plus seabed, kelp, coral,
wrecks and marine snow when you dive. Everything is deterministic from the
world seed and throttled to 4–12 hulls by device tier. Opt in under
Settings → Scenery to a pirate lugger that shadows you and a low recon pass.
See [`docs/AMBIENCE.md`](docs/AMBIENCE.md).

</details>

<details>
<summary><b>Phones and accessibility</b></summary>

The 3D view fills the top half in portrait (side by side in landscape). A
Scene / Inspector / Data switcher shows one panel at a time; the header keeps
Presets and a More menu for the rest. Touch targets are at least 44 px, except
the camera controls drawn on top of the view, which stay shorter so they do
not cover the sea.

Keyboard operable throughout, screen-reader labelled, WCAG 2.2 AA contrast,
light and dark themes, reduced-motion aware. Accessibility is checked with
axe on desktop and phone-sized viewports.

</details>

## Quickstart

> [!NOTE]
> **Verified locally:** the suite runs `1693 passed (178 files)` on Node 22 with
> `pnpm`; `pnpm dev` serves at [http://localhost:5173](http://localhost:5173)
> and `pnpm build` produces the Pages build.

Requires **Node ≥ 22** and a browser with WebGL 2.

```bash
git clone https://github.com/Exios66/wave-laboratory.git
cd wave-laboratory
pnpm install
pnpm dev          # http://localhost:5173
```

| Command                                        | What it does                                                                       |
| ---------------------------------------------- | ---------------------------------------------------------------------------------- |
| `pnpm dev`                                     | Development server with hot reload                                                 |
| `pnpm build`                                   | Type-check and build to `dist/`                                                    |
| `pnpm test`                                    | Unit tests (physics, analysis, schema, simulation)                                 |
| `pnpm validate`                                | Longer statistical physics validation suite                                        |
| `pnpm test:e2e`                                | Browser tests on desktop, Pixel 7 and iPhone 14 viewports (run `pnpm build` first) |
| `pnpm lab file.js`                             | Run a lab script without the app (see [Scripts](#scripts))                         |
| `pnpm lint` / `pnpm typecheck` / `pnpm format` | Code quality                                                                       |
| `pnpm check`                                   | Format, lint, typecheck, unit tests and build in one go                            |
| `pnpm deploy:pages`                            | Build the site into `docs/` and commit it (Pages serves `main` / `docs`)           |

> [!TIP]
> GitHub Actions runs `pnpm check` on every pull request and on `main`, and checks each
> pull request description against the template. Browser tests (`pnpm test:e2e`) run
> locally. Dependabot proposes updates once a month, minor and patch releases grouped
> into one pull request.

## Using the lab

1. Pick a **preset** or start a **new** experiment — 26 built-in presets (plus
   3 secrets) include a moderate sea with a container ship, a rogue wave
   meeting a ship, a hurricane with a tanker and a carrier, a pirate ship on a
   beam reach, a squall line, a North Sea winter storm, a Southern Ocean swell
   plus wind sea, a Wigley hull in a regular-wave tank, a box barge in beam
   seas, a catamaran and a trawler in beam seas, TMA swell in shallow water,
   a Peregrine breather, a reef lagoon with surf on its ring, calm harbour
   ripples, a storm that builds on a schedule, a dam break, a wave running up a
   beach, waves bending over a shoal, and a harbour entrance.
2. In the **Scene** panel, add wave systems, vessels, wave gauges, a basin and
   scheduled events. Select
   anything to edit it in the **Inspector**: it shows the WMO sea state (from
   Hs rounded to the nearest centimetre), Beaufort wind, and model-validity
   warnings. Select **Weather** to pick a situation (calm to hurricane, squall
   line, fog bank) or tune gustiness, squalls, rain, cloud, visibility and
   lightning. Drag the edges of the 3D view to resize panels, hide a panel
   from its header, or press <kbd>V</kbd> to give the ocean the rest of the
   window (playback stays on a strip). On a phone the 3D view has the screen: **View** opens
   its cameras and tools, and the tabs below open the panels (tap again to fold them away).
   Tapping a vessel or gauge
   opens the inspector.
3. Use the **dock** to play, pause, step or change speed, and to view time
   series, spectra and statistics. Chart legends sit under each plot.
   Statistics can be exported as CSV. **Response** measures the selected ship's
   heave, pitch and roll against wave period, from the heading you choose.
4. **Save** the experiment as JSON, or **share** it as a link. Theme and
   graphics quality are in **Settings** (also under the phone More menu).

A few secrets are hidden in the lab; old gamers and oceanographers will find
them first. Press <kbd>?</kbd> in the app for all keyboard shortcuts. On a
phone, drag with one finger to orbit and pinch with two fingers to zoom.

### Scripts

The **Script** tab in the dock has examples to start from. A script builds a
scene (or takes the one that is open), runs it as fast as the computer can, and
reports:

```js
lab.clear();
lab.ocean.add(jonswap({ hs: 4, tp: 10, dir: 0 }));
const ship = lab.ships.spawn('trawler');
for (const heading of range(0, 180, 45)) {
  lab.reset();
  ship.setHeading(heading);
  lab.run({ seconds: 60, settle: 20 });
  lab.report.add({ heading, 'roll rms': ship.stats.roll.rms });
}
lab.report.plot('heading', 'roll rms');
```

The same file runs in a terminal. A script that does not call `lab.clear()`
starts from the scene you give it, a preset or a saved experiment:

```bash
pnpm lab sweep.js --csv sweep.csv
pnpm lab motions.js --preset north-sea-storm --json motions.json
```

> [!WARNING]
> In the app a script cannot reach the network, your saved data or the page.
> `pnpm lab` has no such protection: a script there can do whatever Node can, so
> run only scripts you trust.

## Project layout

```
src/
  core/         maths, RNG, fixed-step clock, units
  schema/       versioned experiment format (Zod) and presets
  ocean/        dispersion, spectra, spreading, cascades, CPU FFT field
  vessel/       hull geometry, hydrostatics, hydrodynamics, wind loads, sails, control
  weather/      gusts, squalls, rain, lightning and weather presets
  instruments/  signal analysis (PSD, statistics, MSI)
  script/       the `lab` scripting API and its worker
  sim/          simulation kernel, schedule, Web Worker, client
  render/       Three.js/WebGL 2 renderer (GPU FFT ocean in render/ocean, vessels, cameras)
  ui/           React application
  test/         shared test fixtures
docs/           plan, physics reference, architecture, and the built Pages site
e2e/            Playwright browser tests
scripts/        deploy-pages.mjs (publishes the build into docs/), fetch-models.mjs (CC0 scenery models),
                build-sprites.mjs (sculpts the sprite packs), lab.mjs (`pnpm lab`),
                check-bundle.mjs and check-models.mjs (size budgets run by `pnpm run check`)
index.html      Vite entry point
```

Unit tests sit next to the code they cover (`*.test.ts`); the longer physics
validation suite uses `*.validation.ts`. Tooling configuration (TypeScript,
Vite, ESLint, Playwright) is in the usual root files, and Prettier's settings
live in `package.json`.

### README artwork

The hero and capability strips are generated, deterministic SVGs (design
system **wave-v1**, the constellation family):

```bash
python3 docs/assets/readme/generate.py           # rebuild the three SVGs
python3 docs/assets/readme/generate.py --check   # drift check (no writes)
```

## Documentation

- [`docs/PLAN.md`](docs/PLAN.md) — the plan
- [`docs/PHYSICS.md`](docs/PHYSICS.md) — the physics reference
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — architecture
- [`docs/AMBIENCE.md`](docs/AMBIENCE.md) — the ambient world

## Deploying the live demo (from `main`, no Actions)

The demo is the production build committed into [`docs/`](docs/) on **`main`**,
beside the markdown notes. The repository root holds only source and
configuration; `index.html` there is the Vite entry point used by `pnpm dev`
and `pnpm build`.

1. `pnpm deploy:pages` builds the app and commits `docs/index.html`,
   `docs/404.html`, `docs/assets/` and `docs/.nojekyll` on the current branch.
   `--dry-run` builds the site into a temporary folder and changes nothing in
   the repository. Merge that commit to `main`.
2. Pages source: **Settings → Pages → Deploy from a branch → `main` → `/docs`**.

The site is served at https://exios66.github.io/wave-laboratory/. The build
uses relative paths, so it also works from any other static host or sub-folder.

## License

[MIT](LICENSE) — © Exios66.

The scenery models in `public/models/` (rocks, the buoy and lateral sea marker, lifebuoys, the hut lanterns and crates, and the pirate tall ship) are CC0 assets from
[Poly Haven](https://polyhaven.com); see [`public/models/CREDITS.md`](public/models/CREDITS.md).
