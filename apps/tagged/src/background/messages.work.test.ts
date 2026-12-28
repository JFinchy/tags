import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { updateDeveloperSettings } from '../domain/settings/developer-settings';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { tagPage } from '../domain/tags';
import { type Env, makeEnv } from '../test-support/env';
import { fakePages } from '../test-support/pages';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

/** The Tier 0 developer surface (§7.17) over runtime messaging. */

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 999, url: `${ORIGIN}/tagged.html` },
};
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };

const PR = 'https://github.com/tags-app/tags/pull/482';
const PR_TITLE = 'Fix stash journal by jake · Pull Request #482 · tags-app/tags';
const ISSUE = 'https://github.com/tags-app/tags/issues/12';

let e: Env;
let router: ReturnType<typeof createMessageRouter>;

beforeEach(() => {
  e = makeEnv();
  fakePages(e);
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.now },
    { extensionId: ID, origin: ORIGIN }
  );
});
// Written for the old interface, where the full page alone may do more.
beforeEach(() => e.api.storage.local.set({ [UI_NEXT_KEY]: false }));
afterEach(() => e.close());

const call = (op: string, args: unknown, sender: unknown = popup) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
const value = async (op: string, args: unknown, sender: unknown = popup) => {
  const r = await call(op, args, sender);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as Record<string, any>;
};
const search = async (input: string) =>
  (await value('palette.query', { input })).results as Array<Record<string, any>>;
const urls = async (input: string) =>
  (await search(input)).map((r) => r.tab?.url ?? r.page?.url ?? `@${r.workspace?.name}`).sort();
const open = (url: string, title: string, active = false) =>
  e.api.fake.addTab({ url, title, active });
const save = (url: string, title: string, tags: string[]) =>
  tagPage(e.db, { url, title }, tags, { now: e.now });
const off = () => updateDeveloperSettings(e.api, { enabled: false });
const commands = async (filter: string) =>
  (await value('commands.list', { filter })).commands as Array<{ id: string; title: string }>;
const allUrls = async () => (await e.api.tabs.query({})).map((t) => t.pendingUrl || t.url).sort();

describe('chips, scopes and threads in the palette', () => {
  beforeEach(async () => {
    open(PR, PR_TITLE, true);
    open('https://news.example/', 'News');
    await save(ISSUE, 'Crash · Issue #12 · tags-app/tags', ['bug']);
    await save('http://localhost:3000/a', 'Ledger ENG-142', ['ledger']);
  });

  it('adds a chip to work items only, and none when Developer features are off', async () => {
    const [row] = await search('journal');
    expect(row?.work).toMatchObject({ label: 'PR #482 · tags', title: 'Fix stash journal' });
    expect((await search('news'))[0]?.work).toBeUndefined();
    await off();
    expect((await search('journal'))[0]?.work).toBeUndefined();
  });

  it('filters by is:, repo: and key:', async () => {
    expect(await urls('is:pr')).toEqual([PR]);
    expect(await urls('is:issue')).toEqual([ISSUE]);
    expect(await urls('is:ticket')).toEqual([]);
    expect(await urls('repo:tags')).toEqual([ISSUE, PR]);
    expect(await urls('key:ENG-142')).toEqual(['http://localhost:3000/a']);
    expect(await urls('key:#482')).toEqual([PR]);
    expect(await urls('key:nonsense')).toEqual([]);
  });

  it('ignores the reserved scopes while Developer features are off', async () => {
    await off();
    expect(await urls('is:pr repo:nothing')).toEqual(await urls(''));
  });

  it('lists a thread for @#12, @#482 and @ENG-142, and nothing extra when off', async () => {
    expect(await urls('@#12')).toEqual([ISSUE]);
    expect(await urls('@#482')).toEqual([PR]);
    expect(await urls('@ENG-142')).toEqual(['http://localhost:3000/a']);
    await off();
    expect(await urls('@#482')).toEqual([]);
  });

  it('never puts a private-window page or a private site in a thread', async () => {
    const hidden = open('http://localhost:3000/ENG-142-window', 'ENG-142 window');
    open('https://bank.example/ENG-142-bank', 'ENG-142 bank');
    expect((await urls('@ENG-142')).join()).toMatch(/window.*|bank/);
    e.api.fake.setIncognito(hidden.id, true);
    await value('sites.markPrivate', { url: 'https://bank.example/' });
    expect(await urls('@ENG-142')).toEqual(['http://localhost:3000/a']);
  });
});

