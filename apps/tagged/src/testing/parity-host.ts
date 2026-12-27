import { createMessageRouter, MESSAGE_TYPE } from '../background/messages';
import { mintPopoverUrl } from '../background/popover';
import { createAiService } from '../domain/ai/service';
import { recordCorrection } from '../domain/context/learned';
import { TaggedDb } from '../domain/db';
import { createGithubService } from '../domain/github/service';
import { recordHistoryInTx } from '../domain/history/store';
import { createMruTracker } from '../domain/mru';
import { updateShelfSettings } from '../domain/settings';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { saveActivity } from '../domain/shelf/activity';
import { createSiteRegistry } from '../domain/sites';
import { tagPage } from '../domain/tags/tags';
import { saveWorkspace } from '../domain/workspaces/store';
import { createFakeChromeApi } from '../platform/chrome-api.fake';
import { createInMemoryLockManager } from '../platform/locks';
import { getOrCreateSessionId } from '../platform/session';
import type { PaletteTransport } from '../ui/runtime-client';

/** The prototype's fixed "today": 2026-12-24T14:00:00Z. */
export const PARITY_NOW = Date.UTC(2026, 11, 24, 14);
/** Runtime sentinel asserted absent from production builds (`tests/build-artefacts.test.ts`). */
export const PARITY_HOST_SENTINEL = '__TAGGED_PARITY_HOST_ONLY__';
const EXT_ID = 'parity-test-extension';
const ORIGIN = `chrome-extension://${EXT_ID}`;

export interface ParityHostOptions {
  surface?: 'popover' | 'full-tab';
  /** The prototype's named state: adds the sample data that state shows. */
  given?: string;
}

export interface ParityHost {
  sentinel: typeof PARITY_HOST_SENTINEL;
  transport: PaletteTransport;
  close(): void;
}

/**
 * Self-contained in-browser host for the parity test page (`entrypoints/parity/`).
 * Uses the real `createMessageRouter` over a fake Chrome API and a fresh IndexedDB per load,
 * with a fixed clock and zero network calls.
 */
export async function createParityHost(options: ParityHostOptions = {}): Promise<ParityHost> {
  const surface = options.surface ?? 'full-tab';
  const api = createFakeChromeApi({ autoLoad: false });
  const db = new TaggedDb(`parity-${crypto.randomUUID()}`);
  const locks = createInMemoryLockManager();
  const now = () => PARITY_NOW;
  const sites = createSiteRegistry({ api, db, locks, now });
  await sites.ready();
  const mru = createMruTracker(api, { now, sites });
  await api.storage.local.set({ [UI_NEXT_KEY]: true });

  // Seed representative sample tabs, tags, and workspaces for parity rendering.
  const win = api.fake.addWindow({ focused: true });
  // These states are about the person's own site.
  const onLocal = ['paths', 'profiles', 'site'].includes(options.given ?? '');
  const webTab = api.fake.addTab({
    windowId: win.id,
    url: onLocal ? 'http://localhost:3000/dashboard' : 'https://github.com/acme/tags/pull/482',
    title: onLocal ? 'Acme, local' : 'Fix login redirect loop, pull request 482',
    active: surface === 'popover',
  });
  const issueTab = api.fake.addTab({
    windowId: win.id,
    url: 'https://github.com/acme/tags/issues/471',
    title: 'Login redirect loops on Safari, issue 471',
    active: false,
  });
  api.fake.addTab({
    windowId: win.id,
    url: 'https://docs.example.com/oauth-redirects',
    title: 'OAuth 2.0 redirect URIs explained',
    active: false,
  });
  const pageTab = api.fake.addTab({
    windowId: win.id,
    url: `${ORIGIN}/tagged.html`,
    title: 'Tagged',
    active: surface === 'full-tab',
  });
  api.fake.setLastAccessed(webTab.id, PARITY_NOW);
  api.fake.setLastAccessed(issueTab.id, PARITY_NOW - 60_000);
  // Drop the default New Tab(s) created by createFakeChromeApi/addWindow so row order matches the prototype.
  for (const t of await api.tabs.query({})) {
    if (
      t.id !== webTab.id &&
      t.id !== issueTab.id &&
      t.id !== pageTab.id &&
      (t.url === 'chrome://newtab/' || t.title === 'New Tab')
    ) {
      await api.tabs.remove(t.id);
    }
  }

  await tagPage(
    db,
    {
      url: 'https://github.com/acme/tags/pull/482',
      title: 'Fix login redirect loop, pull request 482',
    },
    ['work', 'auth'],
    { now }
  );
  await tagPage(
    db,
    {
      url: 'https://github.com/acme/tags/issues/471',
      title: 'Login redirect loops on Safari, issue 471',
    },
    ['work', 'auth'],
    { now: () => PARITY_NOW - 60_000 }
  );
  const issuePage = await db.pages.get('https://github.com/acme/tags/issues/471');
  if (issuePage) {
    await db.pages.put({ ...issuePage, note: 'Same bug, Safari only' });
  }
  await saveWorkspace(
    db,
    { name: 'Client site', color: 'blue', include: ['work'], exclude: ['research'] },
    PARITY_NOW
  );

  if (options.given === 'history') await addHistory(db);
  await addSamples(api, db);
  // Deterministic 1–9 rack slots matching the prototype (Alt+Digit2 toggles #auth).
  const fixedSlots: Record<string, number> = { work: 1, auth: 2, research: 3 };
  for (const tag of await db.tags.toArray()) {
    const slot = fixedSlots[tag.name];
    if (slot !== undefined) await db.tags.put({ ...tag, slot });
  }
  api.fake.grantActiveTab(webTab.id);
  api.fake.setPermission('http://localhost/*', true);
  if (options.given === 'idle') {
    // Two tabs nobody used for a month: past their time, tagged or not.
    const at = PARITY_NOW - 30 * 24 * 3_600_000;
    const old = [1, 2].map((n) =>
      api.fake.addTab({
        windowId: win.id,
        url: `https://old.example.com/${n}`,
        title: `Old ${n}`,
        active: false,
      })
    );
    for (const t of old) api.fake.setLastAccessed(t.id, at);
    const seen = new Map(old.map((t) => [t.id, at]));
    await saveActivity(api, await getOrCreateSessionId(api), old, seen, () => false);
  }

  // Neither may reach the network: an answer would differ from day to day.
  const noFetch = () => Promise.reject(new Error('The test page asks nobody.'));
  const ai = createAiService({ api, db, sites, now, fetch: noFetch, builtin: {} });
  const github = createGithubService({ api, db, locks, now, sites, fetch: noFetch });

  const router = createMessageRouter(
    { api, db, mru, locks, now, sites, ai, github },
    { extensionId: EXT_ID, origin: ORIGIN }
  );
  const sender =
    surface === 'popover'
      ? {
          id: EXT_ID,
          url: await mintPopoverUrl(api, webTab.id, 'palette', (p) => `${ORIGIN}${p}`, webTab.url),
          frameId: 1,
          tab: webTab,
        }
      : { id: EXT_ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: pageTab };

  const transport: PaletteTransport = {
    async send(op, args) {
      const reply = await router.handle({ type: MESSAGE_TYPE, op, args }, sender);
      if (!reply || !reply.ok) {
        throw new Error(`Parity message ${op} failed: ${reply ? reply.error : 'no reply'}`);
      }
      return reply.value as never;
    },
  };

  return {
    sentinel: PARITY_HOST_SENTINEL,
    transport,
    close() {
      db.close();
      void db.delete();
    },
  };
}

