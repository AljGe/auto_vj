/** The rex moments in real WebGL2 with the rex volume bound: the glass squash (GLSL probe and frames) and the egg, iris and claw timelines. */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { wrapScene } from '../../../packages/visuals/src/importShaders';
import { VERTEX } from '../../../packages/visuals/src/renderer/passes';
import { BUILT_IN_SCENES } from '../../../packages/visuals/src/scenes/builtin';
import { DINO_HEAD } from '../../../packages/visuals/src/scenes/dino';
import { transitionSource } from '../../../packages/visuals/src/transitions';

/** Evaluates the head's distance field, the warp and its scale at one point. */
const PROBE = `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 iChannelResolution[4];
uniform sampler2D iChannel1;
#define DN_TEX iChannel1
#define DN_READY (iChannelResolution[1].x > 0.0)
${DINO_HEAD}
uniform vec3 uPoint;
uniform float uSquash;
uniform vec3 uPos;
uniform vec4 uPose;
void main() {
  dnPose.pos = uPos;
  dnPose.yaw = uPose.x;
  dnPose.pitch = uPose.y;
  dnPose.jaw = uPose.z;
  dnPose.glass = uPose.w;
  dnPreparePose();
  dnSquash = uSquash;
  fragColor = vec4(dnHead(uPoint) * 4.0 + 0.5, dnUnsquash(uPoint, uSquash).x * 0.25, dnScale(uPoint, uSquash) * 0.25, 1.0);
}`;

/** Fractions of a frame's pixels that pass each classifier. */
interface Fractions {
  /** The pressed snout: pale, green over red over blue. */
  pale: number;
  lit: number;
  /** Lit and farther than 0.12 from the iris dot. */
  farLit: number;
  /** Egg cream. */
  shell: number;
  bright: number;
  /** A talon: cream shading to tan. */
  bone: number;
}

interface Rig {
  scene(bt: number, cell: [number, number] | null): Fractions;
  /** Smallest of three draw times of that frame at 640x360, in ms. */
  sceneMs(bt: number): number;
  transition(id: string, p: number, dark: boolean, cell: [number, number] | null): Fractions;
  /** RGBA bytes of the probe at a world point. */
  probe(point: number[], squash: number): number[];
  sheet(): string;
}

declare global {
  interface Window {
    rig: Rig;
  }
}

