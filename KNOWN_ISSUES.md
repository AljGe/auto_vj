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
- A real GPU: frame rates are unmeasured. On software WebGL at 640x360 the scenes
  rewritten in the December 2026 visual pass cost 14-40 ms a frame against 15-24 ms for
  the older ones; `ridgeline`, `starfield-warp` and `blocks` (32-40 ms) are the most
  likely to need render scale 0.75 on weak integrated graphics, then `corridor` and
  `horizon`.
- The rewritten scenes (`plasma`, `tunnel`, `ridgeline`, `blocks`, `riser-rings`,
  `starfield-warp`, `fracture`) and the five style scenes in `scenes/styles.ts`
  (`mercury`, `hyperbloom`, `acid-wave`, `y2k`, `aero`; 12-28 ms) were judged on stills and eight-frame sequences driven by
  a synthetic 128 BPM envelope, not in motion against real audio. `fracture` and `blocks`
  brighten a large part of the frame on every kick; this is outside the strobe cap and
  was not measured against a flash-safety limit.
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
- The HUD countdown runs to the next phrase boundary, not to a known section change,
  until the drop forecast reaches 50 %.
- The drop forecast (`dropAt`/`dropConf`, `uAnticipation`) is a rule on top of the
  director's build state: the next phrase (or half-phrase) boundary, confidence from
  tension and build stage. It is asserted on `edm128` only (points at bar 24 with >= 0.5
  from bar 20). A build that does not drop on a boundary pulls the anticipation in and
  lets it go; the composite's pull (zoom, vignette, desaturation) was judged on two
  stills, not in motion.
- With MIDI clock in, beats reuse stale features; that path was not tested with the new
  director. A rare off-phase re-anchor there bumps the bar index without a bar start.
- Snare hits (`takeSnareHit()`) are detected and discarded.

## Timing

- Meter and bar phase come from `MeterFilter`, which only knows 3/4 and 4/4. Measured
  against the old downbeat voting on the fixtures: `edm128` beats with a wrong meter
  66 -> 0, reported bar starts on a true downbeat 63 % -> 94 %; `dnb174` 85 % -> 84 %;
  `waltz90` 25 % -> 9 % (the model puts its waltz downbeat one beat after the annotated
  one, and the filter follows the model). The director still counts in beats.
- The demo and a downbeat seen under MIDI clock in carry no activation and still use the
  old voting path.
- MIDI clock out: when a beat lands later than the grid predicted, its tick has already
  gone out at the predicted time (up to 20 ms in the tests).
- If the model is persistently slower than real time, the backlog is dropped and the
  stream restarts about every 0.5 s. Bounded, but degraded; watch `backlog` in the HUD.

## Visuals and stings

- The Extinct additions (December 2026) were judged on stills only: the nine Donk
  transitions on the 7-step contact sheet, the Extinct sting pack on a static sheet and
  two scrubbed frames, the Fossil Record scenes (`meteor-season` 8.4 ms, `memphis`
  3.3 ms, `homepage` 0.9 ms at 640x360 on lavapipe) on six-frame sheets and a live
  preview frame. None was seen in motion against real audio or on a real GPU.
- `meteor` and `crt-off` brighten a small area once per transition (impact glow, the
  collapsed line and dot); `memphis` holds a large near-white field; the
  `meteor-season` drop glow fades over about 6 s. None was measured against a
  flash-safety limit.
- The Extinct pack ships enabled on every section event, so the original marks now take
  turns with it (Burst plays on one drop in six). Its fonts (Comic Sans, Papyrus,
  Impact, Jokerman...) are local stacks only and were never seen installed: the test
  machine rendered the cursive/fantasy/serif fallbacks. `textLength` stretches a
  fallback to the designed width, which can look squeezed.
- The nine Donk transitions joined the director's pool, so about a third of cuts
  can now be novelty effects; there is no per-style weighting (e.g. Donk only in
  Fossil Record). Use **none** under Donk in the Transitions card to exclude them.
- `pop-in` animates at most 24 top-level elements of an imported SVG; a top-level
  element with a `transform` attribute is wrapped in a group so the animation does not
  replace it.

- `aero` mixes a fixed aqua and lime half-and-half with the director palette, so it
  follows palette changes less than every other scene. `hyperbloom` is written to
  overexpose; at high energy its flowers wash towards white.
