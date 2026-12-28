import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listDeviceTabs } from '../domain/context/devices';
import { MERGE_UNDO_KEY, readMergeUndos } from '../domain/context/duplicates';
import { readTagOffers, writeTagOffers } from '../domain/context/group-watch';
import { recordCorrection } from '../domain/context/learned';
import { descendantsOf } from '../domain/context/lineage';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { createSiteRegistry } from '../domain/sites';
import { purgePrivateState } from '../domain/sites/purge';
import { restoreStashedGroup, stashGroup } from '../domain/stash';
import { listTags, tagPage } from '../domain/tags';
import { normalisedKey } from '../domain/url-key';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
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

let e: ShelfEnv;
let sites: ReturnType<typeof createSiteRegistry>;
let router: ReturnType<typeof createMessageRouter>;

beforeEach(async () => {
  e = makeShelfEnv();
  sites = createSiteRegistry({ api: e.api, db: e.db, locks: e.locks, now: e.deps.now });
  await sites.ready();
  await sites.create({ pattern: 'secret.example', private: true });
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, locks: e.locks, now: e.deps.now, sites },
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
const commands = async (filter: string) =>
  (await value('commands.list', { filter })).commands as Array<{ id: string; title: string }>;

/** A root tab that opened a child, which opened a grandchild; plus private and incognito ones. */
function family() {
  const add = (url: string, openerTabId?: number, active = false) =>
    e.api.fake.addTab({ url, title: url, active, ...(openerTabId ? { openerTabId } : {}) });
  const root = add('https://r.example/', undefined, true);
  const child = add('https://c.example/', root.id);
  const grandchild = add('https://g.example/', child.id);
  const secret = add('https://secret.example/', root.id);
  const incognito = add('https://i.example/', root.id);
  e.api.fake.setIncognito(incognito.id, true);
  const stranger = add('https://s.example/');
  return { root, child, grandchild, secret, incognito, stranger };
}
const everyTab = () => e.api.tabs.query({ includePrivate: true });
const urls = async () => (await everyTab()).map((t) => t.url);

describe('lineage', () => {
  it('follows openers, never through private or incognito tabs', async () => {
    const f = family();
    const found = descendantsOf(await everyTab(), f.root.id, (u) => u.includes('secret'));
    expect(found.map((t) => t.id)).toEqual([f.child.id, f.grandchild.id]);
  });

  it('stops at a private tab: what it opened is neither counted nor stashed', async () => {
    const f = family();
    const beyond = e.api.fake.addTab({
      url: 'https://beyond.example/',
      openerTabId: f.secret.id,
      active: false,
    });
    await value('commands.run', { id: 'stash-tree' });
    expect((await everyTab()).map((t) => t.id)).toContain(beyond.id);
  });

  it('search says which tab opened a result', async () => {
    family();
    const r = await value('palette.query', { input: 'c.example' });
    expect(r.results[0].tab.openedFrom).toBe('https://r.example/');
    expect(JSON.stringify(r.results)).not.toContain('secret.example');
  });

  it('stashes a tab with the tabs it opened, and no others', async () => {
    family();
    await value('commands.run', { id: 'stash-tree' });
    const left = await urls();
    expect(left).not.toContain('https://r.example/');
    expect(left).not.toContain('https://g.example/');
    for (const kept of ['secret', 'i.', 's.']) {
      expect(left.some((u) => u?.includes(kept))).toBe(true);
    }
  });

  it('groups a tab with its children, leaving shared, pinned and private ones', async () => {
    const f = family();
    const theirs = e.api.fake.addGroup(f.grandchild.id, { title: 'Theirs', shared: true });
    await value('commands.run', { id: 'group-tree' });
    const by = new Map((await everyTab()).map((t) => [t.id, t.groupId]));
    expect(by.get(f.root.id)).toBeGreaterThan(0);
    expect(by.get(f.child.id)).toBe(by.get(f.root.id));
    expect(by.get(f.grandchild.id)).toBe(theirs.id);
    for (const t of [f.secret, f.incognito, f.stranger]) expect(by.get(t.id)).toBe(-1);
  });
});

describe('group with opened tabs', () => {
  const order = async () => (await e.api.tabs.query({})).map((t) => [t.url, t.groupId]);
  const group = () => value('commands.run', { id: 'group-tree' });

  it('can be undone, back to the same order and no groups', async () => {
    family();
    const before = await order();
    const r = await group();
    expect(r.undo?.id).toBeDefined();
    expect(await order()).not.toEqual(before);
    await value('tabs.bulkUndo', { id: r.undo.id });
    expect(await order()).toEqual(before);
  });

  it('Undo leaves the tab in the group it was in already', async () => {
    const f = family();
    const mine = e.api.fake.addGroup(f.root.id, { title: 'Mine' });
    const r = await group();
    await value('tabs.bulkUndo', { id: r.undo.id });
    const by = new Map((await e.api.tabs.query({})).map((t) => [t.id, t.groupId]));
    expect(by.get(f.root.id)).toBe(mine.id);
    expect(by.get(f.child.id)).toBe(-1);
  });

  it('does nothing from a tab in a shared group', async () => {
    const f = family();
    const theirs = e.api.fake.addGroup(f.root.id, { title: 'Theirs', shared: true });
    expect((await group()).summary).toBe('This tab cannot be grouped.');
    const by = new Map((await e.api.tabs.query({})).map((t) => [t.id, t.groupId]));
    expect(by.get(f.root.id)).toBe(theirs.id);
    expect(by.get(f.child.id)).toBe(-1);
  });
});

describe('other devices', () => {
  beforeEach(() => {
    e.api.fake.setDevices([
      {
        deviceName: 'Phone',
        tabs: [
          { sessionId: '1', url: 'https://news.example/', title: 'News', lastModified: 2 },
          { sessionId: '2', url: 'https://secret.example/', title: 'News 2', lastModified: 3 },
          { sessionId: '3', url: 'chrome://settings/', title: 'News 3', lastModified: 1 },
        ],
      },
    ]);
  });

  it('lists nothing without the permission, and offers to turn it on', async () => {
    expect((await commands('news')).length).toBe(0);
    expect((await commands('phone')).map((c) => c.id)).toEqual(['other-devices']);
  });

  it('lists only openable public pages, opens one, and copes with revocation', async () => {
    e.api.fake.setPermission('sessions', true);
    expect((await commands('news')).map((c) => c.id)).toEqual(['open-device:1']);
    expect(await commands('')).not.toContainEqual(expect.objectContaining({ title: 'News' }));
    expect((await value('commands.run', { id: 'open-device:2' })).summary).toMatch(/no longer/);
    await value('commands.run', { id: 'open-device:1' });
    expect(
      (await e.api.tabs.query({})).some(
        (t) => t.pendingUrl === 'https://news.example/' || t.url === 'https://news.example/'
      )
    ).toBe(true);
    e.api.fake.setPermission('sessions', false);
    expect(await listDeviceTabs(e.api, () => false)).toEqual([]);
  });
});

describe('a site that turns private', () => {
  const HIDDEN = 'https://hidden.example/';
  const offer = (url: string) => ({ tabId: 1, url, title: 'T', workspace: 'W', tags: ['x'] });

  async function turnPrivate() {
    await sites.create({ pattern: 'hidden.example', private: true });
    await purgePrivateState({ api: e.api, sites, mru: e.mru, db: e.db, locks: e.locks });
  }

  it('loses its learned rules', async () => {
    await recordCorrection(e.db, { kind: 'tag', url: HIDDEN, value: 'x' }, 1);
    await recordCorrection(e.db, { kind: 'tag', url: 'https://open.example/', value: 'x' }, 1);
    await turnPrivate();
    expect((await e.db.learned.toArray()).map((r) => r.host)).toEqual(['open.example']);
  });

  it('loses its merge Undo history', async () => {
    const page = { key: HIDDEN, url: HIDDEN, title: '', tagIds: [], createdAt: 1, updatedAt: 1 };
    await e.db.meta.put({
      key: MERGE_UNDO_KEY,
      value: [{ id: 'u', keeperBefore: { ...page, retrievals: 0 }, losers: [] }],
    });
    await turnPrivate();
    expect(await readMergeUndos(e.db)).toEqual([]);
  });

  it('loses its waiting tag offers', async () => {
    await writeTagOffers(e.api, [offer(HIDDEN), offer('https://open.example/')]);
    await turnPrivate();
    expect((await readTagOffers(e.api)).map((o) => o.url)).toEqual(['https://open.example/']);
  });

  it('is not learned from in the tag editor', async () => {
    const args = { url: 'https://secret.example/a', removed: 'x' };
    expect(await value('learned.tagCorrection', args)).toEqual({ done: false });
    expect(await e.db.learned.count()).toBe(0);
  });
});

it('stash with opened tabs leaves a child in a shared group open', async () => {
  const f = family();
  e.api.fake.addGroup(f.child.id, { title: 'Theirs', shared: true });
  await value('commands.run', { id: 'stash-tree' });
  expect(await urls()).toContain('https://c.example/');
});

describe('who may ask', () => {
  it('archive health and rule editing are full-tab only', async () => {
    for (const [op, args] of [
      ['health.checkLinks', { offset: 0 }],
      ['health.merge', { keys: ['a', 'b'] }],
      ['learned.delete', { id: 'x' }],
    ] as const) {
      expect((await call(op, args)).ok).toBe(false);
      expect((await call(op, args, fullTab)).ok).toBe(true);
    }
  });

  it('Cancel stops a link check that has just been asked for', async () => {
    e.api.fake.setPermission('<all_urls>', true);
    await tagPage(e.db, { url: 'https://a.example/' }, ['x'], { now: e.deps.now });
    const check = call('health.checkLinks', { offset: 0 }, fullTab);
    await call('health.cancelLinks', {}, fullTab);
    expect(await check).toMatchObject({ ok: true, value: { status: 'cancelled', checked: 0 } });
  });

  it('a tag offer adds only what it offered, and nothing on "Not now"', async () => {
    const offer = { tabId: 1, url: 'https://a.example/', title: 'A', workspace: 'W', tags: ['x'] };
    await e.api.storage.session.set({ 'tagged.tagOffers': [offer] });
    expect((await call('offers.tag', { tabId: 1, tag: 'y' })).ok).toBe(false);
    await value('offers.tag', { tabId: 1 });
    expect(await e.db.pages.count()).toBe(0);
    await e.api.storage.session.set({ 'tagged.tagOffers': [offer] });
    await value('offers.tag', { tabId: 1, tag: 'x' });
    expect((await e.db.pages.get(normalisedKey(offer.url)))?.tagIds).toHaveLength(1);
  });
});

describe('tag suggestions for a page', () => {
  it('leave out what an accepted rule says to drop', async () => {
    await tagPage(e.db, { url: 'https://docs.example/a' }, ['keep', 'Noise'], { now: e.deps.now });
    const ask = async () =>
      (
        (await value('tags.suggestForPage', {
          url: 'https://docs.example/b',
        })) as unknown as Array<{
          name: string;
        }>
      )
        .map((t) => t.name)
        .sort();
    expect(await ask()).toEqual(['Noise', 'keep'].sort());
    await e.db.learned.put({
      id: 'r',
      kind: 'tag',
      host: 'docs.example',
      value: 'noise',
      status: 'accepted',
      count: 2,
      pages: [],
      updatedAt: 1,
    } as never);
    expect(await ask()).toEqual(['keep']);
  });

  it('drop exactly that tag, and still offer what is under it', async () => {
    await tagPage(e.db, { url: 'https://docs.example/a' }, ['noise', 'noise/x'], {
      now: e.deps.now,
    });
    await e.db.learned.put({
      id: 'r',
      kind: 'tag',
      host: 'docs.example',
      value: 'noise',
      status: 'accepted',
      count: 2,
      updatedAt: 1,
    });
    const found = (await value('tags.suggestForPage', {
      url: 'https://docs.example/b',
    })) as unknown as Array<{ name: string }>;
    expect(found.map((t) => t.name)).toEqual(['noise/x']);
  });
});

describe('crash banner restore', () => {
  it('opens only what is not open, and only the first time', async () => {
    await e.api.storage.local.set({
      'tagged.crash': { session: 's', count: 2, at: 1, offer: { snapshotId: 'snap' } },
    });
    const tab = (url: string, index: number) => ({
      url,
      title: url,
      index,
      pinned: false,
      active: index === 0,
    });
    await e.db.snapshots.add({
      id: 'snap',
      takenAt: 1,
      reason: 'manual',
      windows: [
        {
          windowId: 1,
          focused: true,
          state: 'normal',
          groups: [],
          tabs: [tab('https://back.example/', 0), tab('https://lost.example/', 1)],
        },
      ],
      tabCount: 2,
      hash: 'h',
      bytes: 1,
      seq: 1,
      restorable: 2,
    });
    e.api.fake.addTab({ url: 'https://back.example/' });
    await value('crash.answer', { restore: true });
    await value('crash.answer', { restore: true });
    const open = (await e.api.tabs.query({})).map((t) => t.url || t.pendingUrl);
    for (const url of ['https://back.example/', 'https://lost.example/']) {
      expect(open.filter((u) => u === url)).toHaveLength(1);
    }
    expect((await value('offers.get', {})).crash).toBeNull();
  });
});

describe('crash restore relinks groups', () => {
  /** A crash: two linked groups are gone, and only the snapshot and the records are left. */
  async function crashed(titles: string[]) {
    await e.api.storage.local.set({
      'tagged.crash': { session: 's', count: 4, at: 1, offer: { snapshotId: 'snap' } },
      taggedWorkspaceLinkRecords: {
        w1: { title: 'Work', color: 'blue' },
        'thread:a/b#1': { title: 'b#1', color: 'red' },
      },
    });
    // This session has had its first sync already.
    await e.api.storage.session.set({ taggedWorkspaceRelinked: true });
    await e.db.workspaces.put({
      id: 'w1',
      name: 'Work',
      key: 'work',
      color: 'blue',
      include: ['x'],
      exclude: [],
      createdAt: 1,
      updatedAt: 1,
    });
    const groups = titles.map((title, i) => ({
      id: i + 1,
      title,
      color: (title === 'b#1' ? 'red' : 'blue') as 'red' | 'blue',
      collapsed: false,
    }));
    await e.db.snapshots.add({
      id: 'snap',
      takenAt: 1,
      reason: 'manual',
      windows: [
        {
          windowId: 1,
          focused: true,
          state: 'normal',
          groups,
          tabs: groups.map((g, index) => ({
            url: `https://lost${index}.example/`,
            title: 'lost',
            index,
            pinned: false,
            active: index === 0,
            groupId: g.id,
          })),
        },
      ],
      tabCount: groups.length,
      hash: 'h',
      bytes: 1,
      seq: 1,
      restorable: groups.length,
    });
    await value('crash.answer', { restore: true });
  }
  const linked = async () => {
    const links = ((await e.api.storage.session.get('taggedWorkspaceLinks')).taggedWorkspaceLinks ??
      {}) as Record<string, string>;
    const groups = await e.api.tabGroups.query({});
    return Object.entries(links)
      .map(([id, to]) => [groups.find((g) => g.id === Number(id))?.title, to])
      .sort();
  };

  it('links the workspace group and the thread group it brought back', async () => {
    await crashed(['Work', 'b#1']);
    expect(await linked()).toEqual([
      ['Work', 'w1'],
      ['b#1', 'thread:a/b#1'],
    ]);
  });

  it('keeps the restart rules: two groups that match are left unlinked', async () => {
    await crashed(['Work', 'Work']);
    expect(await linked()).toEqual([]);
  });
});

describe('competitor complaints', () => {
  it('reopening a stashed group does not make a second one', async () => {
    const window = e.api.fake.addTab({ url: 'https://keep.example/' }).windowId;
    const a = e.api.fake.addTab({ url: 'https://a.example/' });
    const b = e.api.fake.addTab({ url: 'https://b.example/' });
    const g = e.api.fake.addGroup([a.id, b.id], { title: 'Trip', color: 'blue' });
    const stashed = await stashGroup(e.api, e.db, g.id, {
      locks: e.locks,
      now: e.deps.now,
      isPrivate: () => false,
    } as never);
    if (stashed.status !== 'stashed') throw new Error(stashed.status);
    const options = { windowId: window, isPrivate: () => false };
    const first = await restoreStashedGroup(e.api, e.db, stashed.group.id, options);
    const second = await restoreStashedGroup(e.api, e.db, stashed.group.id, options);
    expect(second).toMatchObject({ groupId: (first as { groupId: number }).groupId, tabIds: [] });
    // Both opens count, and the second says why nothing was opened.
    expect((await e.db.pages.get(normalisedKey('https://a.example/')))?.retrievals).toBe(2);
    const said = await value('commands.run', { id: `restore-group:${stashed.group.id}` });
    expect(said.summary).toBe('Group "Trip" is already open');
    expect(await e.api.tabGroups.query({ title: 'Trip' })).toHaveLength(1);
    expect((await e.api.tabGroups.query({ title: 'Trip' }))[0]?.windowId).toBe(window);
  });

  it('sorts names as a person reads them', async () => {
    await tagPage(e.db, { url: 'https://a.example/' }, ['Tab 10', 'Tab 2'], { now: e.deps.now });
    expect((await listTags(e.db)).map((t) => t.name)).toEqual(['Tab-2', 'Tab-10']);
  });
});
