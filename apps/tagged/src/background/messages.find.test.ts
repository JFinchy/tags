import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearHistory } from '../domain/history/clear';
import { RETRIEVAL_META_KEY, readRetrievalStats, sanitiseCounter } from '../domain/retrieval';
import { readSection, SETTINGS_KEY, updateDeveloperSettings } from '../domain/settings';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { createSiteRegistry } from '../domain/sites';
import { tagPage } from '../domain/tags';
import { normalisedKey } from '../domain/url-key';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

/** M2-2a messages: retrieval accounting through results.open, settings.*, suspend, domain suggestions. */

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const TAB = { id: 5, url: 'https://news.example/' };
const fullTab = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: TAB };
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
const URL_A = 'https://example.com/a';

let e: ShelfEnv;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(() => {
  e = makeShelfEnv();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.deps.now },
    { extensionId: ID, origin: ORIGIN }
  );
});
// Written for the old interface, where the full page alone may do more.
beforeEach(() => e.api.storage.local.set({ [UI_NEXT_KEY]: false }));
afterEach(() => e.close());

const call = (op: string, args: unknown, sender: unknown = fullTab) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
const value = async (op: string, args: unknown, sender: unknown = fullTab) => {
  const r = await call(op, args, sender);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as Record<string, any>;
};
const week = async () => (await readRetrievalStats(e.db, e.deps.now())).thisWeek;

describe('retrievals: reopening a saved page that is not open', () => {
  async function savedPage(url = URL_A) {
    await tagPage(e.db, { url, title: 'Saved', bookmarkId: 'bm' }, ['x'], e.deps);
    return normalisedKey(url);
  }

  it('counts one retrieval and bumps the page counter', async () => {
    const key = await savedPage();
    const opened = await value('results.open', { target: { kind: 'archive', key } });
    expect(opened.kind).toBe('archive');
    expect(await week()).toBe(1);
    expect((await e.db.pages.get(key))?.retrievals).toBe(1);
  });

  it('jumping to a tab that is already open is NOT a retrieval, even from an archive result', async () => {
    const key = await savedPage();
    const open = await e.api.tabs.create({ url: URL_A, active: false });
    e.api.fake.completeLoad(open.id);
    const before = (await e.api.tabs.query({})).length;
    const reply = await value('results.open', { target: { kind: 'archive', key } });
    expect(reply).toMatchObject({ kind: 'tab', tabId: open.id });
    expect((await e.api.tabs.query({})).length).toBe(before); // no duplicate tab
    expect(await week()).toBe(0);
    expect((await e.db.pages.get(key))?.retrievals).toBe(0);
    // A tab result is a plain jump too.
    await value('results.open', { target: { kind: 'tab', tabId: open.id } });
    expect(await week()).toBe(0);
  });

  it('the same page twice within 10 minutes counts once', async () => {
    const key = await savedPage();
    await value('results.open', { target: { kind: 'archive', key } });
    // Close the reopened tab so the page is not open, then reopen it straight away.
    for (const t of await e.api.tabs.query({})) {
      if ((t.url || t.pendingUrl) === URL_A) await e.api.tabs.remove(t.id);
    }
    await value('results.open', { target: { kind: 'archive', key } });
    expect(await week()).toBe(1);
  });

  it('records nothing when the counter is off, and turning it back on counts again', async () => {
    const key = await savedPage();
    await value('settings.set', { section: 'search', patch: { retrievalCounter: false } });
    await value('results.open', { target: { kind: 'archive', key } });
    expect(await week()).toBe(0);
    expect(await e.db.meta.get(RETRIEVAL_META_KEY)).toBeUndefined();
    expect((await e.db.pages.get(key))?.retrievals).toBe(0);
    expect((await value('retrieval.stats', {})).enabled).toBe(false);
    for (const t of await e.api.tabs.query({})) {
      if ((t.url || t.pendingUrl) === URL_A) await e.api.tabs.remove(t.id);
    }
    await value('settings.set', { section: 'search', patch: { retrievalCounter: true } });
    await value('results.open', { target: { kind: 'archive', key } });
    expect(await week()).toBe(1);
  });

  it('Shelf Undo is not a retrieval', async () => {
    await e.enable();
    await e.pastGrace();
    const tab = e.idleTab('https://example.com/shelved', 3 * 24 * 3_600_000);
    await e.seen();
    e.clock.t += 2 * 24 * 3_600_000;
    expect((await e.sweep()).status).toBe('ok');
    expect(await e.api.tabs.get(tab.id).catch(() => undefined)).toBeUndefined();
    const undone = await value('shelf.undo', {});
    expect(undone.result.status).toBe('undone');
    expect(await week()).toBe(0);
  });
});

