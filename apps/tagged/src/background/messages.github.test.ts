import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GITHUB_ORIGIN } from '../domain/github/client';
import { createGithubService } from '../domain/github/service';
import { updateShelfSettings } from '../domain/settings';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { tagPage } from '../domain/tags';
import { STASH_LOCK } from '../platform/locks';
import { type Env, makeEnv } from '../test-support/env';
import { fakeGithub } from '../test-support/github-fake';
import { fakePages } from '../test-support/pages';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 999, url: `${ORIGIN}/tagged.html` },
};
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
const TOKEN = `github_pat_${'Qq7_'.repeat(10)}`;
const PR = 'https://github.com/acme/tags/pull/1';
const PREVIEW = 'https://tags-abc.vercel.app/';
const TITLE = 'Fix it by a · Pull Request #1 · acme/tags';

let e: Env;
let gh: ReturnType<typeof fakeGithub>;
let router: ReturnType<typeof createMessageRouter>;
let sweepNow: () => Promise<unknown>;
let clock: number;

beforeEach(async () => {
  e = makeEnv();
  fakePages(e);
  gh = fakeGithub();
  clock = 1_800_000_000_000;
  const now = () => clock;
  const github = createGithubService({
    api: e.api,
    db: e.db,
    locks: e.locks,
    now,
    sites: e.sites,
    fetch: gh.fetch,
  });
  sweepNow = () => github.sweep(true);
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now, github },
    { extensionId: ID, origin: ORIGIN }
  );
  await e.api.permissions.request({ origins: [GITHUB_ORIGIN] });
  await updateShelfSettings(e.api, { enabled: true });
  gh.set('acme/tags#1', {
    checks: 'SUCCESS',
    previews: [{ state: 'SUCCESS', environmentUrl: PREVIEW }],
  });
});
// Written for the old interface, where the full page alone may do more.
beforeEach(() => e.api.storage.local.set({ [UI_NEXT_KEY]: false }));
afterEach(() => e.close());

const call = (op: string, args: unknown, sender: unknown = popup) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
const value = async (op: string, args: unknown, sender: unknown = popup) => {
  const r = await call(op, args, sender);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  // biome-ignore lint/suspicious/noExplicitAny: replies differ per op; the assertions check them.
  return r.value as never as Record<string, any>;
};
const connect = () => value('github.connect', { token: TOKEN }, fullTab);
const commands = async (filter = '') =>
  (await value('commands.list', { filter })).commands as Array<{
    id: string;
    title: string;
    subtitle: string;
  }>;
const run = (id: string) => value('commands.run', { id });
const open = (url = PR, active = true) =>
  e.api.fake.addTab({ url, title: url.includes('github') ? TITLE : 'Other', active });
const urls = async () => (await e.api.tabs.query({})).map((t) => t.pendingUrl || t.url);
const merged = () =>
  gh.set('acme/tags#1', { state: 'MERGED', mergedAt: new Date(clock).toISOString() });

describe('who may manage the connection', () => {
  it('only the full tab: not the popup, and not a page', async () => {
    for (const op of ['github.status', 'github.disconnect']) {
      expect(await call(op, {}, popup)).toEqual({ ok: false, error: 'bad-request' });
    }
    expect(await call('github.connect', { token: TOKEN }, popup)).toMatchObject({ ok: false });
    expect(await call('github.settings', { patch: {} }, popup)).toMatchObject({ ok: false });
    expect(await call('github.status', {}, { id: ID, url: 'https://evil.example/' })).toMatchObject(
      { error: 'rejected' }
    );
    expect(gh.requests).toEqual([]);
  });

  it('never replies with the token', async () => {
    const replies = [await connect(), await value('github.status', {}, fullTab)];
    expect(replies[1]).toMatchObject({ connected: true, login: 'octo' });
    expect(JSON.stringify(replies)).not.toContain('github_pat_');
  });

  it('reads again on Reconnect, from the full tab only', async () => {
    open();
    await connect();
    const before = gh.requests.length;
    expect(await call('github.reconnect', {}, popup)).toMatchObject({ ok: false });
    await value('github.reconnect', {}, fullTab);
    expect(gh.requests.length).toBe(before + 1);
  });

  it('rejects other shapes', async () => {
    for (const args of [{}, { token: 1 }, { token: TOKEN, x: 1 }, { token: 'a'.repeat(301) }]) {
      expect(await call('github.connect', args, fullTab)).toMatchObject({ error: 'bad-request' });
    }
    for (const patch of [{ token: 'x' }, { offerShelve: 'yes' }, null]) {
      expect(await call('github.settings', { patch }, fullTab)).toMatchObject({
        error: 'bad-request',
      });
    }
  });
});