/** One of everything the finished screens list, as in the prototype. */
async function addSamples(api: ReturnType<typeof createFakeChromeApi>, db: TaggedDb) {
  const hour = 3_600_000;
  // A page saved under two addresses.
  for (const url of ['https://docs.example.com/oauth', 'http://docs.example.com/oauth']) {
    await tagPage(db, { url, title: 'OAuth 2.0 redirect URIs explained' }, ['research'], {
      now: () => PARITY_NOW,
    });
  }
  // The same correction, made twice.
  for (const n of [1, 2]) {
    await recordCorrection(
      db,
      { kind: 'tag', url: `https://news.example.com/${n}`, value: 'news', replacement: 'reading' },
      PARITY_NOW - n * hour
    );
  }
  for (const [label, origin] of [
    ['Local', 'http://localhost:3000'],
    ['Staging', 'https://staging.acme.dev'],
  ] as const) {
    await db.devEnvironments.put({
      id: label,
      label,
      site: 'localhost:3000',
      origin,
      createdAt: PARITY_NOW,
    });
  }
  for (const [name, path] of [
    ['Dashboard', '/dashboard'],
    ['Products admin', '/admin/products'],
  ] as const) {
    await db.savedPaths.put({
      id: name,
      site: 'localhost:3000',
      name,
      path,
      params: {},
      tags: [],
      createdAt: PARITY_NOW,
    });
  }
  await db.authProfiles.put({
    id: 'admin',
    name: 'Admin',
    about: 'Sees everything',
    pattern: 'http://localhost/*',
    port: 3000,
    localStorage: { role: 'admin' },
    createdAt: PARITY_NOW,
  });
  await updateShelfSettings(api, { enabled: true });
}

/** One step to undo. The other states start with none, as the prototype does. */
async function addHistory(db: TaggedDb) {
  const [page] = await db.pages.toArray();
  const [tag] = await db.tags.toArray();
  if (page && tag) {
    await recordHistoryInTx(db, {
      kind: 'tags.change',
      label: `Tagged with #${tag.name}`,
      place: 'dialog',
      at: PARITY_NOW - 3_600_000,
      urls: [page.url],
      isPrivate: () => false,
      parts: [
        {
          id: 'one',
          payload: {
            pageKey: page.key,
            url: page.url,
            title: page.title,
            tagId: tag.id,
            tagName: tag.name,
            action: 'add',
          },
        },
      ],
    });
  }
}
