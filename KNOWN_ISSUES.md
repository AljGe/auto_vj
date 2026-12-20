# Known issues and open work

State after the review and rework of December 2026. Everything here is either not
fixed, not implemented, or implemented but never verified outside the test rig.

## WLED 3-Zone RGBW Party Rig (December 2026)

- Upgraded WLED output (`apps/bridge/src/wledRig.ts`, `wled.ts`, `server.ts`, `cli.ts`,
  and HUD `WledCard.tsx`) with 4-channel DRGBW (`protocol = 3`, 570 B packets at 40 FPS),
  perceptual gamma shaping (`2.1` RGB / `1.9` W for `live.no-gc: true`), two-tier ABL power
  budgeting (protected pure-W/hero accents over elastic room wash, reserving 100 mA MCU +
  1 mA/LED quiescent draw), 3-zone club/rave choreography (`rodUpper 0..20`, `rodLower 21..41`,
  `room 42..141` Front→Back), 3-second zone test overlay, and 5 onboard fallback presets
  (Presets 2–6; Preset 1 preserved).
- Verified in unit tests (`apps/bridge/src/wled.test.ts` 43/43, `bridge.test.ts` 59/59,
  all 126/126 bridge tests) and live against the ESP8266 WLED 16.0.1 controller at
  `192.168.178.54`:
  - `detectWled()` read `142` LEDs, `rgbw: true`, `maxPowerMa: 2050`, `ledMa: 75`, and buses
    `[0..42, 42..142]`, auto-selecting `party-rod-room`.
  - Live DRGBW streaming reported `live: true`, `lm: "UDP"`, `ZONE_TEST` at `1569 mA` and
    `AMBIENT` at `261 mA`. (Note: an existing older bridge process from `/home/archliNix/auto_vj`
    was concurrently sending un-budgeted DRGB packets during the live probe, interleaving
    `2013 mA` readings during active states; stop the old bridge before running the upgraded
    one for clean un-interleaved ABL measurements.)
  - Onboard Presets `2..6` (`Party Idle`, `Warm Lounge`, `Rave Fallback`, `Clean White`,
    `Blackout Ready`) saved via `/json` with `"o": true` and verified in `/presets.json`
    with exact 3-segment boundaries (`0..21`, `21..42`, `42..142`), leaving Preset 1 (`Fire`)
    untouched. Boot preset (`def.ps`) updated to Preset `2` (`Party Idle`, `bri: 220`), and
    `cli.ts` now auto-enriches older saved `bridge.json` targets with `rgbw`, `maxPowerMa`,
    and `rig` on startup.
- Not yet verified by eye on real party music: live visual balance between the 1m rod and 5m
  room strip across all six director states, pure-W strobe intensity in a dark room, and
  un-interleaved `leds.pwr` peak readings with only the upgraded bridge running.

## Public guest QR via trycloudflare (December 2026)

- `--tunnel` starts `cloudflared tunnel --url http://127.0.0.1:<port>` and points the crowd
  QR at `https://<random>.trycloudflare.com/play`. Verified with Vitest
  (`apps/bridge/src/tunnel.test.ts`, `bridge.test.ts`, `hub.test.ts`): URL parsing, child
  lifecycle, public QR rows, and tunnel gating. The public tunnel serves only `/play`,
  `/assets/*` and `/ws/crowd`; `/ws`, `/ws/host`, `/ws/vj`, `/api/session`, `/api/wled`,
  `/api/vj/auth` and the other app pages return 404 through the tunnel. `/ws/crowd` accepts
  only the tunnel origin.
- Real `cloudflared 2026.9.3` started and registered a QUIC tunnel connection, and the
  bridge printed the public URL. On Windows the native `start-party.ps1 -Tunnel` ran real
  `cloudflared`: the public URL resolved and `/play` answered 200 there (2026-12-18). A
  phone scan over cellular and the crowd WebSocket over the internet remain untested.
- The VJ remote URL stays local/LAN; only the guest `/play` URL is public. The tunnel URL
  changes on every bridge start, so printed crowd QR codes die with it.
- Cloudflare drops a quick tunnel after a long offline period (17-minute outage on
  2026-12-18; `Unauthorized: Tunnel not found` from 50 minutes after it began). `cloudflared`
  then retries forever and the bridge keeps serving the dead URL in `crowdUrl` and the QR
  rows. Recovery is a bridge restart with a new URL. The bridge does not respawn the tunnel
  or update `crowdUrl` while running.
- `--public-url <https origin>` (Windows `-PublicUrl`, plus `-TunnelName <name>` to run
  `cloudflared tunnel run` for a named tunnel) keeps the crowd URL fixed across restarts
  and outages. Covered by Vitest in `bridge.test.ts` only; no named tunnel has been run.
  The only `cloudflared tunnel login` certificate is in WSL (`~/.cloudflared/cert.pem`);
  the Windows side has none.

## Dog Showroom Velocity Zoom / Orbit (December 2026)

- Replaced the five old garage car-commercial scenes (`dog-reveal`, `dog-stance`,
  `dog-headlights`, `dog-cold-start`, `dog-profile`), `hud-specs.png` and the four
  dealership stings with a clean beat-locked Velocity Zoom / Speed-Ramp Orbit engine
  (`packages/visuals/src/scenes/showroom.ts`, `stepShowroomPlayhead` in
  `packages/visuals/src/engine/showState.ts`, GPU timeline scanner in
  `packages/visuals/src/renderer/renderer.ts`) and the first hero animal clip
  (`orbit-dog`, 16.04 s 720p H.264 `avc1` Side -> 0.5x Snout Close-Up -> Opposite Side
  orbit generated via Flow / Veo 3.1 from lighting-matched keyframes, configured as
  `loopMode: 'snout'` in `apps/web/public/showroom/videos.json`).
- Verified in unit tests (`packages/visuals/test/showState.test.ts`,
  `packages/visuals/test/importShaders.test.ts`, 91/91 visuals tests) and headless
  Chromium WebGL2 (`apps/web/e2e/showroom.spec.ts`, 2/2 passed in 11.6 s, decoding
  live H.264 frames from `orbit-dog.mp4` into the shader with `TL_CAP = 144`).
- Not verified on real hardware: live motion pacing against real music, discrete/integrated
  GPU frame cost of the 13-tap velocity motion blur at 1080p+, and WLED colour tracking.
- The 360° drop twist (`Roll` ≥ 0.35 on `DROP`) and shutter exposure pop (`+18%` on drop,
  `+9%` on downbeat impact) were not measured against a formal flash-safety limit.
- Three animals are shipped: `orbit-dog` (16.04 s 720p H.264, `loopMode: 'snout'`),
  `orbit-cow` (15.02 s 1080p H.264, `loopMode: 'bounce'`) and `orbit-trex`
  (15.02 s 1080p H.264, `loopMode: 'snout'`). The cow and T-rex clips were supplied
  locally; the OpenRouter generator still lists only `orbit-dog`.

## Rex Extinction 4-act 3D T-Rex set (December 2026)

- The four scenes (`rex-meadow`, `rex-breakout`, `rex-apex`, `rex-comet` in
  `packages/visuals/src/scenes/rexSet.ts`) were verified on headless Chromium with
  software WebGL (lavapipe, 640x360 composite at render scale 1.0, software 30 fps cap)
  driven by the built-in 128 BPM demo (`apps/web/e2e/rex-set.spec.ts`):
  - `rex-meadow`: virtual screen mean luma 170.6, bottom fake-letterbox void 0.00 (note:
    lavapipe first-frame compile can stall fps reporting during the short capture window;
    12–21 fps settled on software WebGL).
  - `rex-breakout`: 15–16 fps, 4th-wall breakout void mean luma 52.2.
  - `rex-apex`: 20–22 fps, full-frame mean luma 68.1 (true 3D depth-tested jaw crush +
    Voronoi tempered-glass fracture & tumbling splinters).
  - `rex-comet`: 29–30 fps (at software cap), aftermath mean luma 86.7.
- Not verified on real hardware: discrete/integrated GPU frame costs at 1080p+, real dark-room
  projector/LED-wall black-level contrast for the fake-letterbox illusion, live audio drop-sync
  auto-advancing through all four acts, real `/vj` phone remote triggering over LAN, or real
  WLED bar colour tracking.
- Act III's snare/kick transient rim accents (`Strobe` slider) and Act IV's comet impact flash
  operate in the scene shader outside the director's strobe cap and were not measured against
  a formal flash-safety limit.
- The small and colossal T-Rex heads read `apps/web/public/models/rex-head.png` (~220 kB);
  until that image finishes loading, `rex-meadow`/`rex-breakout` draw only the articulated
  body and `rex-apex`/`rex-comet` draw only the claws and backdrop.
- Open visual polish for a later pass:
  - Act III (`rex-apex`): the small T-Rex currently clips into the colossal T-Rex's mouth
    during envelopment/crush instead of being cleanly chomped by the closing jaws.
  - Act IV (`rex-comet`): the final Voronoi glass shatter is clipped to the virtual LED
    letterbox (`mask`); extend it across the whole canvas/screen.
  - Small T-Rex (`rex-meadow`, `rex-breakout`, `rex-apex`): the baked `rex-head.png` head
    still differs slightly in material shading and proportion from the procedural SDF body.

## Guest controller and mini-games (December 2026)

- Physical Google Stadia Bluetooth LE and USB-C controllers were not tested on real OS
  Bluetooth stacks (Windows, macOS, Linux): standard mapping, raw non-standard HID trigger/hat
  fallbacks, radial deadzone, and extra Capture/Assistant buttons are covered by unit tests
  (`apps/web/e2e/gamepad-unit.spec.ts`) and synthetic `navigator.getGamepads()` injection in
  Chromium (`apps/web/e2e/controller.spec.ts`), not physical hardware.
- Dual-rumble haptics (`vibrationActuator.playEffect('dual-rumble', ...)`) and the
  reverse `gamepadRumble` channel (used when the control window holds focus) were not
  verified on physical Stadia Bluetooth hardware; per-pad throttling is covered by unit
  tests, and browsers or OS drivers that omit or reject rumble fall back silently.
- Composite live FX (`uPan`, `uHueShift`, `uKaleido`, `uGlitch`, `uGameDim`, extra
  `uChroma`/`uBloom`) and the four show-themed 2D overlay mini-games (`Rhythm Hit`,
  `Duality Pong`, `Extinction Intercept`, `Toybox`) were verified in headless Chromium on
  software WebGL (lavapipe) stills and frames, not on a dedicated GPU, projector, or against
  real club audio. 2P co-op / dual-pad paths and live Drop Core / Drop Crash / Drop Multiball
  show transitions were verified via unit tests and synthetic frames rather than a live club
  set.
- Composite `uGlitch` slice rate is now capped to 2.5 Hz when Flash Safety is enabled
  (`uGlitchRate`), discrete controller flashes (`A`, game milestones) are capped below 3 Hz,
  and `L1` strobe routes through `ShowState`'s `maxHz` cap; `Rhythm Hit` / `Pong` /
  `Blaster` / `Toybox` overlay bursts and `uGameDim` transitions have not been measured
  against a formal flash-safety meter.

## GitHub Pages and macOS (December 2026)

- No Mac was used by hand: `AljGe/auto_vj` is public at https://aljge.github.io/auto_vj/ and the
  `Pages` workflow runs on every push (`mac-smoke` is skipped while a repository is private, see
  the `if` in the workflow). Three runs and one re-run were needed to deploy: the first waited
  10 s for the output's first colours on the software-rendered Linux runner (now 90 s), the
  second counted a request the page had cancelled itself (now ignored, a crash still fails), and
  the third was refused by the `github-pages` environment, which allowing Pages over the API on
  the empty repository had tied to `main`; `master` is allowed there now. Everything Safari and
  macOS specific comes from browser sources: WebKit's mixed-content check
  (`MixedContentChecker::shouldBlockRequest`, bug 171934 open through 2026-08), Safari 16.4 release
  notes (WASM SIMD, fullscreen), Chrome 141 on macOS 14.2+ for system audio, MDN compatibility
  data 8.1.13, and the WebKit storage policy (seven-day deletion). The `mac-smoke` job checks only
  what `e2e/mac-smoke.spec.ts` asserts, on Playwright's WebKit build, not on shipping Safari.
- `mac-smoke` reports one macOS runner (image `macos-26-arm64`, a virtual machine with a
  paravirtual GPU), not a MacBook panel or a projector: frame rate and scene scale of the demo
  for the app's 1280x720 output window at 2x, and the beat model's step time only when the runner
  can play the audio file (it could). Nothing is asserted beyond the GPU tier, so read the
  numbers, not the green tick. Measured there (runs 49838020379 and 49843019369, 16 December 2026):
  - WebKit, headed, renderer `Apple GPU` (dedicated tier, a 2560x1440 frame): 43-55 fps median
    over the last ten seconds, 1-2 fps in the heaviest scenes, scene scale down to 0.4, frame
    done p50 up to 88 ms; beat-model step p95 10.6-15.7 ms (median) of a 23.2 ms budget.
  - Chrome, headed, renderer `ANGLE Metal Renderer: Apple Paravirtual device`, which the tier
    table does not know (unknown tier, a 1280x720 frame): 57 fps median over the last ten
    seconds, 1-2 fps in the heaviest scenes, scale at 0.4; beat-model step p95 28.1 ms (median)
    while rendering was under way, 11.5 ms in the first, headless run. Backlog stayed 0 in every
    run. The first, headless Chrome run also reported a 250 Hz frame cadence, the browser's own.
  The per-second series are in `perf-<browser>.json`; they still cover shader compiles.
