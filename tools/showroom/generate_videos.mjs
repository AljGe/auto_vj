#!/usr/bin/env node
/**
 * Generate seamless 360-degree constant-speed orbit video clips for Dog Showroom
 * via OpenRouter `/api/v1/videos` (first_frame === last_frame), download the
 * MP4s into `apps/web/public/showroom/`, and update `videos.json`.
 *
 * Usage:
 *   OPENROUTER_API_KEY=... node tools/showroom/generate_videos.mjs [--model <id>] [--only <scene-id>] [--duration 10] [--force]
 */

import dns from 'node:dns';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dns.setDefaultResultOrder('ipv4first');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_DIR = path.join(ROOT, 'apps/web/public/showroom');
const MANIFEST_PATH = path.join(OUT_DIR, 'videos.json');
const ENDPOINT = 'https://openrouter.ai/api/v1/videos';

const ENVIRONMENT_DESC =
  'weathered poured-concrete brutalist rooftop courtyard with board-formed concrete pillars, low parapet walls, concrete expansion joints on the floor, distant urban skyline in soft bokeh, and natural late golden-hour sunlight raking low across the concrete balanced by cool twilight sky fill';

const CAMERA_DESC =
  'Unbroken, smooth, constant-speed circular gimbal orbit moving steadily clockwise around the subject at a fixed radius and low 24mm wide-angle perspective. ONLY the camera moves around the scene while the concrete pillars, expansion joints, and golden-hour sunlight sweep continuously behind the subject. The animal keeps its body and all paws completely planted and stationary on the exact same spot of concrete—never stepping, lifting a paw, standing up, or pivoting its body—while only its head and eyes smoothly turn to maintain locked eye contact with the orbiting camera lens. Crisp shutter, steady angular speed (no speed ramps, no cuts, no zoom changes), authentic 24mm Sony FX3 natural editorial photography, no other animals, no text, no neon.';

const SHOTS = [
  {
    id: 'orbit-dog',
    image: 'orbit-dog.jpg',
    prompt: `A real scruffy brown-and-brindle mixed-breed street dog with a small white chest patch sitting dead center on the concrete floor of a ${ENVIRONMENT_DESC}. The dog's body and paws stay completely locked and motionless in its seated spot while its head and amber eyes smoothly follow the camera lens as the camera orbits around it. ${CAMERA_DESC}`,
  },
];

function readApiKey() {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY.trim();
  const keyFile = path.join(homedir(), '.omp/agent/openrouter-key');
  if (existsSync(keyFile)) return readFileSync(keyFile, 'utf8').trim();
  const secretsFile = path.join(homedir(), '.omp/secrets.yaml');
  if (existsSync(secretsFile)) {
    const raw = readFileSync(secretsFile, 'utf8');
    const match = /^\s*OPENROUTER_API_KEY\s*:\s*["']?([^"'\n#]+)/m.exec(raw);
    if (match) return match[1].trim();
  }
  return '';
}

function parseArgs(argv) {
  let model = process.env.OPENROUTER_VIDEO_MODEL || 'bytedance/seedance-2.5';
  let only = '';
  let job = '';
  let first = '';
  let last = '';
  let promptOverride = '';
  let list = false;
  let force = false;
  let loop = true;
  let duration = 10;
  let resolution = '720p';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--model' && argv[i + 1]) model = argv[++i];
    else if (argv[i] === '--only' && argv[i + 1]) only = argv[++i];
    else if (argv[i] === '--job' && argv[i + 1]) job = argv[++i];
    else if (argv[i] === '--first' && argv[i + 1]) first = argv[++i];
    else if (argv[i] === '--last' && argv[i + 1]) last = argv[++i];
    else if (argv[i] === '--prompt' && argv[i + 1]) promptOverride = argv[++i];
    else if (argv[i] === '--duration' && argv[i + 1]) duration = Number(argv[++i]) || 10;
    else if (argv[i] === '--resolution' && argv[i + 1]) resolution = argv[++i];
    else if (argv[i] === '--list') list = true;
    else if (argv[i] === '--force') force = true;
    else if (argv[i] === '--no-loop') loop = false;
    else if (argv[i] === '--loop') loop = true;
  }
  return { model, only, job, first, last, promptOverride, list, force, loop, duration, resolution };
}

function extractVideoUrl(obj) {
  if (!obj || typeof obj !== 'object') return '';
  if (Array.isArray(obj.unsigned_urls) && obj.unsigned_urls[0]) return obj.unsigned_urls[0];
  if (typeof obj.url === 'string' && obj.url) return obj.url;
  if (typeof obj.video_url === 'string' && obj.video_url) return obj.video_url;
  if (typeof obj.output?.url === 'string' && obj.output.url) return obj.output.url;
  if (Array.isArray(obj.data) && obj.data[0]?.url) return obj.data[0].url;
  if (Array.isArray(obj.videos) && obj.videos[0]?.url) return obj.videos[0].url;
  return '';
}

