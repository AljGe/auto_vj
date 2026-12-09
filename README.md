# auto-vj

Browser-native auto-VJ. It listens to live audio (microphone, system audio, a file, or
the built-in demo), tracks tempo, downbeats and meter with **Beat This! Live** running
in a Web Worker, derives macro structure (build-ups, drops, peaks, breakdowns) and micro
reactivity, and drives a **Show Director** that cuts between GLSL scenes on bar lines.
A separate output window renders the show, with beat-locked SVG **stings** on top; the
same data is broadcast as OSC for TouchDesigner, Resolume, Max and friends, and rendered
to a WLED bar over UDP realtime.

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

The control window keeps a monitor column on the left that stays in view while the
panels scroll: the preview with the scene on air, tempo, state, the countdown, tension,
and the transport buttons (next scene, next style, blackout, auto director, intensity).
Below 900 px it becomes a bar pinned to the top.

The monitor counts down the bars and beats to the next phrase boundary, where
sections usually change, and switches to "drop in N beats" (with the director's
confidence) once it forecasts a drop at 50 % or more. Both are estimates. The same
forecast drives `uDropIn`, `uDropConf` and `uAnticipation` in the scenes and
`/autovj/forecast` over OSC; the composite pulls the frame in (closer, tighter vignette,
less colour) over the last four bars before a confident drop.

Meter and bar phase come from a forward filter over the model's downbeat activation on
every beat (`packages/core/src/clock/meterFilter.ts`), restricted to 3/4 and 4/4.

## Dedicated GPU mode

The GPU card in the HUD switches the beat model to WebGPU on the high-performance
adapter, with its streaming caches kept on the GPU (only the two logits are read back
per frame), and offers supersampled render scales (1.5, 2). It also picks the
checkpoint:

| Model | Notes |
|---|---|
| Zero (default) | 128-wide, 5 s context, predicts ~40 ms ahead; the director is tuned to it |
| Live | 128-wide, 10 s context, predicts one frame ahead |
| Large | 512-wide, 10 s context; best downbeats on the fixtures, borderline on the CPU (~18 ms of a 20 ms frame) |

Render scale sets the resolution of the scenes and bloom; the final composite always
runs at the display's native size. With Adaptive resolution on (the default) the scale
is a ceiling: the output window lowers the scene resolution, down to 0.5, when frames
would miss the display refresh (from GPU timer queries where the browser has them, else
from frame times), and raises it again between transitions. The HUD shows the scale in
use under Output.

Both settings apply on reload ("Reload to apply"). Without a WebGPU adapter, or when a
model was never exported, the worker falls back to wasm / the Zero model and the card
says why. The Large model (81 MB) is not in the repository:

```sh
pnpm model:export --variant large   # also: --variant live
```

The model artefacts (`apps/web/public/models/`) are generated once:

```sh
pnpm model:export   # needs uv; clones the upstream repo at a pinned commit and runs parity gates
pnpm fixtures       # synthetic tracks + ground truth
```

`pnpm build` produces a static app in `apps/web/dist`.

## Bridge (OSC and WLED)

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
| `--wled <host[:httpPort]>` | | also render the show to a WLED bar over UDP realtime |
| `--wled-leds <n>` | detected | LEDs to drive (read from `/json/info` when omitted) |
| `--wled-udp <port>` | detected | WLED realtime UDP port (21324 when detection fails) |
| `--wled-fps <n>` | `40` | frames per second sent to the bar (WLED's own limit is about 43) |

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
| palette | `/autovj/palette` | `float r0,g0,b0, r1,g1,b1, r2,g2,b2, r3,g3,b3` (four stops, 0..1) |
| mod | `/autovj/mod` | `float zoom, contrast, saturation, bloom` |
| style | `/autovj/style` | `string` style set id, on change (empty: all scenes) |
| forecast | `/autovj/forecast` | `float beatsToDrop, float confidence` (64 and 0 when no drop is forecast) |
| cue | `/autovj/cue` | `string name, string detail` (name up to 64 chars, detail up to 256) |
| phase | `/autovj/phase` | `float 0..1` at 50 Hz |

Cue names are `cut` (detail: scene id), `flash` (amplitude), `strobe`
(`on|off:subdivision:maxHz`), `blackout` (`on|off`) and `sting` (the section event:
`drop`, `predrop`, `buildup`, `breakdown`, `peak`, `groove`, `phrase`, or `manual` for a
sting fired by hand).

Beats and cues are sent after their `leadMs` (clamped to +-2000 ms), so an engine that
reacts on receipt lands on the beat.

### WLED

Point the bridge at a WLED device and it renders the show to the bar over WLED's UDP
realtime protocol (DRGB, or DNRGB above 490 LEDs):

```sh
pnpm bridge --wled 192.168.1.141
```

The bridge reads the LED count and realtime UDP port from the device's `/json/info` at
startup; `--wled-leds` and `--wled-udp` override them when the device is unreachable or
behind a non-default HTTP port (`--wled host:8080`). The bar follows the scenes: the
director's four palette stops become the wash, chase and kick colours, crossfaded over
one bar; the scene's style set picks the motion (warehouse bars, light-lab waves,
extinct sparkles, inner-landscape orbits, fossil-record confetti, a stable family for
imported scenes); and each cut's transition effect leaves a short marker (a wipe, a
glitch flicker or a flash). On top of that it keeps the beat chase, centre-out kick
pulse, snare accents, downbeat flash, tension warming and the strobe, blackout, flash
and sting cues. WLED's own brightness stays the master: set it on the device to the
level you want. The device returns to its own effect two seconds after the last packet,
so stopping the bridge is safe. The device must be reachable from the bridge host on the
realtime UDP port (21324 by default).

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
| `uDropIn` | beats until the forecast drop, counting down continuously (64 when none) |
| `uDropConf` | 0..1 confidence in that forecast |
| `uAnticipation` | 0..1 ramp over the last 4 bars before a forecast drop, scaled by its confidence; 0 after it |
| `uPalette[4]` | director palette |
| `uParams[8]` | scene sliders 0..1; `uParam0`..`uParam7` are aliases |
| `uCam` | per-cut random seed |

