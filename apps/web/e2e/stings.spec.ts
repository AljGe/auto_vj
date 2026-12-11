import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { changedRatio, decodePng } from './png';
import { BUILT_IN_STINGS } from '../src/stings/builtin';

async function startDemo(page: Page): Promise<void> {
  await page.goto('/?demo=1');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000, intervals: [500] })
    .toBe('demo');
}

const beat = (page: Page) => page.evaluate(() => Number(document.body.dataset.beat ?? ''));

test('the sanitiser keeps artwork and removes everything that can run or load', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(() => {
    const engine = window.autovj!;
    const hostile = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="200" height="100" onload="window.__pwned = 1">
  <style>
    @import url("https://example.invalid/x.css");
    @font-face { font-family: f; src: url(https://example.invalid/f.woff); }
    body { display: none }
    .a { fill: #f00; stroke: url(https://example.invalid/p.svg#x); background: url(https://example.invalid/b.png) }
    .b { fill: url(#grad) }
  </style>
  <script>window.__pwned = 2</script>
  <defs>
    <linearGradient id="grad"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#08f"/></linearGradient>
    <g id="unit"><rect width="10" height="10"/></g>
    <g id="bomb"><use href="#unit"/><use href="#unit"/></g>
  </defs>
  <foreignObject width="10" height="10"><iframe xmlns="http://www.w3.org/1999/xhtml" src="https://example.invalid/"></iframe></foreignObject>
  <a href="javascript:window.__pwned = 3"><circle cx="5" cy="5" r="4"/></a>
  <image href="https://example.invalid/track.png" width="10" height="10"/>
  <image href="data:image/svg+xml;base64,PHN2Zy8+" width="10" height="10"/>
  <image xlink:href="data:text/html,x" width="10" height="10"/>
  <use href="https://example.invalid/sprite.svg#a"/>
  <use xlink:href="#unit" x="20"/>
  <use href="#bomb"/>
  <path class="a" d="M0 0L10 10" onclick="window.__pwned = 4" style="stroke-width:2;behavior:url(x.htc);fill:url( 'javascript:1' )"/>
  <rect class="b" id="grad2" width="20" height="20" fill="url(https://example.invalid/#grad)" filter="url(#f)"/>
  <circle cx="50" cy="50" r="10" fill="url(#grad)" stroke="jav&#10;ascript:alert(1)"/>
  <animate attributeName="x" from="0" to="9" dur="1s" repeatCount="indefinite"/>
  <set attributeName="href" to="javascript:1"/>
  <text x="5" y="50" font-family="Papyrus" font-size="12">hi <tspan>there</tspan></text>
</svg>`;
    const clean = engine.sanitizeSvg(hostile);
    const refusals = {
      empty: engine.sanitizeSvg(''),
      html: engine.sanitizeSvg('<html><body><svg/></body></html>'),
      broken: engine.sanitizeSvg('<svg viewBox="0 0 1 1"><path'),
      noBox: engine.sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"/></svg>'),
      entity: engine.sanitizeSvg('<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><text>&a;</text></svg>'),
      big: engine.sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="${'M0 0h1'.repeat(40_000)}"/></svg>`),
      many: engine.sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1">${'<g/>'.repeat(3500)}</svg>`),
      hollow: engine.sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><script>1</script></svg>'),
    };
    const again = clean.ok ? engine.sanitizeSvg(clean.svg) : null;
    return {
      clean,
      again: again && again.ok ? { removed: again.removed, shapes: again.shapes } : null,
      refusals: Object.fromEntries(Object.entries(refusals).map(([k, v]) => [k, v.ok ? 'ok' : v.error])),
    };
  });

  expect(result.clean.ok).toBe(true);
  if (!result.clean.ok) return;
  const svg = result.clean.svg;
  for (const banned of [
    'script', 'foreignObject', 'iframe', 'onload', 'onclick', 'javascript', 'example.invalid', '<style', '@import',
    'font-face', 'animate', '<set', '<a ', 'data:', 'behavior', 'filter', 'class=', 'display', '__pwned', 'background',
  ]) {
    expect(svg, banned).not.toContain(banned);
  }
  // artwork survives: geometry, the gradient (re-identified), the sheet's safe rule, text, the local <use>
  expect(svg).toContain('viewBox="0 0 200 100"');
  expect(svg).toContain('<linearGradient');
  expect(svg).toMatch(/<path[^>]*d="M0 0L10 10"/);
  expect(svg).toMatch(/<path[^>]*style="[^"]*fill:\s*(#f00|rgb\(255, 0, 0\))[^"]*stroke-width:\s*2/);
  expect(svg).toMatch(/<circle[^>]*fill="url\(#sg[\w-]+\)"/);
  expect(svg).toMatch(/<rect[^>]*style="fill:\s*url\(("?)#sg[\w-]+\1\)"/);
  expect(svg).toContain('there');
  // the local <use> and the two inside #bomb stay; the <use> of #bomb (a use of uses) and the external one go
  expect(svg.match(/<use /g)?.length).toBe(3);
  expect(svg).not.toMatch(/id="(grad|unit|bomb)"/);
  expect(result.clean.removed).toEqual(
    expect.arrayContaining(['<script>', '<foreignObject>', '<a>', '<animate>', '<set>', '<use>', '@onload', '@onclick', '@href', '@filter', '@stroke']),
  );
  // sanitising the result again removes nothing more
  expect(result.again).toEqual({ removed: [], shapes: result.clean.shapes });

  expect(result.refusals.empty).toContain('no SVG');
  expect(result.refusals.html).toMatch(/not <svg>|well-formed/);
  expect(result.refusals.broken).toContain('well-formed');
  expect(result.refusals.noBox).toContain('viewBox');
  expect(result.refusals.entity).toContain('entities');
  expect(result.refusals.big).toContain('limit');
  expect(result.refusals.many).toContain('elements');
  expect(result.refusals.hollow).toContain('nothing drawable');
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
});

test('every built-in sting passes the sanitiser untouched', async ({ page }) => {
  await page.goto('/');
  const svgs = BUILT_IN_STINGS.filter((s) => s.svg).map((s) => [s.id, s.svg] as const);
  const results = await page.evaluate((list) => {
    const engine = window.autovj!;
    return list.map(([id, svg]) => {
      const r = engine.sanitizeSvg(svg);
      return { id, ok: r.ok, removed: r.ok ? r.removed : [r.error], keepsLength: r.ok && (!svg.includes('textLength') || r.svg.includes('textLength')) };
    });
  }, svgs);
  for (const r of results) expect(r, r.id).toEqual({ id: r.id, ok: true, removed: [], keepsLength: true });
});

test('a manual sting shows in the output window and the preview, beat-locked and paused-scrubbed', async ({ page, context }) => {
  await startDemo(page);
  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  const output = await popup;
  await output.waitForLoadState('domcontentloaded');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 30_000, intervals: [250] })
    .toBe('connected');
  await expect
    .poll(() => output.evaluate(() => document.getElementById('idle')?.classList.contains('visible') ?? true), {
      timeout: 30_000,
      intervals: [250],
    })
    .toBe(false);
  // same-origin windows: the exact shared clock is in use, not a ping estimate
  await expect.poll(() => output.evaluate(() => document.body.dataset.clock), { timeout: 10_000 }).toBe('origin');
  await output.waitForTimeout(1500);
  expect(await output.evaluate(() => document.getElementById('stings')!.dataset.active)).toBe('0');
  const before = decodePng(await output.screenshot({ path: 'e2e-artifacts/sting-0-before.png' }));

  // Only the stings under test: the demo's own section events would otherwise fill the stage.
  await page.evaluate(() => {
    for (const s of window.autovj!.store.get().stings) {
      if (s.id !== 'burst' && s.id !== 'countdown') window.autovj!.updateSting(s.id, { enabled: false });
    }
  });
  // a long stamp so the screenshots land in its hold; white, no tint, plain blend: easy to see
  await page.evaluate(() => {
    window.autovj!.updateSting('burst', { durBeats: 32, colour: 'original', blend: 'normal', glow: 0.8, react: 0 });
  });
  await page.locator('li[data-sting="burst"]').getByRole('button', { name: 'Fire' }).click();

  const slot = output.locator('#stings .sting[data-sting="burst"]');
  await expect(slot).toHaveCount(1, { timeout: 5000 });
  await expect(page.locator('[data-testid="preview-stings"] .sting[data-sting="burst"]')).toHaveCount(1);
  await output.waitForTimeout(1200);

  const probe = () =>
    slot.evaluate((el) => {
      const anims = el.getAnimations({ subtree: true });
      const box = el.getBoundingClientRect();
      return {
        opacity: Number(getComputedStyle(el).opacity),
        states: anims.map((a) => a.playState),
        times: anims.map((a) => Number(a.currentTime)),
        cx: (box.left + box.width / 2) / window.innerWidth,
        cy: (box.top + box.height / 2) / window.innerHeight,
        size: box.width / Math.min(window.innerWidth, window.innerHeight),
        hasSvg: el.querySelector('svg path') !== null,
        scripts: el.querySelectorAll('script, foreignObject, style').length,
      };
    });
  const first = await probe();
  expect(first.hasSvg).toBe(true);
  expect(first.scripts).toBe(0);
  expect(first.states.length).toBeGreaterThan(0);
  // never free-running: every animation is paused and moved by the show clock
  expect(first.states.every((s) => s === 'paused')).toBe(true);
  expect(first.cx).toBeCloseTo(0.5, 1);
  expect(first.cy).toBeCloseTo(0.5, 1);
  expect(first.size).toBeCloseTo(0.8, 1);
  await output.waitForTimeout(1000);
  const second = await probe();
  // one second of show time at the demo tempo: the scrubbed time moved by that many beats (1000 ms each)
  const bpm = Number(await page.evaluate(() => document.body.dataset.bpm));
  expect(bpm).toBeGreaterThan(60);
  const beats = (second.times[0] - first.times[0]) / 1000;
  expect(beats).toBeGreaterThan((bpm / 60) * 0.6);
  expect(beats).toBeLessThan((bpm / 60) * 1.6);

  const during = decodePng(await output.screenshot({ path: 'e2e-artifacts/sting-1-output.png' }));
  expect(changedRatio(before, during)).toBeGreaterThan(0.02);
  await page.screenshot({ path: 'e2e-artifacts/sting-2-control.png', fullPage: true });

  // an imported SVG goes through the sanitiser and plays; a drop-style replace is covered by firing again
  const imported = await page.evaluate(() =>
    window.autovj!.importSting(
      'Hostile',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>window.__pwned = 1</script>' +
        '<rect x="1" y="1" width="8" height="8" fill="#f0f" onclick="window.__pwned = 2"/></svg>',
    ),
  );
  expect(imported.error).toBeNull();
  expect(imported.removed).toEqual(expect.arrayContaining(['<script>', '@onclick']));
  await page.evaluate((id) => {
    window.autovj!.updateSting(id!, { preset: 'draw-on', durBeats: 16, x: 0.25, y: 0.3, scale: 0.3, colour: 'tint', tintSlot: 2 });
    window.autovj!.fireSting(id, false);
  }, imported.id);
  const custom = output.locator(`#stings .sting[data-sting="${imported.id}"]`);
  await expect(custom).toHaveCount(1, { timeout: 5000 });
  expect(await custom.evaluate((el) => el.querySelectorAll('script').length + el.querySelectorAll('[onclick]').length)).toBe(0);
  expect(await custom.evaluate((el) => el.querySelector('rect')?.getAttribute('pathLength'))).toBe('1');
  expect(await output.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();

  // countdown: generated numerals, one visible at a time (manual only, so the demo's own count-ins cannot restart it)
  await page.evaluate(() => {
    window.autovj!.updateSting('countdown', { durBeats: 8, y: 0.75, scale: 0.4, triggers: ['manual'] });
    window.autovj!.fireSting('countdown', false);
  });
  const countdown = output.locator('#stings .sting[data-sting="countdown"]');
  await expect(countdown).toHaveCount(1, { timeout: 5000 });
  await output.waitForTimeout(700);
  const visible = await countdown.evaluate((el) =>
    Array.from(el.firstElementChild!.children).filter((n) => Number(getComputedStyle(n).opacity) > 0.05).map((n) => n.textContent),
  );
  expect(visible.length).toBe(1);
  expect(['8', '7', '6']).toContain(visible[0]);
  await output.screenshot({ path: 'e2e-artifacts/sting-3-three.png' });
  expect(await output.evaluate(() => document.getElementById('stings')!.dataset.active)).toBe('3');

  // blackout takes the overlay with it
  await page.evaluate(() => window.autovj!.command('blackoutOn'));
  await expect.poll(() => slot.evaluate((el) => Number(getComputedStyle(el).opacity)), { timeout: 5000 }).toBeLessThan(0.05);
  await page.evaluate(() => window.autovj!.command('blackoutOff'));
  await expect.poll(() => slot.evaluate((el) => Number(getComputedStyle(el).opacity)), { timeout: 5000 }).toBeGreaterThan(0.9);

  // a reopened output window gets the stings back (the import included) from the snapshot
  await output.close();
  await expect.poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 10_000 }).toBe('closed');
  const popup2 = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  const output2 = await popup2;
  await expect.poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 30_000, intervals: [250] }).toBe('connected');
  await output2.waitForTimeout(500);
  await page.evaluate((id) => window.autovj!.fireSting(id, false), imported.id);
  await expect(output2.locator(`#stings .sting[data-sting="${imported.id}"]`)).toHaveCount(1, { timeout: 5000 });

  // a director section event (a `sting` cue on the channel) takes the ShowState.onSting path:
  // the drop binding picks the burst, and a drop clears whatever was running
  await page.evaluate(() => {
    const channel = new BroadcastChannel('autovj');
    channel.postMessage({
      t: 'cue',
      type: 'cue',
      at: performance.now() / 1000,
      cue: { kind: 'sting', trigger: 'drop', period: 0.46875, meter: 4 },
    });
    channel.close();
  });
  await expect(output2.locator('#stings .sting[data-sting="burst"]')).toHaveCount(1, { timeout: 5000 });
  await expect(output2.locator(`#stings .sting[data-sting="${imported.id}"]`)).toHaveCount(0, { timeout: 5000 });
  expect(await output2.evaluate(() => document.getElementById('stings')!.dataset.active)).toBe('1');

  // and the settings survive a reload of the control page
  await page.waitForTimeout(500);
  await page.reload();
  const kept = await page.evaluate((id) => {
    const stings = window.autovj!.store.get().stings;
    return { burst: stings.find((s) => s.id === 'burst')?.durBeats, custom: stings.find((s) => s.id === id)?.preset };
  }, imported.id);
  expect(kept).toEqual({ burst: 32, custom: 'draw-on' });
});