- Published on the owner's decision (December 2026) for a non-commercial project: the eleven
  Inner Landscape splats were baked with Apple SHARP and the depth maps made with Depth Pro 2,
  whose weights carry the Apple Machine Learning Research Model License (research purposes
  only; it excludes product development and says nothing about outputs). The licence section of
  the README states this. Re-check before any commercial use of the app or its assets; no lawyer
  was consulted.
- Not measured on a real Mac: scene frame costs, the Retina composite at full size, ProMotion
  refresh detection, Safari's WebGL2 path; the runner numbers above come from a paravirtual GPU.
  `Apple GPU` (Safari) classifies as dedicated, like `Apple M1` in Chrome; Chrome on the runner
  reports `Apple Paravirtual device` and gets the unknown tier.
- Safari and `createImageBitmap`: the depth and plate images pass `imageOrientation: 'flipY'` and
  `premultiplyAlpha: 'none'`; whether Safari honours both was not checked (the `<img>` fallback
  only runs when the call throws).
- The showroom clips' codec was not checked here. If a clip does not play in Safari, the scene
  shows its still image.
- The local-network prompt (Chrome 145+, Edge 145+, Firefox 154+) and its denial were not seen in
  a real browser. `navigator.permissions.query({ name: 'loopback-network' })` answered `prompt` in
  headless Chromium 158 on a loopback page and `denied` under Playwright's `permissions` option,
  which held every Stage Mode test back until the HUD exempted pages served from loopback; the HUD
  ignores the result where the name is unknown. A denial shows its message on the next press on
  Connect, not on the one that was refused. Whether the older `local-network-access` name crashes
  the renderer was taken from a bug report, not reproduced.
- Checked on the deployed site (16 December 2026): Pages answers `ort/ort-wasm-simd-threaded.mjs`
  with `text/javascript; charset=utf-8`, `ort-wasm-simd-threaded.wasm` with `application/wasm`,
  the model and the splats with `application/octet-stream`, and everything with
  `Cache-Control: max-age=600`. From here a cold visit ran the demo after 3.6-5.6 s and the
  output window's first colours came after 6-7 s.
- On GitHub's ubuntu runner (Chromium on SwiftShader) the output window went silent for over 80 s
  on `bloom-vortex` at the software tier, so `pages-host` now holds `horizon` with the control
  previews off. What the 3D Bloom scenes cost on a software renderer is still unmeasured.
- `tools/macos/launch.command` was checked with `bash -n`, `DRY_RUN=1` and shellcheck 0.11.0 on
  Linux only; `open -na` never ran on a Mac.
- A control window that is fully covered: Chrome runs its timers about once a second and once a
  minute after five minutes; the beat path (worklet to worker to output) is message-driven and
  unaffected, the Sync wizard's click pump needs the control window visible. Not observed on macOS.
- Recovery from a deploy was exercised only by intercepting requests in Chromium
  (`e2e/pages-host.spec.ts`): the entry script answered 404, and the worker script answered 404
  together with the HEAD of the control code's chunk. The worker check asks for that chunk, since
  a worker script that failed to load reports no message and its own URL is not reachable from the
  control code (Vite would ship the raw TypeScript as an asset). The text match in
  `isStaleBuildError` was never fed by a real browser message.
- Settings export and import were run in Chromium only. The download of an unattached anchor and
  the confirm dialog were not tried in Safari or Firefox.

## Tap sync (December 2026)

- Only tested in headless Chromium: taps were dispatched synthetically against the click grid,
  and a projector step tapped 60 ms after the sound step came back as -60 ms (passing 3 of 3
  runs, tolerance ±15 ms). It has not been tried by hand with a keyboard, a projector, a WLED
  bar or a PA, and no result has been compared with an offset found by eye.
- It assumes people tap with the same lag to sound as to light. Published tapping studies
  suggest they don't: people tap further ahead of a sound than of a flash. If that holds
  here, the measured offset is off by that difference, plausibly 10-30 ms, which the
  fine-tune nudges then cover. Not measured.
- Solver accuracy, measured on synthetic taps (`e2e/tapSync-unit.spec.ts`): exact without
  jitter; with 15 ms jitter and about 26 kept taps a step, the error was within 8 ms (the
  expected standard error of a step-to-step difference is about 4 ms).
- In headless Chromium, the soundcheck click's beat times (from `getOutputTimestamp`) wandered
  by up to 200 ms against the page clock for the first few seconds, and the pump skipped
  beats under load. The browser test waits for the grid to settle. On real hardware, how long
  the click takes to settle is not known; the 4 warm-up taps cover about 2 s.
- Lags of half a beat or more cannot be told from a whole beat (250 ms at 120 BPM); the
  result warns when it gets close.
- Live music: the projector step uses a full-frame flash on the offbeat. "Beat border flash"
  also makes the director add its own on-beat flash, so it is switched off for that step
  and restored afterwards. The tap flash is shown to the audience if the step is run during
  a show. WLED is calibrated with the click only.
- WLED offsets apply unevenly. The bridge gets beat pulses without the visual offset, but
  director cues with it (`cueForBridge`). Tap sync measures with beat pulses, so after it,
  live WLED cue flashes are off by the visual offset. This was already the case and is not
  fixed.

## Stings scoped to sets (December 2026)

- Stings carry `styles`; the sting cue carries the set on screen. The Extinct pack plays in
  Extinct Futures and Fossil Record only, its punchlines (Talk to the hand, EPIC FAIL,
  ...NOT!, Da bomb, Twee) moved from `drop` to `peak`, and section stings share an 8-bar
  budget. Every built-in went to revision 2, so a browser's saved positions, triggers and
  probabilities for built-ins are dropped once (on/off is kept).
- The budget lives in each `StingPicker`: an output window reopened mid-show starts with an
  empty budget and can play one section sting the control preview holds back.
- The `/vj` remote's sting tab has no Sets control yet; sets are edited in the HUD only.
- The comet-dino sprite (replaces the Nyan-like streak) was checked as a still render of its
  four frames, not animated on the output.
- Not judged on real audio: how often stings now play per minute on a real set.

## Scene levels (December 2026)

- The 36 live scenes' levels (`SCENE_LEVELS` in `scenes/builtin.ts`) were set from the
  scene names, tags and lavapipe stills, not from watching them in motion on a real GPU.
- Measured on the three synthetic fixtures with the real catalog and Duality: 15 cuts in
  all, no scene repeated within three cuts, no drop to a calmer scene. A Bloom peak cut
  still lands on a level-1 scene: once the two most recent are excluded, Bloom has only
  level-1 scenes tagged PEAK (`superbloom` is the only other level-2 one). That is a
  catalog gap, left for the catalog pass.
- The drop callback (4 in 10) is covered by the director tests only; the fixtures have one
  drop each, so it never fired there.
- `dog-reveal` lost its BUILDUP, DROP and PEAK tags (it carried all six).

## Bloom 3D gradient map (December 2026)

- The six 3D Bloom scenes dropped the hard-stepped `blGrad` bands for an airbrushed gradient
  map (`blRamp`: ink, stops 0..3, ink) laid radially through each flower or link, with a
  fresnel slide at silhouettes and a 4-tap contact shade (`blOcclusion`) towards ink. The flowers
  (Bloom 3D, Petal Morph, Petal Garden, Bloom Prism) and the Bloom Vortex rings are built
  from oval petals (`blOval`, an approximate ellipsoid distance) instead of chain links,
  rings and pills; only Bloom Chain keeps links (R 0.32 / tube 0.15 of the pitch). Shapes
  are plumper (`blThick` 1.3), silhouettes
  are anti-aliased from the ray's closest approach, and the backdrop is black by default
  (the Backdrop slider raises it to a pale lavender sweep). Tuned against two reference clips (chains, a flower) from lavapipe stills at
  640x360 on a synthetic 128 BPM clock only: not watched in motion, on a real GPU, projector
  or LED wall, or against real audio.
- The Glow slider of these scenes became **Backdrop** (same slot; glow is fixed at its old
  default). A saved Glow value now drives the backdrop.
- Cost is unmeasured: every hit pixel now evaluates the field about nine more times (normal
  and contact shade). The earlier Intel figures for `bloom-3d`, `petal-garden` and
  `bloom-chain` predate this and are likely optimistic.
- The old per-scene exposure trims (Petal Morph 1.12, Petal Garden 2.8, Bloom Vortex 0.3)
  are gone; `apps/web/e2e/scene-levels.spec.ts` was not rerun. Brightness against Hyperbloom and
  Superbloom is unchecked.