/** A page with the named programs, the rex volume bound as the renderer binds it and a cols x rows sheet of 320x180 frames. */
async function install(page: Page, cols: number, rows: number, sources: Record<string, string>): Promise<void> {
  mkdirSync('e2e-artifacts', { recursive: true });
  await page.setContent('<html><body style="margin:0;background:#000"></body></html>');
  const rex = readFileSync(new URL('../public/models/rex-head.png', import.meta.url)).toString('base64');
  await page.evaluate(
    async ({ cols, rows, sources, vertex, rex }) => {
      const W = 320;
      const H = 180;
      // Scenes read gl_FragCoord, so every frame is drawn with the viewport at the origin, as the renderer draws it.
      const gl = document.createElement('canvas').getContext('webgl2', { preserveDrawingBuffer: true, antialias: false })!;
      gl.canvas.width = 640;
      gl.canvas.height = 360;
      const sheet = document.createElement('canvas');
      sheet.width = W * cols;
      sheet.height = H * rows;
      const sheetCtx = sheet.getContext('2d')!;
      const shader = (type: number, src: string) => {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        return s;
      };
      const vs = shader(gl.VERTEX_SHADER, vertex);
      const programs: Record<string, WebGLProgram> = {};
      for (const [id, source] of Object.entries(sources)) {
        const fs = shader(gl.FRAGMENT_SHADER, source);
        const prog = gl.createProgram()!;
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`${id}: ${gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(prog)}`);
        programs[id] = prog;
      }
      gl.bindVertexArray(gl.createVertexArray());
      const loc = (prog: WebGLProgram, name: string) => gl.getUniformLocation(prog, name);
      const bind = (unit: number, tex: WebGLTexture) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, tex);
      };

      const card = (label: string, hue: number, l0: number, l1: number): HTMLCanvasElement => {
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        const g = c.getContext('2d')!;
        const grad = g.createLinearGradient(0, 0, W, H);
        grad.addColorStop(0, `hsl(${hue},85%,${l0}%)`);
        grad.addColorStop(1, `hsl(${hue + 50},90%,${l1}%)`);
        g.fillStyle = grad;
        g.fillRect(0, 0, W, H);
        g.strokeStyle = `hsla(${hue + 180},80%,70%,0.8)`;
        g.lineWidth = 3;
        for (let r = 20; r < 400; r += 28) {
          g.beginPath();
          g.arc(W * 0.3, H * 0.6, r, 0, Math.PI * 2);
          g.stroke();
        }
        g.fillStyle = '#fff';
        g.font = 'bold 120px sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(label, W / 2, H / 2 + 6);
        return c;
      };
      const texture = (src: HTMLCanvasElement | HTMLImageElement) => {
        const tex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return tex;
      };
      const rexImage = new Image();
      rexImage.src = 'data:image/png;base64,' + rex;
      await rexImage.decode();
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      const texRex = texture(rexImage);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
      const texBlack = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, texBlack);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      const cards = { a: texture(card('A', 15, 22, 55)), b: texture(card('B', 200, 22, 55)), darkA: texture(card('A', 160, 10, 34)), darkB: texture(card('B', 280, 8, 26)) };
      const rexW = rexImage.naturalWidth;
      const rexH = rexImage.naturalHeight;

      // Draws one frame at the origin, copies it into its cell of the sheet and returns its clamped bytes.
      const draw = (prog: WebGLProgram, cell: [number, number] | null) => {
        gl.viewport(0, 0, W, H);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const px = new Uint8Array(W * H * 4);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
        if (cell) {
          const image = sheetCtx.createImageData(W, H);
          for (let y = 0; y < H; y++) image.data.set(px.subarray(y * W * 4, (y + 1) * W * 4), (H - 1 - y) * W * 4);
          sheetCtx.putImageData(image, cell[0] * W, cell[1] * H);
        }
        return px;
      };
      const time = (prog: WebGLProgram) => {
        gl.viewport(0, 0, 640, 360);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const one = new Uint8Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
        let best = Infinity;
        for (let i = 0; i < 3; i++) {
          const t0 = performance.now();
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
          best = Math.min(best, performance.now() - t0);
        }
        return best;
      };

      // Glass Rex at beat time bt, 128 BPM in 4/4, at the DROP.
      const sceneUniforms = (prog: WebGLProgram, bt: number, w: number, h: number) => {
        const now = bt * 0.469 + 8;
        gl.uniform2f(loc(prog, 'iResolution'), w, h);
        gl.uniform1f(loc(prog, 'uBeatTime'), bt);
        gl.uniform1f(loc(prog, 'uBarTime'), bt / 4);
        gl.uniform1f(loc(prog, 'uPhase'), bt % 1);
        gl.uniform1f(loc(prog, 'uBarPhase'), (bt / 4) % 1);
        gl.uniform1f(loc(prog, 'uDownbeat'), Math.exp(-(((bt / 4) % 1) * 0.469 * 4) / 0.2));
        gl.uniform1f(loc(prog, 'uBpm'), 128);
        gl.uniform1f(loc(prog, 'uEnergy'), 0.85);
        gl.uniform1f(loc(prog, 'uTension'), 0.3);
        gl.uniform1i(loc(prog, 'uState'), 3);
        gl.uniform1f(loc(prog, 'uKickPulse'), Math.exp(-(bt % 1) * 9));
        gl.uniform1f(loc(prog, 'uBeat'), Math.exp(-(bt % 1) * 9));
        gl.uniform1f(loc(prog, 'uSceneTime'), now);
        gl.uniform1f(loc(prog, 'uFlow'), now * 0.85);
        gl.uniform1f(loc(prog, 'uRise'), now * 0.3);
        gl.uniform3f(loc(prog, 'uCam'), 0.31, 0.47, 0.73);
        gl.uniform1fv(loc(prog, 'uParams'), [0.6, 0.6, 0.7, 0.5, 0.5, 0.5, 0.5, 0.5]);
        gl.uniform4f(loc(prog, 'uRateParams'), 0.5, 0.5, 0.5, 0.5);
        gl.uniform3fv(loc(prog, 'uPalette'), [0.03, 0.42, 0.95, 0.18, 0.85, 0.88, 0.58, 0.95, 0.32, 0.96, 0.62, 0.95]);
        gl.uniform3fv(loc(prog, 'iChannelResolution'), [0, 0, 0, rexW, rexH, 0, 0, 0, 0, 0, 0, 0]);
        gl.uniform1i(loc(prog, 'iChannel0'), 0);
        gl.uniform1i(loc(prog, 'iChannel1'), 1);
        bind(0, texBlack);
        bind(1, texRex);
      };
      // A transition over four beats (uSpan 0) on the light or the dark cards.
      const transitionUniforms = (prog: WebGLProgram, p: number, dark: boolean) => {
        gl.uniform1i(loc(prog, 'texA'), 0);
        gl.uniform1i(loc(prog, 'texB'), 1);
        gl.uniform1i(loc(prog, 'uImage0'), 2);
        gl.uniform2f(loc(prog, 'uImage0Res'), rexW, rexH);
        gl.uniform1f(loc(prog, 'uSpan'), 0);
        gl.uniform1f(loc(prog, 'uProgress'), p);
        gl.uniform2f(loc(prog, 'uResolution'), W, H);
        gl.uniform3f(loc(prog, 'uSeed'), 0.31, 0.47, 0.73);
        gl.uniform3fv(loc(prog, 'uPalette'), [0.1, 0.05, 0.3, 0.2, 0.4, 0.9, 1.0, 0.4, 0.6, 1.0, 0.9, 0.7]);
        bind(0, dark ? cards.darkA : cards.a);
        bind(1, dark ? cards.darkB : cards.b);
        bind(2, texRex);
      };

      const fractions = (px: Uint8Array): Fractions => {
        let pale = 0, lit = 0, farLit = 0, shell = 0, bright = 0, bone = 0;
        for (let j = 0; j < H; j++) {
          const qy = ((j + 0.5) / H - 0.5) * 2 - (0.47 - 0.5) * 0.2;
          for (let i = 0; i < W; i++) {
            const o = (j * W + i) * 4;
            const r = px[o], g = px[o + 1], b = px[o + 2];
            if (r > 85 && g > 95 && g >= r && r > 1.3 * b && b < 140) pale++;
            if (Math.max(r, g, b) > 60) {
              lit++;
              const qx = ((i + 0.5) / W - 0.5) * (16 / 9) - (0.31 - 0.5) * 0.35 * (16 / 9);
              if (Math.hypot(qx, qy) > 0.12) farLit++;
            }
            if (r > 170 && g > 150 && b > 130 && r >= g && g >= b && r - b < 70) shell++;
            if (Math.min(r, g, b) > 150) bright++;
            if (r > 150 && g > 130 && b > 90 && r >= g && g >= b && r - b >= 30 && r - b <= 90) bone++;
          }
        }
        const n = W * H;
        return { pale: pale / n, lit: lit / n, farLit: farLit / n, shell: shell / n, bright: bright / n, bone: bone / n };
      };

      window.rig = {
        scene: (bt, cell) => {
          gl.useProgram(programs.scene);
          sceneUniforms(programs.scene, bt, W, H);
          return fractions(draw(programs.scene, cell));
        },
        sceneMs: (bt) => {
          gl.useProgram(programs.scene);
          sceneUniforms(programs.scene, bt, 640, 360);
          return time(programs.scene);
        },
        transition: (id, p, dark, cell) => {
          gl.useProgram(programs[id]);
          transitionUniforms(programs[id], p, dark);
          return fractions(draw(programs[id], cell));
        },
        probe: (point, squash) => {
          const prog = programs.probe;
          gl.useProgram(prog);
          gl.uniform3fv(loc(prog, 'uPoint'), point);
          gl.uniform1f(loc(prog, 'uSquash'), squash);
          gl.uniform3f(loc(prog, 'uPos'), 0, 0.05, 2.9);
          gl.uniform4f(loc(prog, 'uPose'), 0, 0, 0.05, 1.75);
          gl.uniform3fv(loc(prog, 'iChannelResolution'), [0, 0, 0, rexW, rexH, 0, 0, 0, 0, 0, 0, 0]);
          gl.uniform1i(loc(prog, 'iChannel1'), 1);
          bind(1, texRex);
          return Array.from(draw(prog, null).subarray(0, 4));
        },
        sheet: () => sheet.toDataURL('image/png'),
      };
    },
    { cols, rows, sources, vertex: VERTEX, rex },
  );
}