test('switching sources never stalls: demo, stop, demo, microphone, demo', async ({ page }) => {
  await startDemo(page);
  const advancing = async () => {
    const from = await beat(page);
    await expect.poll(async () => (await beat(page)) - from, { timeout: 15_000, intervals: [250] }).toBeGreaterThanOrEqual(3);
  };
  await advancing();

  await page.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => page.evaluate(() => document.body.dataset.source)).toBe('none');
  // stopped means stopped: no beats, and the analysis is idle (nothing queued)
  await page.waitForTimeout(1500);
  const idle = await beat(page);
  await page.waitForTimeout(1500);
  expect(await beat(page)).toBe(idle);

  await page.getByRole('button', { name: 'Demo' }).click();
  await expect.poll(() => page.evaluate(() => document.body.dataset.source)).toBe('demo');
  await advancing();

  // straight from the demo to the (fake) microphone: the model takes over
  await page.evaluate(() => void window.autovj!.startMic());
  await expect.poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 15_000 }).toBe('mic');
  await expect(page.locator('body')).toHaveAttribute('data-locked', 'true', { timeout: 30_000 });
  await advancing();

  // and back: the demo releases the microphone and runs again
  await page.evaluate(() => window.autovj!.startDemo());
  await expect.poll(() => page.evaluate(() => document.body.dataset.source)).toBe('demo');
  await advancing();
  expect(await page.evaluate(() => window.autovj!.store.get().error)).toBeNull();
});