- On Windows the first version of this showed no output at all once Bloom was picked;
  most likely the D3D shader compiler unrolling the normal and contact-shade taps (about
  ten inlined copies of each scene's field). The probe loops in `blNormal` and
  `blOcclusion` now start at `min(iFrame, 0)` so they stay loops. Not yet confirmed on the Windows machine.
- Bloom Vortex has no contact shade: its field holds one ring per cell, so AO probes read
  the cell seams as wood-grain streaks. Petal Garden's contact shade can still pick up cell
  walls near flowers that sit close to them.
- Chains and Meadow are the new default gradients (also the Bloom set's own stops), so
  Hyperbloom and Superbloom change colour too. Browsers with saved settings keep their
  previous picks (`abyss` for most).

## Windows launcher

- `tools/windows/autovj.ps1` (installed by `pnpm windows:install`) was exercised from
  WSL through Windows PowerShell 5.1: install, start/stop, dev mode, status, logs and
  the tray process. The tray menu items and the splash form were not clicked by hand,
  and the shortcut icons were not inspected visually.

## Style cleanup (December 2026)

- The Bloom gradients (Abyss, Ember, Nocturne, Orchid), the lower `blGrad` saturation
  (`rich(..., 1.1)`), the narrower Bloom Prism split and the Bloom Chain gradient were judged
  only from lavapipe screenshots of the demo track, not on a real GPU, projector or LED wall.
  Bloom uses the chosen gradient only (weight 1): at 0.8 the director's palette took over the
  dark stops and turned Abyss pink and green. The key and state hue drift no longer reach
  Bloom colours.
- With post bloom off, the 3D Bloom scenes have no glow halo at all; if they read too flat on
  a real display, a small per-scene value (`bloom: 0.2`) is the knob.
- Several Bloom gradients rotate on every phrase cut (`paletteStep` in the director), not
  only when Bloom comes back on; the palette fades over the cut.
- The live sets are Inner Landscape, Extinct Futures, Bloom and Dog Showroom. Fossil
  Record, Warehouse and Light Lab have no live scenes, so their transition kits (page curl,
  crumpled paper, checkerboard, the Donk family) and WLED motions only play when one of
  their scenes is restored. Riser Rings (Bloom) and Deep (Inner Landscape) are archived as
  off-style for their sets.
- Per-scene `exposure` trims (19 live scenes) were tuned with `apps/web/e2e/scene-levels.spec.ts`:
  preview tiles on the synthetic 124 BPM groove, six samples each, lavapipe only. They pull
  outliers toward a 0.7x-1.4x band around the set's median luma rather than flattening
  every scene, cutting the in-set spread from 4.3x/17.9x/10.2x to 2.7x/2.4x/2.3x (Extinct
  Futures, Bloom, Inner Landscape). Not judged on a real GPU, in motion on the output, or
  on real audio. Hyperbloom (0.2) and Bloom Vortex (0.3) are trimmed hard because their
  bright cores sit in the tonemap shoulder; Ridge Omen 3D (3) is the darkest splat scene and
  may read noisy once lifted. The spec reruns all live scenes (~10 min on lavapipe).
- `apps/web/e2e/nextup.spec.ts` fails at HEAD (269094d) as well as with this change: the
  drop forecast never reaches the HUD within 60 s in the demo run.
- Dog Showroom: the shader rim light and its slider are gone, post bloom is halved
  (`bloom: 0.5`), and a grade pulls strongly blue-cyan pixels to grey because the generated
  clips carry a cyan rim light of their own. That grade also cools down blue garage lights
  and reflections. Checked in e2e screenshots only; the clips were not watched at speed.

## UI consistency pass (December 2026)

- Every surface (HUD, `/vj`, `/play`, stage, output) reads its colours, type scale and radii
  from `apps/web/src/shared/tokens.css`; HUD, remote, crowd pad and stage also share
  `shared/base.css`. Each app stylesheet pulls both in with `@import` at its top: imported
  from `main.tsx` or linked from the HTML instead, Vite emitted them after the app's own
  CSS and the base rules won ties (HUD `h2` margin, stage button size).
- Colour meanings: red (`--live`, `--danger`) on air and destructive, amber caution and
  buildup, mint selected and active. HUD Blackout and Stop moved from amber to red. Checked
  in headless Chromium screenshots only, not on a phone, projector or in a dark room.
- The crowd mode pads on `/vj` ("Crowd live / Crowd muted", "Queue mode / Auto-allow")
  still swap their label with the state; Blackout, Strobe, Hold scene and Projector QR now
  keep one label and expose the state through `aria-pressed`.
- The remote's transport strip has Strobe; the HUD transport has no Strobe button
  (keyboard or remote only). Not decided whether that is intended.
- The headless e2e Chromium renders most UI text in a sans-serif fallback although every
  surface asks for `ui-monospace, …, monospace`; screenshots do not show the real face.
- The output window keeps stings on the browser's default face (`#stings { font-family:
  initial }`) now that tokens put monospace on `:root`; stings without a `font-family`
  would otherwise have changed on the projector.

## Never verified on real hardware

All checks ran on three synthetic fixtures, software WebGL (lavapipe) and fake audio
devices in Chromium.

- Real audio devices: microphone, system-audio capture, audible sync between the
  full-rate file monitor and the 22.05 kHz analysis copy (`getOutputTimestamp()` and
  the 2 s drift re-sync path).
- Real MIDI ports: timestamped clock out, clock in.
- Native Windows (ANGLE D3D11) numbers for both GPUs of the test laptop are in
  "Native Windows pass" under Performance; the bullet below is the earlier WSL pass.
- Real-GPU frame costs (December 2026 performance pass) were first measured through WSL:
  Chromium -> ANGLE (GL) -> Mesa d3d12 -> an RTX 3080 Laptop GPU and the Intel UHD
  integrated GPU of the same laptop, whole pipeline (scene, bloom, composite) at
  1920x1080, interleaved against the previous build. Native Windows Chrome uses a different
  shader compiler stack (ANGLE -> HLSL -> FXC), so absolute numbers and code-shape effects
  may differ there; macOS and Linux-native GPUs were not measured. On Intel UHD at 1080p the
  heaviest scenes after the pass are `petal-garden` (~93 ms), `superbloom`, `bloom-3d`,
  `bloom-chain` (37-41 ms), `glass-rex` (~39 ms) and `petal-morph`/`meteor-season`
  (~30 ms). The adaptive floor is 0.4 (was 0.5; it softens every scene further whenever
  the GPU is short): at 0.5 / 0.4 `petal-garden` costs 25.4 / 17.1 ms a frame, `bloom-3d`
  19.2 / 8.1 ms, and `superbloom`, `bloom-chain`, `glass-rex`, `suburb-portal` 11-13 /
  7-9 ms, so at the floor `petal-garden` still runs just under 60 fps. On the RTX every
  scene is under 4.2 ms at 1080p. A bounding sphere in `petal-garden`'s march (1.3x)
  was not kept: its SDF overestimates distance, so any safe bound changes which petals rays
  hit (5 % of pixels). `fastAtan` (polynomial `atan`, ~1e-5 rad) replaces the built-in in
  scenes except `petal-morph` and `bloom-3d`, where it measured slower or mixed on Intel;
  per-pixel arrays indexed in loops spill on Intel (a precomputed-array `superbloom` was no
  faster), so keep per-pixel state in locals.
- The control window's live preview now draws every second tick at scene scale 0.75 while an
  output window is connected, and every third tick at 0.5 while the output reports it is
  below its ceiling scale or frame rate (`previewBudget`). Covered by a unit test; the gain
  on the output's frame rate was not measured with both windows open on a real GPU.
- First cut to a scene: programs were warmed into an RGBA8 pixel while scenes draw into
  RGBA16F, so drivers that build a pipeline per target format compiled again on the cut.
  Warming into the scene format (prepass and transitions included) took the first frame
  after a cut on Intel UHD (WSL path above, 1080p) from 550-990 ms to under 90 ms
  (`forest-moon`, `barren`, `glass-rex`, `bloom-chain`; `ridgeline` 506 -> 153 ms).
  Not checked on native Windows Chrome, where FXC compiles differently.
- Startup and previews (same Intel path, 1080p output, 44 enabled scenes): the output's
  shader warm-up took 23.8-25.5 s alone and 69.4 s with the old previews (live preview and
  thumbnails compiled the whole catalog again in the same GPU process). The live preview
  and thumbnails now compile only what they draw, the thumbnail renderer is released when
  idle, and stills wait while a connected output reports it is still compiling: the
  output is warm at 25.7 s with previews on. The 44 stills then take about 30 s more, and
  each one's compile still stalls the shared GPU process: in a single-page approximation
  of both windows the output's frames had median 22 ms but 48 over 100 ms (worst 2.4 s)
  during that phase. Not measured with two real windows. The `Previews` switch (Output
  card) removes it; keeping stills across sessions would remove it for later sessions.
- Image cache by style set: the output preloads the active set's images one at a time
  once its shaders are warm and evicts other sets' images first. Integrated (default):
  256 MiB, photos capped at 2048 px (15 photos are 2752x1536; the cap saves 9-19 MiB per
  depthscape, 1080p renders differ by a mean of 0.2-1.4 levels, no visible softening at
  1:1); preloading Inner Landscape fills 224 MiB in 2.5 s (one 60 ms frame) and 6 of its 12
  scenes then cut in with images ready, against 0 of 12 on demand (215-270 ms without
  images). Dedicated GPU mode: 768 MiB and full-size photos, the whole set (525 MiB) fits
  and all 12 cut in ready. Depth and matte maps are never downsampled. In `all` style
  mode nothing is preloaded. Measured on Intel only; a real projector show was not run.
- On software WebGL at 640x360 the scenes
  rewritten in the December 2026 visual pass cost 14-40 ms a frame against 15-24 ms for
  the older ones; `ridgeline`, `starfield-warp` and `blocks` (32-40 ms) are the most
  likely to need render scale 0.75 on weak integrated graphics, then `corridor` and
  `horizon`.
- The rewritten scenes (`plasma`, `tunnel`, `ridgeline`, `blocks`, `riser-rings`,
  `starfield-warp`, `fracture`) and the style scenes in `scenes/styles.ts`
  (`mercury`, `hyperbloom`, `acid-wave`, `y2k`, `aero`; 12-28 ms) were judged on stills and eight-frame sequences driven by
  a synthetic 128 BPM envelope, not in motion against real audio. `superbloom`,
  `bloom-3d` and `bloom-chain` were added later and judged on the same synthetic
  envelope. `bloom-chain` was rewritten as one chain (five link SDFs per step
  instead of fifteen) and measured 54 ms/frame at 1280x720 on lavapipe, so it
  still needs a real GPU or a lower render scale; `superbloom` was not measured.
  The Bloom extension (`packages/visuals/src/scenes/bloom.ts` and the six `bloom`
  transitions in `transitions.ts`) was judged on software WebGL (lavapipe) stills
  and 4-shot sweeps driven by synthetic beat/drop envelopes, not in motion against
  real audio or on a real GPU: at 640x360 on lavapipe, upgraded multi-species
  `bloom-3d` measured 15.3 ms, `petal-morph` 6.5 ms, `petal-garden` 22.8 ms,
  `bloom-vortex` 6.9 ms and `bloom-prism` 4.5 ms; the six rhythmic Bloom
  transitions (`petal-unfurl`, `corolla-iris`, `petal-cascade`, `kaleido-bloom`,
  `pollen-pulse`, `lotus-fold`) measured 0.7-1.7 ms at 640x360. They
  sync their rhythmic pulses to `uSpan` (falling back to 4 beats when unknown) and
  were not measured against a formal flash-safety limit. `fracture` and `blocks`
  brighten a large part of the frame on every kick; this is outside the strobe cap and
  was not measured against a flash-safety limit.
- `glass-rex` (scene) and `chomp` (transition) raymarch a T-rex head. They were judged on
  stills at 480x270 driven by synthetic beat times, not in motion or against real audio. On
  lavapipe `glass-rex` measured 28-160 ms a frame at 480x270 (very noisy between runs; the
  head fills much of the frame) and `chomp` 8-9 ms at 640x360, the most expensive transition.
  Expect `glass-rex` to need render scale 0.75 or lower on integrated graphics. With its
  snout squashed on the glass the impact frame took 25-27 ms against 19-23 ms for the lunge
  before it at 640x360 on lavapipe (1.1-1.4x, noisy). `chomp` times
  its bites from `uSpan` (transition length in beats, new in `FrameState.xfadeBeats`) and
  assumes the cut starts on a beat; with an unknown span it assumes one bar. The glass cracks,
  shards and the white impact flash on each bite brighten small areas on every beat and were
  not measured against a flash-safety limit.
- `chomp`, `egg-hatch`, `iris-peek` and `claw-tear` carry `minBeats: 4`, so a phrase punch
  cut through one of them lasts a bar instead of a beat and the next scene lands three beats
  later than with the other punch transitions. Not tried on real audio.
- `egg-hatch`, `iris-peek` and `claw-tear` (transitions) were judged on stills at 512x288
  with `uSpan` 4 and 1 and two seeds, not in motion, on real scenes or against real audio.
  On lavapipe they measured 0.6, 0.4-1.8 and 1.2-2.1 ms a frame at 640x360 in the transitions
  e2e. `iris-peek` and `egg-hatch` raymarch the rex head for part of their length (not in that
  mid-point timing) and will cost about as much as `chomp` there. Like `chomp` they time their
  beats from `uSpan` and assume the cut starts on a beat.
- The rex head is a baked 60x84x120 distance volume (CC0 Quaternius T-rex). It loads as an
  image, so `glass-rex` and the rex transitions draw no head until it has loaded (about
  220 kB). The jaw is cut from the head along a measured mouth line and hinges as one
  piece; the flat cut at the back of the lower jaw was reported when the mouth opens wide,
  but was not found again in a profile frame or a 0.85-0.9 rad roar, so it is still open.
  The transitions e2e binds the volume and checks that `chomp`, `egg-hatch` and `iris-peek`
  draw the head. Not measured on a GPU.
- The rex 4th-wall moments were reworked in December 2026 and judged on stills and frame
  sequences on lavapipe only (`apps/web/e2e/dino.spec.ts`: 320x180 raw frames, their contact
  sheets and three 1280x720 output-window screenshots), not in motion, against real audio or
  on a GPU. `glass-rex` has no post bloom (`bloom: 0`) at exposure 1.6; on the real composite
  at the demo level the mean luma of 24 output frames was 51-53 against 48 with bloom at 1.28,
  so it is a few percent brighter than before rather than level. Its snout is spread 1.6x
  where it meets the glass and held there for 0.2 beats (0.32 on a bar line); the pale
  pressed patch covers 11-20 % of the frame and is not HDR. It, the cream egg shell and the
  light lines through the iris card were not measured against a flash-safety limit. The bar
  accent reads `uDownbeat` to tell a bar line from a beat; that was checked at 128 BPM in 4/4
  only. While the hold lasts on a bar line the jaw starts to open, and the teeth that cross
  the screen plane show as separate cones over the backdrop. The transitions still get the
  composite bloom: taking it off them needs an optional `bloom` field on `TransitionDef`,
  read in `ShowState` where the scenes' `bloom` is blended and ramped back in over the last
  quarter of the cut. `Glass Rex plays in the output window` asserts nothing about the pose;
  two of sixteen extra frames showed the pressed snout.
- The stag (`lumen-stag`, and `forest-moon`, where it now and then crosses the clearing)
  is a baked side-view sprite: it can only be seen side on and its legs blend between 16
  frames, so fast tempos show some ghosting. Its stride is not matched to how far it
  moves, so the feet slide a little. Its aura ends 0.12 cell heights from the outline and
  is cut at the feet. Its glow is shaded from the sprite's normals (brighter on the back
  and the outline, dimmer underneath and on the far legs); there is no self-shadowing. No stag is drawn until the sheet has loaded.
  In `forest-moon` it crosses left to right only, in 56 beats, starting on a 128-beat
  line with a 30 % chance re-rolled each time the scene comes up (by its camera seed), so
  a set may show it never or a few times; the hash is uneven over short runs (one seed
  goes 11 cycles, about 23 minutes at 124 BPM, without a crossing). It walks on a flat
  line at one depth measured from the depth map (0.4); camera moves were not checked for
  it floating or sinking. Judged on 960x540 stills on lavapipe, not on a GPU or in motion.
- `KHR_parallel_shader_compile`: exercised only with a faked extension. Without the
  extension a cut to a scene that is not yet compiled still blocks.
- Fullscreen on a second display, the blocked-pop-up path, browsers other than
  Chromium.
- Sting blend modes (`plus-lighter`, `screen`) and palette tint were not judged by eye.
- WLED output was verified on one 42-LED ESP8266 bar (WLED 16.0.1): the device reports
  `live: true` with `lm: UDP` while packets arrive and reverts after the timeout. The
  palette crossfade, pattern families and cut markers are tuned by eye on that bar;
  other LED counts, RGBW strips and large DNRGB bars are unverified.
- WLED scene-colour sampling reads the output window's framebuffer every 500 ms; verified
  in headless Chromium on the fixtures, not on a real GPU/display. The 2 s fallback to the
  director palette is a fixed hold, not a measured timeout.
- WLED discovery was verified with an injected probe and against the saved target on a
  NATed WSL host; the private-/24 scan itself was not exercised on a flat LAN.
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
- The `snare` envelope is gated by an onset latch (a jump over its own lagged copy,
  decaying over 0.12 s), so a steady noise floor no longer reads as a hit. It was
  measured on synthetic bursts and steady noise only, not on real drums.

## Laptop microphone input

Measured only through `packages/core/test/micSim.ts`: band limits, comb-filter reverb,
four synthetic talkers plus hiss and a peak level applied to the three fixtures. Never checked
with a real laptop microphone in a real room. The simulator's crowd is an assumption: an
earlier version that switched its loudness every 100 ms hurt the director far more.

- `micRobustness.test.ts` asserts what holds. Typical laptop (150 Hz-8 kHz, reverb,
  crowd at 15 dB SNR): `edm128` beat F 0.91, drop on bar 24. The build is entered at bar
  22.5 (clean: 18.7), half a bar before the latest point that still arms the drop, so this case is fragile.
  At -40 dBFS peak the build comes at 19.75 instead: the level changes the features through the
  relative gates, so results are not level-independent.
- Bad laptop (250 Hz-6 kHz, -35 dBFS peak, 6 dB SNR): tempo is right once the music is
  back, but `edm128` shows a false groove in the breakdown and misses its drop (build at
  bar 23.2, too late to arm).
- Crowd noise compresses every build marker (roll density reads 2.4 instead of 4 onsets
  per beat under a 16th roll, brightness and noisiness barely move), so builds are late.
  There is no noise-floor estimate; subtracting one would also eat sustained bass and pads.
- In a breakdown that is mostly crowd, the clock loses lock and relocks on noise at a wrong
  tempo (64, 107, 215 BPM seen). The grid-fit rule in `BeatClock` drops that lock about two
  bars after the groove returns; until then the grid is wrong.
- Band-limited input: the breakdown is entered on the two-kickless-bars rule (bar 10
  instead of 8.5) because the level hardly falls without the low end.
- The model-input trim (`ShowPipeline`, up to +40 dB, 3 dB/s, never a cut) is not shown
  in the HUD, and there is no input meter or clipping warning.
- Clipping was simulated with `tanh` only, not with real converter clipping or the
  operating system's own processing (Windows audio enhancements, macOS voice isolation),
  which the browser's capture constraints do not turn off.

## Audio input choice

- The Input picker and stereo capture (`channelCount: { ideal: 2 }`, mixed to mono by the
  capture node) were checked with Chromium's fake audio devices only, which are mono. A
  real audio interface (stereo line feed, its Windows driver's buffer size, 48 kHz
  setting) was not tried; whether Chrome on Windows delivers both channels of an
  interface's input pair is unverified.
- Chrome uses the interface through WASAPI shared mode, not ASIO; the interface's own
  low-latency ASIO path does not apply to the browser.

## Latency readout

- Chrome's `track.stats` latency is in milliseconds; `getSettings().latency` is in seconds
  and nominal (always 10 ms here). Measured on native Windows Chromium 158 with the
  laptop's Realtek microphone: 10.1-10.9 ms average. Chromium's fake capture device
  reports meaningless figures (0.2-0.4 ms on Linux, 0.1-2.8 s on Windows), so the e2e test
  only checks the output-side rows. A real audio interface (MOTU) was not measured.
- "Sound to reaction" is a model, not an optical measurement. Checked on native Windows
  Chromium against the benchmark harness's own per-frame timing (fake audio, 1080p,
  60 Hz): RTX 33 ms in the HUD vs 33.7 ms p50 in the harness, Intel UHD 47 ms vs 42.9 ms.
  The harness stops at GPU completion; the HUD adds the wait for the next refresh. The
  frame-done probe polls every 2 ms (clamped to about 4 ms by the browser), so "Frame
  drawn" reads 1-3 ms high (RTX 8.8 vs 8.1 ms, Intel 22.4 vs 19.4 ms).
- Scan-out, display processing and the PA are not in the total.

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
- The Extinct Futures additions (December 2026) were judged on software WebGL
  (lavapipe) stills only, never in motion against real audio or on a real GPU:
  upgraded `aero` (5.7 ms @640x360) and `vectorhearts` (7.9 ms @640x360) on synthetic
  groove/snare stills; `aero-wipe` (0.6 ms), `ink-bloom` (0.5 ms) and `alegria-wipe`
  (0.7 ms) on the 7-step transition contact sheet; `ext-twee` and `ext-bean-mouth`
  (`widen` preset) on static and widened DOM captures. `ink-bloom` inverts the frame
  across `p = 0.5` once per cut; this is outside the strobe cap and was not measured
  against a flash-safety limit. `vectorhearts` shifts its background gradient on
  `uSnare`, which was judged on synthetic envelope values only. Its dancer was
  redesigned (beanie instead of a swept ponytail, fist pump clear of the head,
  cables down the chest) and judged on a 16-phase still sweep at 640x640, not in
  motion.
- The backlog additions (December 2026) were judged on software WebGL (lavapipe) stills
  and Chromium DOM captures only, never in motion against real audio or on a real GPU:
  `pixel-plaza` (16.7 ms median frame period at 640x360 on lavapipe; isometric Flash
  virtual world with pixel avatars and melody-triggered speech bubbles), `ext-memphis-subvert` (`deflate` articulated wave-to-puddle preset),
  and `ext-nyan` (`streak` 4-frame sprite-stepped rainbow zip). Because auto-vj is
  visual-only, neither sting synthesizes or cuts audio (no synth chord cut-out for
  Corporate Memphis, no chiptune arpeggio for Nyan Cat).
- `meteor` and `crt-off` brighten a small area once per transition (impact glow, the
  collapsed line and dot); `memphis` holds a large near-white field; the
  `meteor-season` drop glow fades over about 6 s. None was measured against a
  flash-safety limit.
- The Extinct pack ships enabled on every section event, so the original marks now take
  turns with it (Burst plays on one drop in six). Its fonts (Comic Sans, Papyrus,
  Impact, Jokerman...) are local stacks only and were never seen installed: the test
  machine rendered the cursive/fantasy/serif fallbacks. `textLength` stretches a
  fallback to the designed width, which can look squeezed.
- The nine Donk transitions are scoped to Fossil Record, so they no longer join every
  set's pool. A set whose whole kit of a pace is switched off falls back to every effect
  of that pace, which is how the explicit opt-in works (untick every non-Donk punch
  effect and Donk runs outside Fossil Record). Use **none** under Donk in the Transitions
  card to exclude them.
- `pop-in` animates at most 24 top-level elements of an imported SVG; a top-level
  element with a `transform` attribute is wrapped in a group so the animation does not
  replace it.

- Kinetic text stings, the two-bar count-in and the light/dark crossings (December 2026)
  were judged on Chromium screenshots of the demo with software WebGL (lavapipe), never in
  motion against real music or on a real GPU. On lavapipe the output already takes 70-90 ms
  a frame; with a text sting on top it measured 35-90 ms (`slam` with a gradient look up
  to about 90), the same range as an SVG WordArt sting. Before the slot glow was taken off
  the loud phrases a `slam` measured about 410 ms a frame: a CSS filter over words scaled
  for a slam is expensive without GPU raster, so keep `glow` at 0 on big text stings.
  Gradient looks (`background-clip: text` plus a stroke) are the next largest cost.
- Text stings use local font stacks; the screenshots show the fallbacks (no Papyrus or
  Comic Sans installed). The fit is measured once when a sting starts: a font that loads
  late, or a resize during a sting, keeps the first layout until the next one.
- The snare jolt of `slam`/`chant`/`type-on` follows the onset-gated snare envelope, which
  was never looked at on real drums; it may jitter on hi-hat-heavy material. Kick pulse 0
  turns it off.
- `countin` comes from the visuals' forecast (`dropAt`, 50 % smoothed confidence, two bars
  ahead), so it inherits every forecast limit above. A forecast that moves by most of a
  beat or more restarts the countdown; a smaller move is followed by holding still or
  running up to twice as fast. The demo raises count-ins of its own, which restart a
  running countdown (the e2e test fires its countdown with the `manual` trigger only).
- The pre-drop whiteout on the dark side (`whiteout`, up to a near-white frame) ramps over
  the last four bars and falls over about half a second; the `blowout` transition then
  recedes from white over one beat. Neither was measured against a flash-safety limit, and
  a forecast that is withdrawn late lets a bright frame fall back to the dark scene within
  about a second.
- `glass-drain` costs 5.1 ms and `blowout` 0.5 ms at 640x360 on lavapipe. Both were judged
  on the two-letter contact sheet at seven steps. The crossing transitions are picked only
  in Duality mode; a breakdown whose cut the build replaces before the bar line passes the
  crossing on to the build's cut.
- `/autovj/cross` is sent on the crossing cut; mapping it to a blackout, haze, a single
  beam or blinders is left to the lighting desk. Nothing drives lasers or fog directly.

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
  Extinct Futures, Bloom and Warehouse hold their palette at weight 0.6 (Inner Landscape
  0.6, Fossil Record 0.45, Light Lab 0): the weights were picked from a numeric
  simulation of `paletteFor` + `tintPalette` and from software-WebGL stills of one scene
  per set, never in motion or on a real GPU. At 0.4 an Extinct Futures palette could come
  out sage, grey and steel; at 0.6 it stays blue, aqua and green with a pink or lavender
  accent. Bloom plays the operator's Bloom gradient (Abyss by default) at weight 1.
  Small sets run longer (Fossil Record 1.5x, Bloom and Warehouse
  1.2x) so they do not repeat as fast; the multipliers are a guess from the pool sizes,
  not measured on real sets.
- Transitions (`packages/visuals/src/transitions.ts`, 51 effects) were judged on a
  contact sheet of two synthetic letter cards at seven progress steps and on one live cube
  in the demo, not in motion against real audio. Cost on software WebGL at 640x360 is
  0.2-0.8 ms for most, 2.8 ms for `zoom` (14 taps) and 5.1 ms for `shatter` (50
  candidate pieces a pixel); real GPUs unmeasured. The pass adds one RGBA16F target at
  scene size and runs only while a cut is in progress.
- The per-set transition kits (which effect each set may draw) were checked by unit tests
  over the pool and by a long simulated run per set, not by eye in motion: no effect
  outside a set's kit appeared in 160 bars of a pinned set, but whether each kit suits its
  set's scenes is a judgement from the stills.
- Phrase-cut punch transitions start on the bar line, so the new scene fully lands up to
  a beat later; the effects put their switch point at 0.4-0.5 of the way. Starting them
  ahead of the boundary would need the director to commit to the cut a beat early.
- `zoom` brightens the frame by up to 1.6x at its switch point and `iris`, `wipe`,
  `burn` and `slices` draw HDR edge glows. These are once per cut, outside the strobe
  cap, and were not measured against a flash-safety limit.
- Transition picks are random within the state's pool; there is no link yet between the
  effect and the music (e.g. glitch on snare rolls, slower curls at lower energy).
- OSC `cut` cues still carry only the scene id; the transition goes out separately as
  `/autovj/transition` (effect id and length) for crossfading cuts, none for hard cuts.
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

## Duality mode (December 2026)

- The side follows the director's state only: AMBIENT and COOLDOWN are dark, GROOVE, DROP
  and PEAK light, BUILDUP keeps its side. Covered by director unit tests on synthetic
  features and one 50 s demo run (Extinct Futures, then Inner Landscape, then Fossil
  Record). `pipeline.test.ts` runs with an empty catalog, so Duality is not exercised on
  the fixtures. Never judged on a real set.
- A COOLDOWN of `cooldownMinBars` followed by a GROOVE swings dark and back to light
  within a few bars; whether that reads as intended on real tracks is untested.
- A drop the fast path takes and the features then retract goes back to the old side
  and set, but its cut to the light side has already been shown.
- Saved settings keep their old `styleSet`: a browser that ran Auto before gets Auto,
  not Duality. Duality is the default for fresh settings only.
- The installer and the new mantras were checked as a static render through the real
  sanitiser (the installer at 45 % and 99 %), not in motion over a show. The mantra
  font is the system serif stack (Georgia first); it was rendered with a fallback serif.
- `/autovj/world` and `/autovj/transition` were tested against the bridge's loopback
  OSC receiver only, not with a lighting desk.

## Depthscapes (December 2026)

- Five photo scenes from AI-generated stills and Apple Depth Pro maps. The colour-coded maps
  are decoded by projection onto matplotlib `Spectral`, smoothed with an edge-preserving
  filter (radius 4, three passes) and spread with a softened equalisation curve, so depth
  is ordinal, not metric. Output is 16-bit (58-65 k distinct levels a map, against 255
  before), packed into red and green and recombined in the shader; the packing rules out
  mipmaps, so the depth texture is sampled without them. Where the source map itself is
  coarse, the smoothing turns its steps into ramps rather than recovering detail; the
  flat-neighbour share is still 44 % on Rainbow Stag (large flat areas). Pixels the colour
  map leaves out (the stag's body is darker than Spectral's first colour) are read as
  nearest. The depth PNGs grew to 1-2.7 MB each (8 MB for five).
- Camera shots: the view cuts to a new angle (eye offset, dolly, roll) on the downbeat of
  every fourth bar and about a third of the others, easing in over about 0.1 bar; the
  forecast drop winds a vertigo dolly and the drop slams in. Cut bars come from a hash of
  the bar number, not from the music's phrasing beyond the bar grid, and depend on
  `uBarTime` being phase-locked to real downbeats. Zoom grows with the move to keep
  layers inside the picture, so big moves crop tighter. Disoccluded areas behind
  silhouettes stretch (steep parallax has nothing to show there), most visibly on
  vertical trunks. Background plates now cover this: the
  shader detects where the photo smears (a texel covering more than about 1.6 pixels) and
  shows the plate there, marched on its own depth, and a mip-blur of the plate where the
  plate would smear too. Judged on 16 stills of the stag and the moon forest with the
  Drift slider at 1 (software WebGL, 960x540): no smears left. Edges lose their soft
  halo (the stag's antlers come out thinner and harder than in the photo), the plate's
  colours near glowing edges carry the glow (a purple cast where the antlers were), and
  the plate's depth is 8-bit. The plate costs a second parallax march on the pixels near
  edges during a move; frame cost unmeasured on a real GPU. The side-to-side shot move was
  reduced by about a third (0.11 to 0.075 of the picture) to keep reveals within the
  plates' strips. Plates come from `tools/landscapes/plate.py`: the hole is grown from
  the near side of each depth jump (over 0.1 within 2 px) across depth-continuous pixels,
  up to 128 px for a jump of 0.4 or more, plus 12 px of halo; 15-60 % of a picture
  (60 % in the moon forest, whose foliage is all edges). LaMa is deterministic; plates
  were checked by eye, and the whole landscapes folder is now 11 MB. The parallax march takes 24 to 72 steps, scaled with how far the view slides (about two
  texels a step); its cost on a real GPU is unmeasured. Checked on stills 0.7 s apart on software WebGL, not in motion on a
  real display or with real audio.
- LaMa fills a large hole with a blurry continuation of the foreground, so on a wide
  foreground (a treeline, a skeleton) the revealed strip shows a ghost of the displaced
  edge: the "doubled treetops" and the soft shadow behind the wires. `suburb`, `ridge`,
  `barren` and `fallen-rex` now use a clean background generated by Flux Fill
  (`flux1-fill-dev-Q4_K.gguf` through the local ComfyUI stack at `~/comfy`, RTX 3080,
  about 4-7 min a scene at 1920-2752 wide): the model regenerates the scene without the
  foreground, and the shader samples it exactly as before. The hole mask is the same one
  `plate.py` computes; the prompt describes the scene without the foreground. The plate's
  depth still comes from `plate.py`'s far-side fill, so the plate's content is not
  pixel-aligned with the photo's background; it only shows in the revealed strips, where
  the photo's content is the foreground, so the mismatch is hidden. The other three
  depthscapes keep the LaMa plates. Verified on stills of the four scenes at 1280x720
  (software WebGL, Drift at 1): the treelines, wires, rainbow and rex are sharp and the
  ghost is gone; not checked in motion, on a real GPU or with real audio.
- Judged on stills from software WebGL (lavapipe) at 960x540, two frames 3 s apart per
  scene, not in motion against real audio. Frame cost unmeasured: 24 parallax steps plus
  14 ray taps on the depth map a pixel; on weak integrated graphics expect to need render
  scale 0.75. Large camera drift (slider at 1) will show stretched edges behind foreground
  silhouettes; not checked.
- The light position and tint of each scene were set by eye from a thumbnail.
- Lasers: judged on 6 frames per scene with the slider at 1, 2.4 s apart, on software
  WebGL at render scale 0.5; not in motion, not on a real GPU. The 3D is a pseudo-distance
  from the equalised (ordinal) depth, not metric, so beam paths and scan lines are
  plausible rather than true. Beams trace 24 depth samples each to the first place they cross
  the visible surface, refine it with 6 bisection steps and end exactly on it (up to
  150 extra taps a pixel in a beam block); cost unmeasured. A crossing counts only within
  a thin shell behind the surface (12 % + 0.15), so a beam passing behind an object is
  not stopped by it, and one between two samples can still slip through a twig. Scan lines fade on ragged depth
  (foliage), and tree outlines they light look jagged at render scale 0.5. Hit spots are
  HDR 3.2 and not measured against a flash limit (small, never blinking; episodes fade
  over a quarter bar). The laser episodes are not sent over OSC, so a real laser rig
  cannot follow them yet.
- The depth maps are now at the photo's size (1920 wide), upsampled with a joint bilateral
  filter guided by the photo instead of dilated and blurred; in dark, low-contrast parts
  the guide is weak and edges follow the 1024-wide source.
- Painted beams (Megalodon, Fallen Rex): Depth Pro gives a beam in the air the depth of
  what lies behind it, so under parallax it came loose from the spot it hits.
  `tools/landscapes/beams.py` finds them by colour (excess of the laser hue over the local
  tint within about 100 px, grown from bright cores through connected haze, skipping
  what lies on the subject), paints them out with LaMa into `<id>-clean.jpg` and keeps
  the light they added as `<id>-beams.jpg`, drawn at one depth (0.70 shark, 0.76 rex) on
  iChannel0 (a fourth scene image binds there when the scene has no feedback). One depth
  per scene is an approximation: a beam really recedes towards its source, so its far
  end moves a little too much. A soft green glow stays in the clean photos at background
  depth, a faint stub of a rex beam stays near the top edge, and a few beam-lit leaves
  went onto the beam layer. Checked on 16 stills on software WebGL with Drift at 1: the
  beams stay on the triangle and the cross.
- Built-in scenes may now have four sliders (the depthscapes); the test cap was raised
  from three.
- The photos (1.6 MB) are served from `apps/web/public/landscapes/`; the renderer loads them
  on `prepare`. A thumbnail waits up to about 10 s for its images. A lost WebGL context drops
  the GL handles and re-prepares; images reload on demand through the renderer's image cache.
- Hand-cutting to a depthscape while the director is on the light side keeps light-side
  stings on top of it (stings follow the director's side, not the scene's set).

- Seven fog-free plates (`clearing`, `ridge`, `suburb`, `kelp`, `reef`, `wasteland`,
  `outlook`; Gemini stills, Depth Pro 2 H+ depth read from its 16-bit inverse-depth PNG).
  Their depth is resized and toned, not smoothed or guided. `suburb` and `ridge` carry the
  actor scenes `suburb-portal` and `ridge-omen`; the other five are not registered yet.
  The landscapes folder is now 32 MB (the 1920-wide depth PNGs are 1.3-3.5 MB each).
- The `clearing` plate is unusable for a stag scene: LaMa smears the forest behind the two
  near trunk pairs (hole 66 %) and leaves dark ghost stumps at their feet. Painting the far
  layer first and the near trunks second made it worse (LaMa paints a trunk back into a
  trunk-shaped hole; widening the hole gives flat strips with seams). A plate generated as
  an edit of the same picture with the near trunks removed is the likely fix. `outlook`'s
  plate gets a hazy, fog-like sky; it would show in revealed strips.
- `suburb-portal` and `ridge-omen` were judged on stills: three shots each at 1600x900 and
  3x crops of the wires and treelines (software WebGL, the demo's synthetic music), not in
  motion, on a real GPU or with real audio; frame cost unmeasured (a depthscape plus about
  ten noise octaves a pixel). Positions and lights were set by eye. The ridge impact on the
  drop (HDR 1.8) and the portal ring were not measured against a flash-safety limit. Their
  Lasers default to 0 and Drift to 0.15: at the depthscapes' usual 0.5 a big shot smeared
  the ridge's foreground and doubled treetops from the plate. The drop's dolly slam is not
  scaled by Drift and may still uncover more than the plates hold.
- Pixelated edges (wires in dashes, stepped treelines) came from three causes, now addressed
  for these two photos only: the photos were scaled to 1920 although the camera magnifies up
  to about 2x (now 2752, the source size); Depth Pro 2 draws silhouettes as a ramp whose
  in-between texels float on their own under parallax (`prepare.py` now snaps edges to one
  side, for grayscale input); and the new sky was cut in by depth (now by the soft matte from
  `matte.py`, counted linearly in the light, fog and layers through `gSky`). Land-against-land
  edges (a tree in front of the fire) have no matte: their cover is anti-aliased with
  `fwidth` only, so they stay harder than the photo. A move that uncovers sky behind a treeline used to show
  the photo's old, dark sky from the plate as a band along the trees; the photo's and the
  plate's parts of a pixel now take the new sky separately (`putSky`). Checked on three
  shots per scene with Drift at 1, not in motion. The matte is noisy where tree and sky
  are close in colour (it is grain-like at 1:1). A thin bright line can show along a gap
  between two crowns under the portal's beam at its brightest. The five older depthscapes
  (Depth Pro 1, 1920 wide, no matte) keep their stepped edges; `clearing`, `kelp`, `reef`,
  `wasteland` and `outlook` were prepared before the snapping and at 1920 and need
  preparing again.
- The new suburb and ridge files are larger (depth PNGs 2.7 and 3.3 MB at 2752 wide).

- The Inner Landscape extension (December 2026: four new FLUX.1-dev + Depth Pro 2 + LaMa
  plate + sky-matte depthscapes `lake-portal`, `meadow-veil`, `ashen-grove`, `road-apparition`,
  subsequently refined to 2752x1536 via FLUX.1-dev img2img; all five older Depth Pro 1 scenes
  `forest-moon`, `rainbow-stag`, `barren`, `megalodon`, `fallen-rex` also upgraded to 2752x1536
  with Depth Pro 2 maps; all eleven depthscapes now carry pixel-aligned Depth Pro 2 plate depth
  in the blue channel via `plate.py --plate-depth`, fixing the float32 `fill_far` sky-leak
  behind middle-layer trees; upgraded shared `DEPTHSCAPE` silhouette backlight halation,
  pentimento shimmer and palette-harmonized twilight fog; upgraded
  `lumen-stag` and `deep`; six `inner` transitions `pentimento`, `portal-veil`, `light-veil`,
  `mist-part`, `solarize`, `ash-drift`; four extra dark-side mantras) was judged on software
  WebGL (lavapipe) stills at 960x540 (including Drift=1 parallax checks) and on the 7-step
  transition contact sheet, never in motion against real audio or on a real GPU. Median
  rAF frame periods at 640x360 on lavapipe measured 16.7 ms (`lake-portal`, `ashen-grove`,
  `deep`), 33.3 ms (`meadow-veil`), 50.0 ms (`road-apparition`) and 66.7 ms (`lumen-stag`);
  the six `inner` transitions measured 0.3-0.8 ms at 640x360. The `portal-veil`, `light-veil`
  and `solarize` transitions and the new portals/beams draw HDR highlights outside the strobe
  cap and were not measured against a flash-safety limit. `ashen-grove` and `lake-portal`
  water reflections are layered approximations rather than raytraced reflections. Because all
  eleven depthscapes are now 2752x1536, each loaded scene uses more GPU texture memory and
  `apps/web/public/landscapes/` is larger on disk.
- Depth Pro and Depth Pro 2 weights are under Apple's research-only, non-commercial licence;
  whether depth maps made with them may be used in a paid show was not checked.
- Depthscape 2.5D/3D polish & efficiency pass (December 2026: shared `prepassPrograms`
  cache in `Renderer` compiling 1 shared prepass program across all 11 depthscapes,
  `activeParam` prepass skip when Lasers=0, 256x256 tileable 4-channel `uNoise` texture on
  unit 6 replacing heavy per-pixel `fbm`/`fbm3` in fog, laser haze, clouds and water ripples;
  Hi-Z min/max range gating for flat-tile disocclusion skip, 4-step empty-space leaps and
  160-step wire budget; unified 4-tap bilateral central-difference normals & silhouette
  cross; 10-tap Hi-Z god rays with falloff early-out; true z=0 `camO` virtual camera ray
  origin; border-clearing `laserSource` rigs, Hi-Z-accelerated `traceLaserRay`, smooth
  world-depth `laserScanPlane` sheets with visible galvo turnaround & tree cast-shadow lanes,
  haze-coupled beam core optics with early-out guard and smoothly windowed strike halos;
  `softGlow` highlight knee on portals/veils/halos/flames; organic non-starburst portals,
  perspective-foreshortened Fresnel water reflections, light-clustered bokeh motes, removed
  double vignette and dry-rock `reflectY` on `megalodon`/`barren`; `oldSky` guarded against
  hallucinated dark plate land) was verified on 960x540 software WebGL (lavapipe) stills and
  synthetic envelopes, never in motion against real audio or on a real GPU. Synchronous
  (`gl.readPixels`) full-frame median times at 960x540 on lavapipe dropped 25-41% across all
  tested scenes (`forest-moon` no-laser Drift 0.3: 85.5 -> 58.9 ms, beams Drift 1.0: 112.3 ->
  71.9 ms with beam overhead cut 22.5 -> 5.5 ms, scan Drift 1.0: 92.3 -> 57.5 ms;
  `ashen-grove` no-laser: 81.4 -> 51.1 ms, beams: 99.1 -> 60.8 ms, scan: 84.7 -> 56.1 ms;
  `rainbow-stag` beams: 87.3 -> 54.2 ms; `ridge-omen`: 76.8 -> 45.2 ms; `meadow-veil`: 72.5 ->
  50.4 ms; `barren` scan: 66.6 -> 49.8 ms; `suburb-portal` & `megalodon`: 42.1 ms).
- Flux Fill plates and Depth Pro 2 plate depth for the eight depthscapes whose LaMa or
  first Fill plates still showed through (December 2026; `tools/landscapes/fill.py`,
  FLUX.1-Fill-dev Q4_K through the ComfyUI stack at `~/comfy`, 30 steps at 1376x768:
  94-114 s an image, 175-217 s at 1920 wide on the RTX 3080):
  - `rainbow-stag`: the hole plus a box over the stag's purple aura, which the old plate
    carried and Drift 1 showed as a glow round the moving stag.
  - `forest-moon`: the hole plus a ring round the moon's disc, so no branch is cut off at
    its rim; the disc and its rays are Fill's now.
  - `meadow-veil`: the hole plus the whole fence: one treeline across the frame.
  - `lake-portal`: the hole, found at the photo's size (at the plate's it misses the trunk
    at the left shore); open sky and the far shore to the left edge, no leafy branch.
  - `road-apparition`: the hole, the poles and the wires (a black-top-hat of the photo
    over the sky and the trees between them); the road's dashed centre line is a solid
    line in the plate.
  - `ashen-grove`: everything below the ridge crest and a blob round each trunk above it,
    the sky kept, so the ridge silhouette is the photo's and the slabs behind the trunks
    are gone. Fill drew a hard shoreline (two thin bright lines); rows 402-426 of the
    plate are a vertical blend between forest and water. Where trunks crossed the sky
    the plate has faint tonal patches.
  - `fallen-rex`: the beam's haze band repainted out of `fallen-rex-clean.jpg` (1920 wide,
    `--keep-size`; the X on the skull and its glow stay), and `fallen-rex-beams.jpg`
    written again with `beams.py --light-only`, so the haze rides the beam layer. The
    plate is repainted with the whole skeleton and the green haze round the X masked
    (`--near 0.35`): no bones, no light shaft.
  - `megalodon`: the sky right of the dorsal fin repainted with the beam's green light
    taken out of Fill's input first; the cone that reached the top of the frame is gone
    from `megalodon-clean.jpg` and rides the beam layer (its light sum went from 7.3 to
    17.1). A green halo hugging the head stays, as the hit marks do. The plate is
    repainted with `--near 0.3` from a greyscale input with a box round the shark masked:
    the "mushy blob" was the shark's own middle, which the hole alone leaves in a plate.
  Every new plate got a Depth Pro 2 map of itself aligned into the blue channel. Plate
  depth 0 where Depth Pro 2 calls the plate land, behind real foreground in the hole:
  `ashen-grove` 0.6% -> 0.0%, `lake-portal` 2.1% -> 0.0% (not the backlog's 4.0% and
  5.6%, whose definition was not kept). Judged on stills at Drift 1 (software WebGL,
  960x540, five camera shots a scene, fog and lasers off, before against after): the
  glow round the stag, the ghost band by the willow, the fence and tree smears, the
  doubled wires and the slabs behind the trunks are gone; not checked in motion, on a
  real GPU or with real audio. What Fill did whenever less than all of it was masked:
  it follows what is left round the hole (the stag's aura came back as a lightning bolt;
  a beam regrew from the marks on the shark's head in five passes), it paints an object
  back into a hole shaped like it (trunks), it speckles a ragged hole edge (fill.py takes
  the median there), and a negated noun comes out ("no skeleton" gave a live dinosaur).
  The landscapes folder is now 55 MB.
  - Depth texture format/resolution: 2752x1536 `RGBA8` depth maps (16.9 MB, unmipped) still
    pack plate depth into 8-bit `B` (can step on smooth slopes) and consume ~43 MB/scene VRAM;
    moving non-wire scenes to 1920-wide or higher-precision plate depth remains open.
  - Laser/portal HDR highlights remain unmeasured against a formal flash-safety limit.
- 3D Gaussian Splat Inner Landscape scenes (all 11 scenes: `forest-moon-3d`,
  `rainbow-stag-3d`, `barren-3d`, `megalodon-3d`, `fallen-rex-3d`, `suburb-portal-3d`,
  `ridge-omen-3d`, `lake-portal-3d`, `meadow-veil-3d`, `ashen-grove-3d`,
  `road-apparition-3d`; baked locally via Apple SHARP `tools/landscapes/sharp.py` inside
  the `comfyui` Docker container on RTX 3080: unpruned ~1.17M valid splats packed as
  Niantic SPZ v2, 14.17–15.34 MB each, 6.39–8.55 s inference/scene after checkpoint load;
  two-pass MRT WebGL2 pipeline in `packages/visuals/src/renderer/splatPass.ts`,
  `spz.ts`, `splatCamera.ts` and `splatFx.ts` with compact 32 B/splat GPU layout
  (`RGBA32F` pos+alpha, normalized `RGBA16F`/`RG16F` covariances, pre-tonemapped `RGBA8`),
  tight alpha-cutoff quads, premultiplied `RGBA16F` color + `R16F` inverse-depth MRT
  (10 B/px), off-thread Blob Web Worker 14-bit AABB counting sort (7.90 ms vs 12.05 ms
  sync in Node microbenchmark) with double-buffered index VBOs/VAOs, GPU-tier +
  `renderScale`-driven importance-ordered progressive LOD, 64x2 3D laser/galvo-shadow
  prepass, and 11 bespoke Female Pentimento 3D actors including unified analytical 3D
  volumetric laser projections with swirling fog tomography on `fallen-rex-3d` (cross)
  and `megalodon-3d` (triangle prism), stride-locked clearing-depth Luminous Stag on
  `forest-moon-3d`, and pine-ridge wildfire/sanctuary/birch 3D lighting on
  `ashen-grove-3d`): verified in headless Chromium on software WebGL (lavapipe) at
  960x540 across all 11 scenes (`e2e/splats.spec.ts` passed in 1.8 m with zero
  console/GL errors, 12.7–93.0% 2-pose frame change) and Vitest unit tests
  (`packages/visuals/test/spz.test.ts`, 4/4 passed; 82/82 visuals tests), never measured
  on real dGPU/iGPU hardware (RTX 3080 / Intel UHD) or in motion against real audio.
  The `suburb` and `road-apparition` source photos were regenerated without utility poles
  or powerlines (`suburb-clean.jpg`, `road-apparition-clean.jpg`); both 3D splats and both
  2.5D depthscapes were re-baked from them (Depth Pro 2 depth, LaMa plate, sky matte at
  1344x756, half the original 2752x1536), and the `suburb-portal-3d` wire-bypass workaround
  was removed.
  Real-GPU frame cost and Web Worker sort throughput under browser load remain unmeasured;
  laser/portal/meteor HDR highlights remain unmeasured against a formal flash-safety limit.
  Apple SHARP weights (`sharp_2572gikvuh.pt`) carry the Apple Machine Learning Research
  License (non-commercial).

- Inner landscape shadows behind foreground items (December 2026, seen in the demo at
  Drift 1): `ashen-grove` dark shadows behind the trunks; `fallen-rex` dark
  shadows behind the skeleton; `megalodon` a dark shadow behind the dorsal fin;
  `lake-portal` a dark (against the sky matte) shadow behind the left tree crown;
  `suburb-portal` odd edges on the last layer against the sky matte, and the cables
  glisten (aliasing?); `road-apparition` fine except the cables in front of the dark wood,
  which carry sky-matte-coloured shadows (the ones against the sky are fine). Both 2.5D
  scenes were re-baked from the powerline-free photos (December 2026): the cable artifacts
  are gone, and the two fixed poses the artifacts were found at — eye (0.05, 0) dolly 0.15
  and eye (-0.05, 0.03) dolly -0.1 — plus 12 drift poses per scene at 960x540 and 2x
  treeline crops show no odd sky-matte edges or sky-valued blotches; `plate.py --lift`
  (0.01-0.05 %) and the default `clamp_far` are applied.
  `rainbow-stag` fine except an outline shadow on the stag itself; `forest-moon` many
  dark shadows behind the trees. Causes, found on 960x540 software WebGL stills at a fixed
  pose (eye 0.05, dolly 0.15), never in motion or on a real GPU:
  1. Plate depth nearer than what the plate shows (Depth Pro 2 reads clouds and Fill's
     patches as land; quantile matching lifted backgrounds to the depth of the object
     they hide), so fog, the light and the sky paint shade an uncovered strip as near land.
     Fixed: `plate.py` `clamp_far` holds plate depth in the hole to the far side of its
     edge (+0.02) and to 0 where that is sky, except where the plate shows what the photo
     shows and its depth agrees or calls it sky (`unchanged`, `SAME_TOL` 0.05,
     `SAME_DEPTH` 0.03): there it takes the photo's depth. That exception was needed
     because the hole peels the top of a far ridge too, and the first version turned a
     kept ridge into sky. Applied to the other ten with `--clamp` from their original
     depth maps (14-40 % of hole pixels changed). The `megalodon` fin shadow is gone;
     `fallen-rex` is a little cleaner; `forest-moon`, `lake-portal`, `barren`,
     `meadow-veil` and `ridge-omen` show no visible change. The inverse error stays: Depth
     Pro 2 puts sky-valued blotches in the `road-apparition` woods (sky paint beside the
     cables). Lifting them to the far side was tried and dropped: behind the dense willow
     in `lake-portal` it turned Fill's open sky into land.
  2. Partly fixed. Fill plates do not match the photo at the silhouettes: `fill.py` bends
     the fill's shading at the edge of the mask it was given, and the big manual masks put
     that edge far from the foreground. `forest-moon`'s plate is a dark-rayed starburst
     where the photo has a misty glow; `rainbow-stag`'s purple aura was masked out.
     `ashen-grove` has a new plate: `edit.py` (Nano Banana 3 on OpenRouter, $0.06) removed
     the trunks, log and reeds and kept the photo's ridge, water and sky in place; `fill.py
     --fill` composed it; `plate.py --registered` took its depth from the photo (the far
     side only where the edit removed something). Of four models on the price/performance
     front (rankings in `~/auto_vj-notes/2026-12-10-generative-model-rankings.md`), only
     Nano Banana 3 kept the registration (2 px at 688 wide, same brightness): both MAI-Image-2.7
     models reframed the photo, and FLUX 3.1 came out 16 % brighter. On stills at two
     poses the dark slabs and the broken ridge line are gone. Left open: a dark box where
     the ridge meets the left frame edge at eye (-0.05, 0.03); one trunk foot whose bark
     matches the ridge keeps trunk depth; Depth Pro 2 on this plate put the far ridge at
     infinity, so `--plate-depth` is wrong for it. `forest-moon`, `rainbow-stag` (aura
     kept), `fallen-rex` and `megalodon` got the same treatment ($0.25 for the four
     edits; all came back at scale 1.00 and no offset, brightness 0.98-1.14x). The
     isotropic `fill_far` raised a land "tent" where the stag's head stood against the
     sky and kept the body's silhouette in the ground, so `--registered` now refines along
     rows (`row_fill`): sky where the kept pixels left and right are sky, else between
     them, never nearer than `fill_far`. All five were rerun with it (`ashen-grove`
     unchanged on stills). The "trunk before the ridge" test now compares with the
     nearest land behind (sky excluded) instead of requiring a land far side, and the
     flood-grow is a connected-components pass (`surface_of`, scipy: same output,
     `megalodon` 80 s instead of over 10 min). Left open: a small pink fragment by the
     stag's hind leg; a thin dark strip still runs above `fallen-rex`'s back at
     eye (-0.05, 0.03).
     Also fixed: Depth Pro 2 called some treeline crowns sky in the old plates, and the
     sky paint and fog washed them pale (the `road-apparition` blotches). `plate.py
     --lift` gives land depth to hole pixels whose plate depth is sky but whose plate is
     darker than 0.6x the photo's sky within 48 texels. Applied to `barren`, `suburb`,
     `lake-portal`, `meadow-veil` and `road-apparition` (0.04-0.67 % of each picture);
     not to `ridge`, where the sky is as dark as the land and it put a dark slab over the
     city glow.
  3. Mostly fixed in the shader. The photo and plate are mipmapped, and `texture()` at the
     marched uv picked the mip level from a 2x2 quad whose uvs jump across a depth edge,
     so every silhouette got a blurry, quad-stepped rim: that was the dotted outlines,
     `rainbow-stag`'s stair-stepped ghost and most of `forest-moon`'s and `barren`'s
     speckle. They are now sampled with `textureGrad` on the undisplaced picture point
     (`gBdx`, `gBdy`). Separately, the march started below a near object whenever it lay
     between the three level-2 Hi-Z taps that set the start depth (rays span about 140
     texels at eye 0.05); it now takes five taps at a level whose tiles cover the gap
     between them. That removed `ashen-grove`'s dark boxes where trunks cross the ridge.
     Left open: thin wires are still point-sampled by the march, so in motion at 960x540
     (about 2.9x minification) they break into dots; at 1920x1080 they stay nearly solid.
     A fix would supersample the march on thin structures (cost unmeasured on a real
     GPU).
  4. Fixed in the shader: photo pixels within 1.5 texels beyond a nearer edge carry part
     of the object; once a move opens the edge by more than about a texel, they take the
     registered plate instead, so no contour trails the object. Unchanged at rest. In
     `suburb`, `matte.py` widened the land edge after the plate depth was made, so the
     crowns' edges may still disagree (the olive fringe; not rechecked).
  All of the above was checked on 960x540 software-WebGL stills at two poses (eye
  (0.05, 0) dolly 0.15 and eye (-0.05, 0.03) dolly -0.1) for all eleven scenes, never in
  motion, on a real GPU or with audio. Also seen and still open: under the `suburb`
  wires a faint darker ribbon follows each wire in motion (also before these changes);
  `barren` shows rainbow-coloured tree crowns at large moves (also before); the
  `lake-portal` willow fronds were not rechecked at large moves.

## Bridge

- A control page served from `http://<lan-ip>:8787` is not a secure context, so audio
  capture does not work there; keep the control page on localhost.
- OSC goes out as plain messages with `setTimeout` lead compensation, not as bundles
  with time tags.
- The bar is a direct light source. Its strobe obeys the cue's cap, and the drop flash
  and the white crossing are single events, but the kick wave, the snare sparkle and the
  beat pulse of a build modulate brightness at the beat rate (about 2-3 Hz) and were not
  measured against a flash-safety limit.

## Dedicated GPU mode and the larger models

- Real hardware WebGPU measured on native Windows Chromium 158 (RTX 3080 Laptop GPU,
  Dawn D3D12) vs WASM CPU on the same machine (`edm128_48000.wav` fake mic, 20 ms step
  budget):
  - `Zero`: WASM **5.0 / 6.8 ms** (p50 / p95, backlog 0) vs WebGPU **16.1 / 20.9 ms**
    (backlog 7).
  - `Live`: WASM **7.0 / 9.5 ms** (backlog 0) vs WebGPU **16.5 / 25.9 ms** (backlog 1).
  With ~650 small kernels a step and no `enableGraphCapture`, per-step WebGPU dispatch
  and logits readback create a ~16 ms fixed floor, making WASM 2.4-3.2x faster than
  WebGPU for `Zero` and `Live` on a real RTX 3080. `e2e/gpu-parity.spec.ts` checks WebGPU
  device-resident KV-ring parity within 5e-3 over 48 frames (on SwiftShader); `Large` on
  real WebGPU and the 1.5x/2x supersampled render scales remain unmeasured.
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
  frame-time fallback (no timer queries) was only simulated.
- Slow displays (24/30 Hz projectors): a steady frame interval above 20 ms is taken for
  the display's refresh once it is shown not to come from the GPU: with timer queries,
  by fitting a 60 Hz frame and seeing the cadence stay slow; without, by one shrink to
  the floor that gains nothing (a CPU-bound frame is treated the same way, which is what
  it needs). Simulated only: a 2-4 s dip in scale after the output opens, then the full
  frame budget. A scene too heavy to fit 16.7 ms even at the floor never proves the
  display slow and stays at the floor. A 50 Hz display whose GPU-bound cadence is 25 fps
  can be read as a 25 Hz display. Never seen on a real projector; whether rAF follows a
  24 Hz secondary display (rather than the primary one) depends on OS and browser.
- The output evaluates each frame one refresh ahead (the time it reaches the screen,
  17 ms at 60 Hz, 42 ms at 24 Hz). Visual offsets calibrated before this change are
  about one refresh too large. Display processing on top is the Visual offset's job.
- Frame-rate cap (off/60/30/24): the output loop wakes on every refresh and draws when
  the next frame is due, so 24 on a 60 Hz screen alternates 33 and 50 ms frames; the
  scale controller budgets the capped interval. Simulated in the controller tests only;
  power saving, smoothness and the interaction with a real compositor are unmeasured.
  The present lead stays one display refresh with a cap, so a capped frame is evaluated
  for its first refresh on screen, not the middle of its time there.
- Performance warnings in the HUD (output below 85 % of its target for 4 s; model p95
  over the 20 ms step budget or a backlog; beats reported more than 20 ms late). The
  thresholds are guesses and were checked by unit test only, not against real slow
  hardware.
- e2e on software WebGL (lavapipe): all 56 Playwright tests across the 14 specs now pass
  (including the four previously failing `output.spec`, `scenes.spec`, `stings.spec` and
  `nextup.spec`).
- End-to-end audio-input-to-drawn-frame latency and real-GPU pass timing (measured on
  Chromium via Mesa 26.3.1 D3D12 ANGLE GL-EGL at 1920x1080, `edm128_48000.wav` fake mic,
  `visualOffsetMs = 0`, 10 s steady window after warmup; covers `AudioContext.baseLatency`
  + 5.8 ms quantum + worklet-to-output delivery + output-to-rAF + rAF CPU + GPU fence
  signaled; does **not** include OS audio driver capture latency, compositor flip or
  display scan-out):

  | GPU & previews | Baseline p50 / p95 | Optimized p50 / p95 | Steady frames (10 s) |
  |---|---|---|---|
  | RTX 3080 Laptop (WSL2 Mesa), previews ON | 73.3 / 286.9 ms | 41.2 / 55.1 ms | 402 -> 605 (60.0 fps) |
  | RTX 3080 Laptop (WSL2 Mesa), previews OFF | 44.4 / 115.9 ms | 40.8 / 52.7 ms | 556 -> 604 (60.0 fps) |
  | Intel UHD (WSL2 Mesa), previews ON | 86.6 / 2,652.3 ms | 59.9 / 95.1 ms | 89 -> 549 (6.2x) |
  | Intel UHD (WSL2 Mesa), previews OFF | 87.4 / 137.6 ms | 59.9 / 78.9 ms | 365 -> 574 (57.4 fps) |
  | RTX 3080 Laptop (Win native D3D11), previews ON | — | 41.0 / 54.6 ms | 579-599 (60 fps) |
  | RTX 3080 Laptop (Win native D3D11), previews OFF | — | 41.6 / 50.8 ms | 585-599 (60 fps) |

  Heavy scenes and crossfades at 1920x1080 scale=1 (`EXT_disjoint_timer_query_webgl2`
  median `scaledMs`, zero GL errors):
  Intel UHD (WSL2 Mesa, iGPU mode): `petal-garden` 89.8 -> 35.6 ms, `bloom-chain`
  40.9 -> 14.2 ms, `meteor-season` 33.4 -> 14.6 ms, `ashen-grove` 41.6 -> 24.1 ms,
  `suburb-portal` 37.1 -> 22.9 ms, `bloom-3d` 30.2 -> 26.2 ms, `glass-rex` 41.2 -> 33.5 ms,
  `bloom-prism` 19.0 -> 15.0 ms, `forest-moon` 37.9 -> 30.9 ms, composite 2.09 -> 1.50 ms,
  `xfade(shatter)` 135.3 -> 62.9 ms, `xfade(glass-drain)` 56.8 ms, `xfade(chomp)` 74.0 ms,
  `xfade(zoom)` 37.7 ms (with outgoing Slot A frozen on iGPU).
  RTX 3080 Laptop (native Windows D3D11/FXC): composite **0.05 ms**, `bloom-chain` 0.63 ms,
  `meteor-season` 0.60 ms, `petal-garden` 3.87 ms, `superbloom` 3.97 ms, `bloom-3d` 4.41 ms,
  `glass-rex` 4.46 ms, `ashen-grove` 4.45 ms, `xfade(dissolve)` 5.52 ms,
  `xfade(shatter)` 6.86 ms. Cold Windows FXC warm-up dropped from ~58 s to ~33.6 s (WSL2
  RTX 3080: 20.6 -> 11.0 s) by warming the active style's scenes first and only the 8 core
  transitions eagerly (compiling rarer transitions on demand).
  What was changed: dedicated low-latency `envWorker.ts` receiving raw AudioWorklet quanta
  over a second `MessagePort` and posting `env` directly to `BroadcastChannel('autovj-live')`
  without blocking on ONNX inference (`worklet->output` p50 down to 3.1-3.7 ms; Intel UHD
  `outEnvDelay` p95 down to 10.8-13.5 ms even under load); direct worker-to-output
  `autovj-live` for `grid`/`mod`/`cue`; automatic WebGL2 GPU-tier detection (`gpuProfile.ts`)
  so discrete GPUs get full visuals quality (HiDPI, live dual-slot crossfades, 768 MiB
  full-res image cache, normal preview cadence) while keeping the beat model on faster WASM
  CPU, and integrated/software GPUs automatically get low-power protections (frozen Slot A
  crossfades, `dpr <= 1`, 256 MiB / 2048 px cache, stricter `previewBudget`); pausing
  background thumbnail generation while output is connected; non-blocking `gl.fenceSync`
  queue cap (two frames then; now one on integrated GPUs and two on discrete ones, see
  "Native Windows pass (December 2026, third)"); moving async shader/transition warm-up outside
  `GpuTimer`, prioritizing active-style scenes and warming only the 8 core transitions
  eagerly; direct mip-level FBO Hi-Z pyramid; 4-tap bilinear bloom upsample and leaner
  composite; skipping bloom when `bloom <= 0.001` and target clears for non-feedback scenes;
  per-scene cost memory and fast overload drop in `RenderScaleController`; zero-offset
  transient peak latching in `ShowState`; batched WebGPU KV ring copies; sparse CSR mel
  filterbank; and optimizations in the heaviest scene and transition (`shatter`,
  `glass-drain`, `chomp`, `zoom`) shaders.
- Still unverified: real audio capture devices, real MIDI hardware, macOS Metal, and
  Linux-native GPU drivers. (Intel UHD on native Windows D3D11 is now measured: Optimus
  routes `chrome.exe` to the RTX 3080 whatever the power-preference flags say, but
  `--use-adapter-luid` selects the adapter; see "Native Windows pass".) Compositor presentation and display scan-out delay sit
  outside browser JS timing and remain compensated by `visualOffsetMs` (with the guided
  3-step Sync wizard in `SyncCard.tsx` + 120 BPM `SoundcheckClick` + venue presets; the
  wizard's audio click and dual projector/WLED flash were verified in Playwright, not yet
  on a physical projector + WLED rig).
- Live and Large report beats about 26 ms after they sound even with no compute cost
  (`labelShift` 1 against Zero's 3; measured -26 ms against Zero's +14-15 ms on edm128 and
  dnb174 with ONNX Runtime CPU in Node). In the browser the step time and any backlog
  come on top. Cues for a beat therefore land late, and a negative Visual offset cannot
  pull them earlier (a cue whose time has passed applies at once). Announcing beat N+1
  from the clock's prediction at beat N would fix it; not implemented.
- Envelopes reach the output at ~172 Hz; a frame keeps the peak kick, snare and air of
  the samples it covers (mid and energy follow the newest), so transients between
  frames are not lost at 24-30 fps. Judged by unit test only.
- The composite now always runs at native resolution, so a render scale below 1 no
  longer shrinks it; on a 4K or HiDPI screen with a weak GPU that fixed cost is
  unmeasured.
- Both slots render at full scene scale during a crossfade in Dedicated GPU mode; in
  integrated mode (`gpuMode !== 'dedicated'`), outgoing Slot A is frozen on its last frame
  during crossfades to cut transition GPU cost nearly in half. Every slot keeps two RGBA16F
  targets even without feedback.
- `env` goes directly from the analysis worker to the output window over `autovj-live`
  at ~172 Hz against ~60 fps; the mel filterbank is now sparse (CSR), while the FFT is
  still complex-input (< 1 % of budget).

### Native Windows pass (December 2026, second)

Native Windows Chromium 158 driven from WSL, headless (`--headless=new`), 1920x1080,
`edm128_48000.wav` as a fake microphone, interleaved old/new builds over two rounds.
Adapters chosen with `--use-adapter-luid`: RTX 3080 Laptop GPU and Intel UHD (Tiger Lake,
both ANGLE D3D11/FXC), WARP (Microsoft Basic Render Driver) and SwiftShader. Headless
Chromium has no real display or audio device: compositor, present and scan-out delay, and
the WASAPI capture path, are not in these numbers.

- Scene GPU time at 1080p, scale 1 (timer queries): RTX every scene 0.2-4.6 ms
  (`petal-garden` 4.6, `superbloom` 4.5), composite 0.3-0.5 ms. Intel the depthscapes
  `forest-moon`, `fallen-rex`, `lake-portal`, `road-apparition` 37-39 ms, `ashen-grove`,
  `meadow-veil`, `petal-garden`, `megalodon`, `rainbow-stag` 32-35 ms, `bloom-3d` 24 ms,
  `superbloom` 14 ms, composite 1.4 ms; crossfades `chomp` 47, `glass-drain` 36,
  `shatter` 35 ms. WARP `plasma` 48, `tunnel` 73, `petal-garden` 255, `superbloom` 343 ms,
  composite at 1080p 15.6 ms; SwiftShader about twice WARP. The depthscapes are still the
  heaviest scenes on Intel and run at scale 0.5-0.75 there; their shader was not changed.
- Cold start (fresh profile): 33.5-34.6 s (RTX) and 39.8-43 s (Intel) until warm with two compiles
  in flight; four cut it to 26.5 s and 30.6 s, eight gained nothing more. A reused
  profile (Chrome's GPU shader cache) is warm in 2-7 s.
- Cuts through transitions outside the eight warmed ones compiled on the frame of the
  cut: on a cold profile 850-1017 ms frames (`chomp`, `egg-hatch`) and 100-233 ms
  (`glass-drain`, `shatter`), and the GPU timer counted the stall, so even the RTX
  dropped to scale 0.65. All transitions now compile in the background after warm-up
  (and on cue arrival); over ten such cuts the longest frame was 17.8 ms (Intel) and
  17.1 ms (RTX), none over 25 ms. A cut in the first seconds after warm-up, before the
  background compile reaches its transition, still compiles it then (shorter, as the
  compile started on the cue), and a frame that compiles is left out of the scale
  controller's timing.
- Output window process: the output was opened with an opener and shared the control
  page's renderer main thread. A 200 ms busy loop each second on the control page froze the
  output for 200 ms (Intel: 50 fps, longest frame 205 ms); opened with `noopener` the
  output stayed at 60 fps (longest frame 59 ms, a director cut). Without a window handle a
  blocked pop-up is reported after 8 s with no output connecting, and the control page
  can only ask the output to come to the front or close (`raise`) over the channel.
- GPU frames in flight 2 -> 1, Intel, heavy scene held: modelled input-to-GPU-done latency
  p95 77-84 -> 56-61 ms (`superbloom`), 65-74 -> 58 ms (`forest-moon`), p50 2-7 ms lower,
  99th-percentile frame interval 52-77 -> 38-49 ms; no change in frame count. RTX neutral
  headless; headful at 60 Hz it halved heavy scenes on the RTX (third pass below), so
  discrete GPUs are back at two.
- Analysis context: a 48 kHz -> 22.05 kHz MediaStream path into an AudioContext measured
  30.2 ms (max 40.2) against 20.0 ms (max 20.7) for 48 -> 48 kHz (impulse between two
  contexts, headless Chromium, fake audio device). The context now runs at the device
  rate and the capture worklet downsamples (`StreamResampler`, Kaiser-windowed sinc,
  74 taps at 48 kHz, 0.75 ms delay). On the three fixtures resampled from their 48 kHz
  renders it matches scipy `resample_poly` in beat F, downbeat F and the state timeline
  exactly. In the browser the envelope arrival p95 went from 13-14 ms to 7.3-7.7 ms and the
  beat lead from 0.5-1.5 ms to 3.6-4.3 ms; the absolute gain on a real microphone through
  WASAPI was not measured. Visual offsets calibrated before this change are about 10 ms
  too large; run the Sync wizard again.
- WebGPU beat model (Dedicated GPU mode): Zero on the RTX took 21.9 ms a step (p95 30) with
  a backlog of 33 and beats reported 196 ms late; on Intel 30.6 ms and 465 ms late; Live
  15.9 ms (RTX) and 46.4 ms (Intel). Wasm: 5-8 ms, no backlog. Zero and Live now stay on
  wasm in every mode; Large still goes to WebGPU in Dedicated mode and is unmeasured
  there (its ONNX graph is not in the repository).
- Whole pipeline, final against previous build (director on, previews on, modelled
  input-to-GPU-done latency without capture and display): Intel p50 42.6/37.6 ->
  38.6/41.5 ms, p95 91.9/77.2 -> 63.4/66.9 ms, slowest 1 % of frames 71/55 -> 41/50 ms;
  RTX p95 48.2/49.8 -> 46.3/46.4 ms. WARP: 78 -> 44 ms p50 at a steady 30 fps with the
  640x360 canvas, falling to 13-16 fps on a heavy scene at scale 0.4 (the old build ran
  34-38 fps at 0.4 on light scenes and 5 fps on heavy ones).
- `tools/windows/launch.ps1` was run with `-List` and `-DryRun` only: it found the three
  adapters and built the same `--use-adapter-luid` values the benchmarks used. A real
  start, and Chrome, Brave and Edge (not installed here), were not tried. LUIDs come from
  `HKLM\SOFTWARE\Microsoft\DirectX`, which held stale zero entries next to the current
  ones on this machine.
- Not done: `desynchronized` canvas and DirectComposition overlay promotion were not
  measured (headless has no presentation); the sting overlay above the canvas may keep
  the canvas from being promoted. The control window's live preview still renders in the
  same GPU process as the output (one browser can drive only one adapter).

### Native Windows pass (December 2026, third: headful, RTX laptop)

Native Windows Chromium 158, headful (a real window and display, unlike the passes above),
the output fullscreen on the laptop's internal panel (Sharp LQ156M1JW03, 1080p, 60 or
240 Hz, wired to the Intel GPU, so the RTX's frames reach it through Optimus), RTX 3080
Laptop through `--use-adapter-luid`, `edm128_48000.wav` as a fake microphone, director off
and one scene held per 8 s window after 5 s settling. Numbers are the HUD's own (output fps,
frame start to GPU completion, modelled sound-to-reaction) plus `nvidia-smi` P-states.

- At 60 Hz the RTX spends most of a show in P5/P8 (210-585 MHz core, 405-810 MHz memory
  against 1545/7001 MHz in P0) at 30-40 % load: with one frame in flight it idles
  between frames and the driver never boosts. Heavy scenes then take 20-35 ms from frame
  start to completion and drop to every other refresh: `rainbow-stag` 31-42 fps,
  `road-apparition-3d` 32-45, `bloom-3d` 40, all at scale 1, because the GPU timer sees
  each pass within budget. `horizon` holds 60.
- Two frames in flight on discrete GPUs (`gpuFramesInFlight`), previews on, two
  interleaved rounds against the previous build at 60 Hz: `rainbow-stag` 37-38 -> 58-60
  fps, `road-apparition-3d` 34-40 -> 59-60, `bloom-3d` 40 -> 59-60; GPU done p50 27-35 ->
  17.5-21 ms; P0 samples 19-21 -> 51-54 of about 115. The modelled reaction moved by
  -13 to +10 ms per scene and round (noisy): about the same latency, up to twice the frames.
  Integrated and software GPUs keep one.
- Re-polling the fence every 1 ms instead of waiting a refresh (one frame in flight) was
  tried and not kept: no consistent gain over two interleaved rounds.
- 240 Hz panel (the launcher now switches to it): the load alone keeps the RTX in
  P0/P3, GPU done 4.5-6 ms, output 180-240 fps, modelled sound-to-reaction 15-18 ms against
  32-57 ms at 60 Hz. Uncapped, the scale controller budgets 4.2 ms and holds
  `road-apparition-3d` at 0.55-0.85. The new 120 cap holds every measured scene at scale 1
  and 120 fps for 1-3 ms more (16-21 ms).
- NVIDIA "Power management mode: Prefer maximum performance" for the driver's Google Chrome
  profile (which `chrome.exe` of Chromium falls under), set through NVAPI DRS: no
  measurable change at 60 Hz (the GPU still dropped to P5/P8), none needed at 240 Hz; not
  shipped, and the profile was put back to the driver default.
- The HUD's sound-to-reaction model ignored the frame-rate cap (it assumed a frame every
  refresh); it now waits half the cap's interval. A software-tier default cap that the
  user did not set is still not counted.