test('the squashed head is wider at the glass and unchanged in front of it', async ({ page }) => {
  await install(page, 1, 1, { probe: PROBE });
  const probe = (point: [number, number, number], squash: number) =>
    page.evaluate(([pt, s]) => window.rig.probe(pt, s), [point, squash] as [[number, number, number], number]);
  const distance = (r: number) => (r / 255 - 0.5) / 4;
  const onGlass = (x: number): [number, number, number] => [x, 0.05, 1.75];

  for (const squash of [0, 1]) {
    expect(distance((await probe(onGlass(0), squash))[0]), `snout depth at x 0, squash ${squash}`).toBeLessThan(-0.02);
  }
  const plain = await probe(onGlass(0.3), 0);
  expect(distance(plain[0]), 'x 0.30 is off the unsquashed snout').toBeGreaterThan(0.012);
  const spread = await probe(onGlass(0.3), 1);
  expect(distance(spread[0]), 'x 0.30 is on the spread snout').toBeLessThan(-0.004);
  expect(Math.abs(spread[1] - 12), 'spread point x: 0.30 / 1.6').toBeLessThanOrEqual(1);
  expect(Math.abs(spread[2] - 102), 'distance scale 1.6').toBeLessThanOrEqual(1);

  for (const squash of [0, 1]) {
    const front = await probe([0.3, 0.05, 1.0], squash);
    expect(Math.abs(front[1] - plain[1]), `x 0.75 in front of the glass, squash ${squash}`).toBeLessThanOrEqual(1);
    expect(Math.abs(front[2] - plain[2]), `scale 0.75 in front of the glass, squash ${squash}`).toBeLessThanOrEqual(1);
  }
  const rear = await probe([0.3, 0.05, 2.75], 1);
  expect(Math.abs(rear[1] - 12), 'spread point 1.0 behind the glass').toBeLessThanOrEqual(1);
  expect(Math.abs(rear[2] - 102), 'scale 1.0 behind the glass').toBeLessThanOrEqual(1);
});

