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
the projector (click it for fullscreen). The demo source needs no audio device. The
output window opens without an opener, so the browser runs it in its own process: work
in the control window (the HUD, previews, thumbnail compiles) cannot stall its frames.
If no output window connects within a few seconds (a blocked pop-up), the HUD says so:
allow pop-ups for the page and press the button again. A closed output window is
noticed and can simply be reopened; pressing the button while one is connected brings
it to the front.

**Input** in the start card picks what Microphone captures (the browser's default
otherwise); the choice is saved. The best source is a line feed from the mixer or DJ
controller through an audio interface: no room sound, no feedback, and a fixed latency
far below the path from speakers to a microphone. Take it from a second output (booth or
the other master) rather than putting the interface between the controller and the sound
system, so the show's sound does not depend on the laptop. Set the interface to 48 kHz.
Both channels of a stereo input are captured and mixed to mono. A saved input that is not
connected is reported as an error instead of falling back to another microphone. After
switching from a room microphone to a line feed, run the Sync wizard again: the analysis
now hears the music before the speakers play it.

Sources can be switched at any time; each switch stops the previous one (the microphone
is released, the analysis idles while nothing is connected). The analysis audio context
runs at the device rate and its capture worklet downsamples to the model's 22.05 kHz
itself: a 22.05 kHz context would make the browser resample the microphone, which costs
about 10 ms of latency and as much jitter. A file is monitored through a second,
device-rate audio context started for the same output instant, so what you hear is in
step with what is analysed.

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
mood (valence and arousal bars, key and relative energy), and the transport buttons
(next scene, next style, blackout, auto director, intensity). Below 900 px it becomes a
bar pinned to the top.

Mood, key, groove and section novelty are slow features: they update once per beat or
bar, are smoothed, and only tint the palette and the state tables. They never drive a
beat-locked cue. Loudness is EBU R128 (momentary, short-term, gated integrated, LRA,
PLR); `energy` is the short-term loudness normalised to the track's own range, so a
quiet recording and a loud master read the same.

The monitor counts down the bars and beats to the next phrase boundary, where
sections usually change, and switches to "drop in N beats" (with the director's
confidence) once it forecasts a drop at 50 % or more. Both are estimates. The same
forecast drives `uDropIn`, `uDropConf` and `uAnticipation` in the scenes and
`/autovj/forecast` over OSC; the composite pulls the frame in (closer, tighter vignette,
less colour) over the last four bars before a confident drop.

Meter and bar phase come from a forward filter over the model's downbeat activation on
every beat (`packages/core/src/clock/meterFilter.ts`), restricted to 3/4 and 4/4.

## Dedicated GPU mode

The GPU card in the HUD offers supersampled render scales (1.5, 2), lets the output keep
full-size photos in a 768 MiB image cache (otherwise photos are capped at 2048 px in
256 MiB) and runs the Large model on WebGPU, with its streaming caches kept on the GPU
(only the two logits are read back per frame). Zero and Live always run on the CPU
(wasm): on WebGPU they are bound by kernel dispatch, and on native Windows they fell
behind even on an RTX 3080 (21.9 ms a step against a 20 ms budget, beats 200 ms late;
wasm takes 6-8 ms). The output window picks its quality from the GPU it runs on
(dedicated, integrated or software; shown in the card), with or without this mode. The
card also picks the checkpoint:

| Model | Notes |
|---|---|
| Zero (default) | 128-wide, 5 s context, predicts ~40 ms ahead; the director is tuned to it |
| Live | 128-wide, 10 s context, predicts one frame ahead |
| Large | 512-wide, 10 s context; best downbeats on the fixtures, borderline on the CPU (~18 ms of a 20 ms frame) |

Render scale sets the resolution of the scenes and bloom; the final composite runs at
the canvas size: the display's native size on a dedicated GPU, at most one pixel per
CSS pixel and at most 1920x1080 on integrated graphics (a 4K projector is upscaled by
the browser), and at most 640x360 with software rendering, which is also capped at
30 fps unless a frame-rate cap is set. With Adaptive resolution on (the default) the scale
is a ceiling: the output window lowers the scene resolution, down to 0.4, when frames
would miss the display refresh (from GPU timer queries where the browser has them, else
from frame times), and raises it again between transitions. A 24 or 30 Hz projector is
recognised after a few seconds and its whole, longer frame is used as the budget. The
HUD shows the scale in use and the display refresh the output measured under Output.
**Frame-rate cap** (off, 120, 60, 30, 24) draws fewer frames than the display shows: on a
laptop it saves GPU and battery and gives every frame more time, so the scale can stay
higher. On a 240 Hz screen, 120 keeps heavy scenes at full scale while the fast refresh
still keeps the wait for the screen short. **Previews** off stops the control window's live preview and scene
thumbnails, which otherwise compile and draw scenes on the same GPU as the output.
The output loads the active style set's images ahead of their first cut. The HUD
warns when the output, the beat model or the beat timing is falling behind and says
what to change.

Shaders compile in the background, four at a time, with the active style set first;
every transition is compiled after the scenes (the eight most used ones before the output
reports warm), and a cue starts compiling its transition as soon as it arrives, so a cut
does not compile on the frame it lands. A frame that did compile a shader is left out of
the adaptive resolution's GPU timing. On integrated graphics the output keeps at most one
frame queued on the GPU, which took 16-28 ms off the 95th-percentile latency in tests. A
discrete GPU gets two: at one, a hybrid laptop's GPU idles between frames, the driver keeps
it at its lowest clocks and heavy scenes drop to every other refresh.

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

## Windows: one-click launcher

The repo stays in WSL; a small Windows launcher starts it and opens the browser on
the chosen GPU. Install it once from WSL:

```sh
pnpm windows:install
```

That copies the launcher to `%LOCALAPPDATA%\auto-vj` and creates **auto-vj**,
**auto-vj dev** and **auto-vj tunnel** shortcuts on the Desktop and in the Start Menu.
Double-click **auto-vj** to build the app, start the bridge in WSL and open the HUD.
The tray icon opens the HUD, Stage Mode and the VJ remote, shows the logs folder,
starts/restarts or stops the show. **auto-vj dev** starts Vite with HMR instead (the
HUD at `http://localhost:5173`), so edits in WSL show up live. **auto-vj tunnel** is
the same show-mode launch with `-Tunnel`, so the guest QR uses trycloudflare; it needs
`cloudflared` in WSL. Re-run `pnpm windows:install` after updating to create the new
shortcut.

The launcher runs the repo in WSL, so there is nothing to copy after a change: show
mode rebuilds on every start, dev mode reloads. Logs and PID files live in
`~/.local/state/autovj/`. The saved WLED target is used automatically; pass
`-Wled auto` (or a device address) to the script to rescan. `-Lan` binds the bridge
to `0.0.0.0` for phones on the same network (WSL2 NAT needs mirrored networking or
the native party bundle for that). `-Tunnel` starts the trycloudflare guest QR
(needs `cloudflared` in WSL). The GPU choice is the same as
`tools/windows/launch.ps1` (`-Gpu dgpu|igpu|cpu`). When the laptop's own panel is the
only display, it runs at its highest refresh rate during the show (a 240 Hz panel instead
of 60 Hz cut sound-to-reaction from about 33 to 16 ms on the RTX test laptop). With a
projector or monitor attached nothing is changed, and plugging one in later puts the
panel back; so do Stop, Exit and `-Stop`. `-Refresh keep` leaves the display alone, and
a reboot restores the saved rate anyway. One-shot actions:
`-Status`, `-Stop`, `-Logs`, `-Open hud|stage|vj`.

