import { existsSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import type { ExtensionDriver } from './driver';

export const PARITY_DIR = path.resolve(__dirname, '../../apps/tagged/.output/chrome-mv3-e2e');
export const PARITY_HTML = path.join(PARITY_DIR, 'parity.html');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

let serverPromise: Promise<string> | undefined;
let serverInstance: Server | undefined;

function ensureServer(rootDir: string): Promise<string> {
  if (serverPromise) return serverPromise;
  serverPromise = new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const reqPath = (req.url ?? '/').split('?')[0] ?? '/';
      const rel = reqPath === '/' ? 'parity.html' : reqPath.replace(/^\/+/, '');
      const full = path.resolve(rootDir, rel);
      if (!full.startsWith(rootDir) || !existsSync(full)) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      const ext = path.extname(full).toLowerCase();
      res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
      res.end(readFileSync(full));
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.unref();
      serverInstance = server;
      const addr = server.address();
      if (addr && typeof addr === 'object') resolve(`http://127.0.0.1:${addr.port}`);
      else reject(new Error('Could not bind parity static server'));
    });
  });
  return serverPromise;
}

export function closeParityServer(): void {
  serverInstance?.close();
  serverInstance = undefined;
  serverPromise = undefined;
}

export interface ExtensionDriverOptions {
  /** Extra query parameters for the parity host page (e.g. `stub=1`, `planted=1`). */
  query?: Record<string, string>;
  /** Override directory containing built `parity.html` and chunks. */
  dir?: string;
}

/**
 * Driver for the new interface running in its test-only parity host (`entrypoints/parity/`).
 * Serves `apps/tagged/.output/chrome-mv3-e2e/` on an ephemeral `127.0.0.1` port so ES module
 * imports work identically to an extension origin with zero external network access.
 * Global `extensionDriver` in `driver.ts` stays `undefined` until UI-0/UI-1 screens are built.
 */
export function createExtensionDriver(options: ExtensionDriverOptions = {}): ExtensionDriver {
  const dir = options.dir ?? PARITY_DIR;
  const html = path.join(dir, 'parity.html');
  return {
    name: 'extension',
    stale() {
      if (!existsSync(html)) {
        return `Missing parity host page (${html}). Run "pnpm --filter @tag-manager/tagged build:e2e" first.`;
      }
      return undefined;
    },
    async open(page, env) {
      const origin = await ensureServer(dir);
      const url = new URL('/parity.html', origin);
      const params = new URLSearchParams({
        size: env.size,
        theme: env.theme,
        release: String(env.release),
        ...(env.given ? { given: env.given } : {}),
        ...(options.query ?? {}),
      });
      url.search = params.toString();
      await page.goto(url.href);
      await page.waitForSelector('[data-parity-ready="1"]', { timeout: 15_000 });
    },
  };
}