test('Glass Rex splats on the beat, holds it on a bar line, and has no post bloom', async ({ page }) => {
  expect(BUILT_IN_SCENES.find((s) => s.id === 'glass-rex')).toMatchObject({ bloom: 0, exposure: 1.6 });
  // 44 opens a bar (uBarTime 11) and 46 does not.
  const sheet = [45.92, 46.0, 46.06, 46.12, 46.2, 46.5, 43.9, 44.0, 44.06, 44.12, 44.2, 44.5];
  await install(page, 6, 2, { scene: wrapScene(BUILT_IN_SCENES.find((s) => s.id === 'glass-rex')!.source!) });
  const { pale, ms, png } = await page.evaluate((bts) => {
    const r = window.rig;
    const pale = bts.map((bt, i) => r.scene(bt, [i % 6, Math.floor(i / 6)]).pale);
    const ms = [45.92, 46.0, 46.5].map((bt) => r.sceneMs(bt));
    return { pale, ms, png: r.sheet() };
  }, sheet);
  writeFileSync('e2e-artifacts/dino-scene.png', Buffer.from(png.split(',')[1], 'base64'));
  for (const [i, bt] of sheet.entries()) console.log(`glass-rex  beat ${bt.toFixed(2)}  pressed ${(pale[i] * 100).toFixed(1)} %`);
  console.log(`glass-rex  ${ms[1].toFixed(1)} ms @640x360 squashing (46.00)  ${ms[0].toFixed(1)} ms @640x360 lunging (45.92)  ${ms[2].toFixed(1)} ms @640x360 sprung (46.50)`);

  expect(pale[1], 'pressed on the beat').toBeGreaterThanOrEqual(0.08);
  expect(pale[0], 'not pressed before the beat').toBeLessThanOrEqual(0.03);
  expect(pale[3], 'sprung back 0.12 after the beat').toBeLessThanOrEqual(0.03);
  expect(pale[7], 'pressed on the bar line').toBeGreaterThanOrEqual(0.08);
  expect(pale[9], 'still pressed 0.12 after the bar line').toBeGreaterThanOrEqual(0.08);
  expect(pale[10], 'sprung back 0.2 after the bar line').toBeLessThanOrEqual(0.04);
});