### Show day with an HDMI projector

- Use **Extend**, not Duplicate (Win+P): duplicated displays run on one timing, and the
  output should be fullscreen on the projector alone (click it).
- Set the projector's own resolution and refresh rate in Windows; if it takes 1080p at
  120 Hz with low latency, that halves the wait for the screen. Turn on its game or
  low-latency mode and turn off frame interpolation; then run the Sync wizard, which
  measures what the projector adds.
- On a laptop with two GPUs, check which one drives the HDMI port, with the projector
  connected: `nvidia-smi --query-gpu=display_attached,display_active --format=csv`
  ("Yes, Enabled" means the discrete GPU drives it directly, the fastest path).
- Connect the projector before starting auto-vj, or restart the show after connecting it,
  so the output measures the projector's refresh rate from the start.

## Windows: choosing the GPU

On a laptop with two GPUs, Windows runs the browser on the one it picks, and the
browser's power-preference flags do not change that. `--use-adapter-luid` does: it names
the DXGI adapter (checked in Chromium 158; Chrome, Brave and Edge share the switch but
were not tried). `tools/windows/launch.ps1`
looks the adapters up and starts the browser on one of them, in its own profile (so the
flags apply even while the browser is open for other work, and the shader cache
persists: the first start compiles for about 30 s, later ones are warm in 2-7 s):

```powershell
powershell -ExecutionPolicy Bypass -File tools\windows\launch.ps1              # dedicated GPU if there is one
powershell -ExecutionPolicy Bypass -File tools\windows\launch.ps1 -Gpu igpu -Browser brave
powershell -ExecutionPolicy Bypass -File tools\windows\launch.ps1 -List        # GPUs and browsers found
```

It also keeps the control window at full priority when the output window covers it
(`--disable-renderer-backgrounding`, `--disable-background-timer-throttling`,
`--disable-backgrounding-occluded-windows`): that window runs the audio and the beat
model. `-Gpu cpu` renders on WARP, Windows' software rasterizer, about twice as fast as
SwiftShader but only usable for light scenes.

Which to pick (measured on an RTX 3080 Laptop GPU and the Intel UHD of the same i7-11800H,
native Windows, Chromium 158, 1080p):

| Setup | Visuals | Beat model | Notes |
|---|---|---|---|
| Dedicated + integrated (laptop) | dedicated (`-Gpu dgpu`) | CPU (wasm, default) | every scene under 5 ms a frame; on many laptops the HDMI port is wired to the dedicated GPU, while the built-in panel is driven by the integrated one and costs a copy between them |
| Integrated only | integrated | CPU | heavy scenes cost 30-39 ms at full scale; adaptive resolution holds 60 fps by rendering them at 0.5-0.75 |
| No usable GPU | WARP (`-Gpu cpu`) | CPU | 640x360 composite, 30 fps cap; the renderer and the model share the CPU |

## Macs

| | Chrome or Edge | Safari 16.4 or later |
|---|---|---|
| Microphone or line input, audio file, demo | yes | yes |
| Output window | yes | after pop-ups are allowed for the page |
| System audio | Chrome 141+ on macOS 14.2+: a tab, or the whole screen with "Also share system audio" | no |
| Web MIDI | yes | no |
| Bridge (WLED, OSC, VJ remote) from the Pages site | after the local-network prompt | no: open the app from the bridge, `http://localhost:8787` |
| Saved settings | kept | deleted after seven days without a visit: export them (About card) |

The start card lists what the current browser cannot do, and its system-audio hint says what
works on a Mac. Export settings and Import settings (About card) move everything the browser
remembers through one JSON file. Safari 16.4 is the floor (WebAssembly SIMD, DecompressionStream
for the 3D scenes, the fullscreen API). If the projector mirrors the display the fullscreen
output covers the control window; Chrome then treats that window as hidden and runs its timers
about once a second, so extend the display instead (System Settings > Displays > Arrange).
`tools/macos/launch.command` opens Chrome with its own profile and without that slowing, like
the Windows launcher: double-click it in Finder, or pass the URL to open (the bridge's
`http://localhost:8787/` by default). `DRY_RUN=1` prints the command and `AUTOVJ_BROWSER` picks
brave, edge or chromium. Apple silicon is classified as a dedicated GPU, Intel Macs as
integrated; neither was measured on a real Mac, only on GitHub's macOS runner (see KNOWN_ISSUES.md).

