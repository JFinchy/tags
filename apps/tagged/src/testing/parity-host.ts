import { createMessageRouter, MESSAGE_TYPE } from '../background/messages';
import { mintPopoverUrl } from '../background/popover';
import { createAiService } from '../domain/ai/service';
import { setDot } from '../domain/been/dot';
import { CRASH_SESSION_KEY, checkAfterStart } from '../domain/context/crash';
import { writeTagOffers } from '../domain/context/group-watch';
import { recordCorrection } from '../domain/context/learned';
import { writeLeft } from '../domain/day/left';
import { TaggedDb } from '../domain/db';
import { GITHUB_ORIGIN } from '../domain/github/client';
import { createGithubService } from '../domain/github/service';
import { recordHistoryInTx } from '../domain/history/store';
import { createMruTracker } from '../domain/mru';
import { RUN_KEY, type Run } from '../domain/project/run';
import { readSelection } from '../domain/quotes/selection';
import { RETRIEVAL_META_KEY } from '../domain/retrieval';
import { weekStartOf } from '../domain/retrieval/weeks';
import { updateShelfSettings } from '../domain/settings';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { saveActivity } from '../domain/shelf/activity';
import { createSiteRegistry } from '../domain/sites';
import { takeSnapshot } from '../domain/snapshots';
import { readStored, type StorageChange, writeStored } from '../domain/stored/page';
import { newTag, tagPage } from '../domain/tags/tags';
import { normalisedKey } from '../domain/url-key';
import { KEY_TIPS_KEY } from '../domain/week/key-tips';
import { writePickup } from '../domain/workspaces/left';
import { handleGroupUpdated, linkGroup } from '../domain/workspaces/links';
import { saveWorkspace } from '../domain/workspaces/store';
import { createFakeChromeApi } from '../platform/chrome-api.fake';
import { createInMemoryLockManager } from '../platform/locks';
import { getOrCreateSessionId } from '../platform/session';
import { fakeGithub } from '../test-support/github-fake';
import type { PaletteTransport } from '../ui/runtime-client';
import { addLater, waitForMerge } from './parity-later';

/** The prototype's fixed "today": 2026-12-24T14:00:00Z. */
export const PARITY_NOW = Date.UTC(2026, 11, 24, 14);
/** Runtime sentinel asserted absent from production builds (`tests/build-artefacts.test.ts`). */
export const PARITY_HOST_SENTINEL = '__TAGGED_PARITY_HOST_ONLY__';
const PR = 'https://github.com/acme/tags/pull/482';
const EXT_ID = 'parity-test-extension';
const ORIGIN = `chrome-extension://${EXT_ID}`;

