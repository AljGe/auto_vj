# AGENTS.md

Browser auto-VJ: live audio → beat tracking in a Web Worker → Show Director → GLSL
scenes in a separate output window, plus MIDI clock and an OSC bridge. Read `README.md`
for usage and `KNOWN_ISSUES.md` before claiming something works.

## Layout

| Path | What |
|---|---|
| `packages/core` | Pure TS, no DOM: mel front end, model step, beat clock, features, Show Director, `ShowPipeline` |
| `packages/visuals` | `ShowState` (pure per-frame state), WebGL2 `Renderer`, built-in scenes, shader import |
| `apps/web` | Control HUD (React), analysis worker, audio capture, output window, stings overlay |
| `apps/bridge` | Node WebSocket → OSC + WLED bridge, serves the built app |
| `tools/model`, `tools/fixtures` | Model export (Python/uv) and synthetic test tracks with ground truth |

`packages/core/src/director/types.ts` is the message protocol shared by every package.
Change it additively; consumers must tolerate new union members.

## Commands

```sh
pnpm install
pnpm dev                 # http://localhost:5173
pnpm -r typecheck
pnpm test                # vitest: packages/** and apps/bridge/** only
pnpm build
AUTOVJ_CHROMIUM=$HOME/.nix-profile/bin/chromium pnpm e2e   # needs a build first
```

- `packages/core/test/pipeline.test.ts` runs the real ONNX model on the fixtures
  (about 25 s per track). Its state-timeline and drop-timing assertions are the
  regression guard for the director: do not loosen them to make a change pass.
- `apps/web` is not in the vitest config. Keep its logic in pure modules and cover it
  from Playwright (`apps/web/e2e/*-unit.spec.ts` for Node-side checks).
- GLSL errors are silent at runtime. After touching a shader, compile and render it in
  a real WebGL2 context (the e2e Chromium) and look at the screenshot.

## Conventions

- All times crossing a boundary are control-wall seconds (`performance.timeOrigin`-based).
  Beats are announced 11-17 ms before they sound, so `director.onBeat(N)` sees the
  features of beat N-1; anything that must land on the beat goes through the
  per-quantum fast path (`director.onAudio`).
- Cues carry `at`; the visual offset is applied in exactly one place
  (`ShowPipeline.forward`).
- Scenes are Shadertoy-style `mainImage` bodies. Never multiply a clock by a changing
  rate (`uSceneTime * uEnergy`); use the integrated uniforms (`uFlow`, `uRise`,
  `uBeatTime`). A test enforces this. Output is HDR and tonemapped by the composite.
- Flash safety: strobe rates never exceed the cue's `maxHz` (3 Hz with safety on).
  `ShowState` enforces the cap; keep it that way.
- Imported SVG becomes live DOM. Every path from SVG text to DOM goes through
  `apps/web/src/stings/sanitize.ts`.
- Everything runs locally: no third-party network requests, analytics or external assets.
- One short doc comment at the top of a file; no narrating comments. No planning
  documents in the repo.

## Working rules

- Tuning rests on three synthetic fixtures. State measured numbers, and say when a
  change is unverified on real audio, MIDI or GPU hardware.
- Record anything left open in `KNOWN_ISSUES.md`.
- Commit only when asked; do not push or create remotes without being asked.
- Delete temporary test files (`packages/core/test/tmp_*`) before finishing.