describe('the palette', () => {
  it('shows live state on the chip', async () => {
    open();
    await connect();
    const [row] = (await value('palette.query', { input: 'Fix' })).results;
    expect(row.work.live).toEqual({
      text: 'open',
      tone: 'good',
      stale: false,
      checksOnGithub: true,
    });
  });

  it('asks about the pull request it is opened on', async () => {
    open();
    await connect();
    clock += 2 * 60_000;
    await value('palette.query', { input: '' });
    await vi.waitFor(() => expect(gh.requests.filter((r) => r.asked.length > 0)).toHaveLength(2));
  });

  it('asks nothing when opened from a private window', async () => {
    const tab = open();
    await connect();
    e.api.fake.setIncognito(tab.id, true);
    clock += 2 * 60_000;
    const before = gh.requests.length;
    await value('palette.query', { input: '' });
    await new Promise((r) => setTimeout(r, 30));
    expect(gh.requests).toHaveLength(before);
  });

  it('asks nothing from a popup in a private window, whichever tab it falls back to', async () => {
    open();
    await connect();
    // The private window shows one of Tagged's own pages, so the target is the last normal tab.
    const own = open(`${ORIGIN}/tagged.html`);
    e.api.fake.setIncognito(own.id, true);
    clock += 2 * 60_000;
    const before = gh.requests.length;
    await value('palette.query', { input: '' });
    await new Promise((r) => setTimeout(r, 30));
    expect(gh.requests).toHaveLength(before);
  });

  it('lists the review queue, labels it when old, and opens a row', async () => {
    gh.queue.push({ repo: 'acme/other', number: 9, title: 'Please look' });
    await connect();
    const item = (await commands('review')).find((c) => c.id === 'open-review:acme/other#9');
    expect(item).toMatchObject({
      title: 'Review: Please look',
      subtitle: 'Waiting on my review · acme/other #9',
    });
    clock += 3 * 3_600_000;
    expect((await commands('Please'))[0]?.subtitle).toContain('checked 3h ago');
    await run('open-review:acme/other#9');
    expect(await urls()).toContain('https://github.com/acme/other/pull/9');
    expect(await run('open-review:acme/nope#1')).toMatchObject({
      summary: 'That review is no longer in the queue.',
    });
  });

  it('says when a queue row could not be confirmed', async () => {
    gh.set('acme/other#9');
    gh.queue.push({ repo: 'acme/other', number: 9, title: 'Please look' });
    await connect();
    gh.queue.length = 0;
    gh.errors([{ type: 'INTERNAL', path: ['queue'] }]);
    clock += 30 * 60_000;
    await sweepNow();
    const item = (await commands('review')).find((c) => c.id === 'open-review:acme/other#9');
    expect(item?.subtitle).toContain('not confirmed, last listed 30m ago');
  });

  it('joins a pull request to the ticket its branch names', async () => {
    await value('developer.set', { patch: { prefixes: ['ENG'] } }, fullTab);
    gh.set('acme/tags#1', { headRefName: 'eng-142-fix' });
    open();
    await connect();
    const found = (await value('palette.query', { input: '@ENG-142' })).results;
    expect(found.map((r: { tab?: { url: string } }) => r.tab?.url)).toContain(PR);
    expect((await value('palette.query', { input: 'key:ENG-142' })).results).toHaveLength(1);
  });

  it('offers the preview and puts it beside the Files page for >review PR', async () => {
    open();
    await connect();
    expect((await commands('preview')).map((c) => c.id)).toContain('open-preview');
    await run('review-pr');
    expect(await urls()).toEqual(expect.arrayContaining([PREVIEW, `${PR}/files`]));
  });

  it('opens the preview on request', async () => {
    open();
    await connect();
    await run('open-preview');
    expect(await urls()).toContain(PREVIEW);
  });
});