- The Inner Landscape scenes (`portal`, `lumen-stag`, `omen`; 12-20 ms a frame on software
  WebGL at 640x360, composite included) were judged on stills after 3-5 s of a synthetic
  128 BPM envelope, not in motion against real audio. `omen` lands a bright impact on the
  horizon on every drop and a large meteor head on every bar line; neither goes through the
  strobe cap and neither was measured against a flash-safety limit. The stag's stride is
  locked to two beats and does not change with tempo beyond that.
- The mantra stings use the system serif font (Georgia, then Times New Roman); their look
  depends on what the machine has installed and was not judged by eye.
- Style sets: the cycling rule (breakdown after 32 bars, phrase cut after 64) is covered by
  unit tests only and was not tuned on real sets of tracks. With a pinned set, a set whose
  scenes lack a state's tag falls back to any scene of the set (an ambient scene can carry
  a drop). `pipeline.test.ts` runs with an empty catalog, so styles are not exercised
  there. The palette tint is a fixed blend weight per set and was judged on stills only.
- Transitions (`packages/visuals/src/transitions.ts`, 21 effects) were judged on a
  contact sheet of two synthetic letter cards at seven progress steps and on one live cube
  in the demo, not in motion against real audio. Cost on software WebGL at 640x360 is
  0.2-0.8 ms for most, 2.8 ms for `zoom` (14 taps) and 5.1 ms for `shatter` (50
  candidate pieces a pixel); real GPUs unmeasured. The pass adds one RGBA16F target at
  scene size and runs only while a cut is in progress.
- Phrase-cut punch transitions start on the bar line, so the new scene fully lands up to
  a beat later; the effects put their switch point at 0.4-0.5 of the way. Starting them
  ahead of the boundary would need the director to commit to the cut a beat early.
- `zoom` brightens the frame by up to 1.6x at its switch point and `iris`, `wipe`,
  `burn` and `slices` draw HDR edge glows. These are once per cut, outside the strobe
  cap, and were not measured against a flash-safety limit.
- Transition picks are random within the state's pool; there is no link yet between the
  effect and the music (e.g. glitch on snare rolls, slower curls at lower energy).
- OSC `cut` cues still carry only the scene id; the transition id is not sent.
- `transitionsOff` and `phraseFx` are new `ShowSettings` fields; `pipeline.test.ts`'s
  PEAK phrase-cut check now selects all post-drop cuts instead of hard ones (same timing
  assertion, plus a check that each is a one-beat transition).
- Stings are a DOM overlay: they sit outside bloom, feedback and chromatic aberration.
  Rasterising them into the GL pipeline (and exposing them to scenes as a texture) is
  not implemented.
- Running stings do not survive closing and reopening the output window.
- A click on a scene thumbnail is a hard cut (`director.cutTo`); the auto director keeps
  running and may cut away at the next phrase. There is no "hold this scene" short of
  switching the auto director off.
- Scene thumbnails are stills taken after 1 s of a synthetic 124 BPM groove, in the
  palette of each scene's first tag and first style set, not the live palette; only the
  hovered tile is live. They use a third WebGL context in the control window and compile
  every scene again, disabled ones included. Building all 24 stills takes about 8 s at
  3 frames per 33 ms tick. At 12 frames per tick the output window's sting clock stalled in
  `stings.spec.ts` on software WebGL, so the budget is a guess; cost on a real GPU and its
  effect on the output window's frame rate were not measured.
- Slider labels and defaults changed in the rework; saved values were migrated to
  `autovj.settings.v2` and some reset.
- `grid-floor`, `spectrum-bars` and `strobe-wedges` were replaced by `ridgeline`, `blocks`
  and `fracture`. Saved enable flags and slider values for the old ids are ignored, and
  external OSC mappings keyed on those `cut` details no longer fire.
- No Content-Security-Policy on the pages. Imported SVG is rebuilt from an allow-list,
  but a CSP would be sensible defence in depth; it was left out because it risks
  breaking the Vite dev server and the ONNX wasm loader.
- The file source is held in memory twice (analysis copy and full-rate monitor copy).

## Bridge

- A control page served from `http://<lan-ip>:8787` is not a secure context, so audio
  capture does not work there; keep the control page on localhost.
