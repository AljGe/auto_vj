# auto-vj

Browser-native auto-VJ. It listens to live audio (microphone, system audio, a file, or
the built-in demo), tracks tempo, downbeats and meter with **Beat This! Live** running
in a Web Worker, derives macro structure (build-ups, drops, peaks, breakdowns) and micro
reactivity, and drives a **Show Director** that cuts between GLSL scenes on bar lines.
A separate output window renders the show, with beat-locked SVG **stings** on top; the
same data is broadcast as OSC for TouchDesigner, Resolume, Max and friends.

Everything runs locally. No audio leaves the machine.

## Quick start

```sh
pnpm install
pnpm dev          # http://localhost:5173
```

Pick a source in the start card, click **Open output window**, and drag that window to
the projector (click it for fullscreen). The demo source needs no audio device. If the
browser blocks the pop-up, allow pop-ups for the page and press the button again; a
closed output window is noticed and can simply be reopened.

Sources can be switched at any time; each switch stops the previous one (the microphone
is released, the analysis idles while nothing is connected). A file is analysed at
22.05 kHz but monitored at full quality through a second, device-rate audio context
started for the same output instant, so what you hear is in step with what is analysed.

The director moves between six states:

| State | Meaning |
|---|---|
| `AMBIENT` | breakdown: the kick is gone or the energy is very low |
| `GROOVE` | steady section |
| `BUILDUP` | rising tension before a drop |
| `DROP` | the one-bar impact |
| `PEAK` | the sustained high-energy section after a drop |
| `COOLDOWN` | wind-down once the energy falls |

The HUD header counts down the bars and beats to the next phrase boundary, where
sections usually change, and switches to "drop in N beats" once the director predicts a
drop. Both are estimates.

The model artefacts (`apps/web/public/models/`) are generated once:

```sh
pnpm model:export   # needs uv; clones the upstream repo at a pinned commit and runs parity gates
pnpm fixtures       # synthetic tracks + ground truth
```

`pnpm build` produces a static app in `apps/web/dist`.

## Bridge (OSC)

```sh
pnpm build && pnpm bridge
# http://localhost:8787
```

The bridge serves the built app with the cross-origin isolation headers and exposes a
WebSocket at `/ws`. In the HUD set the bridge URL (`ws://127.0.0.1:8787/ws`) and press
Connect.

| Flag | Default | Meaning |
|---|---|---|
| `--port` | `8787` | HTTP/WebSocket port |
| `--host` | `127.0.0.1` | bind address |
| `--osc` | `127.0.0.1:9000` | OSC target (`[::1]:9000` for IPv6) |
| `--static <dir>` | built app | directory to serve |
| `--allow-origin <origin>` | | extra allowed WebSocket origin; repeatable or comma-separated |
| `--token <secret>` | | require `ws://<host>:8787/ws?token=<secret>` |

Security: the bridge listens on loopback only unless `--host` says otherwise. A WebSocket
is accepted from the bridge's own origin and from the localhost dev/preview ports
(5173/4173); add others with `--allow-origin`. With `--host`, clients that send no
Origin need the token. Messages over 16 KiB close the socket. Keep the control page on
`localhost` even when the bridge is reachable on the LAN: `http://<lan-ip>:8787` is not
a secure context, so the browser offers no audio capture there. A token typed into the
bridge URL is stored with the other settings in this browser's `localStorage`.

OSC messages, sent to the target UDP port:

| Message | Address | Arguments |
|---|---|---|
| beat | `/autovj/beat` | `float beatIndex` |
| downbeat | `/autovj/downbeat` | `float barIndex` |
| tempo | `/autovj/bpm` | `float bpm` (valid tempos only, when it changes by more than 0.005) |
| bands | `/autovj/env` | `float kick, snare, mid, air` |
| state | `/autovj/state` | `string AMBIENT \| GROOVE \| BUILDUP \| DROP \| COOLDOWN \| PEAK` |
| tension | `/autovj/tension` | `float 0..1` |
| cue | `/autovj/cue` | `string name, string detail` (name up to 64 chars, detail up to 256) |
| phase | `/autovj/phase` | `float 0..1` at 50 Hz |