`pnpm e2e:mac` measures a Mac it runs on as the workflow's `mac-smoke` job does: frame rate, scene
scale and the beat model's step time, printed and written under `apps/web/test-results`.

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
| `--tunnel` | off | start a Cloudflare quick tunnel and point the crowd QR at its public `https://*.trycloudflare.com/play` URL |
| `--tunnel-bin <path>` | `cloudflared` | cloudflared binary for `--tunnel` (also `AUTOVJ_CLOUDFLARED`) |
| `--wled <host[:httpPort]> \| auto` | | render to a WLED bar; `auto` reuses the saved device or scans the LAN |
| `--wled-leds <n>` | detected | LEDs to drive (read from `/json/info` when omitted) |
| `--wled-udp <port>` | detected | WLED realtime UDP port (21324 when detection fails) |
| `--wled-fps <n>` | `40` | frames per second sent to the bar (WLED's own limit is about 43) |
| `--wled-rig <mode>` | auto | rig layout (`single` or `party-rod-room`, auto-selected from `/json/cfg` buses) |

Security: the bridge listens on loopback only unless `--host` says otherwise. A WebSocket
is accepted from the bridge's own origin and from the localhost dev/preview ports
(5173/4173); add others with `--allow-origin`. With `--host`, clients that send no
Origin need the token. Messages over 16 KiB close the socket. Keep the control page on
`localhost` even when the bridge is reachable on the LAN: `http://<lan-ip>:8787` is not
a secure context, so the browser offers no audio capture there. A token typed into the
bridge URL is stored with the other settings in this browser's `localStorage`.

### Public guest QR via trycloudflare

`pnpm bridge -- --tunnel` (or `node apps/bridge/dist/cli.js --tunnel`) starts
`cloudflared tunnel --url http://127.0.0.1:<port>` and replaces the crowd QR URL with
`https://<random>.trycloudflare.com/play`. Guests scan it from any network; no LAN,
port forwarding or router change is needed. The VJ remote URL stays local/LAN. The
tunnel URL changes on every start, and stopping the bridge closes the tunnel.

The public tunnel only serves `/play`, its `/assets/*` files and `/ws/crowd`; host
control (`/ws/host`, `/ws`), the VJ PIN endpoints, `/api/session`, `/api/wled` and the
other app pages stay local. Cloudflare's `CF-Connecting-IP` is used for VJ PIN rate
limits. `cloudflared` must be on `PATH` (or pass `--tunnel-bin <path>`); the Windows
party launcher accepts `-Tunnel` and looks for `cloudflared.exe` beside the script.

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
| world | `/autovj/world` | `string light \| dark`, on change, in Duality mode (empty otherwise) |
| transition | `/autovj/transition` | `string effect id, float ms`, with each crossfading `cut` cue, and with a hard cut into the light side that carries the blowout (played over one beat) |
| cross | `/autovj/cross` | `string light \| dark`, on the beat of the cut that changes Duality side (`glass-drain` into the dark, `blowout` into the light) |
| forecast | `/autovj/forecast` | `float beatsToDrop, float confidence` (64 and 0 when no drop is forecast) |
| feel | `/autovj/feel` | `float valence, arousal, energy, confidence` (0..1) |
| key | `/autovj/key` | `float key (0..11, -1 unknown), string major\|minor\|unknown, float confidence` |
| groove | `/autovj/groove` | `float pulseClarity, syncopation` (0..1) |
| section | `/autovj/section` | `float novelty` (0..1) |
| cue | `/autovj/cue` | `string name, string detail` (name up to 64 chars, detail up to 256) |
| phase | `/autovj/phase` | `float 0..1` at 50 Hz |

Cue names are `cut` (detail: scene id), `flash` (amplitude), `strobe`
(`on|off:subdivision:maxHz`), `blackout` (`on|off`) and `sting` (the section event:
`drop`, `predrop`, `buildup`, `breakdown`, `peak`, `groove`, `phrase`, or `manual` for a
sting fired by hand; `countin` is raised by the output itself and never sent). A cut cue
that changes Duality side also sends `/autovj/cross`.

Beats and cues are sent after their `leadMs` (clamped to +-2000 ms), so an engine that
reacts on receipt lands on the beat.

### WLED

Point the bridge at a WLED device and it renders the show over WLED's UDP realtime protocol
(DRGBW for RGBW strips up to 367 LEDs, DRGB up to 490 RGB LEDs, or DNRGB above that):

```sh
pnpm bridge --wled 192.168.178.54
# or: reuse the saved device, else scan the LAN
pnpm bridge --wled auto
```

The bridge reads the LED count, realtime UDP port, RGBW capability, ABL power ceiling (`maxpwr`)
and bus layout from `/json/info` and `/json/cfg` at startup; `--wled-leds`, `--wled-udp` and
`--wled-rig` override them when needed (`--wled host:8080` for a non-default HTTP port).
`--wled auto` reuses the saved target when it still answers, otherwise it scans the bridge host's
private /24s and `wled.local` and matches the saved device by MAC or name (or uses the only device
it finds). The target, including its MAC, name and rig layout, is saved in
`~/.config/autovj/bridge.json`.

When a two-bus RGBW rig (1m dual-rail rod on `0..41` + 5m Front→Back room strip on `42..141`) is
detected or selected (`party-rod-room`), the renderer (`apps/bridge/src/wledRig.ts`) maps all six
director states (`AMBIENT`, `GROOVE`, `BUILDUP`, `DROP`, `PEAK`, `COOLDOWN`), drop forecasts
(converging Back→Front vacuum + pre-drop pinpoint), Duality sides/crossings, beat/bar counters and
5-zone room chases across the three physical zones. Saturated colours stay on RGB while strobes,
drop blinders, snare hits and cut markers drive the dedicated `W` channel directly, and a two-tier
ABL power budgeter ducks elastic background wash before protected hero accents so the strip never
globally browns out under WLED's current limiter. The HUD's WLED card adds a Layout selector,
zone reverse toggles, a 3-second **Test zones** wiring check, and **Save presets** (installs
onboard 3-segment fallback Presets 2–6 while leaving Preset 1 untouched).

While a target is set the bridge checks `/json/info` every 10 s. After two failures it
marks the bar unreachable, logs it, and rescans the LAN, so a DHCP move is picked up
without restarting the bridge; the HUD shows the unreachable state.

The bar follows the scenes: the output window samples the rendered frame's colours into four stops (dark, base, bright,
accent) every 500 ms and sends them to the bridge, so the bar matches what is on screen;
the director's palette is the fallback when the output window is closed or has not
sampled yet. The stops become the wash, chase and kick colours, crossfaded over one bar;
the scene's style set picks the motion (extinct and bloom sparkles, inner-landscape
orbits, a stable family for imported scenes; warehouse bars, light-lab waves and
fossil-record confetti for restored scenes of those sets); and each cut's transition effect leaves a short marker (a
wipe, a glitch flicker or a flash). On top of that it keeps the beat chase, centre-out kick
pulse, snare accents, downbeat flash, tension warming and the strobe, blackout, flash
and sting cues. The WLED card's Device brightness sets the device's master brightness
through its JSON API; the Sync section's WLED dimmer scales the show on top of it, so
set Device brightness to 100% to use the full range. The device returns to its own
effect two seconds after the last packet,
so stopping the bridge is safe. The device must be reachable from the bridge host on the
realtime UDP port (21324 by default).

### WLED over the web

The browser cannot send UDP, so a hosted web app reaches WLED through the bridge,
which must run on the same LAN as the bar. Open the app from the bridge
(`http://<bridge-host>:8787`) or point the HUD's Bridge URL at it
(`ws://<bridge-host>:8787/ws`). The WLED card in the HUD discovers devices on the
bridge's private /24s and `wled.local`, connects one at a time, and remembers the
target in `~/.config/autovj/bridge.json` (override with `AUTOVJ_CONFIG`). For a
hosted page, start the bridge with `--allow-origin https://your.app` and a
`--token`, and append `?token=...` to the Bridge URL. Chrome and Edge, and Firefox 154+, ask
before a page served over HTTPS reaches localhost; allow it in the prompt. Safari blocks the
connection (see GitHub Pages).
A bridge on another machine needs `--host 0.0.0.0` and a token. The scan covers
the bridge host's own private /24s; on a NATed host (WSL) enter the bar's address
by hand, or connect once and rescan to include it.

### GitHub Pages

The app is a static build. It needs no server logic and no special headers: the beat model runs
single-threaded, so COOP/COEP are not required.

1. Push the repository to GitHub. `.github/workflows/pages.yml` builds it on every push to
   `master` or `main` (and from the Actions tab by hand). GitHub Pages needs a public repository,
   or GitHub Pro for a private one.