- OSC goes out as plain messages with `setTimeout` lead compensation, not as bundles
  with time tags.

## Dedicated GPU mode and the larger models

- Never run on a real GPU. On the test machine WebGPU is SwiftShader (software): about
  690 ms a step, far from real time. `e2e/gpu-parity.spec.ts` shows the GPU path with
  device-resident KV rings matches the reference logits within 5e-3 over 48 frames (the
  ring only wraps after 256; a separate test checks the GPU row copy across a wrap); speed, `powerPreference` adapter choice and the 1.5x/2x render scales are
  unmeasured. The first run of `e2e/gpu.spec.ts` after a build failed once (cause not
  captured); three runs since passed.
- Live and Large through the whole pipeline on the fixtures (Node, ONNX Runtime CPU,
  one thread): beat F 0.905/0.827/0.944 (Live) and 0.981/0.938/0.944 (Large) against
  0.982/0.967/0.914 (Zero) for edm128/dnb174/waltz90; downbeat F on edm128 0.806 (Live),
  0.971 (Large), 0.853 (Zero). With Live the director never takes the `edm128` drop; with
  Large it takes it one beat late and enters the breakdown three bars late. The director
  is tuned to Zero, which announces beats ~40 ms earlier. These scores were taken with the
  sliding-window graphs; the ring-cache graphs agree with them to 2e-5 in the export gates,
  but the F-scores were not re-run for Live and Large.
- For the 512-frame models the export compares against upstream's cached path over 256
  frames only (upstream trims its caches to 256); the full-sequence model is the gate.
- The Large ONNX graph (81 MB) is not committed; `pnpm model:export --variant large`.
- A Live or Large graph exported before the ring caches is refused at load with a
  re-export message; the worker reports it and does not fall back to Zero.
- Model and backend change only on reload.

## Performance (measured December 2026)

Measured on this machine (WSL, Node, one thread); single runs vary 2-3x, so old and new
were interleaved over three rounds. Nothing here was measured in a browser or on a real
GPU. Budget 20 ms a step.

- KV caches are rings now: the graph only reads them and returns the new rows, which the
  runner writes in place (`copyBufferToBuffer` on WebGPU). Rotary tables are built once
  a step and the RMS norm fuses; Live went from 975 to 652 nodes and 11.6 to 5.1 ms of
  kernel time. Step p50 / p99, old -> new:

  | | ONNX Runtime CPU | onnxruntime-web wasm |
  |---|---|---|
  | Zero | 5.7 / 10.3 -> 2.9 / 5.0 ms | 8.9 / 12.1 -> 5.9 / 8.4 ms |
  | Live | 9.4 / 21.2 -> 3.4 / 5.0 ms | 15.1 / 27.0 -> 8.5 / 19.3 ms |
  | Large | 20.9 / 33.5 -> 11.0 / 15.6 ms | 29.0 / 64.2 -> 17.9 / 24.3 ms |

  Zero's new reference logits differ from the old by at most 7e-5 over the three
  fixtures, with identical beat and downbeat times.
- Every input cache is still copied into the wasm heap on each run (onnxruntime-web has
  no persistent wasm-side tensors): 7.9 / 15.8 / 25.2 MB a step.
- Dedicated GPU mode: with ~650 small kernels a step, dispatch and the per-step logits
  readback likely dominate on a real GPU; `enableGraphCapture` is not used.
- More wasm threads did not help (sliding-window graphs): 4 threads made Zero 3x and Live
  2x slower, Large equal. Not re-measured on the ring graphs.
- Large: Gemm is the largest share of its step; int8 weights are untried (needs beat F
  re-checked).
- A model slower than real time drops 0.5 s of audio; there is no multi-frame catch-up
  graph.
- Adaptive resolution (`RenderScaleController`): scenes and bloom render at a scale the
  output window picks, the composite at native size; a scale change resamples feedback
  history. Covered by simulated-load unit tests and one e2e run on software WebGL, where
  Chromium exposes timer queries and the scale went to the 0.5 floor. Never run on a real
  GPU, so oscillation, the 300 ms shrink delay and the 2 s grow delay are untuned; the
  frame-time fallback (no timer queries) was only simulated. The 20 ms refresh cap means
  a display slower than 50 Hz is read as missed frames.
