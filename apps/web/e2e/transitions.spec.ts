/** Transition shaders: each compiles in real WebGL2, starts on exactly A, ends on exactly B; contact sheet and timings, and the rex gags draw the head once its volume is bound. */
import { expect, test } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { VERTEX } from '../../../packages/visuals/src/renderer/passes';
import { TRANSITION_IDS, transitionImages, transitionSource } from '../../../packages/visuals/src/transitions';

const STEPS = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 1];
/** A frame of each transition that reads the rex volume where the head is on screen. */
const HEAD_FRAMES: [string, number][] = [['chomp', 0.45], ['egg-hatch', 0.8], ['iris-peek', 0.675]];

interface Result {
  id: string;
  error: string | null;
  diffStartA: number;
  diffEndB: number;
  midVsA: number;
  midVsB: number;
  msPerFrame: number;
}

test('every transition compiles, starts on A, ends on B', async ({ page }) => {
  await page.setContent('<html><body style="margin:0;background:#000"></body></html>');
  const sources = Object.fromEntries(TRANSITION_IDS.map((id) => [id, transitionSource(id)]));
  const usesRex = Object.fromEntries(TRANSITION_IDS.map((id) => [id, transitionImages(id).length > 0]));
  const rex = readFileSync(new URL('../public/models/rex-head.png', import.meta.url)).toString('base64');
  const { results, head, sheet } = await page.evaluate(
    async ({ sources, usesRex, rex, vertex, steps, headFrames }) => {
      const W = 320;
      const H = 180;
      const ids = Object.keys(sources);
      const canvas = document.createElement('canvas');
      canvas.width = W * steps.length;
      canvas.height = H * ids.length;
      document.body.appendChild(canvas);
      const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false })!;

      const picture = (label: string, hue: number): HTMLCanvasElement => {
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        const g = c.getContext('2d')!;
        const grad = g.createLinearGradient(0, 0, W, H);
        grad.addColorStop(0, `hsl(${hue},85%,22%)`);
        grad.addColorStop(1, `hsl(${hue + 50},90%,55%)`);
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
      const texA = texture(picture('A', 15));
      const texB = texture(picture('B', 200));
      // The head's distance volume, uploaded as the renderer uploads a data image; black until it has loaded.
      const rexImage = new Image();
      rexImage.src = 'data:image/png;base64,' + rex;
      await rexImage.decode();
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      const texRex = texture(rexImage);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
      const texBlack = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, texBlack);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));

      const shader = (type: number, src: string) => {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        return s;
      };
      const vs = shader(gl.VERTEX_SHADER, vertex);
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);

      const read = (x: number, y: number) => {
        const px = new Uint8Array(W * H * 4);
        gl.readPixels(x, y, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return px;
      };
      const diff = (a: Uint8Array, b: Uint8Array) => {
        let sum = 0;
        for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
        return sum / ((a.length / 4) * 3);
      };
      const bindImages = (prog: WebGLProgram, withRex: boolean, w: number, h: number) => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texA);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texB);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, withRex ? texRex : texBlack);
        gl.uniform1i(gl.getUniformLocation(prog, 'texA'), 0);
        gl.uniform1i(gl.getUniformLocation(prog, 'texB'), 1);
        gl.uniform1i(gl.getUniformLocation(prog, 'uImage0'), 2);
        gl.uniform2f(gl.getUniformLocation(prog, 'uImage0Res'), w, h);
      };

      const timingTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, timingTex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 640, 360);
      const timing = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, timing);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, timingTex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      // The dissolve comes first: its end frames are the reference pictures.
      const results: Result[] = [];
      const programs: Record<string, WebGLProgram> = {};
      const refs: Uint8Array[] = [];
      ids.forEach((id, row) => {
        const fs = shader(gl.FRAGMENT_SHADER, sources[id]);
        const prog = gl.createProgram()!;
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          results.push({ id, error: gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(prog), diffStartA: 0, diffEndB: 0, midVsA: 0, midVsB: 0, msPerFrame: 0 });
          return;
        }
        programs[id] = prog;
        gl.useProgram(prog);
        gl.uniform2f(gl.getUniformLocation(prog, 'uResolution'), W, H);
        gl.uniform3f(gl.getUniformLocation(prog, 'uSeed'), 0.31, 0.47, 0.73);
        gl.uniform3fv(gl.getUniformLocation(prog, 'uPalette'), [0.1, 0.05, 0.3, 0.2, 0.4, 0.9, 1.0, 0.4, 0.6, 1.0, 0.9, 0.7]);
        bindImages(prog, usesRex[id], rexImage.naturalWidth, rexImage.naturalHeight);
        const y = (ids.length - 1 - row) * H;
        const cells: Uint8Array[] = [];
        steps.forEach((p, col) => {
          gl.viewport(col * W, y, W, H);
          gl.uniform1f(gl.getUniformLocation(prog, 'uProgress'), p);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          cells.push(read(col * W, y));
        });
        if (refs.length === 0) refs.push(cells[0], cells[cells.length - 1]);

        gl.bindFramebuffer(gl.FRAMEBUFFER, timing);
        gl.viewport(0, 0, 640, 360);
        gl.uniform2f(gl.getUniformLocation(prog, 'uResolution'), 640, 360);
        gl.uniform1f(gl.getUniformLocation(prog, 'uProgress'), 0.5);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        const t0 = performance.now();
        for (let i = 0; i < 10; i++) gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        const msPerFrame = (performance.now() - t0) / 10;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        const mid = cells[3];
        results.push({
          id,
          error: null,
          diffStartA: diff(cells[0], refs[0]),
          diffEndB: diff(cells[cells.length - 1], refs[1]),
          midVsA: diff(mid, refs[0]),
          midVsB: diff(mid, refs[1]),
          msPerFrame,
        });
      });
      const sheet = canvas.toDataURL('image/png');

      // The head only shows once its volume is bound: the same frame without it must differ.
      const head: Record<string, number> = {};
      gl.viewport(0, 0, W, H);
      for (const [id, p] of headFrames) {
        const prog = programs[id];
        if (!prog) continue;
        gl.useProgram(prog);
        gl.uniform2f(gl.getUniformLocation(prog, 'uResolution'), W, H);
        gl.uniform1f(gl.getUniformLocation(prog, 'uSpan'), 0);
        gl.uniform1f(gl.getUniformLocation(prog, 'uProgress'), p);
        bindImages(prog, true, rexImage.naturalWidth, rexImage.naturalHeight);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const withHead = read(0, 0);
        bindImages(prog, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        head[id] = diff(withHead, read(0, 0));
      }
      return { results, head, sheet };
    },
    { sources, usesRex, rex, vertex: VERTEX, steps: STEPS, headFrames: HEAD_FRAMES },
  );
  writeFileSync('e2e-artifacts/transitions.png', Buffer.from(sheet.split(',')[1], 'base64'));
  for (const r of results) {
    console.log(`${r.id.padEnd(10)} A@0 ${r.diffStartA.toFixed(2)}  B@1 ${r.diffEndB.toFixed(2)}  mid-A ${r.midVsA.toFixed(1)}  mid-B ${r.midVsB.toFixed(1)}  ${r.msPerFrame.toFixed(1)} ms @640x360`);
  }
  expect(results.filter((r) => r.error).map((r) => `${r.id}: ${r.error}`)).toEqual([]);
  expect(results.length).toBe(TRANSITION_IDS.length);
  for (const [id, p] of HEAD_FRAMES) {
    console.log(`${id.padEnd(10)} head at ${p}: ${head[id].toFixed(1)} levels without the volume`);
    expect(head[id], `${id} at ${p} with the rex volume bound`).toBeGreaterThanOrEqual(3.0);
  }
  for (const r of results) {
    expect(r.diffStartA, `${r.id} at 0`).toBeLessThan(1.5);
    expect(r.diffEndB, `${r.id} at 1`).toBeLessThan(1.5);
    expect(r.midVsA, `${r.id} mid differs from A`).toBeGreaterThan(5);
    expect(r.midVsB, `${r.id} mid differs from B`).toBeGreaterThan(5);
  }
});
