# Architecture

```
                    ┌──────────────────────── main thread ────────────────────────┐
  experiment JSON ─▶│ ui/store (Zustand) ──revision──▶ ui/runtime ──▶ SimClient   │
                    │      ▲    ▲                         │  ▲            │        │
                    │      │    └── frame / telemetry ────┘  │ postMessage│        │
                    │  React UI                    render/LabRenderer ◀───┘        │
                    └───────────────────────────────────────────┬─────────────────┘
                                                               │ load / advance / command
                    ┌──────────────────────── sim worker ───────▼─────────────────┐
                    │ sim/Simulation ── ocean/OceanField (CPU FFT, 128² × 3)       │
                    │                 ├─ vessel/* (6-DOF, pressure integration)    │
                    │                 └─ Recorder (fixed-rate samples)             │
                    └──────────────────────────────────────────────────────────────┘
```

## Principles

- **One source of truth for the sea.** `ocean/cascades.ts` generates the spectral amplitudes
  h₀(k) deterministically from the experiment (seeded per cell). The worker evaluates them on
  the CPU for physics, and sends the same amplitudes to the GPU (`ocean/gpuData.ts`).
  `render/ocean/GpuOcean.ts` evolves and inverse-FFTs them with the same sign and normalisation
  as `ocean/fft.ts` (`render/ocean/ifftPasses.ts` is the CPU mirror of those passes). On each
  new sea the renderer reads one texel back and compares it with the CPU transform; a mismatch
  is `console.error`, which `e2e/app.spec.ts` fails on. Devices without 32-bit float render
  targets use 16-bit half-float and skip that readback.
- **Fixed timestep, deterministic.** Physics advances in exact steps of `experiment.timestep`.
  The main thread only says how much simulated time should pass. The `SimClient` keeps at most
  one request in flight, so a slow machine runs slower than real time (and says so) instead of
  queueing up work.
- **The renderer draws the physics state.** Each `SimFrame` carries its time `t`. The GPU ocean
  is evaluated at that `t`, so the vessels sit on exactly the waves that move them. Bow spray
  (GPU particles, flight evaluated in the vertex shader) and the foam wake are visual only; they are not added back into the hull forces.
- **Edits are documents.** Every change goes through `store.updateExperiment`. It validates
  against the Zod schema, records undo history and, for structural changes, bumps the
  `revision`, which reloads the worker. Live orders (heading, speed, helm) go straight to the
  worker as commands.
- **Contracts between modules** are plain TypeScript interfaces: `vessel/api.ts`,
  `render/api.ts` and `sim/types.ts`. Only `src/render` imports Three.js.
- **The 3D view.** `render/LabRenderer.ts` owns cameras (orbit, top, follow, bridge), vessel
  meshes, gauge buoys, picking, and one-finger orbit / two-finger pinch. A lost WebGL context
  (a phone tab sent to the background) is rebuilt in `GpuOcean.restore()`. Phone-sized screens
  and software GPUs use a coarser ocean mesh; visual FFT resolution still comes from
  `ui/deviceProfile.ts` and does not change the physics grid.
- **Power.** `ui/framePacer.ts` limits the frame rate (display preference `frameCap`: auto, no
  limit, 60 or 30 fps). Auto caps to 30 fps while the Battery Status API reports the device
  unplugged. Skipped refreshes do no work at all, and the next drawn frame advances the
  simulation by the whole gap. The resolution governor aims just under the cap, so a capped frame
  rate never reads as too slow. Nothing is drawn while the tab is hidden or the 3D view is out of
  sight (an `IntersectionObserver` on the canvas), though the simulation keeps running.
- **Post chain.** `render/post/PostStack.ts` draws the scene into a half-float target (with a
  depth texture for later passes), then runs bloom (threshold 1.2, so only the sun disc, the sharp
  sun glint and lightning glow), an optional vignette and film grain pass, and a final output pass
  that applies exposure, ACES filmic tone mapping and sRGB once. The `uSunHdr` uniform lifts those
  highlights above 1.0 only while bloom is on. With every effect off, or without half-float
  colour buffers, the renderer draws straight to the canvas as before. On the full tier the HDR
  target is multisampled (up to 4x), because the canvas MSAA does not reach off-screen targets;
  the light tier (phones, software GPUs) has no MSAA either way. The settings are display
  preferences (`wave-lab:display`), resolved against the device and quality in
  `resolvePostSettings`, not part of the experiment.