async function pollJob(apiKey, shotId, pollUrl) {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      const poll = await fetch(pollUrl, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (poll.ok) {
        const state = await poll.json();
        const status = String(state.status || '').toLowerCase();
        if (status === 'failed' || status === 'error') {
          throw new Error(`${shotId} failed: ${JSON.stringify(state)}`);
        }
        const url = extractVideoUrl(state);
        if (url) return new URL(url, 'https://openrouter.ai').toString();
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith(`${shotId} failed:`)) throw err;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error(`${shotId} timed out polling job ${pollUrl}`);
}

async function downloadVideo(apiKey, videoUrl) {
  const isOpenRouter = new URL(videoUrl).hostname.endsWith('openrouter.ai');
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      let dl = await fetch(
        videoUrl,
        isOpenRouter ? { headers: { Authorization: `Bearer ${apiKey}` } } : undefined,
      );
      if ((dl.status === 401 || dl.status === 403) && !isOpenRouter) {
        dl = await fetch(videoUrl, { headers: { Authorization: `Bearer ${apiKey}` } });
      }
      if (dl.ok || attempt === 2) return dl;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw lastErr ?? new Error(`Failed downloading ${videoUrl}`);
}

function toDataUrl(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
  const b64 = readFileSync(filePath).toString('base64');
  return `data:${mime};base64,${b64}`;
}

async function submitAndPoll(apiKey, model, shot, opts) {
  const { duration, resolution, loop, first, last, promptOverride } = opts;
  const firstPath = first ? path.resolve(first) : path.join(OUT_DIR, shot.image);
  const lastPath = last ? path.resolve(last) : loop ? firstPath : '';
  const prompt = promptOverride || shot.prompt;
  const body = {
    model,
    prompt,
    aspect_ratio: '16:9',
    resolution,
    duration,
    generate_audio: false,
  };
  if (existsSync(firstPath)) {
    body.frame_images = [
      { type: 'image_url', frame_type: 'first_frame', image_url: { url: toDataUrl(firstPath) } },
      ...(lastPath && existsSync(lastPath)
        ? [{ type: 'image_url', frame_type: 'last_frame', image_url: { url: toDataUrl(lastPath) } }]
        : []),
    ];
  }
  let submit;
  let submitErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      submit = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      break;
    } catch (err) {
      submitErr = err;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  if (!submit) throw submitErr ?? new Error(`${shot.id} submit failed`);
  if (!submit.ok) {
    throw new Error(`${shot.id} submit failed (${submit.status}): ${await submit.text()}`);
  }
  const job = await submit.json();
  const directUrl = extractVideoUrl(job);
  if (directUrl) return new URL(directUrl, 'https://openrouter.ai').toString();
  const jobId = job.id || job.generation_id;
  const pollUrl = job.polling_url
    ? new URL(job.polling_url, 'https://openrouter.ai').toString()
    : `${ENDPOINT}/${encodeURIComponent(jobId)}`;
  if (!jobId && !job.polling_url) throw new Error(`${shot.id}: unexpected response ${JSON.stringify(job)}`);
  console.log(`  queued ${jobId || pollUrl}`);
  await new Promise((r) => setTimeout(r, 5000));
  return pollJob(apiKey, shot.id, pollUrl);
}

async function listModels(apiKey) {
  const res = await fetch(`${ENDPOINT}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) throw new Error(`models failed (${res.status}): ${await res.text()}`);
  const data = await res.json();
  const list = data.data || data.models || data;
  if (Array.isArray(list)) {
    for (const m of list) {
      console.log(m.id, JSON.stringify({ durations: m.supported_durations, resolutions: m.supported_resolutions, frameImages: m.supported_frame_images }));
    }
  } else {
    console.log(JSON.stringify(data, null, 2));
  }
}

async function main() {
  const apiKey = readApiKey();
  if (!apiKey) {
    console.error('Missing OPENROUTER_API_KEY (env, ~/.omp/agent/openrouter-key, or ~/.omp/secrets.yaml).');
    process.exit(1);
  }
  const { model, only, job, first, last, promptOverride, list, force, loop, duration, resolution } = parseArgs(process.argv.slice(2));
  if (list) {
    await listModels(apiKey);
    return;
  }
  const selected = only ? SHOTS.filter((s) => s.id === only) : SHOTS;
  if (selected.length === 0) {
    console.error(`Unknown shot id: ${only}`);
    process.exit(1);
  }

  mkdirSync(OUT_DIR, { recursive: true });
  const manifest = existsSync(MANIFEST_PATH) ? JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) : {};
  const isBounce = Boolean(last && last !== first);
  const manifestEntry = (id) =>
    isBounce ? [{ url: `showroom/${id}.mp4`, loopMode: 'bounce' }] : `showroom/${id}.mp4`;
  for (const shot of selected) {
    const outFile = path.join(OUT_DIR, `${shot.id}.mp4`);
    if (!force && !job && existsSync(outFile)) {
      manifest[shot.id] = manifestEntry(shot.id);
      writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
      console.log(`Skipping ${shot.id} (already exists; pass --force to regenerate)`);
      continue;
    }
    const videoUrl =
      job && only === shot.id
        ? await pollJob(apiKey, shot.id, `${ENDPOINT}/${encodeURIComponent(job)}`)
        : await (() => {
            console.log(`Submitting ${shot.id} (${model}, ${duration}s, ${resolution}${loop ? ', loop' : ''})...`);
            return submitAndPoll(apiKey, model, shot, { duration, resolution, loop, first, last, promptOverride });
          })();
    const dl = await downloadVideo(apiKey, videoUrl);
    if (!dl.ok) throw new Error(`Failed downloading ${shot.id} (${videoUrl}): ${dl.status}`);
    writeFileSync(outFile, Buffer.from(await dl.arrayBuffer()));
    manifest[shot.id] = manifestEntry(shot.id);
    writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`Saved ${outFile}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