describe('>open', () => {
  const run = async (filter: string) => {
    const [first] = await commands(filter);
    return value('commands.run', { id: first?.id });
  };

  beforeEach(async () => {
    open('https://github.com/tags-app/tags', 'tags', true);
    await save(PR, PR_TITLE, ['pr']);
    await save(`${PR}/files`, PR_TITLE, []);
    await save('https://news.example/x', 'About tags#482', ['read']);
  });

  it('offers the thread of the current repo first', async () => {
    const [first] = await commands('open #482');
    expect(first).toMatchObject({
      id: 'open-thread:tags-app/tags#482',
      title: 'Open tags#482 as a tab group',
    });
  });

  it('opens one group, without a duplicate sub-page, and jumps the second time', async () => {
    await run('open #482');
    const after = await allUrls();
    expect(after.filter((u) => u?.startsWith(PR))).toHaveLength(1);
    const [group] = await e.api.tabGroups.query({});
    expect(group?.title).toBe('tags#482');
    const again = await run('open #482');
    expect(again.summary).toMatch(/^Jumped to the @tags#482 group/);
    expect(await allUrls()).toEqual(after);
    expect(await e.api.tabGroups.query({})).toHaveLength(1);
  });

  it('keeps the link through a workspace sync, so it is not opened twice', async () => {
    await run('open #482');
    await value('workspaces.list', {}, fullTab);
    expect((await run('open #482')).summary).toMatch(/^Jumped/);
  });

  it('leaves a shared group alone and builds its own', async () => {
    await run('open #482');
    const [group] = await e.api.tabGroups.query({});
    e.api.fake.setGroupShared(group?.id as number, true);
    const members = (await e.api.tabs.query({ groupId: group?.id })).map((t) => t.id);
    await run('open #482');
    expect((await e.api.tabs.query({ groupId: group?.id })).map((t) => t.id)).toEqual(members);
    expect((await e.api.tabGroups.query({})).length).toBe(1);
  });

  it('is not offered or run while off, and rejects a junk id', async () => {
    await off();
    expect((await commands('open #482')).map((c) => c.id)).not.toContain(
      'open-thread:tags-app/tags#482'
    );
    const r = await value('commands.run', { id: 'open-thread:ENG-1' });
    expect(r.summary).toMatch(/off/);
    expect((await call('commands.run', { id: 'open-thread:nope' })).ok).toBe(false);
  });
});

describe('>copy and >review PR', () => {
  it('copies a pull request for chat, offered first for "copy"', async () => {
    open(`${PR}/files`, PR_TITLE, true);
    expect((await commands('copy'))[0]?.id).toBe('copy-chat');
    const r = await value('commands.run', { id: 'copy-chat' });
    expect(r.clipboardText).toBe(`[tags#482: Fix stash journal](${PR})`);
  });

  it('does not offer it on a plain page', async () => {
    open('https://news.example/', 'News', true);
    expect((await commands('copy')).map((c) => c.id)).not.toContain('copy-chat');
    expect((await commands('review')).map((c) => c.id)).not.toContain('review-pr');
  });

  it('opens Files beside the dev server, in split view', async () => {
    e.api.fake.setCreateSplit('ok');
    const local = open('http://localhost:3000/', 'app');
    open(PR, PR_TITLE, true);
    expect((await commands('review PR'))[0]?.id).toBe('review-pr');
    const r = await value('commands.run', { id: 'review-pr' });
    expect(r.summary).toBe('Reviewing PR #482 · tags side by side');
    const tabs = await e.api.tabs.query({ windowId: local.windowId });
    const at = tabs.findIndex((t) => t.id === local.id);
    expect(tabs[at + 1]?.pendingUrl ?? tabs[at + 1]?.url).toBe(`${PR}/files`);
  });

  it('never splits a tab into a shared group', async () => {
    e.api.fake.setCreateSplit('ok');
    const local = open('http://localhost:3000/', 'app');
    const groupId = await e.api.tabs.group({ tabIds: [local.id] });
    e.api.fake.setGroupShared(groupId, true);
    open(PR, PR_TITLE, true);
    await value('commands.run', { id: 'review-pr' });
    // Not even briefly: a tab created beside it could be pulled into the group and published.
    const createdThere = e.api.fake.log.filter(
      (l) => l.op === 'tabs.create' && JSON.stringify(l).includes(`"windowId":${local.windowId}`)
    );
    expect(createdThere).toEqual([]);
    expect(await e.api.tabs.query({ groupId })).toHaveLength(1);
    const files = (await e.api.tabs.query({})).find((t) =>
      (t.pendingUrl || t.url)?.endsWith('/files')
    );
    expect(files?.windowId).not.toBe(local.windowId);
  });
});

describe('!pr', () => {
  const list = async (filter: string) => (await value('dev.list', { filter })).items;
  const run = () => value('dev.run', { kind: 'pr', id: '482' });

  it('jumps to the open pull request, on any sub-page', async () => {
    const files = open(`${PR}/files`, PR_TITLE);
    open(ISSUE, 'x', true);
    const [item] = await list('pr 482');
    expect(item).toMatchObject({ kind: 'pr', id: '482', name: 'PR #482 · tags' });
    const before = await allUrls();
    expect((await run()).summary).toBe('Jumped to PR #482 · tags');
    expect(await allUrls()).toEqual(before);
    expect((await e.api.tabs.get(files.id)).active).toBe(true);
  });

  it('opens it in the current repo otherwise', async () => {
    open(ISSUE, 'x', true);
    expect((await run()).summary).toBe('Opened PR #482 · tags');
    expect(await allUrls()).toContain(PR);
  });

  it('says so with no repo, and is absent while off', async () => {
    open('https://news.example/', 'News', true);
    expect(await list('pr 482')).toEqual([]);
    expect((await run()).outcome).toBe('refused');
    open(ISSUE, 'x', true);
    await off();
    expect(await list('pr 482')).toEqual([]);
  });

  it('does nothing from a private window', async () => {
    open(ISSUE, 'normal window');
    const host = open('https://news.example/', 'private', true);
    e.api.fake.setIncognito(host.id, true);
    expect((await run()).outcome).toBe('refused');
    expect(await allUrls()).not.toContain(PR);
  });

  it('rejects a number that is not one', async () => {
    expect((await call('dev.run', { kind: 'pr', id: '../x' })).ok).toBe(false);
  });
});

describe('developer settings messages', () => {
  it('reads and patches from the full tab only', async () => {
    expect((await call('developer.get', {}, popup)).ok).toBe(false);
    expect((await call('developer.set', { patch: { enabled: false } }, popup)).ok).toBe(false);
    const r = await value('developer.set', { patch: { prefixes: ['eng'] } }, fullTab);
    expect(r.settings.prefixes).toEqual(['ENG']);
    expect((await call('developer.set', { patch: { nope: 1 } }, fullTab)).ok).toBe(false);
  });
});

describe('>open gathers the pages already open', () => {
  const FILES = `${PR}/files`;
  const run = async (extra: object = {}) => {
    const [first] = await commands('open #482');
    return value('commands.run', { id: first?.id, ...extra });
  };
  const strip = async (windowId: number) =>
    (await e.api.tabs.query({ windowId })).map((t) => t.url);
  const members = async () => {
    const [group] = await e.api.tabGroups.query({});
    return (await e.api.tabs.query({ groupId: group?.id }))
      .map((t) => t.url || t.pendingUrl)
      .sort();
  };
  let here: number;
  beforeEach(() => {
    here = open('https://github.com/tags-app/tags', 'tags', true).windowId;
  });

  it('groups them when nothing needs opening, and Undo puts them back', async () => {
    open(PR, PR_TITLE);
    open('https://news.example/', 'News');
    open('https://ci.example/tags%23482', 'Run for tags#482');
    const before = await strip(here);
    const r = await run();
    expect(await members()).toEqual(['https://ci.example/tags%23482', PR]);
    expect(r.undo).toBeDefined();
    expect(r.closeSurface).toBe(false);
    await value('tabs.bulkUndo', { id: r.undo.id });
    expect(await e.api.tabGroups.query({})).toEqual([]);
    expect(await strip(here)).toEqual(before);
  });

  it('moves and opens nothing when the Undo cannot be saved first', async () => {
    open(PR, PR_TITLE);
    await save(ISSUE, 'Follow up tags#482', ['x']);
    const before = await allUrls();
    const put = vi.spyOn(e.db.meta, 'put').mockRejectedValue(new Error('disk full'));
    const r = await run();
    put.mockRestore();
    expect(r.summary).toMatch(/could not save the Undo/);
    expect(r.undo).toBeUndefined();
    expect(await e.api.tabGroups.query({})).toEqual([]);
    expect(await allUrls()).toEqual(before);
  });

  it('takes the tabs out again when the Undo cannot be finished, and keeps the earlier one', async () => {
    open(PR, PR_TITLE);
    open('https://ci.example/', 'Run for tags#482');
    const before = await strip(here);
    const earlier = { key: 'groupUndo', value: { id: 'earlier' } };
    await e.db.meta.put(earlier);
    const real = e.db.meta.put.bind(e.db.meta);
    const put = vi
      .spyOn(e.db.meta, 'put')
      .mockImplementation(((row: { value?: any }) =>
        row.value?.tabs?.length
          ? Promise.reject(new Error('disk full'))
          : real(row as never)) as never);
    const r = await run();
    put.mockRestore();
    expect(r.undo).toBeUndefined();
    expect(r.summary).toMatch(/2 tabs left ungrouped/);
    expect(await e.api.tabGroups.query({})).toEqual([]);
    expect(await strip(here)).toEqual(before);
    expect(await e.db.meta.get('groupUndo')).toEqual(earlier);
  });

  it('opens the saved ones and groups both; Undo leaves what it opened', async () => {
    open(PR, PR_TITLE);
    await save(ISSUE, 'Follow up tags#482', ['x']);
    const r = await run();
    expect(await members()).toEqual([ISSUE, PR].sort());
    await value('tabs.bulkUndo', { id: r.undo.id });
    expect(await members()).toEqual([ISSUE]);
    expect(await allUrls()).toContain(PR);
  });

  it('leaves pinned, grouped and other-window matches where they are, with a jump', async () => {
    const pinned = open(`${PR}#pinned`, 'pinned tags#482');
    await e.api.tabs.update(pinned.id, { pinned: true });
    const grouped = open('https://a.example/', 'grouped tags#482');
    const mine = await e.api.tabs.group({ tabIds: [grouped.id] });
    const w = e.api.fake.addWindow({ focused: false });
    const away = e.api.fake.addTab({
      url: 'https://b.example/',
      title: 'away tags#482',
      windowId: w.id,
      active: false,
    });
    open('https://c.example/', 'free tags#482');
    const r = await run();
    expect(r.elsewhere.map((x: { tabId: number }) => x.tabId).sort()).toEqual(
      [pinned.id, grouped.id, away.id].sort()
    );
    expect((await e.api.tabs.get(grouped.id)).groupId).toBe(mine);
    expect((await e.api.tabs.get(away.id)).windowId).toBe(w.id);
    expect((await e.api.tabs.get(pinned.id)).pinned).toBe(true);
    const made = (await e.api.tabGroups.query({})).find((g) => g.id !== mine);
    expect((await e.api.tabs.query({ groupId: made?.id })).map((t) => t.url)).toEqual([
      'https://c.example/',
    ]);
  });

  it('never gathers a private-window or private-site page', async () => {
    const hidden = open('https://h.example/', 'hidden tags#482');
    e.api.fake.setIncognito(hidden.id, true);
    open('https://bank.example/', 'bank tags#482');
    await value('sites.markPrivate', { url: 'https://bank.example/' });
    open('https://c.example/', 'free tags#482');
    await run();
    expect(await members()).toEqual(['https://c.example/']);
  });

  it('jumps the second time and offers "Add N more"', async () => {
    open(PR, PR_TITLE);
    await run();
    await save(ISSUE, 'Follow up tags#482', ['x']);
    open('https://c.example/', 'free tags#482');
    const again = await run();
    expect(again.summary).toMatch(/^Jumped to the @tags#482 group · 2 more pages match/);
    expect(again.more).toBe(2);
    expect(again.closeSurface).toBe(false);
    expect(await members()).toEqual([PR]);
    const added = await run({ add: true });
    expect(await members()).toEqual(['https://c.example/', ISSUE, PR].sort());
    expect(added.undo).toBeDefined();
  });
});

describe('repeating >review PR', () => {
  const review = () => value('commands.run', { id: 'review-pr' });
  const windows = async () => (await e.api.windows.getAll()).map((w) => [w.id, w.left, w.width]);

  it.each(['ok', 'absent'] as const)('creates and resizes nothing (split %s)', async (split) => {
    if (split === 'ok') e.api.fake.setCreateSplit('ok');
    open('http://localhost:3000/', 'app');
    open(PR, PR_TITLE, true);
    await review();
    const [tabs, shape] = [await allUrls(), await windows()];
    const pr = (await e.api.tabs.query({})).find((t) => (t.url || t.pendingUrl) === PR);
    await e.api.tabs.update(pr?.id as number, { active: true });
    const again = await review();
    expect(again.summary).toMatch(/already open/);
    expect(await allUrls()).toEqual(tabs);
    expect(await windows()).toEqual(shape);
    const [active] = await e.api.tabs.query({ active: true, lastFocusedWindow: true });
    expect(active?.url || active?.pendingUrl).toBe(`${PR}/files`);
  });

  it('asks, opening nothing, when only an unrelated preview is open', async () => {
    open('https://my-cool-app.vercel.app/', 'Shop');
    open(PR, PR_TITLE, true);
    const before = await allUrls();
    expect((await review()).summary).toMatch(/Switch to the page to review/);
    expect(await allUrls()).toEqual(before);
  });

  it('never splits while shared groups cannot be read', async () => {
    e.api.fake.setCreateSplit('ok');
    const local = open('http://localhost:3000/', 'app');
    open(PR, PR_TITLE, true);
    e.api.tabGroups.query = async () => {
      throw new Error('no');
    };
    await review();
    const files = (await e.api.tabs.query({})).find((t) =>
      (t.pendingUrl || t.url)?.endsWith('/files')
    );
    expect(files?.windowId).not.toBe(local.windowId);
  });
});

describe('!pr hosts', () => {
  const list = async () => (await value('dev.list', { filter: 'pr 482' })).items;
  const EVIL = 'https://github.attacker.example/acme/tags/pull/1';

  it('ignores a lookalike forge unless the person added the host', async () => {
    open(EVIL, 'x', true);
    expect(await list()).toEqual([]);
    open(ISSUE, 'x');
    expect((await list())[0]?.detail).toBe(PR);
    await value(
      'dev.environments.save',
      { label: 'ghe', origin: 'https://github.attacker.example' },
      fullTab
    );
    expect((await list())[0]?.detail).toBe('https://github.attacker.example/acme/tags/pull/482');
  });

  it('falls back to the most recently updated saved repo', async () => {
    const newest = 'https://github.com/a/mid/pull/1';
    await save('https://github.com/a/aaa/pull/1', 'first', ['x']);
    await save(newest, 'newest', ['x']);
    await save('https://github.com/a/zzz/pull/1', 'last', ['x']);
    const page = await e.db.pages.get(newest);
    await e.db.pages.put({ ...page!, updatedAt: e.now() + 1_000 });
    expect((await list())[0]?.detail).toBe('https://github.com/a/mid/pull/482');
  });

  it('takes no repo from a saved page of a private site', async () => {
    await save(PR, PR_TITLE, ['pr']);
    await value('sites.markPrivate', { url: 'https://github.com/' });
    expect(await list()).toEqual([]);
  });
});

describe('low findings', () => {
  it('copies nothing from a private window', async () => {
    const tab = open(PR, PR_TITLE, true);
    e.api.fake.setIncognito(tab.id, true);
    expect((await value('commands.run', { id: 'copy-chat' })).clipboardText).toBeUndefined();
  });

  it.each([
    ['custom', '@ENG-9'],
    ['custom', 'key:ENG-9'],
    ['github', '@tags-app/tags#482'],
  ])('%s switched off covers %s', async (provider, input) => {
    await save('https://news.example/a', 'ENG-9 and tags#482 notes', ['n']);
    await save(PR, PR_TITLE, ['pr']);
    expect((await urls(input)).length).toBeGreaterThan(0);
    await updateDeveloperSettings(e.api, { providers: { [provider]: false } });
    expect(await urls(input)).toEqual([]);
  });

  it('supports -repo: and -key: like -tag', async () => {
    await save(PR, PR_TITLE, ['pr']);
    await save('https://news.example/', 'News ENG-9', ['n']);
    const without = await urls('-repo:tags');
    expect(without).toContain('https://news.example/');
    expect(without).not.toContain(PR);
    const unkeyed = await urls('-key:ENG-9');
    expect(unkeyed).toContain(PR);
    expect(unkeyed).not.toContain('https://news.example/');
  });
});

describe('copying never takes a name or password along', () => {
  it.each(['copy-url', 'copy-markdown', 'copy-group-markdown', 'copy-chat'])('%s', async (id) => {
    const tab = open(PR.replace('https://', 'https://bob:hunter2@'), PR_TITLE, true);
    await e.api.tabs.group({ tabIds: [tab.id] });
    const { clipboardText } = await value('commands.run', { id });
    expect(clipboardText).toContain(PR);
    expect(clipboardText).not.toMatch(/bob|hunter2/);
  });
});