/** A state only the prototype's App map leads to. */
function mapState(name: string) {
  return `map:${name}`;
}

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
  // The line about a week shows on its next Monday.
  const later = options.given === 'week' ? 4 * 24 * 3_600_000 : 0;
  const now = () => PARITY_NOW + later;
  const sites = createSiteRegistry({ api, db, locks, now });
  await sites.ready();
  const mru = createMruTracker(api, { now, sites });
  await api.storage.local.set({ [UI_NEXT_KEY]: true });

  // Seed representative sample tabs, tags, and workspaces for parity rendering.
  const win = api.fake.addWindow({ focused: true });
  // These states are about the person's own site.
  const onLocal = ['paths', 'profiles', 'secret', 'site', 'store'].includes(options.given ?? '');
  const webTab = api.fake.addTab({
    windowId: win.id,
    url: onLocal ? 'http://localhost:3000/dashboard' : PR,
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
    {
      name: 'Client site',
      color: 'blue',
      include: ['work'],
      exclude: ['research'],
      ...(/^present$|presenting|you present/i.test(options.given ?? '') ? { emoji: '🏗️' } : {}),
    },
    PARITY_NOW
  );

  if (options.given === 'history') await addHistory(db);
  await addPickup(api, db, options.given ?? '');
  await addSamples(api, db);
  await addLater(options.given ?? '', db, PARITY_NOW, api);
  // Deterministic 1–9 rack slots matching the prototype (Alt+Digit2 toggles #auth).
  const fixedSlots: Record<string, number> = { work: 1, auth: 2, research: 3 };
  for (const tag of await db.tags.toArray()) {
    const slot = fixedSlots[tag.name];
    if (slot !== undefined) await db.tags.put({ ...tag, slot });
  }
  api.fake.grantActiveTab(webTab.id);
  api.fake.setPermission('http://localhost/*', true);
  if (options.given === 'store') await addStored(api);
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

  if (/^trail$|^map:Why is this open/.test(options.given ?? '')) await addTrail(api, db, win.id);

  if (/^quote$|^map:(Save a quote|Pages with quotes)/.test(options.given ?? '')) {
    if (options.given === 'map:Pages with quotes') {
      const page = await db.pages.toCollection().first();
      if (page) await db.pages.put({ ...page, quotes: [{ text: QUOTE, at: PARITY_NOW }] });
    } else {
      api.fake.setInjectionHandler(async (i) => [
        { result: i.func === readSelection ? { href: webTab.url, text: QUOTE } : undefined },
      ]);
    }
  }

  if (options.given === 'week' || options.given === mapState('Your week, on Mondays')) {
    await addWeek(db, now());
  }
  if (
    options.given === 'tips' ||
    options.given === mapState('Clicked it three times: learn the key')
  ) {
    await api.storage.local.set({ [KEY_TIPS_KEY]: { S: 2 } });
  }
  if (options.given === 'been' || options.given === mapState('A page you saved before')) {
    const page = await db.pages.get(normalisedKey(PR));
    const at = PARITY_NOW - 17 * 24 * 3_600_000;
    if (page) await db.pages.put({ ...page, note: 'Share with the team', createdAt: at });
    await setDot(api, webTab.id, true);
  }

  // Neither may reach the network: an answer would differ from day to day.
  const noFetch = () => Promise.reject(new Error('The test page asks nobody.'));
  const ai = createAiService({ api, db, sites, now, fetch: noFetch, builtin: {} });
  const waiting = /^until$|something happens|you waited for/i.test(options.given ?? '');
  const merged =
    waiting ||
    options.given === 'offers' ||
    options.given === mapState('A pull request was merged');
  const about = ABOUT.includes(options.given ?? '');
  const gh = fakeGithub();
  const github = createGithubService({
    api,
    db,
    locks,
    now,
    sites,
    fetch: merged || about ? gh.fetch : noFetch,
  });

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

  const asPage = { id: EXT_ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: pageTab };
  const ask = async (op: string, args: unknown) => {
    const r = await router.handle({ type: MESSAGE_TYPE, op, args }, asPage);
    return r?.ok ? (r.value as { item?: { id: string; kind: string } | null }) : {};
  };
  if (merged) {
    await api.permissions.request({ origins: [GITHUB_ORIGIN] });
    const done = { state: 'MERGED', mergedAt: new Date(PARITY_NOW).toISOString() } as const;
    gh.set('acme/tags#482', waiting ? {} : done);
    // Not the page the dialog is over: that one is in use.
    const other = api.fake.addTab({
      windowId: win.id,
      url: PR,
      title: 'Pull request 482',
      active: false,
    });
    api.fake.setLastAccessed(other.id, PARITY_NOW - 3_600_000);
    await ask('github.connect', { token: `github_pat_${'x'.repeat(40)}` });
    if (options.given === mapState('Something you waited for')) {
      const deps = { api, db, locks, now, sites };
      await waitForMerge(
        deps,
        () => gh.set('acme/tags#482', done),
        () => github.sweep(true)
      );
    }
  }
  if (about) {
    await api.permissions.request({ origins: [GITHUB_ORIGIN] });
    await addLinked(api, db, gh);
    await ask('github.connect', { token: `github_pat_${'x'.repeat(40)}` });
    // Read earlier, when it was open. Connecting starts with an empty list.
    await db.githubItems.put({
      key: 'acme/tags#477',
      url: 'https://github.com/acme/tags/pull/477',
      repo: 'acme/tags',
      number: 477,
      kind: 'pr',
      state: 'merged',
      links: ['https://github.com/acme/tags/issues/471'],
      fetchedAt: PARITY_NOW,
    });
  }
  if (PUSH.includes(options.given ?? '')) await addPush(db);
  if (options.given === 'n-books') {
    for (const [n, used] of [undefined, PARITY_NOW - LONG].entries()) {
      const url = `https://mark.example/${n}`;
      const mark = await api.bookmarks.create({ title: `Bookmark ${n + 1}`, url });
      api.fake.setBookmarkDates(mark.id, {
        dateAdded: PARITY_NOW - 2 * LONG,
        ...(used === undefined ? {} : { dateLastUsed: used }),
      });
    }
  }
  const news = NEWS[options.given ?? ''];
  await news?.set?.({ api, db, locks, sites, now });
  // The samples hold things to say: each state shows the one it is about, the others none.
  for (let i = 0; i < 10; i += 1) {
    const { item } = await ask('news.get', {});
    if (!item || item.kind === news?.kind) break;
    await ask('news.later', { id: item.id });
  }

  return {
    sentinel: PARITY_HOST_SENTINEL,
    transport,
    close() {
      db.close();
      void db.delete();
    },
  };
}

