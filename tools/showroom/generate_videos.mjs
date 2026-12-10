#!/usr/bin/env node
/**
 * Generate the five Dog Showroom looping video clips via OpenRouter `/api/v1/videos`
 * (async submit + poll) using `$OPENROUTER_API_KEY` or `~/.omp/secrets.yaml`,
 * download the resulting MP4s into `apps/web/public/showroom/`, and update
 * `apps/web/public/showroom/videos.json`.
 *
 * Usage:
 *   OPENROUTER_API_KEY=... node tools/showroom/generate_videos.mjs [--model <id>] [--only <scene-id>]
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

const DOG_DESC =
  'A cute, brave medium-sized scruffy mixed-breed street dog with perked expressive ears, soulful curious amber eyes, a scruffy multi-toned brown-and-tan coat with a white patch on its chest, and a proud, rugged stance.';

const SHOTS = [
  {
    id: 'dog-reveal',
    image: 'dog-reveal.jpg',
    prompt: `${DOG_DESC} Low-angle cinematic gimbal shot orbiting smoothly around the dog sitting completely still like a luxury sports car on wet black asphalt inside a dark, moody underground parking garage, looking curiously and intently straight into the camera lens as the gimbal moves. Dramatic overhead cool-white linear LED light strips reflect on the rain-slicked concrete floor, subtle cyan and amber neon rim lighting catching the scruffy edges of its fur. Shallow depth of field, ultra-smooth 120fps slow motion, high-contrast commercial automotive cinematography, no text, no camera cuts.`,
  },
  {
    id: 'dog-stance',
    image: 'dog-stance.jpg',
    prompt: `${DOG_DESC} Extreme low-angle macro dolly tracking shot gliding slowly past the front paws, sturdy stance, and chest of the dog standing proudly on dark wet concrete inside a dimly lit underground parking garage. The dog stands resolute and completely still, its worn webbing collar visible, as linear overhead LED light bars and cool cyan-blue floor reflections streak across the wet ground and catch the texture of its paws. Commercial automotive cinematography, low-angle stance reveal, razor-sharp focus on rugged paws and ground clearance, moody high-contrast lighting, silky 120fps slow motion, shallow depth of field, no text.`,
  },
  {
    id: 'dog-headlights',
    image: 'dog-headlights.jpg',
    prompt: `${DOG_DESC} Slow, dramatic macro push-in camera movement directly toward the face of the dog with perked alert ears and soulful, curious eyes looking directly into the camera lens. The dog sits completely still in a dark, moody underground garage with dramatic automotive commercial lighting. Sharp highlights from overhead LED strip lights reflect like glints in its wide, curious eyes and wet black nose; subtle warm amber and cyan rim lights outline its perked ears, scruffy muzzle, and whiskers. Shot on 85mm prime lens, razor-thin shallow depth of field, ultra-smooth 120fps slow motion, cinematic high contrast, tight framing, no text.`,
  },
  {
    id: 'dog-cold-start',
    image: 'dog-cold-start.jpg',
    prompt: `${DOG_DESC} Dramatic low-angle medium shot of the dog in a dark, rain-slicked underground parking garage, shaking its head and coat in ultra-smooth 120fps slow motion, sending tiny water droplets flying. The water droplets and flying scruffy fur catch the cool white overhead LED strips and amber rim lighting like sparks in the dark. The dog immediately settles back into a brave, curious pose, ears perked, looking directly back at the camera. Automotive commercial cinematography, backlit rim lighting, high-contrast dark environment, slow-motion action, shallow depth of field, no text.`,
  },
  {
    id: 'dog-profile',
    image: 'dog-profile.jpg',
    prompt: `${DOG_DESC} Low-angle tracking shot gliding horizontally past the side profile of the dog sitting like a parked sports car on wet asphalt inside a dark, atmospheric underground garage. The dog is turned slightly toward the camera, keeping its curious, alert eyes locked directly onto the moving lens. Dramatic linear LED overhead reflections streak across the wet pavement and trace the dog's proud silhouette with cool cyan and warm amber rim lights. Commercial automotive cinematography, low framing showing body lines and perked ears, 120fps slow motion, shallow depth of field, high contrast, moody garage backdrop, no text.`,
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
  let model = process.env.OPENROUTER_VIDEO_MODEL || 'google/veo-3.1-fast';
  let only = '';
  let job = '';
  let first = '';
  let last = '';
  let promptOverride = '';
  let list = false;
  let force = false;
  let loop = false;
  let duration = 4;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--model' && argv[i + 1]) model = argv[++i];
    else if (argv[i] === '--only' && argv[i + 1]) only = argv[++i];
    else if (argv[i] === '--job' && argv[i + 1]) job = argv[++i];
    else if (argv[i] === '--first' && argv[i + 1]) first = argv[++i];
    else if (argv[i] === '--last' && argv[i + 1]) last = argv[++i];
    else if (argv[i] === '--prompt' && argv[i + 1]) promptOverride = argv[++i];
    else if (argv[i] === '--duration' && argv[i + 1]) duration = Number(argv[++i]) || 4;
    else if (argv[i] === '--list') list = true;
    else if (argv[i] === '--force') force = true;
    else if (argv[i] === '--loop') loop = true;
  }
  return { model, only, job, first, last, promptOverride, list, force, loop, duration };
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
  for (let attempt = 0; attempt < 90; attempt++) {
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
  const b64 = readFileSync(filePath).toString('base64');
  return `data:image/jpeg;base64,${b64}`;
}

async function submitAndPoll(apiKey, model, shot, opts) {
  const { duration, loop, first, last, promptOverride } = opts;
  const firstPath = first ? path.resolve(first) : path.join(OUT_DIR, shot.image);
  const lastPath = last ? path.resolve(last) : loop ? firstPath : '';
  const prompt = promptOverride
    ? promptOverride
    : loop
      ? `${shot.prompt} Smooth continuous unbroken orbital gimbal sweep around the dog, arcing gently from 3/4 left to front-center close-up to 3/4 right and gliding seamlessly back to the exact starting camera angle and pose.`
      : shot.prompt;
  const body = {
    model,
    prompt,
    aspect_ratio: '16:9',
    resolution: '720p',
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
      console.log(m.id, JSON.stringify({ durations: m.supported_durations, resolutions: m.supported_resolutions, frameImages: m.supports_frame_images ?? m.supported_parameters }));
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
  const { model, only, job, first, last, promptOverride, list, force, loop, duration } = parseArgs(process.argv.slice(2));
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
  for (const shot of selected) {
    const outFile = path.join(OUT_DIR, `${shot.id}.mp4`);
    if (!force && !job && existsSync(outFile)) {
      manifest[shot.id] = `showroom/${shot.id}.mp4`;
      writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
      console.log(`Skipping ${shot.id} (already exists; pass --force to regenerate)`);
      continue;
    }
    const videoUrl =
      job && only === shot.id
        ? await pollJob(apiKey, shot.id, `${ENDPOINT}/${encodeURIComponent(job)}`)
        : await (() => {
            console.log(`Submitting ${shot.id} (${model}, ${duration}s${loop ? ', loop' : ''})...`);
            return submitAndPoll(apiKey, model, shot, { duration, loop, first, last, promptOverride });
          })();
    const dl = await downloadVideo(apiKey, videoUrl);
    if (!dl.ok) throw new Error(`Failed downloading ${shot.id} (${videoUrl}): ${dl.status}`);
    writeFileSync(outFile, Buffer.from(await dl.arrayBuffer()));
    manifest[shot.id] = `showroom/${shot.id}.mp4`;
    writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`Saved ${outFile}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