Do not multiply a clock by a changing rate (`uSceneTime * (1.0 + uEnergy)` jumps when
the rate moves); add an integral instead: `uSceneTime + 3.0 * uFlow`.

Scene output is display-referred and may exceed 1.0: the composite blooms, tonemaps and
dithers it, so HDR highlights roll off instead of clipping.

### Transitions

Every crossfade runs through a transition effect: modern VJ ones (dissolve, luma fade,
film burn, ripple, swirl, kaleidoscope, glitch, whip pan, zoom punch, slices, pixelate,
iris, light wipe), classic slideware ones (cube, flip, doors, page curl, crumpled
paper, shatter, blinds, checkerboard) and extinct novelty ones, the **Donk** family (star
wipe, heart wipe, newspaper spin, tube off, dial-up, goo, meteor, hypno spiral, jelly). The director picks smooth ones for its bar-long
crossfades (breakdowns, cooldowns, style changes) by state, and avoids repeating the last
three. With **Beat transitions on phrase cuts** on (the default), groove and peak phrase
cuts become one-beat punch transitions that start on the bar line; drops always cut
hard. In the Transitions card, click a name to cut to the next scene through it now,
over the **Fire length**, and untick it to keep the director from picking it; **all** and
**none** under a family name do that for the whole family.

A transition is one fragment program (`packages/visuals/src/transitions.ts`) that mixes
the outgoing slot (`texA`) into the incoming one (`texB`) at linear progress
`uProgress`, with `uSeed` (per cut) and `uPalette`. It must return exactly A at 0 and
exactly B at 1; `apps/web/e2e/transitions.spec.ts` checks that for every effect and
writes a contact sheet to `e2e-artifacts/transitions.png`.

The Scenes card shows a rendered thumbnail of every scene, filterable by style set.
Hover a thumbnail to see that scene live, driven by the current music; click it to cut
to it at once (the auto director carries on from there, so switch it off to
hold a scene). **edit** opens the scene's sliders under its row; the checkbox decides
whether the director may pick the scene.

Use **Import shader** in the Scenes card: paste a Shadertoy body, run **Compile check**
(the first three log lines are shown), pick tags, add. Write `uniform float uParam3;`
(or just use `uParam3`): the declaration is removed, the name maps to `uParams[3]`, and
each declared `uParamN` becomes a slider bound to exactly that element. A scene whose
shader fails to compile in the preview or the output window is flagged **shader failed**
in the list instead of silently rendering black.

Twenty-four built-in scenes cover ambient drift, grooves, builds, drops and peaks, from 2D
feedback and flow fields to raymarched tunnels, column fields and mirror surfaces, plus
five style pieces (`mercury`, `hyperbloom`, `acid-wave`, `y2k`, `aero`) and three night
landscapes (`portal`, `lumen-stag`, `omen`). Feedback scenes read their own previous
frame through `iChannel0`. Slider values persist per scene; a slider that was renamed or
moved by an update starts from its new default.

### Style sets

Every built-in scene belongs to one or more style sets (`styles` on the scene,
`STYLE_SETS` in `packages/core/src/director/styles.ts`). The director picks scenes only
from the current set and pulls the palette towards the set's own colours.