- **Underwater view.** The renderer has no CPU ocean height, so the main thread sends the camera
  position with each `advance`/`step` message (`cameraProbe`, only while the camera is low enough
  to matter) and the worker answers with `SimFrame.cameraSurface` (`OceanField.surface`: η and
  its rate), which the renderer carries forward by `etaT · dt`. `render/underwater/optics.ts`
  holds the pure helpers (Snell angle, per-channel attenuation, in-scatter colour, hysteresis,
  clamp, depth linearisation). After the camera update `LabRenderer` decides `underwater` for
  every camera mode, then (after `updateWeather`, which resets fog each frame) applies it: the
  ocean shader shades the underside (`uUnderwater`: refraction into Snell's window, total
  internal reflection outside it, dark foam), `UnderwaterPass` in `PostStack` applies
  `c·e^(−K_d·d) + inscatter·(1 − e^(−K_d·d))` from the depth texture and forces the chain on even
  with every effect off, and the scene fog and rain are switched off. Without half-float targets
  it falls back to a scalar `FogExp2` from the green-channel K_d. Submerged extras by quality
  (`underwaterExtras`): from High a hull-only shadow map along the refracted sun
  (`hullShadow.ts`, vessel meshes on layer 3) carves the god rays and darkens the caustics; on
  Ultra `UnderwaterAoPass` adds half-resolution ambient occlusion ahead of the absorption pass;
  on Cinematic `UnderwaterDofPass` blurs by depth after it, reading the scene depth from the
  composer's first buffer and copying its result back (neither swaps buffers).
- **Ambient world.** Decorative scenery is a stack of `SceneryLayer`s updated once per frame with
  a read-only `SceneryFrame` (`calm`, `daylight`, `hs`, vessel positions, `underwater`,
  `waterType`, `tier`); nothing a layer does feeds back into the ocean or the hull forces.
  Placement is a seeded hash grid, so islands, fishing grounds, shipping lanes, navigation
  buoys, kelp patches and wrecks are the same wherever you look from and are unit-tested without
  WebGL (`traffic.test.ts`, `scenery.test.ts`, `islands.test.ts`). `traffic.ts` exports its live
  hulls as `WakeSource`s (so a passing trawler leaves a Kelvin wake) and as `WildVessel`s (so
  dolphins bow-ride it and gulls trail its stern); underwater, `underwater/scenery.ts` adds a
  pooled seabed, instanced kelp/coral, wrecks and marine snow in 1–4 draw calls by tier.
  Budgets are per tier (`SceneryTier`, resolved from the device-capped quality) and live with the
  module that enforces them: `TRAFFIC_BUDGET` / `STRUCTURE_BUDGET` in `traffic.ts`,
  `UNDERWATER_BUDGET` in `underwater/scenery.ts`. Pirates and low recon passes exist but are
  opt-in (`AmbienceSettings.hostiles`, default off) and hard-despawn beyond 500 m. See
  `docs/AMBIENCE.md`.

## Performance budget (defaults)

| Work                                             | Where          | Cost              |
| ------------------------------------------------ | -------------- | ----------------- |
| CPU ocean snapshot (3 cascades × 6 FFTs of 128²) | worker, 20 Hz  | ~15 ms            |
| Vessel step incl. water sampling                 | worker, 120 Hz | < 1 ms per vessel |
| GPU FFT (4 cascades, 256²) + ocean shading       | GPU            | a few ms          |
| UI + charts (throttled to 4 Hz)                  | main           | < 2 ms            |

## Accessibility

- Landmarks: header, scene navigation, main (3D view), complementary (inspector) and the
  playback/data region; plus skip links.
- All controls have programmatic labels and units. Numeric inputs pair a slider with a text
  box. Invalid input is announced with `role="alert"`.
- Composite widgets follow the WAI-ARIA Authoring Practices: tabs, radio groups, menu buttons
  and modal dialogs on native `<dialog>`.
- The 3D view is keyboard operable (arrow keys, + and −, Home). Everything it shows is also
  available as text (inspector readouts, statistics tables).
- Colour tokens meet WCAG 2.2 AA in both themes. Chart and overlay palettes are colour-blind
  safe. `prefers-reduced-motion` disables UI animation.
- Scrollable scene, inspector and chart panes are keyboard-focusable.
- On viewports under 900 px the scene, inspector and dock share one grid cell. Only the panel
  named by `data-mobile-panel` is shown. `e2e/mobile.spec.ts` covers a Pixel 7 and an iPhone 14
  (portrait and landscape): no horizontal overflow, touch editing, the More menu, and axe.
- `e2e/app.spec.ts` runs axe-core (WCAG 2.0/2.1/2.2 A and AA) on the live desktop app, in both
  themes and with a dialog open. Tests pin `locale: 'en-US'` because headless Chromium can
  report `en-US@posix`, which `Intl.NumberFormat` rejects; `src/main.tsx` also falls back to
  `en-US` if that happens.
- There is no GitHub Actions workflow. `pnpm test`, `pnpm validate` and `pnpm test:e2e` run
  locally. Playwright uses SwiftShader so the WebGL 2 ocean runs without a GPU.
