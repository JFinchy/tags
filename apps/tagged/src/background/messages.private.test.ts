import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readRetrievalStats, recordRetrieval } from '../domain/retrieval';
import { DAY_MS, HOUR_MS } from '../domain/settings';
import { createSiteRegistry, type SiteRegistry } from '../domain/sites';
import { listSnapshots } from '../domain/snapshots';
import { tagPage } from '../domain/tags';
import type { Tab } from '../platform/chrome-api';
import { tabExists } from '../test-support/env';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
import { handleCommand } from './commands';
import {
  createMessageRouter,
  MESSAGE_TYPE,
  type MessageResponse,
  runPaletteQuery,
} from './messages';

/**
 * Private sites (reset proposal §7.10, §7.16 rule 5): one test per path that must consult
 * `isPrivateUrl`. Each breaks (verified by hand, see the M2b-1 report) if its guard is removed.
 */

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
const SECRET = 'https://secret.test/inbox';
const SECRET_2 = 'https://app.secret.test/other';
const PUBLIC = 'https://public.test/page';

let e: ShelfEnv;
let sites: SiteRegistry;
let router: ReturnType<typeof createMessageRouter>;

beforeEach(async () => {
  e = makeShelfEnv();
  sites = createSiteRegistry({ api: e.api, db: e.db, locks: e.locks, now: e.deps.now });
  await sites.ready();
  e.deps.sites = sites;
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, locks: e.locks, now: e.deps.now, sites },
    { extensionId: ID, origin: ORIGIN }
  );
});
afterEach(() => e.close());

const call = (op: string, args: unknown, sender: unknown = popup) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
const value = async (op: string, args: unknown, sender: unknown = popup) => {
  const r = await call(op, args, sender);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as Record<string, any>;
};
const markPrivate = (pattern = 'secret.test') => sites.create({ pattern, private: true });
const open = (url: string, active = false): Tab => e.api.fake.addTab({ url, active });