Cue names are `cut` (detail: scene id), `flash` (amplitude), `strobe`
(`on|off:subdivision:maxHz`), `blackout` (`on|off`) and `sting` (the section event:
`drop`, `predrop`, `buildup`, `breakdown`, `peak`, `groove`, `phrase`, or `manual` for a
sting fired by hand).

Beats and cues are sent after their `leadMs` (clamped to +-2000 ms), so an engine that
reacts on receipt lands on the beat.

## Scene shaders

A scene is a fragment-shader body in the Shadertoy convention:

```glsl
void mainImage(out vec4 outColor, in vec2 fragCoord) { ... }
```

The renderer wraps it with `#version 300 es`, `iResolution`, `iTime`, `iFrame`,
`iMouse`, `iTimeDelta`, `iChannel0..3`, `iChannelResolution`, `iChannelTime`, and the
auto-vj uniforms:

| Uniform | Meaning |
|---|---|
| `uPhase`, `uBarPhase` | beat and bar phase, 0..1 |
| `uBeat`, `uDownbeat` | decaying pulse, 1 on the beat / bar line |
| `uKick`, `uSnare`, `uMid`, `uAir` | band envelopes 0..1 (fast) |
| `uKickPulse` | peak-held kick: instant attack, ~0.2 s release |
| `uEnergy` | overall energy 0..1, smoothed |
| `uTension` | build-up tension 0..1 |
| `uState` | 0 AMBIENT, 1 GROOVE, 2 BUILDUP, 3 DROP, 4 COOLDOWN, 5 PEAK |
| `uSceneTime`, `uBpm`, `uBar` | seconds in this scene, tempo, bar index |
| `uFlow`, `uRise` | integrals of `uEnergy` / `uTension` over this scene (seconds) |
| `uBeatTime`, `uBarTime` | continuous beat / bar count; never runs backwards |
| `uPhrasePhase` | 0..1 over the current phrase (8 or 16 bars) |
| `uSinceDrop` | seconds since the last DROP (1e4 when there was none) |
| `uSection` | seconds since the director state last changed |
| `uPalette[4]` | director palette |
| `uParams[8]` | scene sliders 0..1; `uParam0`..`uParam7` are aliases |
| `uCam` | per-cut random seed |

Do not multiply a clock by a changing rate (`uSceneTime * (1.0 + uEnergy)` jumps when
the rate moves); add an integral instead: `uSceneTime + 3.0 * uFlow`.

Scene output is display-referred and may exceed 1.0: the composite blooms, tonemaps and
dithers it, so HDR highlights roll off instead of clipping.

Use **Import shader** in the Scenes card: paste a Shadertoy body, run **Compile check**
(the first three log lines are shown), pick tags, add. Write `uniform float uParam3;`
(or just use `uParam3`): the declaration is removed, the name maps to `uParams[3]`, and
each declared `uParamN` becomes a slider bound to exactly that element. A scene whose
shader fails to compile in the preview or the output window is flagged **shader failed**
in the list instead of silently rendering black.

Twenty-one built-in scenes cover ambient drift, grooves, builds, drops and peaks, from 2D
feedback and flow fields to raymarched tunnels, column fields and mirror surfaces, plus
five style pieces (`mercury`, `hyperbloom`, `acid-wave`, `y2k`, `aero`). Feedback
scenes read their own previous frame through `iChannel0`. Slider values persist per
scene; a slider that was renamed or moved by an update starts from its new default.

## Stings

A sting is a small SVG animation that plays over the picture on a section event. The
Stings card lists them: enable, **Test** (now), **Fire** (next beat), **S** (select for
the hotkey), and **edit** for triggers, preset, length in beats, size and position,
blend, glow, colour, kick pulse, every-Nth and probability.

| Trigger | Fires |
|---|---|
| `drop` | on the drop; replaces whatever sting is running |
| `predrop` | one bar before a predicted drop |
| `buildup`, `breakdown`, `peak`, `groove` | when that section starts |
| `phrase` | on every phrase boundary |
| `manual` | only by button or hotkey |

| Preset | Motion |
|---|---|
| `stamp` | scale 1.4 to 1 within an eighth, hold, fade over two beats |
| `draw-on` | strokes trace on one after another, then the fill fades in |
| `countdown` | numerals on the beats (4-3-2-1 over the pre-drop bar); needs no SVG |
| `drift` | slow float, rotate and fade |
| `pulse` | scale and opacity kick on every beat |
| `spin` | one turn per four beats |
| `glitch-in` | stepped offsets and clipping on sixteenths, then settles |