2. Once, in the repository: Settings > Pages > Build and deployment > Source: **GitHub Actions**.
   Before that the workflow stops at its first step. If `deploy` is then refused ("Branch ... is
   not allowed to deploy to github-pages"), add the branch under Settings > Environments >
   github-pages > Deployment branches; Pages enabled over the API on an empty repository allows
   `main` only.
3. The site is `https://<user>.github.io/<repo>/`. A `<user>.github.io` repository or a custom
   domain builds with base `/`; the workflow reads the base from the Pages configuration.

Before `deploy` runs, the `pages-e2e` job serves a build under `/auto_vj/` with no isolation
headers and loads it in Chromium (`pnpm e2e:pages` does the same here). The `mac-smoke` job
(public repositories only: macOS minutes count tenfold in a private one) loads the build headed,
in Chrome and WebKit on an Apple silicon macOS runner, and logs for the app's 1280x720 output
window at 2x its frame rate and scene scale and, when the runner can play audio, the beat model's
step time; its screenshots and per-second samples are attached to the run. To upload by hand
instead: `AUTOVJ_BASE=/<repo>/ pnpm build && npx gh-pages -d apps/web/dist`.

Pages caches every file for ten minutes. After a deploy, a browser that still holds the old page
reloads itself once (an inline script in `index.html` and `output.html`; the control page checks
its analysis worker the same way). The Large model is not in the repository and so not on Pages:
choosing it falls back to Zero with a note. A cold load downloads about 24 MB uncompressed (ORT
wasm 14.2 MB, the Zero model 8.2 MB, scripts); the site is about 345 MB, under the 1 GB limit,
and 100 GB a month of bandwidth is a soft limit (about 4000 cold loads).

Then run the bridge on the machine with the WLED bar:

```sh
pnpm bridge --wled 192.168.1.141 \
  --allow-origin https://<user>.github.io --token <secret>
```

Open the Pages URL, set the HUD's Bridge URL to `ws://127.0.0.1:8787/ws?token=<secret>`, and press
Connect. Chrome 145+, Edge 145+ and Firefox 154+ then ask whether the page may reach devices on
your local network: allow it. Once denied, the next press on Connect says so and where to change
it (the icon left of the address bar, Site settings). Safari refuses the connection altogether:
it counts a connection from an HTTPS page to localhost as mixed content. There, use Chrome or
open the app from the bridge itself (`http://localhost:8787`, which can use the microphone). A
phone or tablet cannot use the computer's localhost, so serve the app from the bridge
(`http://<bridge-host>:8787`) for those devices. The Pages build and the bridge-served build use
different bases: keep the default build for `pnpm bridge`, or run the bridge as a relay with
`--static /nonexistent` when only the Pages app is used.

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
paper, shatter, blinds, checkerboard), **Inner Landscape** pentimento & portal transitions
(pentimento, portal veil, divine shaft, mist parting, spectral halo, ember & ash),
**Extinct Futures** wipes (Aero water wipe, Vectorhearts ink, Alegria arm), **Bloom** rhythmic
botanical transitions (petal unfurl, corolla iris, petal cascade, kaleido bloom, pollen pulse,
lotus fold — all synced to the cut's beat span `uSpan`) and extinct novelty ones, the **Donk** family (star wipe,
heart wipe, newspaper spin, tube off, dial-up, goo, meteor, hypno spiral, jelly, Rex
chomp: a T-rex behind the screen bites through the glass on the beats, cracking it and
knocking shards out, then drags the rest away; egg hatch: the screen turns into an egg
that rocks and cracks on the beats, then splits and a baby rex pops out, looks around and
squeaks; iris peek: a cartoon iris shuts to a dot, light cracks through the black card and
a rex bursts through and roars; claw tear: talon slashes rip the screen and are drawn back
out, then hook the torn top and peel it off like wallpaper). Each effect names the sets the
director may pick it in, and the Transitions card prints that next to the name: dissolve,
iris and light wipe in every set; luma fade and film burn in Inner Landscape; ripple and
swirl in Inner Landscape, Bloom and Light Lab; kaleidoscope in Extinct Futures, Bloom, Warehouse
and Light Lab; zoom punch in Extinct Futures, Bloom and Warehouse; glitch, whip pan, slices,
pixelate and shatter in Extinct Futures and Warehouse; cube, flip, doors and blinds in
Extinct Futures; page curl, crumpled paper and checkerboard in Fossil Record; the Inner
Landscape family in Inner Landscape; the Extinct Futures wipes in Extinct Futures; the Bloom
family in Bloom; the Donk family in Fossil Record. The four gags always
run at least a bar (`minBeats` in the transition registry), on phrase cuts and from the
Fire length alike. A set whose whole kit of a pace is switched off falls back to every
effect of that pace, so unticking all the non-Donk punch effects still lets Donk run
outside Fossil Record. **All** and imported scenes draw the modern and classic families.
Warehouse, Light Lab and Fossil Record have no live scenes; their kits play only when one of
their scenes is restored from the archive.
The director picks smooth ones for its bar-long cuts and punchy ones for phrase cuts;
with **Beat transitions on phrase cuts** on (the default), groove and peak phrase cuts
take a one-beat effect. In the Transitions card, click a name to cut to the next scene
through it now,
over the **Fire length**, and untick it to keep the director from picking it; **all** and
**none** under a family name do that for the whole family.

A transition is one fragment program (`packages/visuals/src/transitions.ts`) that mixes
the outgoing slot (`texA`) into the incoming one (`texB`) at linear progress
`uProgress`, with `uSeed` (per cut) and `uPalette`. It must return exactly A at 0 and
exactly B at 1; `apps/web/e2e/transitions.spec.ts` checks that for every effect, with the
rex volume bound for the Rex gags, and writes a contact sheet to
`e2e-artifacts/transitions.png`; `apps/web/e2e/dino.spec.ts` holds the Rex moments: the
snout squash on the glass, and the egg, iris and claw timelines.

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

Thirty built-in scenes cover ambient drift, grooves, builds, drops and peaks, from 2D
feedback and flow fields to raymarched tunnels, column fields and mirror surfaces, plus
six Extinct Futures pieces (`mercury`, `acid-wave`, `y2k`, `aero`, `vectorhearts`,
`pixel-plaza`), eight Bloom pieces (`hyperbloom`, `superbloom`, `bloom-3d`, `petal-morph`,
`petal-garden`, `bloom-vortex`, `bloom-prism`, `bloom-chain`) and three night landscapes
(`portal`, `lumen-stag`, `omen`). Feedback scenes read their own previous frame through
`iChannel0`. Slider values persist per scene; a slider that was renamed or moved by an
update starts from its new default.

### Style sets

Every built-in scene belongs to one or more style sets (`styles` on the scene,
`STYLE_SETS` in `packages/core/src/director/styles.ts`). The director picks scenes only
from the current set and pulls the palette towards the set's own colours.

Within the set, a scene's tags say which states it may play in and its **level**
(`SCENE_LEVELS` in `packages/visuals/src/scenes/builtin.ts`: 0 calm, 1 steady, 2 driving,
3 peak) how intense it is. The director avoids the last two scenes (three when at least
five fit), then favours the scenes nearest the state's level (Ambient 0, Groove and
Cooldown 1, Buildup 2, Peak 2-3, Drop 3). A drop never lands on a calmer scene than the
one on screen, and a cooldown never on a hotter one. A later drop in the same set returns
to the scene of the set's first drop four times in ten, so a returning chorus looks like
a return. A scene without a level (an imported one) takes the rounded mean of its tags.