describe('retrieval.* and settings.* messages', () => {
  it('stats reports the week, history and streak; clear empties them but keeps page counters', async () => {
    const key = normalisedKey(URL_A);
    await tagPage(e.db, { url: URL_A, title: 'Saved' }, ['x'], e.deps);
    await value('results.open', { target: { kind: 'archive', key } });
    const stats = await value('retrieval.stats', {});
    expect(stats).toMatchObject({ thisWeek: 1, enabled: true, streak: 0 });
    expect(stats.recent).toHaveLength(4);
    await value('retrieval.clear', {});
    expect(await value('retrieval.stats', {})).toMatchObject({ thisWeek: 0 });
    expect(sanitiseCounter((await e.db.meta.get(RETRIEVAL_META_KEY))?.value).weeks).toEqual({});
    expect((await e.db.pages.get(key))?.retrievals).toBe(1);
  });

  it('are full-tab only, and strict about their arguments', async () => {
    for (const [op, args] of [
      ['retrieval.stats', {}],
      ['retrieval.clear', {}],
      ['settings.get', {}],
      ['settings.set', { section: 'tags', patch: { domainSuggestions: false } }],
    ] as const) {
      expect(await call(op, args, popup), op).toEqual({ ok: false, error: 'bad-request' });
    }
    expect(await call('retrieval.stats', { extra: 1 })).toEqual({
      ok: false,
      error: 'bad-request',
    });
    for (const bad of [
      {},
      { section: 'tags' },
      { section: 'shelf', patch: {} },
      { section: 'tags', patch: { domainSuggestions: 'no' } },
      { section: 'tags', patch: { retrievalCounter: true } },
      { section: 'search', patch: { retrievalCounter: 1 } },
      { section: 'tags', patch: { domainSuggestions: true }, extra: 1 },
      { section: 'tags', patch: [] },
    ]) {
      expect(await call('settings.set', bad), JSON.stringify(bad)).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
    expect(await readSection(e.api, 'tags')).toEqual({ domainSuggestions: true, titleTags: false });
  });

  it('settings.set writes one section and leaves Shelf and the other section alone', async () => {
    await e.enable({ untaggedIdleMs: 12 * 3_600_000 });
    await value('settings.set', { section: 'tags', patch: { domainSuggestions: false } });
    const got = await value('settings.get', {});
    expect(got).toMatchObject({
      tags: { domainSuggestions: false, titleTags: false },
      search: { retrievalCounter: true },
    });
    const raw = (await e.api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY] as Record<string, any>;
    expect(raw.shelf).toMatchObject({ enabled: true, untaggedIdleMs: 12 * 3_600_000 });
    await value('shelf.settings.set', { patch: { warnLeadMs: 6 * 3_600_000 } });
    expect(await value('settings.get', {})).toEqual(got);
  });

  it('serialises concurrent writes to different sections (neither is lost)', async () => {
    await Promise.all([
      call('settings.set', { section: 'tags', patch: { domainSuggestions: false } }),
      call('settings.set', { section: 'search', patch: { retrievalCounter: false } }),
    ]);
    expect(await value('settings.get', {})).toMatchObject({
      tags: { domainSuggestions: false, titleTags: false },
      search: { retrievalCounter: false },
    });
  });
});

describe('the look section, history.clear and shelf.keep', () => {
  const look = async () => (await value('settings.get', {})).look;

  it('keeps a theme, forgets it with null, and leaves the other fields and sections alone', async () => {
    expect(await look()).not.toHaveProperty('theme');
    await value('settings.set', { section: 'look', patch: { theme: 'nord', tint: false } });
    await value('settings.set', { section: 'tags', patch: { domainSuggestions: false } });
    expect(await look()).toMatchObject({ theme: 'nord', tint: false });
    const r = await value('settings.set', { section: 'look', patch: { theme: null } });
    expect(r.look).toMatchObject({ tint: false });
    expect(r.look).not.toHaveProperty('theme');
    expect(await look()).not.toHaveProperty('theme');
    expect((await value('settings.get', {})).tags.domainSuggestions).toBe(false);
  });

  it.each([
    [{ theme: 'NOT OK' }],
    [{ theme: 3 }],
    [{ tint: null }],
    [{ other: true }],
    [null],
  ])('refuses the look patch %j', async (patch) => {
    expect(await call('settings.set', { section: 'look', patch })).toEqual({
      ok: false,
      error: 'bad-request',
    });
  });

  it('clears what this place can see, never a step that is still under way', async () => {
    const row = (id: string, place: string, status: string) => ({
      id,
      at: e.deps.now(),
      expiresAt: e.deps.now() + 1e9,
      kind: 'x',
      label: id,
      place,
      status,
      parts: [],
    });
    await e.db.history.bulkPut([
      row('a', 'dialog', 'done'),
      row('b', 'page', 'done'),
      row('c', 'dialog', 'pending'),
    ] as never);
    expect(await clearHistory(e.db, e.locks, 'dialog')).toBe(1);
    expect((await e.db.history.toCollection().primaryKeys()).sort()).toEqual(['b', 'c']);
    expect(await value('history.clear', {})).toEqual({ cleared: 1 });
    expect(await call('history.clear', { id: 'c' })).toMatchObject({ ok: false });
  });

  it('keeps a tab open: not on the way out, listed, and let go again', async () => {
    await e.enable();
    const tab = e.api.fake.addTab({ url: URL_A, title: 'A', active: false });
    expect(await value('shelf.keep', { tabId: tab.id, on: true })).toEqual({ kept: true });
    expect((await value('shelf.state', {})).kept).toEqual([
      { tabId: tab.id, url: URL_A, title: 'A' },
    ]);
    await value('shelf.keep', { tabId: tab.id, on: false });
    expect((await value('shelf.state', {})).kept).toEqual([]);
    expect(await value('shelf.keep', { tabId: 9999, on: true })).toEqual({ kept: false });
    expect(await call('shelf.keep', { tabId: tab.id })).toMatchObject({ ok: false });
  });
});

describe('tags.suggestForPage', () => {
  beforeEach(async () => {
    await tagPage(e.db, { url: 'https://docs.example.com/a' }, ['docs', 'react'], e.deps);
    await tagPage(e.db, { url: 'https://docs.example.com/new' }, ['react'], e.deps);
  });

  it('suggests the site’s tags minus the page’s own, from any palette surface', async () => {
    const r = await call('tags.suggestForPage', { url: 'https://docs.example.com/new' }, popup);
    expect(r).toMatchObject({ ok: true, value: [{ name: 'docs', count: 1, scope: 'host' }] });
  });

  it('auto-tags do not suppress the heuristic; a static site-rule default still does (review #6)', async () => {
    // A provider page with auto-tags on (the default) has default tags from §7.17 — but those
    // are computed per page, not the rule's static defaults, so the host heuristic still runs.
    await tagPage(e.db, { url: 'https://github.com/ledger/ledger/pull/1' }, ['review'], e.deps);
    const onProvider = await call(
      'tags.suggestForPage',
      { url: 'https://github.com/ledger/ledger/pull/2' },
      popup
    );
    expect(onProvider).toMatchObject({
      ok: true,
      value: [{ name: 'review', count: 1, scope: 'host' }],
    });
    // A rule that sets static defaultTags still replaces the heuristic (§7.10).
    await value('sites.save', { rule: { pattern: 'docs.test', defaultTags: ['work'] } });
    expect(await value('tags.suggestForPage', { url: 'https://docs.test/x' })).toEqual([]);
    // …and switching auto-tags off changes nothing about the heuristic either way.
    await updateDeveloperSettings(e.api, { autoTags: false });
    expect(
      await value('tags.suggestForPage', { url: 'https://github.com/ledger/ledger/pull/3' })
    ).toMatchObject([{ name: 'review', count: 1, scope: 'host' }]);
  });

  it('a sub-page’s suggestions exclude the tags its identity-keyed record already carries (§7.17)', async () => {
    const PR = 'https://github.com/ledger/ledger/pull/482';
    await tagPage(e.db, { url: PR, title: 'Fix stash' }, ['review'], e.deps);
    // Same page under one PR = one page: `review` is already its own tag, not a suggestion.
    expect(await value('tags.suggestForPage', { url: `${PR}/files` })).toEqual([]);
    // Another PR on the host still suggests it.
    expect(
      await value('tags.suggestForPage', { url: 'https://github.com/ledger/ledger/pull/7' })
    ).toMatchObject([{ name: 'review', count: 1, scope: 'host' }]);
  });

  it('own tags union EVERY identity record, so a sibling record’s tags are not re-suggested (review R2)', async () => {
    const PR = 'https://github.com/ledger/ledger/pull/900';
    await tagPage(e.db, { url: PR, title: 'Base' }, ['review'], e.deps);
    await tagPage(e.db, { url: `${PR}/files`, title: 'Files' }, ['docs'], e.deps);
    // Both records are this page's own (one PR = one page): `review` on the base record must
    // not come back as a host suggestion for the sub-page.
    expect(await value('tags.suggestForPage', { url: `${PR}/files` })).toEqual([]);
    // A different PR on the host still suggests both (they are other pages' tags).
    const other = await value('tags.suggestForPage', {
      url: 'https://github.com/ledger/ledger/pull/901',
    });
    expect(other.map((s: { name: string }) => s.name).sort()).toEqual(['docs', 'review']);
  });

  it('returns nothing when domain suggestions are off', async () => {
    await value('settings.set', { section: 'tags', patch: { domainSuggestions: false } });
    expect(await value('tags.suggestForPage', { url: 'https://docs.example.com/other' })).toEqual(
      []
    );
  });

  it('validates its arguments', async () => {
    for (const bad of [
      {},
      { url: 'chrome://newtab/' },
      { url: 'javascript:alert(1)' },
      { url: 7 },
      { url: 'https://x.test/', limit: 0 },
      { url: 'https://x.test/', limit: 11 },
      { url: 'https://x.test/', limit: 1.5 },
      null,
    ]) {
      expect(await call('tags.suggestForPage', bad), JSON.stringify(bad)).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
  });
});

describe('tabs.suspend', () => {
  it('discards background tabs, skips the active one with a reason, and reports counts', async () => {
    const active = e.api.fake.addTab({ url: 'https://example.com/active', active: true });
    const bg = e.api.fake.addTab({ url: URL_A, active: false });
    const reply = await value('tabs.suspend', { tabIds: [active.id, bg.id] }, popup);
    expect(reply).toMatchObject({
      suspended: 1,
      skipped: [{ tabId: active.id, reason: 'active' }],
    });
    expect(reply.summary).toBe('Suspended 1 tab · skipped 1 (1 the active tab)');
    const tabs = await e.api.tabs.query({});
    expect(tabs.find((t) => t.url === URL_A)).toMatchObject({ discarded: true });
    expect(tabs.find((t) => t.id === active.id)?.discarded).toBeFalsy();
  });

  it('then the palette shows it as suspended, and is:suspended finds exactly it', async () => {
    const bg = e.api.fake.addTab({ url: URL_A, active: false, title: 'Suspend me' });
    e.api.fake.addTab({ url: 'https://example.com/b', active: false, title: 'Awake' });
    await value('tabs.suspend', { tabIds: [bg.id] });
    const reply = await value('palette.query', { input: 'is:suspended' });
    expect(reply.results).toHaveLength(1);
    expect(reply.results[0].tab).toMatchObject({ title: 'Suspend me', suspended: true });
  });

  it('validates: positive integer ids, 1 to 500, no duplicates, no extra keys', async () => {
    for (const bad of [
      {},
      { tabIds: [] },
      { tabIds: [0] },
      { tabIds: [-1] },
      { tabIds: [1.5] },
      { tabIds: ['1'] },
      { tabIds: [1, 1] },
      { tabIds: Array.from({ length: 501 }, (_, i) => i + 1) },
      { tabIds: [1], forceAudible: 'yes' },
      { tabIds: [1], extra: true },
      { tabIds: 'all' },
      null,
    ]) {
      expect(await call('tabs.suspend', bad), JSON.stringify(bad).slice(0, 60)).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
    const max = Array.from({ length: 500 }, (_, i) => i + 1_000_000);
    const reply = await value('tabs.suspend', { tabIds: max });
    expect(reply.suspended).toBe(0);
    expect(reply.skipped).toHaveLength(500);
  });

  it('a tab that closed is skipped, not an error', async () => {
    expect(await value('tabs.suspend', { tabIds: [424242] })).toMatchObject({
      suspended: 0,
      skipped: [{ tabId: 424242, reason: 'closed' }],
    });
  });

  it('forceAudible discards an audible tab; by default it is skipped', async () => {
    const loud = e.api.fake.addTab({ url: URL_A, active: false });
    e.api.fake.setAudible(loud.id, true);
    expect(await value('tabs.suspend', { tabIds: [loud.id] })).toMatchObject({ suspended: 0 });
    expect(await value('tabs.suspend', { tabIds: [loud.id], forceAudible: true })).toMatchObject({
      suspended: 1,
    });
  });
});

describe('suspend commands', () => {
  const tabsNow = () => e.api.tabs.query({});

  it('by hand a meeting tab is still suspended, and the reply says it may have held a call', async () => {
    const call = e.api.fake.addTab({ url: 'https://meet.google.com/abc', active: false });
    const reply = await value('tabs.suspend', { tabIds: [call.id] });
    expect(reply).toMatchObject({ suspended: 1 });
    expect(reply.summary).toBe('Suspended 1 tab · 1 may have been in a call or held unsent text');
  });

  it('"Suspend this tab" from a full tab suspends the tab the user came from', async () => {
    const work = e.api.fake.addTab({ url: URL_A, title: 'Work', active: true });
    const tagged = e.api.fake.addTab({ url: `${ORIGIN}/tagged.html`, active: true });
    const sender = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: tagged };
    const reply = await value('commands.run', { id: 'suspend-tab' }, sender);
    expect(reply.summary).toBe('Suspended 1 tab');
    expect((await tabsNow()).find((t) => t.url === URL_A)?.discarded).toBe(true);
    expect((await e.api.tabs.get(tagged.id)).active).toBe(true);
    expect(work.id).toBeGreaterThan(0);
  });

  it('"Suspend this tab" over the active tab switches to the previous tab first, then suspends it', async () => {
    const prev = e.api.fake.addTab({ url: 'https://example.com/prev', active: true });
    const cur = e.api.fake.addTab({ url: URL_A, active: true });
    await e.mru.ready;
    const reply = await value('commands.run', { id: 'suspend-tab' }, popup);
    expect(reply).toMatchObject({ summary: 'Suspended 1 tab', closeSurface: true });
    const tabs = await tabsNow();
    expect(tabs.find((t) => t.url === URL_A)?.discarded).toBe(true);
    expect((await e.api.tabs.get(prev.id)).active).toBe(true);
    expect(cur.id).not.toBe(prev.id);
  });

  it('"Suspend other tabs in window" keeps the current, pinned, other-window and non-http tabs', async () => {
    e.api.fake.addTab({ url: 'https://example.com/keep', active: true });
    const pinned = e.api.fake.addTab({
      url: 'https://example.com/pinned',
      pinned: true,
      active: false,
    });
    e.api.fake.addTab({ url: 'https://example.com/b1', active: false });
    e.api.fake.addTab({ url: 'https://example.com/b2', active: false });
    e.api.fake.addTab({ url: 'chrome://extensions/', active: false });
    const win2 = e.api.fake.addWindow({ focused: false });
    e.api.fake.addTab({ windowId: win2.id, url: 'https://example.com/elsewhere', active: false });
    const reply = await value('commands.run', { id: 'suspend-others' }, popup);
    expect(reply.summary).toContain('Suspended 2 tabs');
    const urls = (await tabsNow()).filter((t) => t.discarded).map((t) => t.url);
    expect(urls.sort()).toEqual(['https://example.com/b1', 'https://example.com/b2']);
    expect((await e.api.tabs.get(pinned.id)).discarded).toBeFalsy();
  });

  it('suspend others leaves Keep loaded sites, but not a tab the person picked', async () => {
    await e.sites.create({ pattern: 'music.example', memory: 'keep-loaded' });
    e.api.fake.addTab({ url: 'https://example.com/active', active: true });
    const music = e.api.fake.addTab({ url: 'https://music.example/play', active: false });
    e.api.fake.addTab({ url: 'https://example.com/b', active: false });
    const reply = await value('commands.run', { id: 'suspend-others' }, popup);
    expect(reply.summary).toBe('Suspended 1 tab · skipped 1 (1 kept loaded by a Sites rule)');
    expect((await e.api.tabs.get(music.id)).discarded).toBeFalsy();
    const picked = await value('tabs.suspend', { tabIds: [music.id] });
    expect(picked.summary).toBe('Suspended 1 tab');
  });

  it('suspend others still holds a tab that is on its way to a Keep loaded site', async () => {
    await e.sites.create({ pattern: 'music.example', memory: 'keep-loaded' });
    e.api.fake.addTab({ url: 'https://example.com/active', active: true });
    const loading = await e.api.tabs.create({ url: 'https://example.com/b', active: false });
    e.api.fake.completeLoad(loading.id);
    await e.api.tabs.update(loading.id, { url: 'https://music.example/play' });
    const reply = await value('commands.run', { id: 'suspend-others' }, popup);
    expect(reply.summary).toContain('1 kept loaded by a Sites rule');
  });

  it('suspend others reads the site rules first, as a worker that just woke must', async () => {
    await e.sites.create({ pattern: 'music.example', memory: 'keep-loaded' });
    e.api.fake.addTab({ url: 'https://example.com/active', active: true });
    const music = e.api.fake.addTab({ url: 'https://music.example/play', active: false });
    // The rule is stored, and this registry has not read it yet.
    const woken = createSiteRegistry({ api: e.api, db: e.db, locks: e.locks, now: e.deps.now });
    router = createMessageRouter(
      { api: e.api, db: e.db, mru: e.mru, sites: woken, locks: e.locks, now: e.deps.now },
      { extensionId: ID, origin: ORIGIN }
    );
    await value('commands.run', { id: 'suspend-others' }, popup);
    expect((await e.api.tabs.get(music.id)).discarded).toBeFalsy();
  });
});