test('scene sliders survive toggling a scene and a reload', async ({ page }) => {
  await page.goto('/');
  const state = await page.evaluate(() => {
    const engine = window.autovj!;
    const scene = engine.store.get().scenes.find((s) => s.params.length > 0)!;
    const other = engine.store.get().scenes.find((s) => s.id !== scene.id)!;
    const value = scene.params[0].min + 0.123 * (scene.params[0].max - scene.params[0].min);
    engine.setSceneParam(scene.id, 0, value);
    engine.setSceneEnabled(other.id, false);
    engine.setSceneEnabled(other.id, true);
    return { id: scene.id, value, now: engine.store.get().scenes.find((s) => s.id === scene.id)!.params[0].default };
  });
  expect(state.now).toBeCloseTo(state.value, 9);
  await page.waitForTimeout(600);
  await page.reload();
  const after = await page.evaluate((id) => window.autovj!.store.get().scenes.find((s) => s.id === id)!.params[0].default, state.id);
  expect(after).toBeCloseTo(state.value, 9);
});

test('a file source is analysed while a full-rate monitor copy plays', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Demo' })).toBeEnabled({ timeout: 90_000 });
  await page.locator('input[type="file"][accept="audio/*"]').setInputFiles('../../tools/fixtures/edm128_48000.wav');
  await expect.poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 20_000 }).toBe('file');
  await expect(page.locator('body')).toHaveAttribute('data-locked', 'true', { timeout: 30_000 });
  await expect
    .poll(async () => Math.abs(Number(await page.locator('body').getAttribute('data-bpm')) - 128), {
      timeout: 45_000,
      intervals: [500],
    })
    .toBeLessThanOrEqual(1);
  const audio = await page.evaluate(() => {
    const capture = (window.autovj as unknown as { capture: Record<string, any> }).capture;
    return {
      analysisRate: capture.ctx.sampleRate as number,
      analysisState: capture.ctx.state as string,
      monitorRate: capture.monitorCtx?.sampleRate as number | undefined,
      monitorState: capture.monitorCtx?.state as string | undefined,
      monitorPlaying: capture.file?.monitorSource != null,
      monitorBufferRate: capture.file?.monitorBuffer?.sampleRate as number | undefined,
    };
  });
  // Device rate: the capture worklet downsamples to 22.05 kHz itself.
  expect(audio.analysisRate).toBeGreaterThanOrEqual(44100);
  expect(audio.analysisState).toBe('running');
  expect(audio.monitorRate).toBeGreaterThanOrEqual(44100);
  expect(audio.monitorBufferRate).toBe(audio.monitorRate);
  expect(audio.monitorState).toBe('running');
  expect(audio.monitorPlaying).toBe(true);

  // stopping idles both contexts: no quanta, no analysis on silence
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const capture = (window.autovj as unknown as { capture: Record<string, any> }).capture;
        return `${capture.ctx.state}/${capture.monitorCtx.state}`;
      }),
    )
    .toBe('suspended/suspended');
  expect(await page.evaluate(() => window.autovj!.store.get().error)).toBeNull();
});