| Set | Scenes | Look |
|---|---|---|
| Inner Landscape | `lumen-stag`, `deep`, and the 3D splats `forest-moon-3d`, `rainbow-stag-3d`, `barren-3d`, `megalodon-3d`, `fallen-rex-3d`, `suburb-portal-3d`, `ridge-omen-3d`, `lake-portal-3d`, `meadow-veil-3d`, `ashen-grove-3d`, `road-apparition-3d` | biospiritual night photography: sky and water portals, parting celestial veils, light beings, burning ridges and flooded dead groves, as 3D Gaussian splats of the landscape photos |
| Extinct Futures | `aero`, `vectorhearts`, `pixel-plaza`, `y2k`, `mercury`, `plasma`, `acid-wave`, `horizon`, `optik`, `meteor-season`, `glass-rex` | Frutiger Aero (with caustic water and 2007-style equalizer bars), Vectorhearts / Metro Grunge silhouette dancer, Pixel Plaza (2000s Flash isometric club/icy plaza with BPM-dancing pixel avatars and melody speech bubbles), Y2K chrome, mercury, acid house, outrun, op-art, dinosaurs under a meteor shower and a box-art T-rex headbanging into the screen glass |
| Bloom | `hyperbloom`, `superbloom`, `bloom-3d`, `petal-morph`, `petal-garden`, `bloom-vortex`, `bloom-prism`, `bloom-chain`, `riser-rings` | iridescent flowers, multi-species morphing 3D petals (`bloom-3d` and `petal-morph`), an infinite floating 3D flower canopy (`petal-garden`), a spiraling floral drop tunnel (`bloom-vortex`), glass-petal prism blooms (`bloom-prism`), a draped oval chain and glowing rings. The 3D scenes skip the post bloom (`bloom: 0` on the scene) and share one airbrushed gradient map: a smooth cyclic ramp (ink, the four gradient stops, back to ink) that rings out from each object's centre and flows outward, slides on along the ramp at silhouettes and sinks to ink where shapes nest or interlock. Their **Backdrop** slider runs from black (0, the default) to a pale lavender sweep (1). Colours come from the **Bloom colours** chips in the Show card: Chains and Meadow (the defaults, taken in turn), Abyss, Ember, Nocturne, Orchid and a four-stop Custom gradient; with several selected the director takes them in turn, one per phrase |
| Dog Showroom | `orbit-dog` | raw golden-hour brutalist courtyard animal orbit (`orbit-dog`, with more animals sharing the same set to follow): GPU timeline-cached 180°/360° speed-ramp orbit with beat-locked velocity whips, ultra-slow-mo hangs, boomerang rewinds, optical RSMB-style directional & radial motion blur, beat crash-zoom, wide-angle barrel breathing and 360° drop twist (**Velocity**, **Zoom**, **Roll**, **Rewind** sliders); zero HUD or artificial overlays |

**Archived scenes** (`archived: true`) are hidden from the Scenes card, the VJ remote and
the director, even if a saved toggle had switched them on. They are listed under
**Archived** at the bottom of the Scenes card; **restore** brings one back (saved), and
**archive** in its slider panel hides it again. Archived: the flat 2.5D depthscapes
(`forest-moon`, `rainbow-stag`, `barren`, `megalodon`, `fallen-rex`, `suburb-portal`,
`ridge-omen`, `lake-portal`, `meadow-veil`, `ashen-grove`, `road-apparition`; replaced by
their 3D splats), `portal` and `omen`, `memphis` and `homepage`, and every Light Lab and
Warehouse scene (`nebula`, `kaleido-feedback`, `ink-flow`, `ridgeline`, `burst-particles`,
`starfield-warp`, `corridor`, `tunnel`, `laser-fans`, `fracture`, `blocks`). The Fossil
Record, Light Lab and Warehouse sets have no live scenes and drop out of the cycle; restoring
a scene of one brings its set back.