/** The states about what goes with a pull request. */
const ABOUT = [
  'about',
  'project',
  mapState('Everything about this page (⌥J)'),
  mapState('A project, sorted by kind'),
];
/** What the sample pull request links to, as in the prototype. */
async function addLinked(api: Api, db: TaggedDb, gh: ReturnType<typeof fakeGithub>) {
  const repo = 'https://github.com/acme/tags';
  const decision = `${repo}/blob/main/docs/adr/0014-sessions.md`;
  const preview = 'https://pr-482.staging.example.com/';
  gh.set('acme/tags#482', {
    body: `Fixes #471\n\n${decision}`,
    previews: [{ state: 'SUCCESS', environmentUrl: preview }],
  });
  for (const [url, title] of [
    [decision, 'Decision 14: where sessions live'],
    [preview, 'Preview of pull request 482'],
    [`${repo}/pull/477`, 'Login session checks, pull request 477'],
  ] as const) {
    const { id } = await api.bookmarks.create({ url, title });
    await tagPage(db, { url, title, bookmarkId: id }, [], { now: () => PARITY_NOW });
  }
}

/** The states with the steps for a push, as in the prototype. */
const PUSH = ['push', mapState('Steps, for a push to production'), mapState('A push is under way')];
async function addPush(db: TaggedDb) {
  const release = 'https://github.com/acme/app/pull/490';
  const pages = [
    [release, 'Release 2.8, pull request 490'],
    ['https://staging.example.com/', 'Staging'],
    ['https://github.com/acme/app/actions/deploy', 'Deploy to production'],
    ['https://grafana.example.com/d/errors', 'Error rate, last hour'],
    ['https://app.example.com/', 'Production'],
  ] as const;
  const now = () => PARITY_NOW;
  for (const [url, title] of pages) await tagPage(db, { url, title }, ['push'], { now });
  const { id } = await saveWorkspace(
    db,
    { name: 'Push to production', emoji: '🚀', color: 'red', include: ['push'], exclude: [] },
    PARITY_NOW
  );
  const words = [
    'Release pull request is approved',
    'Sign in and check out on staging',
    'Run the deploy',
    'Watch the error rate for 10 minutes',
    'Sign in on production',
    'Post the release notes',
  ];
  await db.workspaces.update(id, {
    steps: words.map((text, i) => {
      const [url, title] = pages[i] ?? pages[0];
      return { id: `s${i + 1}`, url, title, text };
    }),
    lastRun: { at: PARITY_NOW - 3 * 86_400_000, done: 6, total: 6 },
  });
}

