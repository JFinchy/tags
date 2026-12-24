import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A local web server for e2e pages, so no test needs external network. Any path returns a small
 * page whose title is `Page <path>` (so tests can assert the bookmark title). `/audible*` serves a page that plays a tone after a click. A `?slow=1` query
 * delays the response, which keeps a tab in `loading` long enough to observe.
 */
export interface LocalSite {
  /** `http://127.0.0.1:<port>`: site "a". */
  origin: string;
  /** `http://localhost:<port>`: the same server under a different hostname, site "b". */
  altOrigin: string;
  /** Number of requests served, for tests that need to know a page was really fetched. */
  requests(): number;
  close(): Promise<void>;
}

export const SLOW_RESPONSE_MS = 400;

const FAVICON_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

export async function startLocalSite(): Promise<LocalSite> {
  let count = 0;
  const server = http.createServer((req, res) => {
    count += 1;
    const url = new URL(req.url ?? '/', 'http://local');
    const respond = () => {
      if (url.pathname === '/favicon.ico') {
        res.writeHead(200, { 'content-type': 'image/png' }).end(FAVICON_PNG);
        return;
      }
      const headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8' };
      if (url.pathname.startsWith('/audible')) {
        // A real, audible tab: a WebAudio oscillator started by a click (the click is the user
        // gesture the autoplay policy wants), so Chrome sets `tab.audible`.
        res.writeHead(200, headers);
        res.end(
          `<!doctype html><html><head><title>Page ${url.pathname}</title></head><body>` +
            `<button id="play">play</button><script>` +
            `document.getElementById('play').addEventListener('click', async () => {` +
            `const ctx = new AudioContext(); await ctx.resume();` +
            `const osc = ctx.createOscillator(); const gain = ctx.createGain(); gain.gain.value = 0.2;` +
            `osc.connect(gain).connect(ctx.destination); osc.start(); window.__playing = true; window.__stop = () => ctx.close(); });` +
            `</script></body></html>`
        );
        return;
      }
      if (url.searchParams.has('blockClipboard')) {
        headers['permissions-policy'] = 'clipboard-write=()';
      }
      res.writeHead(200, headers);
      res.end(
        `<!doctype html><html><head><link rel="icon" href="/favicon.ico"><title>Page ${url.pathname}</title></head>` +
          `<body><h1>${url.pathname}</h1></body></html>`
      );
    };
    if (url.searchParams.has('slow')) setTimeout(respond, SLOW_RESPONSE_MS);
    else respond();
  });
  // No host: listens on `::` (dual stack) when IPv6 is available, so both `127.0.0.1` and
  // `localhost` reach it whichever way `localhost` resolves.
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    altOrigin: `http://localhost:${port}`,
    requests: () => count,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