Stings are DOM above the canvas, in the output window and the preview. Their animations
never run by themselves: each frame the show clock sets their position in beats since
the event, so they follow tempo changes and land on the beat; with no tempo a beat is
0.5 s. They mirror the show (strobe, blackout, flash), blend with the picture
(`plus-lighter`, `screen` or `normal`) and can take a live director palette colour
(**tint** recolours the whole mark). Several stings on one trigger take turns; at most
three play at once.

Eight original marks are built in: Burst (drop), Countdown (pre-drop), Rings (build-up),
Prism (breakdown), Bolt (peak), Chevrons (manual), and Wave (groove) and Diamond
(phrase), which start disabled.

**Import SVG** takes a file or pasted markup, up to 200 kB and 3000 elements, with a
`viewBox` (or pixel width and height). The SVG is rebuilt from an allow-list: shapes,
groups, gradients, clip paths, masks, plain text, `<use>` of its own elements and
embedded PNG/JPEG/GIF/WebP images are kept. Scripts, event handlers, `<foreignObject>`,
links, filters, SMIL animation, external or `javascript:` references and fonts are
removed, and a `<style>` sheet's plain rules are applied to the elements they select
before the sheet is dropped. The card reports what was removed. Imports persist in
`localStorage` (1.5 MB in total).

## Hotkeys

| Key | Action |
|---|---|
| `N` | next scene |
| `B` | blackout |
| `S` | fire the selected sting on the next beat |
| `Space` | auto director on/off |
| `Left` / `Right` | visual offset -/+ 5 ms (Shift: 1 ms) |
| `Up` / `Down` | intensity +/- 0.05 |
| `O` | open the output window |
| `F` | fullscreen the control window |
| `Tab` | hide/show the HUD |

## Sync calibration

The analysis runs ~11-17 ms ahead of the beat at the capture point, but monitor and
interface buffering add latency the page cannot see. Play a track with a hard kick,
watch the kick against the beat flash, and move the **Visual offset** slider until they
line up; the value is applied to every cue, envelope and sting and persists in
`localStorage`. Enable **Beat border flash** for a border-only calibration pulse. With a
file source, calibrate with **Monitor audio** on: the monitor is aligned to the analysis
copy, so the offset you find is the output latency, as for any other source.

The output window needs no calibration against the control window: both share one clock
(`performance.timeOrigin + performance.now()`), with a ping/pong estimate as a check.

MIDI clock in and out are available from the MIDI card; clock out is disabled while
clock in is active. Clock bytes are scheduled slightly ahead and sent with their due
time as the Web MIDI timestamp, so their spacing does not depend on the page's timers.
Flash safety caps strobe rates at 3 Hz (off allows up to 8 Hz).

## Model and licence

Beat tracking and downbeat detection use **Beat This! Live** (Juhasz, Widmer, Schluter,
ISMIR 2026), MIT code and weights. The ONNX graph is a cached streaming step exported
from `beat_this_live_zero.ckpt`; `tools/model/export_model.py` asserts rotary, step and
ONNX Runtime parity before writing `apps/web/public/models/`. Some upstream *training*
files are under restricted licences; the shipped weights are MIT. `LICENSE.beat_this_live.txt`
ships next to the model.

## Checks

```sh
pnpm typecheck
pnpm test                    # core parity + behaviour, visuals, bridge OSC
pnpm build && pnpm e2e       # Playwright: latency proof, output, stings, source switching
```

`pnpm e2e` uses a fake microphone fed with `tools/fixtures/edm128_48000.wav`; the
output and sting tests drive the demo source and save screenshots to
`apps/web/e2e-artifacts/`. The sting timing, preset and picker maths
(`e2e/stings-unit.spec.ts`) run in Node under the same runner; the SVG sanitiser needs a
DOM and is tested in the browser.

On NixOS/WSL, point `AUTOVJ_CHROMIUM` at a Chromium that Playwright can launch
(e.g. the `chromium` in the Nix profile); the config then switches the browser to
Mesa's lavapipe ICD so software WebGL initializes despite the WSL Vulkan setup:

```sh
AUTOVJ_CHROMIUM=$HOME/.nix-profile/bin/chromium pnpm e2e
```
