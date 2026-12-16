/** Chrome and WebKit on a macOS runner (playwright.mac.config.ts): the show starts, renders on a real GPU, and how fast. */
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const FIXTURE = fileURLToPath(new URL('../../../tools/fixtures/edm128_48000.wav', import.meta.url));
/** Shaders compile in the background at first, so the show's first seconds are not its steady state. */
const SETTLE_MS = 10_000;
const SAMPLE_SECONDS = 30;
/** The end of the sample window, reported as the show's steady state. */
const STEADY_SECONDS = 10;
/** One beat-model step: 512 samples at 22050 Hz. */
const STEP_BUDGET_MS = 23.2;

interface Sample {
  fps: number;
  /** Scene scale in use; null before the first report. */
  scale: number | null;
  /** Frame start to GPU completion, p50 over that second; ms. */
  doneMs: number | null;
}

function readSample(): Sample {
  const output = window.autovj!.store.get().output;
  return { fps: output.fps, scale: output.scale, doneMs: output.doneMs ?? null };
}

function spread(values: number[]): { min: number; median: number; max: number } {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const at = (i: number): number => sorted[Math.min(Math.max(i, 0), sorted.length - 1)] ?? 0;
  return { min: at(0), median: at(Math.floor(sorted.length / 2)), max: at(sorted.length - 1) };
}

/**
 * Ten seconds of beat-model steps from the audio file source: the demo owns the clock and never
 * runs the model. Bounded, and it reports instead of failing: a runner without an audio device
 * cannot play the file.
 */
async function measureModel(page: Page): Promise<string> {
  const notMeasured = (why: string): string => `beat model not measured: ${why}`;
  try {
    // The start card, with the file picker, is only there while no source runs.
    await page.evaluate(() => window.autovj!.stopSource());
    await page.locator('input[type="file"][accept="audio/*"]').setInputFiles(FIXTURE, { timeout: 10_000 });
    await page.waitForFunction(() => document.body.dataset.source === 'file', null, { timeout: 20_000 });
  } catch (error) {
    const hud = await page.evaluate(() => window.autovj!.store.get().error);
    const reason = hud || (error instanceof Error ? error.message.split('\n')[0] : String(error));
    return notMeasured(`the audio file source did not start (${reason})`);
  }
  const steps: number[] = [];
  let backlog = 0;
  for (let second = 0; second < 10; second++) {
    await page.waitForTimeout(1000);
    const stat = await page.evaluate(() => window.autovj!.store.get().stat);
    if (stat) {
      steps.push(stat.stepMsP95);
      backlog = Math.max(backlog, stat.backlog);
    }
  }
  const step = spread(steps);
  if (step.max <= 0) return notMeasured('the file source started, but no audio reached the model');
  return `beat model step p95 median ${step.median.toFixed(1)} ms, max ${step.max.toFixed(1)} ms of ${STEP_BUDGET_MS}; backlog up to ${backlog}`;
}

test('the demo show runs and the output window renders', async ({ page, context }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('/?demo=1');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 120_000 })
    .toBe('demo');
  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  const output = await popup;
  expect(new URL(output.url()).pathname).toBe('/output.html');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 30_000 })
    .toBe('connected');
  await expect
    .poll(() => output.evaluate(() => document.body.dataset.colors ?? ''), { timeout: 30_000 })
    .not.toBe('');

  // Each measurement is logged and written as soon as it exists, before anything is asserted, so that a failing run still reports its numbers.
  await page.waitForTimeout(SETTLE_MS);
  const samples: Sample[] = [];
  for (let second = 0; second < SAMPLE_SECONDS; second++) {
    samples.push(await page.evaluate(readSample));
    await page.waitForTimeout(1000);
  }
  const facts = await output.evaluate(() => {
    const show = document.querySelector<HTMLCanvasElement>('#show')!;
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return {
      width: show.width,
      height: show.height,
      dpr: devicePixelRatio,
      renderer: info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '',
      // A headless browser paces frames itself; its rate is not a display's.
      headless: /Headless/.test(navigator.userAgent),
    };
  });
  const outputState = await page.evaluate(() => {
    const o = window.autovj!.store.get().output;
    return { gpuTimed: o.gpuTimed, refreshHz: o.refreshHz };
  });
  const tier = await output.evaluate(() => document.body.dataset.gpuTier ?? '');
  const steady = samples.slice(-STEADY_SECONDS);
  const fps = spread(samples.map((s) => s.fps));
  const steadyFps = spread(steady.map((s) => s.fps));
  const scale = spread(samples.map((s) => s.scale ?? Number.NaN));
  const done = spread(steady.map((s) => s.doneMs ?? Number.NaN));
  const render =
    `${testInfo.project.name}: gpu tier ${tier} ("${facts.renderer}"${facts.headless ? ', headless' : ''}); ` +
    `canvas ${facts.width}x${facts.height} at dpr ${facts.dpr}; ` +
    `${outputState.refreshHz ?? '?'} Hz${outputState.gpuTimed ? ', GPU timed' : ''}; demo, sampled ${SETTLE_MS / 1000} s ` +
    `after the first frame: fps min ${fps.min} over ${SAMPLE_SECONDS} s, last ${STEADY_SECONDS} s min ${steadyFps.min} ` +
    `median ${steadyFps.median}; scene scale ${scale.min}-${scale.max}; ` +
    `frame done p50 up to ${done.max.toFixed(1)} ms (last ${STEADY_SECONDS} s)`;
  console.log(render);
  console.log(`fps per second: ${samples.map((s) => s.fps).join(' ')}`);
  await output.screenshot({ path: testInfo.outputPath(`output-${testInfo.project.name}.png`) });
  await writeFile(
    testInfo.outputPath(`perf-${testInfo.project.name}.json`),
    JSON.stringify({ render, facts, samples }, null, 1),
  );

  const model = await measureModel(page);
  console.log(model);
  await writeFile(testInfo.outputPath(`model-${testInfo.project.name}.txt`), `${model}\n`);
  testInfo.annotations.push({ type: 'performance', description: `${render}; ${model}` });
  expect(tier).not.toBe('software');
  expect(errors).toEqual([]);
});