type Api = ReturnType<typeof createFakeChromeApi>;
interface NewsState {
  kind: string;
  set?: (deps: {
    api: Api;
    db: TaggedDb;
    locks: ReturnType<typeof createInMemoryLockManager>;
    sites: ReturnType<typeof createSiteRegistry>;
    now: () => number;
  }) => Promise<void>;
}
/** The prototype's states about the line for news. */
const LONG = 400 * 24 * 3_600_000;
const NEWS: Record<string, NewsState> = {
  'n-old': {
    kind: 'old',
    async set({ db }) {
      const at = PARITY_NOW - LONG;
      for (const title of ['Color contrast checker', 'Conference schedule', 'Cold coffee']) {
        const url = `https://old.example/${title.replaceAll(' ', '-')}`;
        await tagPage(db, { url, title }, ['research'], { now: () => at });
      }
    },
  },
  offers: { kind: 'merged' },
  week: { kind: 'week' },
  [mapState('A pull request was merged')]: { kind: 'merged' },
  [mapState('Something you waited for')]: { kind: 'back' },
  [mapState('A habit it noticed')]: { kind: 'learned' },
  [mapState('You renamed a tab group')]: {
    kind: 'renamed',
    async set(deps) {
      const [w] = await deps.db.workspaces.toArray();
      const tabId = deps.api.fake.addTab({ url: 'https://one.example/', active: false }).id;
      const id = await deps.api.tabs.group({ tabIds: [tabId] });
      await linkGroup(deps, w?.id as string, id);
      await handleGroupUpdated(deps, await deps.api.tabGroups.update(id, { title: 'Client' }));
    },
  },
  [mapState('Tabs that belong to a workspace')]: {
    kind: 'group-tags',
    async set({ api }) {
      const tabs = [1, 2].map((n) =>
        api.fake.addTab({ url: `https://trip.example/${n}`, title: `Trip ${n}`, active: false })
      );
      await writeTagOffers(
        api,
        tabs.map((t) => ({
          tabId: t.id,
          url: t.url as string,
          title: t.title as string,
          workspace: 'Trip',
          tags: ['travel'],
        }))
      );
    },
  },
  [mapState('A push is under way')]: {
    kind: 'run',
    async set({ db }) {
      const [w] = await db.workspaces.filter((s) => s.steps !== undefined).toArray();
      const done = w?.steps?.slice(0, 2).map((s) => s.id) ?? [];
      const run: Run = { workspaceId: w?.id as string, at: PARITY_NOW, done, tabs: [] };
      await db.meta.put({ key: RUN_KEY, value: run });
    },
  },
  [mapState('The next morning')]: {
    kind: 'morning',
    async set({ db }) {
      await writeLeft(db, {
        at: PARITY_NOW - 20 * 3_600_000,
        note: 'Safari still loops, try clearing cookies',
        tabs: Array.from({ length: 8 }, (_, n) => ({
          url: `https://yesterday.example/${n}`,
          title: `Page ${n}`,
          windowId: 1,
          index: n,
        })),
      });
    },
  },
  [mapState('After a crash')]: {
    kind: 'crash',
    async set(given) {
      const { api, sites } = given;
      // Only a snapshot from before this start counts, and only when most of the tabs are gone.
      let at = PARITY_NOW - 3_600_000;
      const deps = { ...given, now: () => at++ };
      const ids = Array.from({ length: 30 }, (_, n) => n).map(
        (n) => api.fake.addTab({ url: `https://lost.example/${n}`, active: false }).id
      );
      await takeSnapshot(
        { ...deps, isPrivate: (u) => sites.isPrivateUrl(u), ready: () => sites.ready() },
        'manual'
      );
      // Chrome brought the tabs back at the last start, and not at this one.
      await checkAfterStart(deps);
      await api.storage.session.remove(CRASH_SESSION_KEY);
      await checkAfterStart(deps);
      await api.storage.session.remove(CRASH_SESSION_KEY);
      await api.tabs.remove(ids);
      await checkAfterStart(deps);
    },
  },
};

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
  for (const [name, path, ...tags] of [
    ['Dashboard', '/dashboard', 'dev'],
    ['Products admin', '/admin/products', 'dev', 'admin'],
  ] as const) {
    await db.savedPaths.put({
      id: name,
      site: 'localhost:3000',
      name,
      path,
      params: {},
      tags,
      profileId: 'admin',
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

const QUOTE = 'A redirect address must match exactly, including the slash at the end.';

/** Two pages found again, one never opened, and a tag nothing has. */
async function addWeek(db: TaggedDb, now: number) {
  const day = 24 * 3_600_000;
  for (const [url, title, retrievals, saved] of [
    ['https://recipes.example/tomato', 'Roasted tomato soup', 3, 9],
    ['https://docs.example.com/cookies', 'Session cookies and SameSite', 1, 10],
    ['https://blog.example/pull-request', 'How to write a good pull request', 0, 17],
  ] as const) {
    const at = PARITY_NOW - saved * day;
    const { key } = await tagPage(db, { url, title }, ['reading'], { now: () => at });
    await db.pages.update(key, { retrievals });
    if (retrievals) await db.openings.put({ key, url, entries: [{ at: PARITY_NOW - day }] });
    else await db.reading.put({ key, status: 'unread', addedAt: now - 17 * day, words: 920 });
  }
  const weeks = { [weekStartOf(PARITY_NOW)]: 4 };
  await db.meta.put({ key: RETRIEVAL_META_KEY, value: { v: 1, weeks, recent: {} } });
  await db.tags.put(newTag('urgent', PARITY_NOW, 'red'));
}

/** Four pages, each opened from the one before. */
async function addTrail(api: Api, db: TaggedDb, windowId: number) {
  const cookies = 'https://developer.mozilla.org/docs/Web/HTTP/Cookies';
  const title = 'Session cookies and SameSite';
  api.fake.addTab({ windowId, url: cookies, title, active: false });
  const today = PARITY_NOW - 14 * 3_600_000;
  const trail = [
    [PR, 9.2],
    ['https://github.com/acme/tags/issues/471', 9.23],
    ['https://docs.example.com/oauth-redirects', 9 + 20 / 60],
    [cookies, 10],
  ] as const;
  for (const [i, [url, hours]] of trail.entries()) {
    const openerUrl = trail[i - 1]?.[0];
    await db.openings.put({
      key: normalisedKey(url),
      url,
      entries: [
        {
          at: today + hours * 3_600_000,
          ...(openerUrl ? { openerUrl, openerKey: normalisedKey(openerUrl) } : {}),
        },
      ],
    });
  }
}

/** What the prototype's made-up site has stored. No page is really asked: these answer for it. */
async function addStored(api: Api) {
  const stored: Record<'local' | 'session', Map<string, string>> = {
    local: new Map([
      ['debug_mode', 'true'],
      ['feature_flags', '{"newUI":true,"mockAPI":true}'],
      ['theme', 'dark'],
      ['api_endpoint', 'http://localhost:3001/api'],
      ['sidebar_collapsed', 'false'],
    ]),
    session: new Map([['build_time', '1703123456789']]),
  };
  api.fake.setPermission('cookies', true);
  const answer = (func: unknown, args: readonly unknown[]) => {
    if (func === readStored) return JSON.stringify([[...stored.local], [...stored.session]]);
    if (func !== writeStored) return { pageChanged: false, failed: [] };
    for (const c of JSON.parse(args[1] as string) as StorageChange[]) {
      if (c.to === null) stored[c.type].delete(c.key);
      else stored[c.type].set(c.key, c.to);
    }
    return 'ok';
  };
  api.fake.setInjectionHandler(async ({ func, args }) => [
    { documentId: 'page', result: answer(func, (args ?? []) as unknown[]) },
  ]);
}

/** Back in a workspace that was left yesterday, or just out of it. */
async function addPickup(
  api: ReturnType<typeof createFakeChromeApi>,
  db: TaggedDb,
  given: string
): Promise<void> {
  const back = given === 'pickup' || given === mapState('Welcome back, with your note');
  if (!back && given !== mapState('Leave yourself a note')) return;
  const [w] = await db.workspaces.toArray();
  if (!w) return;
  await db.workspaces.put({ ...w, note: 'Waiting on Sam’s review' });
  if (!back) return writePickup(api, { ask: { id: w.id } });
  const since = new Date(PARITY_NOW - 86_400_000).setHours(17, 40, 0, 0);
  await db.githubItems.put({
    key: 'acme/tags#482',
    url: PR,
    repo: 'acme/tags',
    number: 482,
    kind: 'pr',
    state: 'merged',
    mergedAt: since + 1,
    fetchedAt: PARITY_NOW,
  });
  await writePickup(api, { back: { id: w.id, since, until: PARITY_NOW } });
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