- The composite now always runs at native resolution, so a render scale below 1 no
  longer shrinks it; on a 4K or HiDPI screen with a weak GPU that fixed cost is
  unmeasured.
- Both slots still render at full scene scale during a crossfade (the cost doubles at
  cuts and drops); the controller shrinks if that overloads and grows back only after
  the transition. Every slot keeps two RGBA16F targets even without feedback.
- `env` goes to the output window at ~172 Hz against ~60 fps; the mel filterbank
  multiplies a dense 513x128 matrix and the FFT is complex-input (both < 1 % of budget).

## Feel features (December 2026)

Implemented in `packages/core/src/features/` and wired through the pipeline and the
director: EBU R128 loudness (`loudness.ts`), chroma and key (`chroma.ts`), groove
(`groove.ts`), bar novelty (`novelty.ts`) and a valence/arousal proxy (`mood.ts`).
The director uses them only for slow changes: palette hue from the key, saturation and
bloom from arousal, contrast and zoom from energy, a phrase anchor on a novelty peak,
and a strobe gate when pulse clarity is very low.

- Verified only by unit tests on synthetic signals and by the three fixtures through
  the real model. No real-music evaluation set yet; thresholds are not tuned on
  techno, house, DnB, trance or acoustic material.
- Key detection is profile-based (Krumhansl-Schmuckler). Relative major/minor and
  octave errors are expected; the estimate is smoothed over ~8 s, switches after two
  beats, and reports unknown when the chroma is flat or the margin is small.
- Mood is a feature proxy, not a trained model. Valence is the weak axis; treat it as
  a slow prior. A small embedding model (MusiCNN/OpenL3/YAMNet) or MERT/MusicFM at low
  cadence is the next step if the proxy is too coarse.
- Novelty is a causal bar-level self-similarity check, normalised against the track's
  own history. It is not a trained boundary detector; All-in-One/SongFormer remain
  offline-only options for file mode.
- Groove syncopation is a 16-step metric-weight proxy, not the full LHL index. Swing
  and microtiming are read from onset phases and beat-period spread.
- Loudness runs on the 22.05 kHz analysis copy; the monitor's full-rate copy is not
  metered separately.
- Meter is still restricted to 3/4 and 4/4; 5/4, 6/8 and 7/8 are not handled.

## Research directions (December 2026), not implemented

- An evaluation set from real music: DJ library exports (rekordbox/Serato beat grids,
  downbeats and hot cues on drops), EDM-98 section labels, Harmonix/GTZAN beats; score
  beat/downbeat F, boundary hit rate within a bar and drop latency in beats.
- Tempo inside the filter (a full bar-pointer model over tempo and position at frame
  rate, as in BeatNet), with CASM-style local tempo constraints, instead of the EMA clock.
- A phrase (hypermeter) layer in the same filter. Bar novelty is now evidence for the
  anchor, but the anchor rules and the guessed anchor at track start remain.
- A small causal structure model (labels intro/build-up/drop/breakdown/outro, "change in
  k bars") trained on pseudo-labels from offline All-In-One/SongFormer/EDMFormer and
  run per bar in the worker, to replace the forecast rule.
- Bar embeddings and self-similarity beyond the current novelty check, so a second
  build is expected to last as long as the first.
- Kick/snare/hat heads on the Beat This! Live backbone, so bass notes stop counting as
  kicks and snare hits are used; real-time stem separation (HS-TasNet, RT-STT) as a
  dedicated-GPU option.

## Tests and tooling

- The root vitest config does not include `apps/web`; its pure-logic tests run inside
  Playwright (`e2e/stings-unit.spec.ts`).
- e2e needs `AUTOVJ_CHROMIUM` on NixOS/WSL (see README).
- `e2e/control.spec.ts` "microphone input tracks the synthetic EDM track" is flaky on
  software WebGL: the tempo did not settle within 0.8 BPM in 45 s in 4 of 5 runs
  (2 of 2 with the previous scene set, 2 of 3 with the current one). The output and
  source-switching specs each failed once in a full run and passed when re-run.
  With the style scenes added it failed 2 of 3 more runs, once on the step-time bound
  (median p95 23.3 ms against 23.2 ms).
