// Serves a fresh build the way GitHub Pages does: under a project path, with none of the isolation headers.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, preview } from 'vite';

process.env.AUTOVJ_BASE = '/auto_vj/';
process.env.AUTOVJ_PAGES = '1';
const outDir = mkdtempSync(join(tmpdir(), 'autovj-pages-'));
const remove = () => rmSync(outDir, { recursive: true, force: true });
let server;
// Playwright stops the server with SIGTERM (playwright.pages.config.ts); Ctrl-C is SIGINT.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server?.httpServer.close();
    remove();
    process.exit(0);
  });
}
try {
  await build({ logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  server = await preview({ logLevel: 'warn', build: { outDir }, preview: { port: 4174, strictPort: true } });
} catch (error) {
  remove();
  throw error;
}
console.log('pages preview at http://localhost:4174/auto_vj/');