- The perf warning held a 240 Hz output to 240 fps (185 fps read as slow); it now targets
  at most 60 fps.
- Chrome tracing with the `cc` category on the output page halved its frame rate; the
  `PipelineReporter` presentation times were therefore not used. Scan-out, the Optimus copy
  to the Intel GPU and the panel itself are still only in the model, not measured
  optically.
- Not measured: a projector or external monitor (it may be wired to the RTX directly,
  without the Optimus copy), the `DXGIWaitableSwapChain` feature (present in this
  Chromium, it shortens Chrome's own swap-chain queue), the Windows power plan
  (this laptop runs the vendor's "Smartmanager Balanced"), real audio input, and the
  Intel GPU in this headful setup.
- `autovj.ps1` switches the refresh rate only when the internal panel (WMI connection
  type internal or embedded DisplayPort) is the only active display; run on this laptop
  (60 -> 240 Hz on start, back on `-Stop`). The tray's watcher that restores the panel when
  a second display appears, and the tray Stop/Exit paths, were not exercised: no
  projector was attached.
- Show day uses an HDMI projector. On this laptop the RTX owns four display outputs and
  the panel is on the Intel GPU, so HDMI is most likely on the RTX: the output would then
  skip the Optimus copy measured above, and a display on the RTX may also change its
  P-states. None of that, nor the 60 Hz results above, was measured with the projector.
- Chrome with a 240 Hz primary panel next to a 60 Hz projector may pace every window to
  the panel; the launcher avoids the combination, but a manually set 240 Hz panel can
  still produce it. Not tested.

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

## Audit findings (December 2026)

The correctness items from the audit are fixed; what is left is listed below.

### Fixed

- `ShowDirector`: a kickless build's fast-path drop now retracts against the groove
  level (`buildConfirmDb`, a new `DirectorConfig` field that `featuresConfirm` also
  reads instead of a hardcoded 6 dB); a second onset inside the probe window no longer
  replaces the armed probe; a probe whose window crosses `onBeat` completes instead of
  being orphaned by `onBeat` clearing `this.armed`; the gapless drop path needs a build
  peak, so a build that never had a kick goes through the armed path with its margin.
- `ShowState.cues` is capped at 512 (oldest dropped), like `envQueue`.
- `importShaders.wrapScene` strips comments before `PARAM_DECLARATION` and matches
  declarations with initializers.
- WebGPU: a pipeline whose device buffers cannot be made now falls back to wasm and
  says so, instead of aborting init.
- `capture-processor.js` origin: not a bug. `ShowPipeline.reset()` keeps the origin and
  the wall clock re-measures from the next quanta, so a source switch needs no
  re-announcement (checked against `resetAll`/`restartStream`).
- Web: `StingsCard` beats slider uses `STING_LIMITS.maxBeats`; an output window that never reports is
  closed after 8 s; `watchOutput` runs every preview tick (a background tab throttles
  the timer, so a closed window is still noticed within seconds); `loadPersisted` falls
  back to the v1 blob when the v2 JSON is corrupt; `engine.ts` keeps the requested model
  and GPU; `engine.dispose()` is wired to `pagehide`; `GpuCard` says Live reports beats
  ~26 ms after they sound.
- Bridge: static serving answers `Range` with 206/416.
- Hot paths: `measureTick` sorts a reused scratch array; the output loop resizes only
  when the viewport changed; `runner.ts` reuses one `BigInt64Array` for the int64 feeds;
  `ContextWallClock` keeps its minimum incrementally; `timeline.cancelTag`/`cancel`
  compact in place.
- `refreshScenes` sends the 404 KB of shader sources only when a scene is new or its
  source changed; a toggle or slider reset goes out as a `scenePatch` (8 KB of enabled
  flags and slider defaults) that the output merges into its list.
- The analysis worker polls at 10 ms instead of 4 ms; every alarm is scheduled ahead of
  its due time (MIDI ticks 12 ms, the missed-beat alarm 25 ms) and `pushQuantum` polls
  after each quantum.
- The snare band is gated by its onset detector instead of the detector's result being
  discarded: a hit latches the band to 1 and decays over 0.12 s, so steady noise no
  longer reads as a hit (0.98 before, under 0.2 after on the test signal).
- The renderer's image cache no longer evicts an image a live slot shows or one the last
  frame used, so a decode that finishes between frames cannot cause a reload.

### Open

- `snapshot()` clones up to 1.5 MB of sting SVGs (built-ins stripped, imports whole) on
  every `hello`/`ready` and on start.
- `fitText` still forces one write-then-read layout check per text line on text sting start
  (the inner per-word `getComputedStyle` loop was removed).

## Stage Mode, Bridge Hub, Mobile VJ Remote & Crowd Party App (Phases 1 & 2)

- Verified with Vitest (`apps/bridge/src/qr.test.ts`, `hub.test.ts`, `crowd.test.ts`, `bridge.test.ts`),
  Playwright (`apps/web/e2e/vj-remote.spec.ts` covering both Stage Mode + `/vj` remote and
  `/play` crowd soundboard/doodle/shoutout/voting + VJ Crowd moderation across 4 browser pages,
  plus `stings-unit.spec.ts`), and a native Windows Node v26.12.1 live smoke test of
  `C:\auto-vj\bridge\dist\cli.js` (detected LAN IPv4 `192.168.1.174`, skipping WSL and Tailscale
  interfaces, served `/vj`, `/stage`, `/play`, `/api/session`, `/api/vj/auth`, and
  `launch.ps1 -Gpu dgpu -DryRun` resolved RTX 3080 LUID `0,70798` + native Chromium).
- Still unverified on real hardware: live iOS/Android phones on `/vj` and `/play` over the
  flat router LAN (note Windows Firewall requires the Wi-Fi/Ethernet profile to be set to
  `Private`), live visible `start-party.ps1` launch, multi-guest load/touch-drawing feel on
  real phone screens, and a real audio interface auto-starting in Stage Mode without a
  first-time user gesture.
- Soft phrase-synced crowd voting (`HostLink.checkPhraseVoteNudge`) is gated behind `autoDirector`,
  a 45 s VJ override grace period, non-pinned style modes, and a `0.45 * influence` probability
  cap; its musical feel on a live multi-hour set with real guests has not been tuned yet.
