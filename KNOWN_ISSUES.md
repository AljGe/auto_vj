# Known issues and open work

State after the review and rework of December 2026. Everything here is either not
fixed, not implemented, or implemented but never verified outside the test rig.

## Never verified on real hardware

All checks ran on three synthetic fixtures, software WebGL (lavapipe) and fake audio
devices in Chromium.

- Real audio devices: microphone, system-audio capture, audible sync between the
  full-rate file monitor and the 22.05 kHz analysis copy (`getOutputTimestamp()` and
  the 2 s drift re-sync path).
- Real MIDI ports: timestamped clock out, clock in.
- A real GPU: frame rates are unmeasured. `corridor` and `horizon` are the scenes most
  likely to need render scale 0.75 on weak integrated graphics.
- `KHR_parallel_shader_compile`: exercised only with a faked extension. Without the
  extension a cut to a scene that is not yet compiled still blocks.
- Fullscreen on a second display, the blocked-pop-up path, browsers other than
  Chromium.
- Sting blend modes (`plus-lighter`, `screen`) and palette tint were not judged by eye.
- The output/control clock fallback to ping/pong (only the `timeOrigin` path was seen).
- The worker/page clock-origin correction was inferred from the spec, not measured.

## Director and structure detection

- All thresholds are tuned on three synthetic fixtures, and only `edm128` has sections.
  Expect to retune on real, annotated tracks (techno, house, DnB, trance, dubstep).
  There is no such evaluation set yet.
- Two drop types still land one beat late: a build that keeps its kick right up to the
  drop, and a breakdown return whose kick is no harder than the earlier groove's. On
  mastered music the second case will be common.
- A breakdown with no groove before it never produces a drop.
- A false drop is possible when a build's kick drops out for two beats and returns
  without it being the drop. The state is retracted, but the cut and flash already sent
  cannot be recalled.
- Build-up detection is about 2.75 bars late on `edm128` (bar 18.75, truth 16): the
  first two build bars are indistinguishable from a groove.
- Bass notes count as kicks ("a low transient occurred"). A kickless build is protected
  only by the bar-line rule and a 3 dB margin.
- `breakdown`, `groove` and `buildup` stings fire 1-2 beats after the musical event.
- The 16-bar phrase rule has unit tests only; phrase anchors at track start are a guess.
- The HUD countdown runs to the next phrase boundary, not to a known section change.
- With MIDI clock in, beats reuse stale features; that path was not tested with the new
  director. A rare off-phase re-anchor there bumps the bar index without a bar start.
- Snare hits (`takeSnareHit()`) are detected and discarded.

## Timing

- The beat clock reports `edm128` as 2/4 for about 16 bars. The director works around
  it (counts in beats); the clock itself is not fixed.
- MIDI clock out: when a beat lands later than the grid predicted, its tick has already
  gone out at the predicted time (up to 20 ms in the tests).
- If the model is persistently slower than real time, the backlog is dropped and the
  stream restarts about every 0.5 s. Bounded, but degraded; watch `backlog` in the HUD.

## Visuals and stings

- Stings are a DOM overlay: they sit outside bloom, feedback and chromatic aberration.
  Rasterising them into the GL pipeline (and exposing them to scenes as a texture) is
  not implemented.
- Running stings do not survive closing and reopening the output window.
- `pipeline.setActiveScene(id)` exists in core but is not wired: there is no way for the
  operator to pick a specific scene directly, only "next scene".
- `spectrum-bars` Mirror is still a stepped slider. Slider labels and defaults changed
  in the rework; saved values were migrated to `autovj.settings.v2` and some reset.
- No Content-Security-Policy on the pages. Imported SVG is rebuilt from an allow-list,
  but a CSP would be sensible defence in depth; it was left out because it risks
  breaking the Vite dev server and the ONNX wasm loader.
- The file source is held in memory twice (analysis copy and full-rate monitor copy).

## Bridge

- A control page served from `http://<lan-ip>:8787` is not a secure context, so audio
  capture does not work there; keep the control page on localhost.
- OSC goes out as plain messages with `setTimeout` lead compensation, not as bundles
  with time tags.

## Tests and tooling

- The root vitest config does not include `apps/web`; its pure-logic tests run inside
  Playwright (`e2e/stings-unit.spec.ts`).
- e2e needs `AUTOVJ_CHROMIUM` on NixOS/WSL (see README).