**Depthscapes** are photographs with a depth map (`apps/web/public/landscapes/`), drawn by
one shared shader in `scenes/inner.ts`: layered parallax from a camera that drifts
glacially and cuts to a new angle (shifted eye, dolly, a little roll) on downbeats, every
fourth bar and some bars between, winds a vertigo dolly into a forecast drop and slams in
on it (the **Drift** slider sets how far it moves),
fog banks at two depths that nearer trees cover, a light behind the foreground throwing
rays through the gaps (it swells with the drop forecast and flares on the drop), ash
in front of the lens, and laser episodes. Lasers come in on some four-bar blocks (the
**Lasers** slider sets how many; always in the build before a drop and just after it),
from a far point outside the picture, in the colour of the lights already in the photo.
The photo is treated as a 3D surface (each pixel at its depth): beam fans are traced to
the first surface they meet and land there as sharp, blown-out spots with light spilling
onto the surface around them; scan fans cut the landscape along a line that follows its
contours and sweeps across it. In the haze they show only in front of things. They play on the dark side (ambient, cooldown, build-up). To add
one, make a depth map with [Depth Pro 2](https://github.com/apple-aiml-research/ml-depth-pro-2)
(`uv run depth-pro-2 predict -i PHOTO -o OUT --save-png16` in its checkout; a CUDA GPU
takes seconds a picture, and the model licence is research-only, non-commercial), then turn
the photo and its `-depth16.png` (or an older Depth Pro map in the matplotlib `Spectral`
colours, white for sky) into a photo and a 16-bit depth PNG with
`uv run tools/landscapes/prepare.py PHOTO DEPTH ID`; if the photo has laser beams
painted into it, lift them onto their own layer with `uv run tools/landscapes/beams.py ID
R,G,B` (the beam colour; it prints the depth where they land, which goes in as
`depthscape`'s `beams` option) so they move with what they hit instead of with the
background behind them; make its background plate with
`uv run tools/landscapes/plate.py ID` (below), then add a `depthscape(ID, name,
light, tint, laser)` line to `DEPTHSCAPE_SCENES`, where `light` is the light's uv (v up) and
depth (0 sky, 1 nearest) and `laser` the beam colour (x < 0: a rainbow hue per beam).
A depthscape can also carry an **actor**: GLSL for whatever moves in the picture (a portal
in the clouds, a fire behind a ridge, meteors), drawn after the photo and before the
shared light, fog and ash. Each part sits on a layer at a depth and shows only where the
photo lies behind it, so real trees, wires and hills cover it. `suburb-portal` and
`ridge-omen` are the procedural `portal` and `omen` rebuilt this way on fog-free photos;
for such photos, generate the landscape without fog, haze or visible light and let the
scene add them. An actor scene that paints a new sky also wants a soft sky matte:
`uv run tools/landscapes/matte.py ID` (after prepare.py and plate.py) writes
`<id>-matte.png` and redraws the sky's edge in the depth map along it, so treelines and
wires keep their soft edges and move with their own depth; pass `matte: true` to
`depthscape`. Prepare such photos at their full size (`prepare.py ... --width 2752`): the
camera magnifies the picture up to about 2x.
A camera move uncovers what the photo never saw behind its near edges. The **background
plate** (`<id>-plate.jpg`, its depth in the depth PNG's blue channel) has those strips
painted in by LaMa (big-lama, Apache-2.0) or Flux Fill, and the shader shows it, on its own parallax,
wherever the photo would smear across an uncovered gap; where even the plate runs out
it shows a soft blur of it. At rest the photo is untouched. `plate.py` also accepts
`--plate-depth DEPTH16` (`--depth-only` to keep an existing plate) to align a real Depth Pro 2
depth map of the plate onto the photo's depth scale, preventing sky depth from leaking behind
middle-layer trees; all eleven built-in depthscapes are prepared at 2752x1536 with Depth Pro 2
photo and plate depth maps. `plate.py` fetches CUDA
PyTorch (about 2.5 GB, once) and the LaMa weights (about 200 MB, once, into the torch hub
cache); it runs on an NVIDIA GPU when there is one (about 13 s a scene, mostly the mask)
and falls back to the CPU (about 30-45 s). A scene without a plate renders as before. Scene `images` load into `iChannel1..3`; they are black until
loaded.

LaMa fills a large hole with a blurry continuation of the foreground, which reads as a
ghost of the displaced edge. Where that shows, the plate is painted with Flux Fill instead
(every depthscape carries one): `uv run tools/landscapes/fill.py ID "PROMPT"`
(`flux1-fill-dev` through the local ComfyUI stack at `~/comfy`; about 100 s an image on an
RTX 3080), and the shader samples it the same way. The hole is the one `plate.py` computes
unless `--mask` gives another; the prompt describes the scene without what the hole covers.
Fill follows whatever is left around the hole, so mask all of what should go: the stag's
purple aura, the beam's haze, the reflections of the trunks. A hole shaped like an object
gets that object painted back, so trunks that stand against the sky are removed by keeping
the sky and repainting everything below the ridge line instead. After a new plate, take its
depth with Depth Pro 2 and `plate.py ID --plate-depth DEPTH16 --depth-only`. `--near T`
masks everything nearer than T as well, for an object too wide for the hole to peel
whole. `--keep-size` repaints a photo at its own size (`--photo`), for taking a beam's
haze out of `<id>-clean.jpg`; `beams.py ID R,G,B --light-only` then writes `beams.jpg`,
the photo minus the clean photo, again.

An image-editing model removes the foreground and keeps the rest of the photo in place, so its
plate meets the photo at every silhouette: `edit.py ID "PROMPT" OUT.png` sends the photo to
OpenRouter (`OPENROUTER_API_KEY`; the photo leaves the machine, about $0.06 an edit), `fill.py
ID "" --fill OUT.png` composes it, and `plate.py ID --registered` takes the plate's depth from
the photo's, filling the far side only where the edit removed something. Check that the model
kept the framing: Nano Banana 3 did for `ashen-grove`, the MAI-Image-2.7 models did not.
For an older plate whose depth calls dark treeline crowns sky (they render pale),
`plate.py ID --lift` gives them the land's depth; skip it where the sky is as dark as the
land (`ridge`).

**Style** in the Show card: **Duality** (the default) swings between the two sides of
the Extinct show with the music. Breakdowns and cooldowns are the **dark side** (Inner
Landscape); grooves, drops and peaks the **light side** (Extinct Futures, Bloom and
Dog Showroom, taking turns on each return). A build stays on the side it began on, so a build
out of a breakdown rises in the dark and its drop snaps to the light. A change of side
cuts at once with its crossing, so the sting, the palette and the scene change together;
other section cuts wait for the bar line. On the dark side the
director only uses slow transitions (dissolve, luma, film burn, ripple, swirl, iris, light
wipe); on the light side it uses everything else plus dissolve, iris and light wipe.
The change of side has its own transitions, never drawn at random: into the dark,
**Glass shatter** (`glass-drain`): the light scene's glass cracks, the shards drain off
the bottom with wet streaks, and a single white beam stands in black mist while the dark
scene fades up. Into the light, **Exposure blowout** (`blowout`): as a dark-side build
nears a confident drop, a central beam of light widens until the picture whites out; the
drop is still a hard cut on its beat, and over the beat after it the white recedes
through an Aero sunbeam and lens flare. Either can be switched off in the Transitions card. Stings play only
on their own side (the **Side** field in the sting editor), and the HUD shows the side
next to the set. Without enabled scenes on both sides Duality behaves like Auto.
**Auto** moves to the next set at a breakdown once the set has
run 32 bars, or at a groove, cooldown or ambient phrase cut after 64 bars; a small set
runs longer (Fossil Record 1.5x, Bloom and Warehouse 1.2x) so it does not repeat as fast.
It never moves inside a build, drop or peak, so a build and its drop share one look. **All** ignores the sets;
a set's name pins it. **Next style** (`Y`) steps on at once in Auto, and within the side on screen in Duality; on the dark side, where Inner Landscape is the only set, there is nothing to step to. Imported scenes
form their own set, `imported`, and play on the light side in Duality. Sets with no enabled scene are skipped.

## Stings

A sting is a small SVG animation or a line of text that plays over the picture on a
section event. The Stings card lists them: enable, **Test** (now), **Fire** (next beat),
**S** (select for the hotkey), and **edit** for triggers, preset, length in beats, size
and position, blend, glow, colour, side (Duality mode), sets, kick pulse, every-Nth and
probability, and for text stings and the countdown the font and the look.

**Sets** scopes a sting to style sets: it plays only while one of them is on screen
(none selected: every set). With All, every sting may play. The section stings
(`groove`, `phrase`, `peak`, `buildup`, `breakdown`) share a budget: at most one every
8 bars, so the picture is not covered on every section change. `drop`, `predrop`,
`countin` and `manual` are not budgeted.

**New text sting** makes a phrase into a sting (up to 120 characters; a newline or
` / ` breaks a line). The phrase is shown as live text, never parsed as markup, so every
word and letter can move on its own; it is sized to the sting's box. Looks: `plain`,
`chrome`, `slime`, `gloss` (Aero), `hazard`, `rainbow`, `bubblegum`, `gold`, `whisper`
(lowercase, subtitle-sized). With **Kick pulse** above 0 a text sting in `slam`, `chant`
or `type-on` also jolts on the snare.

| Trigger | Fires |
|---|---|
| `drop` | on the drop; replaces whatever sting is running |
| `predrop` | one bar before a predicted drop |
| `countin` | two bars before a forecast drop once the forecast is at least 50 % sure (raised by the output from the forecast); a `predrop` while a count-in runs starts nothing |
| `buildup`, `breakdown`, `peak`, `groove` | when that section starts |
| `phrase` | on every phrase boundary |
| `manual` | only by button or hotkey |

| Preset | Motion |
|---|---|
| `stamp` | scale 1.4 to 1 within an eighth, hold, fade over two beats |
| `draw-on` | strokes trace on one after another, then the fill fades in |
| `countdown` | numerals on the beats, growing towards the drop: 8 to 1 over two bars for a count-in, 4-3-2-1 over the pre-drop bar. The last bar is hot: each numeral slams in with a turn, shakes on the sixteenths and splits red/cyan, harder every beat; "1" hits again on the off-beat and flies through the screen into the drop. Started by `countin` or `predrop` it follows the live forecast (holding still or running up to twice as fast, never backwards). Needs no SVG |
| `drift` | slow float, rotate and fade |
| `pulse` | scale and opacity kick on every beat |
| `spin` | one turn per four beats |
| `glitch-in` | stepped offsets and clipping on sixteenths, then settles |
| `wordart` | swoops in out of the screen in fake 3D, sways every two beats, swoops away |
| `marquee` | crawls across the picture from right to left |
| `bounce` | hops on every beat, squashed on the beat and stretched on the way up |
| `pop-in` | each top-level element of the SVG pops in after the last, with an overshoot |
| `newspaper` | spins in from a dot over up to two beats, holds, then drops away |
| `whisper` | a subtitle breathing in and out: slow fade, slight rise, nothing else |
| `progress` | pops open; the last shape of the SVG (a progress bar) fills in uneven steps to 99 %, on the drop itself when fired by `predrop` or `countin` (and follows the forecast like the countdown) |
| `widen` | pops in, holds so the face reads, then scales the SVG's last top-level part until it fills the frame |
| `deflate` | pops in, waves articulated parts (legs, torso, shoulder-pivoted arm, head) on the beat, then suddenly jolts and deflates into part 5's crumpled balloon puddle (marks with fewer than 6 parts squash as a whole) |
| `streak` | zips left to right with a beat-synced hop while stepping top-level SVG parts as crisp `steps(1, end)` sprite frames |
| `slam` | text: each word alone, huge and centred, slams in on its own beat (half or quarter beats for long phrases); then the whole phrase lands, squashes on every beat and whip-pans out |
| `chant` | text: the phrase stays up and every beat punches the next word while the others duck |
| `type-on` | text: letters drop in one per sixteenth and squash as they land, the line bounces on the beats, and the letters fall away at the end |
| `breathe` | text: words surface one after another out of a blur while the line slowly tracks out, then sink back; nothing on the beat (the dark side's mantras) |

Stings are DOM above the canvas, in the output window and the preview. Their animations
never run by themselves: each frame the show clock sets their position in beats since
the event, so they follow tempo changes and land on the beat; with no tempo a beat is
0.5 s. They mirror the show (strobe, blackout, flash), blend with the picture
(`plus-lighter`, `screen` or `normal`) and can take a live director palette colour
(**tint** recolours the whole mark). Several stings on one trigger take turns; at most
three play at once.

Ten mantra stings (`Mantra: inner landscape`, `nothing disappears`, `ash`, `door`, `held`,
`sky`, `pentimento`, `sanctuary`, `veil`, `forever`) breathe a lowercase line in a slowly
tracking serif in the lower third on breakdowns, dark side only.

Built-in stings carry a revision. When a built-in is redesigned its revision goes up, and
a browser's saved settings for an older revision are dropped except its on/off state
(this happened to the countdown, the installer, the mantras and the Extinct phrases in
December 2026, and then to every built-in when they were scoped to sets).

The **Extinct pack** (`apps/web/src/stings/extinct.ts`, ids `ext-*`) ships enabled:
dead slang, lost manners, faded affirmations, Web 1.0 lines and 2010s mascots (Talk to
the hand, EPIC FAIL, As if!, ROFLCOPTER, Much obliged, Live Laugh Love, Under
construction, Best viewed in 800x600, a visitor counter, a 2010s twee owl/mustache
stamp, a widening CalArts bean smile, a deflating Corporate Memphis startup wave, a
sprite-stepped 8-bit comet with a baby dino riding it on a rainbow trail...), a sauropod, a meteor and a tombstone, spread over
(`slam` on peaks, `chant` and `type-on` on grooves, builds and phrases). The
fonts are local font stacks only: where a font is not installed (Comic Sans and Papyrus
usually are not on Linux) the browser's cursive, fantasy or serif fallback is used, and
`textLength` keeps every line its designed width. **All on** / **All off** above the list
switches the whole pack. It plays only in Extinct Futures and Fossil Record (on the
light side in Duality mode), and its punchlines play on peaks, never on the drop; its
pre-drop mark is a 2007 installer, "Installing Extinction_v2.0...", whose bar reaches
99 % on the drop.

Eight original marks are built in: Burst (drop), Countdown (count-in and pre-drop), Rings (build-up),
Prism (breakdown), Bolt (peak), Chevrons (manual), and Wave (groove) and Diamond
(phrase), which start disabled. Burst and Bolt play in the graphic sets (Extinct Futures,
Fossil Record, Warehouse, Light Lab, Dog Showroom), Rings and Prism in Inner Landscape,
Bloom and Light Lab; the mantras play in Inner Landscape and the showroom specs in Dog
Showroom only.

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
| `Y` | next style set (Auto; Duality within the side) |
| `B` | blackout |
| `S` | fire the selected sting on the next beat |
| `Space` | auto director on/off |
| `Left` / `Right` | visual offset -/+ 5 ms (Shift: 1 ms) |
| `Up` / `Down` | intensity +/- 0.05 |
| `O` | open the output window |
| `F` | fullscreen the control window |
| `H` | hide/show the panels (the monitor column stays) |
| `T` | tap, while tap sync runs (Sync card, Guided sync) |

## Sync calibration

The analysis runs ~11-17 ms ahead of the beat at the capture point, but monitor and
interface buffering add latency the page cannot see. Play a track with a hard kick,
watch the kick against the beat flash, and move the **Visual offset** slider until they
line up; the value is applied to every cue, envelope and sting and persists in
`localStorage`. The output already draws each frame for the moment it reaches the screen
(one display refresh ahead), so the offset only covers the audio path and the display's
own processing; recalibrate when you change displays. Enable **Beat border flash** for a border-only calibration pulse. With a
file source, calibrate with **Monitor audio** on: the monitor is aligned to the analysis
copy, so the offset you find is the output latency, as for any other source.

### Tap sync

**Guided sync → 2. Tap sync** measures the offsets instead of leaving them to the eye.
Press `T` (or the Tap pad) in time with:

1. **Sound**: the beat you hear, eyes closed.
2. **Projector**: the flash on the projection. With the click, the click is muted for this step.
3. **WLED**: the bar's pulse, when a bar is connected (click only).

Each step needs 16 steady taps after 4 warm-up taps and moves on by itself; uneven taps
ask for a retry. Your own reaction and the keyboard's delay are the same in every step,
so the difference between the projector taps and the sound taps is the projector's lag
behind what you hear: the new visual offset is the current one minus that lag (likewise
for WLED). **Apply** writes both offsets; the click and flashes then run again so you can
check the result, and the fine-tune steps and presets work as before.

- **Click (120 BPM)** is the precise source: the beat times are the click's own. It stops
  the current source.
- **Live music** uses the playing source and its detected beat. The projector flash then
  falls half a beat after each beat (every other beat when that would pass the
  flash-safety rate), so taps that follow the music instead of the flash show up and are
  flagged.

Lags of half a beat or more (250 ms at 120 BPM) cannot be told apart from a whole beat;
the result says so.

### Latency readout

The Sync card lists the latency from the sound at the input to the picture:

| Row | Where it comes from |
|---|---|
| Input (interface + browser) | Chrome's capture statistics for the input track (`track.stats`), plus the worklet resampler; "(nominal)" when Chrome only gives the fixed `latency` setting |
| Analysis to output | Age of the audio envelopes when they reach the output window, p50 |
| Frame drawn (CPU + GPU) | Start of a frame to the GPU finishing it, timed with a fence ten times a second, p50 |
| Display refresh | One refresh of the output's display |
| Sound to reaction | Kick, snare and level reactions: the stages above, plus half a refresh waiting for the next frame and the wait for the refresh after the GPU finishes; or the visual offset when that is longer |
| Sound to beat | Beat-locked changes run on the predicted beat grid: input plus visual offset |

The projector's or screen's own processing and the PA's delay to the audience are not
in it; the visual offset covers them.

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

## Guest controller and mini-games

Connect a **Google Stadia controller** (Bluetooth LE pairing: hold **Stadia + Y** for 2 s,
or plug in via USB-C) or any standard browser gamepad so guests can play with the visuals
while the auto director stays in charge.

- **VJ FX mode (default)**: Left stick orbits 3D Gaussian Splat cameras (or pans / drives
  `iMouse` on 2D shaders); Right stick spins hue (X), dives zoom (Up), and ramps kaleidoscope
  mandalas (Down); **L2** ramps flash-safe prism glitch & chromatic split; **R2** boosts
  hyper-bloom. Every analog effect springs smoothly back to neutral when released.
- **Discrete actions (party-guarded & Duality-aware)**: **A** impact flash + double-ring
  burst, **B** style/side-aware beat-quantised sting, **X** style-aware punch transition cut
  (held back during DROP impacts), **Y** next style, **L1** hold for flash-safe beat strobe,
  **R1** hold for 8-fold mandala lock, **D-Pad** intensity nudge / kaleidoscope symmetry,
  **Capture** (or L3+R3) hype combo. Guests cannot trigger blackout, disable the auto
  director, or stop audio.
- **Show-themed mini-games & Toybox**: Press **Menu** or **Stadia** to open the projector
  mode switcher (with live composite backdrop dimming and two-way show FX fusion):
  - **Rhythm Hit**: show-themed Stadia diamond compass synced to live BPM, meter and director
    state (`HOLD` ribbons, ergonomic adjacent chords, build-up spirals, `L2`/`R2` Drop Crash,
    2P co-op).
  - **Duality Pong**: aspect-true court with audio-reactive center waveform spine, paddle
    slice spin, Beat Smash hit-stop & shockwaves, Drop center bumper / multiball, 1P vs
    Beat-AI, 2P shared controller (`L-Stick` vs `R-Stick`), or 2 controllers.
  - **Extinction Intercept (Blaster)**: twin-stick rhythm shooter with beat-locked piercing
    Harmonic Pulse bolts, `B`/`R1` Phase Dash, `L2`/`L1` Beat Shockwave, Drop Core Elites,
    and 2P co-op.
  - **Toybox**: dihedral kaleidoscope tapered light ribbons, D-Pad brush switcher (`Ribbon`,
    `Petals`, `Spiro`, `Stardust`), colliding Aero/Bloom material orbs with constellation
    threads, multi-stage fireworks, and show-warping gravity vortex (`L2`).
- **Host controls**: The HUD **Controller** card and the `/vj` Crowd tab provide a master
  lock toggle, scene-cut and mini-game gates, cooldown presets (`Chill` / `Party` / `Wild`),
  auto-return idle timeout (default 30 s back to pure visuals), a toggleable on-screen
  **Button map overlay** (also toggled directly from the controller with **Options `⋯`** or
  **Assistant**, live-highlighting pressed inputs for the active mode), stick deadzone, FX
  strength, haptics toggle, and a **Keyboard test pad** mode.

## Model and licence

auto-vj is free software under the **GNU Affero General Public License, version 3 or later**
(`LICENSE`). The About card of a hosted copy links to its source, as that licence asks; a
modified version points that link (`SOURCE_URL` in `apps/web/src/control/App.tsx`) at its own.

Beat tracking and downbeat detection use **Beat This! Live** (Juhasz, Widmer, Schluter,
ISMIR 2026), MIT code and weights. The ONNX graphs are cached streaming steps exported
from `beat_this_live_zero.ckpt` (and, with `--variant`, `beat_this_live.ckpt` and
`beat_this_live_large.ckpt`); `tools/model/export_model.py` asserts rotary, step and
ONNX Runtime parity before writing `apps/web/public/models/`. Some upstream *training*
files are under restricted licences; the shipped weights are MIT. `LICENSE.beat_this_live.txt`
ships next to the model.

The rex head in `glass-rex` and the `chomp`, `egg-hatch` and `iris-peek` transitions is the
T-rex of Quaternius' **Animated Dinosaur Pack** (https://quaternius.com, CC0). It ships
as a signed distance volume, `apps/web/public/models/rex-head.png`, baked from the pack's
`Trex.glb` (a GLB copy is in the `codepawl/quaternius-glb` dataset on Hugging Face) with
`cd tools/model && uv run python bake_rex.py Trex.glb ../../apps/web/public/models/rex-head.png`
(about 4 minutes). The shaders split the jaw from the head along the model's mouth gap
(`dnLips` in `packages/visuals/src/scenes/dino.ts`); re-measure it if you bake another model.

The stag in `lumen-stag` and `forest-moon` is the Stag of Quaternius' **Ultimate Animated
Animal Pack** (https://quaternius.com, CC0; `Stag.glb` from the pack's Poly Pizza page). Its
Walk clip ships as a 16-frame side-view sprite sheet of normals and depth,
`apps/web/public/models/stag-walk.png`, baked with
`cd tools/model && uv run python bake_stag.py Stag.glb ../../apps/web/public/models/stag-walk.png`
(about 15 seconds); the shaders light it and step it on the beat.

The **Inner Landscape** scenes are built from generated pictures. The photos and painted plates
are FLUX.1-dev and FLUX.1-Fill-dev outputs (Black Forest Labs' non-commercial licence lets
outputs be used for any purpose) completed with LaMa (Apache-2.0); the depth maps come from
Apple's Depth Pro 2 and the 3D splats from Apple's SHARP. The weights of those two Apple models
are licensed for research purposes only and say nothing about their outputs. This is a
non-commercial project and publishes them on that basis: re-check before any commercial use of
the app or its assets. The five Showroom clips were generated with Google's Veo through
OpenRouter (`tools/showroom/generate_videos.mjs`).

## Checks

```sh
pnpm typecheck
pnpm test                    # core parity + behaviour, visuals, bridge OSC and WLED
pnpm build && pnpm e2e       # Playwright: latency proof, output, stings, source switching
pnpm e2e:pages               # the build as GitHub Pages serves it: /auto_vj/ base, no isolation headers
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

`pnpm e2e:pages` needs the same `AUTOVJ_CHROMIUM`. It builds its own copy of the app, so
`apps/web/dist` stays at base `/` for `pnpm bridge`.

One spec at a time: `pnpm e2e e2e/output.spec.ts`, with no `--` in between (pnpm passes that on,
and Playwright then runs every spec).
