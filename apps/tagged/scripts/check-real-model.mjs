/**
 * Opt-in, not run in CI: checks the REAL search model in the production build. It downloads the
 * pinned model from huggingface.co (about 24 MB) into a throwaway profile, indexes a small corpus,
 * queries it with words the pages do not contain, and lists every network request the extension
 * made (from Chrome's own net log, which also sees the offscreen document).
 *
 *   pnpm build && pnpm check:model
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(path.join(import.meta.dirname, '../../../package.json'));
const { chromium } = require('@playwright/test');

const extension = path.join(import.meta.dirname, '../.output/chrome-mv3');
const scratch = mkdtempSync(path.join(tmpdir(), 'tagged-model-'));
const netlog = path.join(scratch, 'net.json');

/** [url, title, a query sharing no word with the page] */
const CORPUS = [
  ['https://db.example/a', 'PostgreSQL autovacuum tuning', 'database bloat cleanup'],
  ['https://food.example/b', "Grandma's banana bread", 'what to bake with overripe fruit'],
  ['https://lang.example/c', 'Understanding the Rust borrow checker', 'memory ownership errors'],
  ['https://trip.example/d', 'Cheap flights to Lisbon', 'holiday airfare to Portugal'],
  ['https://money.example/e', 'Fixed or variable rate mortgages', 'home loan interest'],
  ['https://fit.example/f', 'Couch to 5K training plan', 'how do I start jogging'],
];

/** The text the extension embeds for a page with no tags, note or excerpt (see `embedText`). */
const embedded = ([url, title]) => {
  const u = new URL(url);
  return `${title}\n${u.hostname} ${u.pathname.replace(/[^\p{L}\p{N}]+/gu, ' ')}`.trim();
};

const context = await chromium.launchPersistentContext(path.join(scratch, 'profile'), {
  channel: 'chromium',
  headless: !process.env.HEADED,
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
    `--log-net-log=${netlog}`,
  ],
});
let failed = 0;
let origin = '';
let worker;
try {
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  origin = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await context.newPage();
  await page.goto(`${worker.url().replace('background.js', 'tagged.html')}#settings`);
  const send = (op, args) =>
    page.evaluate(
      async ([o, a]) => {
        const reply = await chrome.runtime.sendMessage({ type: 'tagged', op: o, args: a });
        if (!reply?.ok) throw new Error(`${o}: ${reply?.error}`);
        return reply.value;
      },
      [op, args]
    );
  const waitFor = async (what, test) => {
    for (let i = 0; i < 600; i += 1) {
      const status = await send('meaning.status', {});
      if (status.model.state === 'failed') throw new Error(status.model.error);
      if (test(status)) return status;
      await page.waitForTimeout(500);
    }
    throw new Error(`timed out: ${what}`);
  };
  await send('meaning.status', {});
  await page.evaluate(async (corpus) => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('tagged');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const tx = db.transaction('pages', 'readwrite');
    for (const [url, title] of corpus) {
      const at = Date.now();
      tx.objectStore('pages').put({
        key: url,
        url,
        title,
        tagIds: [],
        bookmarkId: `check-${url}`,
        createdAt: at,
        updatedAt: at,
        retrievals: 0,
      });
    }
    await new Promise((resolve) => {
      tx.oncomplete = resolve;
    });
    db.close();
  }, CORPUS);

  // No host permission is held: the download relies on the server's CORS headers alone.
  const held = await page.evaluate(() => chrome.permissions.getAll());
  console.log('host permissions held:', JSON.stringify(held.origins));
  let started = Date.now();
  await send('meaning.set', { enabled: true });
  await waitFor('download', (s) => s.model.state === 'ready');
  console.log(`downloaded and verified in ${Date.now() - started} ms`);
  started = Date.now();
  // Indexing pauses in low power (a loaded machine can trigger it).
  await send('performance.set', { patch: { lowPower: { mode: 'off' } } });
  const [first] = [await send('meaning.status', {})];
  if (first.indexed < CORPUS.length) console.log('waiting for the backfill alarm...');
  await waitFor('indexing', (s) => s.indexed >= CORPUS.length);
  console.log(`indexed ${CORPUS.length} pages in ${Date.now() - started} ms after ready`);

  const times = [];
  for (const [url, title, query] of CORPUS) {
    const at = Date.now();
    const reply = await send('meaning.query', { input: query });
    times.push(Date.now() - at);
    const top = reply.results[0]?.page?.url;
    if (top !== url) failed += 1;
    console.log(
      `${top === url ? 'ok  ' : 'FAIL'} "${query}" -> ${reply.results[0]?.page?.title ?? '(nothing)'}${top === url ? '' : ` (wanted ${title})`}`
    );
  }
  console.log('query round trips (ms):', times.join(' '));
  if (process.env.SCORES) {
    // Every query against every page, for calibrating MIN_SCORE.
    const texts = [...CORPUS.map((c) => c[2]), ...CORPUS.map((c) => embedded(c))];
    const { vectors } = await worker.evaluate(
      (t) => chrome.runtime.sendMessage({ target: 'tagged-offscreen', op: 'embed', texts: t }),
      texts
    );
    CORPUS.forEach((c, i) => {
      const row = vectors
        .slice(CORPUS.length)
        .map((v) => v.reduce((sum, x, j) => sum + x * vectors[i][j], 0).toFixed(2));
      console.log(c[2].padEnd(36), row.join(' '));
    });
  }
} finally {
  await context.close();
}

// Every request made by an extension context, as Chrome itself recorded it.
const raw = readFileSync(netlog, 'utf8').trimEnd().replace(/,$/, '');
const log = JSON.parse(raw.endsWith('}') ? raw : `${raw}]}`);
const ours = new Set(
  log.events.filter((e) => e.params?.initiator === origin).map((e) => e.source.id)
);
const urls = new Set();
for (const event of log.events) {
  // Redirects (huggingface.co hands the model file to its CDN) are on the same request.
  const target = event.params?.url ?? event.params?.location;
  if (ours.has(event.source.id) && target?.startsWith('http')) urls.add(target.split('?')[0]);
}
if (process.env.KEEP) console.log('net log:', netlog);
else rmSync(scratch, { recursive: true, force: true });
console.log('network requests from the extension:');
for (const url of urls) console.log(`  ${url}`);
// Only the model: huggingface.co and the CDN it redirects to (both under hf.co).
const other = [...urls].filter((u) => !/^https:\/\/([^/]+\.)?(huggingface\.co|hf\.co)\//.test(u));
if (urls.size === 0 || other.length > 0 || failed > 0) process.exitCode = 1;