describe('private sites: every path consults the guard', () => {
  it('stash window leaves a private tab open and says so in the toast count', async () => {
    await markPrivate();
    const a = open(PUBLIC);
    const b = open('https://other.test/x');
    const p = open(SECRET);
    open('https://front.test/', true);
    const r = await value('commands.run', { id: 'stash-window' });
    expect(r.summary).toMatch(/^Stashed 3 · left 1 private tab open/);
    expect(await tabExists(e.api, p.id)).toBe(true);
    expect(await tabExists(e.api, a.id)).toBe(false);
    expect(await tabExists(e.api, b.id)).toBe(false);
    expect(await e.db.pages.get('https://secret.test/inbox')).toBeUndefined();
    expect((await e.api.bookmarks.search({ url: SECRET })).length).toBe(0);
  });

  it('a very long address can still be marked private, and is then covered', async () => {
    const long = `https://secret.test/sso?q=${'a'.repeat(9_000)}`;
    const r = await value('sites.markPrivate', { url: long });
    expect(r.rule).toMatchObject({ pattern: 'secret.test', private: true });
    expect(sites.isPrivateUrl(long)).toBe(true);
  });

  it('a direct stash of a private tab refuses with a message, and writes nothing', async () => {
    await markPrivate();
    const p = open(SECRET);
    const r = await value('stash.tabs', { tabIds: [p.id] });
    expect(r.stashed).toBe(0);
    expect(r.summary).toMatch(/^Not stashed: this site is private/);
    expect(await tabExists(e.api, p.id)).toBe(true);
    expect(await e.db.pendingClose.count()).toBe(0);
    expect((await e.api.bookmarks.search({ url: SECRET })).length).toBe(0);
  });

  it('the stash-tab palette command and the keyboard shortcut refuse a private tab too', async () => {
    await markPrivate();
    const p = open(SECRET, true);
    const viaPalette = await value('commands.run', { id: 'stash-tab' });
    expect(viaPalette.summary).toMatch(/^Not stashed: this site is private/);
    expect(await tabExists(e.api, p.id)).toBe(true);

    const result = await handleCommand('stash-tab', {
      api: e.api,
      db: e.db,
      mru: e.mru,
      now: e.deps.now,
      locks: e.locks,
      sites,
      runtimeUrl: (path) => `${ORIGIN}${path}`,
    });
    expect(result).toMatchObject({ status: 'stashed', result: { stashed: 0, leftPrivate: 1 } });
    expect(await tabExists(e.api, p.id)).toBe(true);
  });

  it('a stash group never closes a private member', async () => {
    await markPrivate();
    const a = open(PUBLIC);
    const p = open(SECRET);
    await e.api.fake.addGroup([a.id, p.id], { title: 'Mixed' });
    const r = await value(
      'commands.run',
      { id: 'stash-group' },
      {
        ...popup,
      }
    );
    // The popup targets the active tab; make one of the group the active tab and retry.
    expect(typeof r.summary).toBe('string');
    await e.api.tabs.update(a.id, { active: true });
    const again = await value('commands.run', { id: 'stash-group' });
    expect(again.summary).toContain('left 1 private tab open');
    expect(await tabExists(e.api, p.id)).toBe(true);
    expect(await e.db.pages.get('https://secret.test/inbox')).toBeUndefined();
  });

  it('Shelf never shelves a private tab (sweep) and refuses "shelve now" on one', async () => {
    await markPrivate();
    await e.enable({ untaggedIdleMs: HOUR_MS * 12 });
    const priv = e.idleTab(SECRET, 3 * DAY_MS);
    const pub = e.idleTab(PUBLIC, 3 * DAY_MS);
    await e.pastGrace();
    e.clock.t += 3 * DAY_MS;
    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 1 });
    expect(await tabExists(e.api, priv.id)).toBe(true);
    expect(await tabExists(e.api, pub.id)).toBe(false);
    const one = await value(
      'shelf.shelve',
      { tabId: priv.id },
      {
        id: ID,
        url: `${ORIGIN}/tagged.html`,
        frameId: 0,
        tab: { id: 99 },
      }
    );
    expect(one.result).toMatchObject({ status: 'kept', reason: 'its site is marked private.' });
    expect(await tabExists(e.api, priv.id)).toBe(true);
  });

  it('Shelf previews and warnings do not list a private tab', async () => {
    await markPrivate();
    await e.enable();
    await e.pastGrace();
    e.idleTab(SECRET, 0);
    e.idleTab(PUBLIC, 0);
    await e.seen();
    e.clock.t += 23 * HOUR_MS;
    const state = await value(
      'shelf.state',
      {},
      {
        id: ID,
        url: `${ORIGIN}/tagged.html`,
        frameId: 0,
        tab: { id: 99 },
      }
    );
    expect(state.upcoming.map((u: { url: string }) => u.url)).toEqual([PUBLIC]);
  });

  it('search never shows a private open tab or an archived page of a private site', async () => {
    await tagPage(
      e.db,
      { url: 'https://secret.test/archived', title: 'Secret archived' },
      ['t'],
      e.deps
    );
    await tagPage(
      e.db,
      { url: 'https://public.test/archived', title: 'Public archived' },
      ['t'],
      e.deps
    );
    open(SECRET);
    open(PUBLIC);
    const before = await value('palette.query', { input: '' });
    expect(JSON.stringify(before.results)).toContain('secret.test');

    await markPrivate();
    const after = await value('palette.query', { input: '' });
    const text = JSON.stringify(after.results);
    expect(text).not.toContain('secret.test');
    expect(text).toContain('public.test/archived');
    expect(text).toContain('public.test/page');
    // The omnibox goes through router.search: the same ranker, the same filter.
    expect(JSON.stringify(await router.search('secret'))).not.toContain('secret.test');
    // Hidden, not deleted: the page record is still there, and comes back with the rule gone.
    expect(await e.db.pages.get('https://secret.test/archived')).toBeDefined();
    // The built-in pack sorts first and cannot be removed; find the private rule itself.
    const rule = sites.rules().find((r: { pattern: string }) => r.pattern === 'secret.test');
    expect(rule).toBeDefined();
    await sites.remove((rule as { id: string }).id);
    expect(JSON.stringify((await value('palette.query', { input: '' })).results)).toContain(
      'secret.test'
    );
  });

  it('a private archived page cannot be reopened from a stale result, and is not counted', async () => {
    const tagged = await value('tags.tagPage', { url: 'https://secret.test/old', tags: ['x'] });
    await markPrivate();
    const r = await call('results.open', { target: { kind: 'archive', key: tagged.key } });
    expect(r).toEqual({ ok: false, error: 'not-found' });
    expect((await readRetrievalStats(e.db, e.deps.now())).thisWeek).toBe(0);
  });

  it('the retrieval counter itself never counts a private page', async () => {
    const counted = await recordRetrieval(e.db, 'https://secret.test/old', e.deps.now(), {
      private: true,
    });
    expect(counted).toEqual({ counted: false });
    expect((await readRetrievalStats(e.db, e.deps.now())).thisWeek).toBe(0);
    expect(
      await recordRetrieval(e.db, 'https://public.test/old', e.deps.now(), { private: false })
    ).toEqual({ counted: true });
  });

  it('snapshots drop the URL of a private tab, for a manual snapshot and the safety snapshot', async () => {
    await markPrivate();
    open(PUBLIC);
    open(SECRET);
    open(SECRET_2);
    const r = await value('commands.run', { id: 'snapshot-now' });
    expect(r.summary).toMatch(/Snapshot/i);
    const urls = (await listSnapshots(e.db)).flatMap((s) =>
      s.windows.flatMap((w) => w.tabs.map((t) => t.url))
    );
    expect(urls).toContain(PUBLIC);
    expect(urls.join(' ')).not.toContain('secret.test');
    expect(JSON.stringify(await e.db.snapshots.toArray())).not.toContain('secret.test');
  });

  it('bulk close skips a private tab and counts it, and its URL is not in the safety snapshot', async () => {
    await markPrivate();
    const host = open('https://keep.test/', true);
    open(PUBLIC);
    const p = open(SECRET);
    const r = await value('commands.run', { id: 'close-others' });
    expect(r.summary).toMatch(/^Closed 1 tab · left open: 1 private/);
    expect(await tabExists(e.api, p.id)).toBe(true);
    expect(await tabExists(e.api, host.id)).toBe(true);
    expect(JSON.stringify(await e.db.snapshots.toArray())).not.toContain('secret.test');
    expect(JSON.stringify(await e.db.meta.toArray())).not.toContain('secret.test');
  });

  it('a private page is never tagged, and gets no suggested or default tags', async () => {
    await tagPage(e.db, { url: 'https://secret.test/seed', title: 'seed' }, ['shared-tag'], e.deps);
    await sites.create({ pattern: 'secret.test', private: true, defaultTags: ['work'] });
    expect(await call('tags.tagPage', { url: SECRET, tags: ['x'] })).toEqual({
      ok: false,
      error: 'bad-request',
    });
    expect(await value('tags.suggestForPage', { url: SECRET })).toEqual([]);
    expect(await value('tags.defaultsForPage', { url: SECRET })).toEqual({ tags: [] });
    expect(await e.db.pages.get('https://secret.test/inbox')).toBeUndefined();
  });

  it('fails closed: before the rules were read every web page counts as private', () => {
    const cold = createSiteRegistry({
      api: e.api,
      db: e.db,
      locks: e.locks,
      now: e.deps.now,
    });
    expect(cold.isPrivateUrl('https://anything.test/')).toBe(true);
    expect(cold.isPrivateUrl('chrome://settings')).toBe(false);
  });

  it('runPaletteQuery waits for the rules, so a cold worker does not leak a private tab', async () => {
    await sites.create({ pattern: 'secret.test', private: true });
    open(SECRET);
    const cold = createSiteRegistry({ api: e.api, db: e.db, locks: e.locks, now: e.deps.now });
    const coldRouter = createMessageRouter(
      {
        api: e.api,
        db: e.db,
        mru: e.mru,
        locks: e.locks,
        now: e.deps.now,
        sites: cold,
      },
      { extensionId: ID, origin: ORIGIN }
    );
    expect(JSON.stringify(await coldRouter.search(''))).not.toContain('secret.test');
    expect(typeof runPaletteQuery).toBe('function');
  });
});