describe('merged means done', () => {
  const SAVED = 'https://github.com/acme/tags/pull/1/files';
  const offer = async () => (await commands()).find((c) => c.id === 'shelve-merged');
  type Listed = {
    tabId: number;
    url: string;
    ticked: boolean;
    reason?: string;
    state: string;
    split?: true;
  };
  const list = async (seen: number[] = []) =>
    (await value('github.finished', { seen }, fullTab)) as { tabs: Listed[]; more: number };
  const shelve = async (tabs: Array<{ tabId: number; url: string }>) =>
    (
      await value(
        'github.shelve',
        { tabs: tabs.map(({ tabId, url }) => ({ tabId, url })) },
        fullTab
      )
    ).summary as string;
  /** What the person gets by pressing the button on the list as it opens. */
  const shelveTicked = async () => shelve((await list()).tabs.filter((t) => t.ticked));
  /** A merged pull request's tab, last looked at an hour ago. */
  const idle = (url: string) => {
    const tab = open(url, false);
    e.api.fake.setLastAccessed(tab.id, clock - 3_600_000);
    return tab;
  };
  /** The fake, like Chrome with incognito access, also hands out private tabs. */
  const showPrivateTabs = () => {
    const query = e.api.tabs.query.bind(e.api.tabs);
    e.api.tabs.query = (q) => query({ ...q, includePrivate: true });
  };

  beforeEach(async () => {
    await connect();
    open('https://news.example/', true);
  });
  const merge = async () => {
    merged();
    clock += 2 * 60_000;
    // Connect again is the quickest way to run the batch.
    await connect();
  };

  it('is the line for news once: with what it would close, and “Not now” until it changes', async () => {
    const line = async () => (await value('news.get', {}, fullTab)).item;
    expect(await line()).toBeNull();
    idle(PR);
    await merge();
    const item = await line();
    expect(item).toMatchObject({
      kind: 'merged',
      text: 'Pull request 1 was merged. You have 1 tab about it.',
      yes: 'Save and close it',
    });
    await value('news.later', { id: item.id }, fullTab);
    expect(await line()).toBeNull();
    idle(PR);
    const both = await line();
    expect(both.text).toBe('Pull request 1 was merged. You have 2 tabs about it.');
    expect((await value('news.do', { id: both.id }, fullTab)).summary).toBe(
      'Saved and closed 2 tabs.'
    );
    expect((await urls()).filter((u) => u?.includes('/pull/'))).toEqual([]);
    const [step, ...more] = await e.db.history.toArray();
    expect(more).toEqual([]);
    expect(step?.label).toBe('Saved and closed 2 tabs');
    expect(await line()).toBeNull();
    await value('github.settings', { patch: { offerShelve: false } }, fullTab);
    idle(PR);
    expect(await line()).toBeNull();
  });

  it('never closes a tab by itself: the command only opens the list', async () => {
    idle(PR);
    await merge();
    expect((await offer())?.title).toBe('Shelve 1 tab of merged or closed PRs');
    await run('shelve-merged');
    expect(await urls()).toEqual(expect.arrayContaining([PR, `${ORIGIN}/tagged.html#merged`]));
    expect(await e.db.shelfLog.count()).toBe(0);
    await value('github.settings', { patch: { offerShelve: false } }, fullTab);
    expect(await offer()).toBeUndefined();
  });

  it('is the full tab’s to list and to shelve', async () => {
    expect(await call('github.finished', { seen: [] }, popup)).toMatchObject({ ok: false });
    expect(await call('github.shelve', { tabs: [] }, popup)).toMatchObject({ ok: false });
    for (const args of [{ seen: ['1'] }, {}]) {
      expect(await call('github.finished', args, fullTab)).toMatchObject({ error: 'bad-request' });
    }
    const one = { tabId: 1, url: PR };
    for (const tabs of [[{ tabId: 1 }], Array(41).fill(one), 'x']) {
      expect(await call('github.shelve', { tabs }, fullTab)).toMatchObject({
        error: 'bad-request',
      });
    }
  });

  it('unticks a tab that may hold unsaved writing, or was just in use, and says why', async () => {
    const plain = idle(PR);
    const files = idle(SAVED);
    const commit = idle(`${PR}/commits/abc123`);
    const conflicts = idle(`${PR}/conflicts`);
    const recent = idle(`${PR}#recent`);
    e.api.fake.setLastAccessed(recent.id, clock + 2 * 60_000 - 9 * 60_000);
    const front = open(`${PR}#front`, true);
    e.api.fake.setLastAccessed(front.id, clock - 3_600_000);
    await merge();
    const listed = new Map((await list()).tabs.map((t) => [t.tabId, t]));
    expect(listed.get(plain.id)).toMatchObject({ ticked: true, state: 'merged 2m ago' });
    expect(listed.get(plain.id)?.reason).toBeUndefined();
    for (const tab of [files, commit, conflicts]) {
      expect(listed.get(tab.id)).toMatchObject({
        ticked: false,
        reason: 'a page where you may be writing',
      });
    }
    for (const tab of [recent, front]) {
      expect(listed.get(tab.id)).toMatchObject({
        ticked: false,
        reason: 'active in the last 10 minutes',
      });
    }
  });

  it('leaves a tab whose site is set to never shelve unticked, saying why', async () => {
    const plain = idle(PR);
    const files = idle(SAVED);
    await e.sites.create({ pattern: 'github.com', shelf: 'never' });
    await merge();
    const listed = new Map((await list()).tabs.map((t) => [t.tabId, t]));
    for (const tab of [plain, files]) {
      expect(listed.get(tab.id)).toMatchObject({
        ticked: false,
        reason: 'its site is set to never shelve',
      });
    }
    // Ticking it by hand is the deliberate act.
    expect(await shelve([{ tabId: plain.id, url: PR }])).toBe('Shelved 1 tab.');
  });

  it('closes what is ticked and nothing else, leaving private tabs', async () => {
    const plain = idle(PR);
    const files = idle(SAVED);
    const incognito = idle(`${PR}#private`);
    e.api.fake.setIncognito(incognito.id, true);
    await merge();
    showPrivateTabs();
    expect((await list()).tabs.map((t) => t.tabId)).toEqual([plain.id, files.id]);
    expect(await shelveTicked()).toBe('Shelved 1 tab.');
    expect(await urls()).not.toContain(PR);
    expect(await urls()).toContain(SAVED);
    expect(await e.db.shelfLog.count()).toBe(1);
    // Asked for by id all the same, a private tab stays.
    expect(await shelve([{ tabId: incognito.id, url: `${PR}#private` }])).toContain('Shelved 0');
    expect((await e.api.tabs.get(incognito.id)).url).toBe(`${PR}#private`);
  });

  it('never closes the split partner of a ticked tab unless it is ticked too', async () => {
    const plain = idle(PR);
    const files = idle(SAVED);
    const news = idle('https://news.example/a');
    const other = idle(`${PR}#other`);
    e.api.fake.setSplitView([plain.id, files.id]);
    e.api.fake.setSplitView([news.id, other.id]);
    await merge();
    const { tabs } = await list();
    expect(tabs.map((t) => [t.tabId, t.ticked, t.split])).toEqual([
      [plain.id, true, true],
      [files.id, false, true],
      [other.id, true, true],
    ]);
    expect(await shelveTicked()).toBe('Shelved 2 tabs.');
    expect((await urls()).filter((u) => u?.startsWith('https://'))).toEqual(
      expect.arrayContaining([SAVED, 'https://news.example/a'])
    );
    expect(await urls()).not.toContain(PR);
    expect(await urls()).not.toContain(`${PR}#other`);
    expect((await e.db.shelfLog.toArray()).map((r) => r.url).sort()).toEqual([PR, `${PR}#other`]);
  });

  it('shelves both panes of a split when both are ticked', async () => {
    const plain = idle(PR);
    const files = idle(SAVED);
    e.api.fake.setSplitView([plain.id, files.id]);
    await merge();
    expect(await shelve((await list()).tabs)).toBe('Shelved 2 tabs.');
  });

  it('does not count a tab closed since the list was drawn', async () => {
    const tab = idle(PR);
    await merge();
    const { tabs } = await list();
    await e.api.tabs.remove(tab.id);
    gh.set('acme/tags#1', { state: 'OPEN' });
    expect(await shelve(tabs)).toBe('Shelved 0 tabs.');
  });

  it('shelves an unticked tab when the person ticks it', async () => {
    idle(SAVED);
    await merge();
    expect(await shelve((await list()).tabs)).toBe('Shelved 1 tab.');
  });

  it('asks GitHub again first: a reopened pull request stays open', async () => {
    idle(PR);
    await merge();
    const { tabs } = await list();
    gh.set('acme/tags#1', { state: 'OPEN' });
    expect(await shelve(tabs)).toBe(
      'Shelved 0 tabs; left 1 open (it no longer reads as merged or closed).'
    );
    expect(await urls()).toContain(PR);
  });

  it('closes nothing when GitHub cannot be asked', async () => {
    idle(PR);
    await merge();
    const { tabs } = await list();
    gh.plan('offline');
    expect(await shelve(tabs)).toContain('nothing was closed');
    expect(await urls()).toContain(PR);
  });

  it('does not take an old answer for a new one when the re-read of that item fails', async () => {
    idle(PR);
    await merge();
    const { tabs } = await list();
    gh.plan({ body: { data: { r0: null }, errors: [{ type: 'INTERNAL', path: ['r0'] }] } });
    expect(await shelve(tabs)).toContain('Shelved 0 tabs');
    expect(await urls()).toContain(PR);
  });

  it('leaves a tab that moved on after the list was drawn', async () => {
    const tab = idle(PR);
    await merge();
    const { tabs } = await list();
    await e.api.tabs.update(tab.id, { url: SAVED });
    expect(await shelve(tabs)).toBe('Shelved 0 tabs; left 1 open (the tab changed).');
    expect(await urls()).toContain(SAVED);
  });

  it('leaves a tab that moved on while waiting for a sweep to finish', async () => {
    const tab = idle(PR);
    await merge();
    const { tabs } = await list();
    let release = () => {};
    let held = false;
    const sweeping = e.locks.request(STASH_LOCK, () => {
      held = true;
      return new Promise<void>((r) => {
        release = r;
      });
    });
    await vi.waitFor(() => expect(held).toBe(true));
    const asked = gh.requests.length;
    const running = shelve(tabs);
    await vi.waitFor(() => expect(gh.requests.length).toBeGreaterThan(asked));
    await new Promise((r) => setTimeout(r, 30));
    await e.api.tabs.update(tab.id, { url: 'https://draft.example/' });
    release();
    await sweeping;
    expect(await running).toBe('Shelved 0 tabs; left 1 open (the tab changed).');
    expect(await urls()).toContain('https://draft.example/');
  });

  it('past 40, says how many are left and lists the next batch', async () => {
    for (let n = 2; n <= 45; n += 1) {
      gh.set(`acme/tags#${n}`, { state: 'MERGED' });
      idle(`https://github.com/acme/tags/pull/${n}`);
    }
    await connect();
    // Five were beyond the first batch; the next one reads them.
    clock += 30 * 60_000;
    await sweepNow();
    const first = await list();
    expect([first.tabs.length, first.more]).toEqual([40, 4]);
    const second = await list(first.tabs.map((t) => t.tabId));
    expect([second.tabs.length, second.more]).toEqual([4, 0]);
    expect(await shelve(first.tabs)).toBe('Shelved 40 tabs.');
    expect((await list()).tabs).toHaveLength(4);
  });

  it('keeps a pinned tab', async () => {
    const tab = idle(PR);
    await e.api.tabs.update(tab.id, { pinned: true });
    await merge();
    expect(await shelveTicked()).toBe('Shelved 0 tabs; left 1 open (it is pinned).');
  });

  it('does not offer an open or closed issue', async () => {
    gh.set('acme/tags#5', { issue: true, state: 'CLOSED' });
    open('https://github.com/acme/tags/issues/5', false);
    await connect();
    expect(await offer()).toBeUndefined();
  });

  it('does not offer a private window’s tab', async () => {
    const tab = idle(PR);
    e.api.fake.setIncognito(tab.id, true);
    await merge();
    showPrivateTabs();
    expect(await offer()).toBeUndefined();
  });

  it('labels a stashed pull request in search', async () => {
    await tagPage(e.db, { url: PR, title: TITLE }, ['a'], { now: () => clock });
    await merge();
    const rows = (await value('palette.query', { input: 'Fix' })).results;
    const saved = rows.find((r: { kind: string }) => r.kind === 'archive');
    expect(saved.work.live.text).toBe('merged 2m ago');
  });
});