test('the egg is an egg, the iris card leaks light and the claws do not flash', async ({ page }) => {
  const egg = [0.1, 0.6, 1.0, 1.2, 1.6, 1.98, 2.05, 2.3, 2.6, 3.0, 3.2, 3.6];
  const iris = [0.6, 1.1, 1.3, 1.6, 1.8, 1.95, 2.05, 2.2, 2.6, 3.0, 3.5, 3.9];
  const claw = [1.0, 1.06, 1.14, 1.22, 1.35, 1.5, 3.0, 3.2, 3.4, 3.6, 3.8, 3.95];
  await install(page, 12, 3, { 'egg-hatch': transitionSource('egg-hatch'), 'iris-peek': transitionSource('iris-peek'), 'claw-tear': transitionSource('claw-tear') });
  const { eggShell, irisDot, clawStart, clawCut, clawBack, png } = await page.evaluate(
    ({ egg, iris, claw }) => {
      const r = window.rig;
      const row = (id: string, beats: number[], dark: boolean, y: number) => beats.map((b, col) => r.transition(id, b / 4, dark, [col, y]));
      const eggShell = row('egg-hatch', egg, false, 0)[2].shell;
      row('iris-peek', iris, false, 1);
      row('claw-tear', claw, true, 2);
      return {
        eggShell,
        irisDot: r.transition('iris-peek', 0.475, false, null),
        clawStart: r.transition('claw-tear', 0, true, null),
        clawCut: r.transition('claw-tear', 0.25, true, null),
        clawBack: r.transition('claw-tear', 0.28, true, null),
        png: r.sheet(),
      };
    },
    { egg, iris, claw },
  );
  writeFileSync('e2e-artifacts/dino-transitions.png', Buffer.from(png.split(',')[1], 'base64'));
  console.log(`egg-hatch  shell at b 1.0: ${(eggShell * 100).toFixed(1)} %`);
  console.log(`iris-peek  lit away from the dot at b 1.9: ${(irisDot.farLit * 100).toFixed(1)} %`);
  console.log(`claw-tear  bright at b 0: ${(clawStart.bright * 100).toFixed(1)} %, at b 1.0: ${(clawCut.bright * 100).toFixed(1)} %;  talon at b 1.12: ${(clawBack.bone * 100).toFixed(2)} %`);

  expect(eggShell, 'egg shell at b 1.0').toBeGreaterThanOrEqual(0.45);
  expect(irisDot.farLit, 'light through the card at b 1.9').toBeGreaterThanOrEqual(0.01);
  expect(clawCut.bright, 'no slash flash at b 1.0').toBeLessThanOrEqual(clawStart.bright + 0.015);
  expect(clawBack.bone, 'talons in the tears at b 1.12').toBeGreaterThanOrEqual(0.0005);
});

test('Glass Rex plays in the output window', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo=1');
  await expect.poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000, intervals: [500] }).toBe('demo');

  const director = page.getByRole('button', { name: /Auto director/ });
  await director.click();
  await expect(director).toHaveAttribute('aria-pressed', 'false');
  await page.locator('.tile[data-scene="glass-rex"] .thumb').click();
  await expect(page.locator('.tile.live')).toHaveAttribute('data-scene', 'glass-rex', { timeout: 5000 });

  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  const output = await popup;
  await output.waitForLoadState('domcontentloaded');
  await expect.poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 20_000, intervals: [250] }).toBe('connected');
  await expect
    .poll(() => output.evaluate(() => document.getElementById('idle')?.classList.contains('visible') ?? true), { timeout: 30_000, intervals: [250] })
    .toBe(false);

  for (let i = 1; i <= 3; i++) {
    await output.screenshot({ path: `e2e-artifacts/glass-rex-live-${i}.png` });
    if (i < 3) await output.waitForTimeout(400);
  }
});