| Set | Scenes | Look |
|---|---|---|
| Inner Landscape | `portal`, `lumen-stag`, `omen`, `deep` | biospiritual night photography: a radiant opening in the clouds over a suburban treeline, a stag made of light, a forest fire under meteors |
| Extinct Futures | `aero`, `y2k`, `hyperbloom`, `mercury`, `plasma`, `acid-wave`, `horizon`, `optik` | Frutiger Aero, Y2K chrome, hyperbloom, acid house, outrun, op-art |
| Fossil Record | `meteor-season`, `memphis`, `homepage` | dinosaurs under a meteor shower, Memphis confetti, a Web 1.0 page with a beat hit counter |
| Light Lab | `nebula`, `kaleido-feedback`, `ink-flow`, `optik`, `deep`, `ridgeline`, `plasma`, `burst-particles` | abstract; director palette untouched |
| Warehouse | `tunnel`, `corridor`, `laser-fans`, `fracture`, `starfield-warp`, `riser-rings`, `burst-particles`, `blocks`, `ridgeline` | club geometry in red, amber and UV |

**Style** in the Show card: **Auto** moves to the next set at a breakdown once the set has
run 32 bars, or at a groove, cooldown or ambient phrase cut after 64 bars; never inside a
build, drop or peak, so a build and its drop share one look. **All** ignores the sets;
a set's name pins it. **Next style** (`Y`) steps on at once in Auto. Imported scenes
form their own set, `imported`. Sets with no enabled scene are skipped.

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
| `wordart` | swoops in out of the screen in fake 3D, sways every two beats, swoops away |
| `marquee` | crawls across the picture from right to left |
| `bounce` | hops on every beat, squashed on the beat and stretched on the way up |
| `pop-in` | each top-level element of the SVG pops in after the last, with an overshoot |
| `newspaper` | spins in from a dot over up to two beats, holds, then drops away |

Stings are DOM above the canvas, in the output window and the preview. Their animations
never run by themselves: each frame the show clock sets their position in beats since
the event, so they follow tempo changes and land on the beat; with no tempo a beat is
0.5 s. They mirror the show (strobe, blackout, flash), blend with the picture
(`plus-lighter`, `screen` or `normal`) and can take a live director palette colour
(**tint** recolours the whole mark). Several stings on one trigger take turns; at most
three play at once.

Three mantra stings (`Mantra: door`, `held`, `sky`) ship disabled: enable them for a line
of text drifting in on breakdowns, taking turns with the other breakdown stings.

The **Extinct pack** (`apps/web/src/stings/extinct.ts`, ids `ext-*`) ships enabled:
dead slang, lost manners, faded affirmations and Web 1.0 lines (Talk to the hand, As if!,
Much obliged, Live Laugh Love, Under construction, Best viewed in 800x600, a visitor
counter...), a sauropod, a meteor and a tombstone, spread over every section event, set
in Comic Sans, Papyrus, Impact, Courier New, Brush Script, Jokerman and friends. The
fonts are local font stacks only: where a font is not installed (Comic Sans and Papyrus
usually are not on Linux) the browser's cursive, fantasy or serif fallback is used, and
`textLength` keeps every line its designed width. **All on** / **All off** above the list
switches the whole pack.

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
| `Y` | next style set (Auto only) |
| `B` | blackout |
| `S` | fire the selected sting on the next beat |
| `Space` | auto director on/off |
| `Left` / `Right` | visual offset -/+ 5 ms (Shift: 1 ms) |
| `Up` / `Down` | intensity +/- 0.05 |
| `O` | open the output window |
| `F` | fullscreen the control window |
| `Tab` | hide/show the panels (the monitor column stays) |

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

The **WLED offset** slider shifts only the bar, in the same direction: positive delays
it, negative advances it. Use it to align the bar's flashes with the music independently
of the projection. **WLED brightness** scales the bar in software (0-100%); the device's
own brightness still applies on top.

MIDI clock in and out are available from the MIDI card; clock out is disabled while
clock in is active. Clock bytes are scheduled slightly ahead and sent with their due
time as the Web MIDI timestamp, so their spacing does not depend on the page's timers.
Flash safety caps strobe rates at 3 Hz (off allows up to 8 Hz).

## Model and licence

Beat tracking and downbeat detection use **Beat This! Live** (Juhasz, Widmer, Schluter,
ISMIR 2026), MIT code and weights. The ONNX graphs are cached streaming steps exported
from `beat_this_live_zero.ckpt` (and, with `--variant`, `beat_this_live.ckpt` and
`beat_this_live_large.ckpt`); `tools/model/export_model.py` asserts rotary, step and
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
