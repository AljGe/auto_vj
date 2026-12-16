import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const require = createRequire(import.meta.url);

/**
 * onnxruntime-web loads its loader module and wasm binary from a runtime path that
 * Vite cannot rewrite inside a worker bundle: serve them from /ort/ in dev and
 * emit them in the build.
 */
const ORT_FILES = [
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  // The WebGPU build (dedicated GPU mode).
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
];

function ortWasm(): Plugin {
  const dist = path.dirname(require.resolve('onnxruntime-web'));
  const read = (name: string) => readFileSync(path.join(dist, name));
  return {
    name: 'autovj-ort-wasm',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const match = /^\/ort\/([\w.-]+)$/.exec(new URL(req.url ?? '', 'http://localhost').pathname);
        if (match && ORT_FILES.includes(match[1])) {
          res.setHeader('Content-Type', match[1].endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
          res.end(read(match[1]));
          return;
        }
        next();
      });
    },
    generateBundle() {
      for (const name of ORT_FILES) {
        this.emitFile({ type: 'asset', fileName: `ort/${name}`, source: read(name) });
      }
    },
  };
}

const crossOriginHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

// GitHub Pages sends no isolation headers: AUTOVJ_PAGES=1 previews the build the same way (e2e/pages-server.mjs).
// An empty object: Vite falls back to the server headers for an undefined one.
const previewHeaders = process.env.AUTOVJ_PAGES ? {} : crossOriginHeaders;

export default defineConfig({
  // GitHub Pages serves a project under /<repo>/; set AUTOVJ_BASE to match.
  base: process.env.AUTOVJ_BASE ?? '/',
  plugins: [react(), ortWasm()],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: { index: 'index.html', output: 'output.html', stage: 'stage.html', vj: 'vj.html', play: 'play.html' },
    },
  },
  server: { port: 5173, headers: crossOriginHeaders },
  preview: { port: 4173, headers: previewHeaders },
});
