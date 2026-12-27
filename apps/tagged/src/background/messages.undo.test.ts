/** Undo gives back what its own step changed: no less, and nothing changed since. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeDuplicates } from '../domain/context/duplicates';
import { DATA_LOCK } from '../domain/data/import';
import { saveEnvironment, saveProfile } from '../domain/dev/store';
import { splitIdOf } from '../domain/layouts/panes';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { purgePrivateState } from '../domain/sites/purge';
import { tagPage } from '../domain/tags';
import { getOrCreateSessionId } from '../platform/session';
import { type Env, makeEnv } from '../test-support/env';
import { fakePages } from '../test-support/pages';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';
import { mintPopoverUrl } from './popover';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 5, url: `${ORIGIN}/tagged.html` },
};
const A = 'https://a.example/page';
const B = 'https://b.example/page';
let e: Env;
let router: ReturnType<typeof createMessageRouter>;
/** A new worker over the same data, as after Chrome let the old one sleep. */
const wake = () =>
  createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.now },
    { extensionId: ID, origin: ORIGIN }
  );
beforeEach(() => {
  e = makeEnv();
  router = wake();
});
afterEach(() => e.close());

const call = (op: string, args: unknown, sender: unknown = fullTab) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
// biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
const value = async (op: string, args: unknown, sender: unknown = fullTab): Promise<any> => {
  const r = await call(op, args, sender);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value;
};
const steps = async (sender: unknown = fullTab) =>
  (await value('history.list', {}, sender)).entries as Array<{
    id: string;
    kind: string;
    status: string;
    label: string;
  }>;
const latest = async (kind: string) => {
  const step = (await steps()).find((s) => s.kind === kind);
  if (!step) throw new Error(`no ${kind} step`);
  return step;
};
const undo = async (kind: string) => value('history.undo', { id: (await latest(kind)).id });
const tag = (url: string, names: string[]) => tagPage(e.db, { url, title: url }, names, e);
const names = async (url: string) => {
  const page = (await e.db.pages.toArray()).find((p) => p.url === url);
  return (await e.db.tags.bulkGet(page?.tagIds ?? [])).map((t) => t?.name).sort();
};
const openUrls = async () =>
  (await e.api.tabs.query({}))
    .map((t) => t.url || t.pendingUrl)
    .filter((u) => u?.startsWith('http'));
async function dialog(url = 'https://host.example/') {
  await e.api.storage.local.set({ [UI_NEXT_KEY]: true });
  const tab = await e.api.tabs.create({ url, active: true });
  e.api.fake.completeLoad(tab.id);
  const src = await mintPopoverUrl(e.api, tab.id, 'palette', (p) => `${ORIGIN}${p}`);
  return { id: ID, url: src, frameId: 2, tab: { ...tab, url } };
}

describe('after the worker slept', () => {
  it('the old Undo of a deleted tag still puts it back on its pages', async () => {
    await tag(A, ['work']);
    await value('tags.apply', { op: 'delete', name: 'work', scope: 'only' });
    expect(await names(A)).toEqual([]);
    router = wake();
    await router.warm();
    expect((await value('tags.undo', {})).summary).toMatch(/^Undone/);
    expect(await names(A)).toEqual(['work']);
  });

  it('a Tidy step keeps the tabs it can reopen', async () => {
    const sessionId = await getOrCreateSessionId(e.api);
    const made = { id: 't', sessionId, at: e.now(), pages: [], tags: [], groups: [] };
    await e.db.meta.put({ key: 'tagged.tidy.undo', value: made });
    await e.db.history.put({
      id: 't',
      at: e.now(),
      expiresAt: e.now() + 1e9,
      kind: 'tidy.apply',
      label: 'Tidied tabs',
      place: 'popup',
      status: 'done',
      parts: [
        {
          id: 'td-0',
          done: true,
          undone: false,
          payload: {
            mode: 'stash',
            sessionId,
            closedTabs: [{ url: A, title: 'A', windowId: 1, index: 0 }],
            tidyMade: made,
          },
        },
      ],
    });
    await wake().warm();
    expect(await undo('tidy.apply')).toMatchObject({ ok: true });
    expect(await openUrls()).toContain(A);
  });
});

describe('a private site’s rule', () => {
  const PRIVATE = 'https://bank.example/x';
  const rule = async (id: string) =>
    (await value('sites.list', {})).rules.find((r: { id: string }) => r.id === id);

  it('stays private when a change to it is undone, and gets its old settings back', async () => {
    const made = await value('sites.save', { rule: { pattern: 'bank.example', private: true } });
    const { id } = made.rule;
    await e.db.history.clear();
    await value('sites.save', { id, rule: { pattern: 'bank.example', private: true, name: 'B' } });
    expect(await undo('sites.private')).toMatchObject({ ok: true });
    expect(e.sites.isPrivateUrl(PRIVATE)).toBe(true);
    expect((await rule(id)).name).toBeUndefined();
  });

  it('keeps the rule that was there when “Mark private” is undone', async () => {
    const made = await value('sites.save', { rule: { pattern: 'bank.example', shelf: 'never' } });
    await value('sites.markPrivate', { url: PRIVATE });
    expect(await undo('sites.private')).toMatchObject({ ok: true });
    expect(e.sites.isPrivateUrl(PRIVATE)).toBe(false);
    expect(await rule(made.rule.id)).toMatchObject({ shelf: 'never' });
  });

  it('goes only when the step made it and nothing was added since', async () => {
    const { rule: made } = await value('sites.markPrivate', { url: PRIVATE });
    await e.sites.update(made.id, { ...made, shelf: 'never' });
    expect((await undo('sites.private')).notes).toEqual([
      'Left alone: the rule was changed since.',
    ]);
    expect(e.sites.isPrivateUrl(PRIVATE)).toBe(true);
  });

  it('is private again when making it public is undone', async () => {
    const { rule: made } = await value('sites.markPrivate', { url: PRIVATE });
    await e.db.history.clear();
    await value('sites.save', { id: made.id, rule: { pattern: 'bank.example', shelf: 'slow' } });
    expect(e.sites.isPrivateUrl(PRIVATE)).toBe(false);
    expect(await undo('sites.private')).toMatchObject({ ok: true });
    expect(e.sites.isPrivateUrl(PRIVATE)).toBe(true);
  });

  it('a step that did not keep the old rule says so and changes nothing', async () => {
    const { rule: made } = await value('sites.markPrivate', { url: PRIVATE });
    const step = await latest('sites.private');
    const payload = { ruleId: made.id, afterRule: made };
    await e.db.history.update(step.id, {
      parts: [{ id: 'sp-0', done: true, undone: false, payload }],
    });
    expect(await undo('sites.private')).toMatchObject({ ok: false });
    expect(e.sites.isPrivateUrl(PRIVATE)).toBe(true);
  });
});

describe('tabs', () => {
  it('Undo of “Open beside” never closes the tab that was open already', async () => {
    fakePages(e);
    e.api.fake.setCreateSplit('ok');
    e.api.fake.enableSplitView(true);
    const other = e.api.fake.addTab({ url: B, active: false });
    e.api.fake.addTab({ url: 'https://between.example/', active: false });
    e.api.fake.addTab({ url: A, active: true });
    const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
    expect(await value('layouts.openBeside', { tabId: other.id }, popup)).toMatchObject({
      done: true,
    });
    expect(await undo('layouts.change')).toMatchObject({ ok: true });
    const now = await e.api.tabs.get(other.id);
    expect(splitIdOf(now)).toBeUndefined();
    expect(now.index).toBe(other.index);
  });

  it('“exact” leaves the other pane of a split open; otherwise Undo knows about it', async () => {
    e.api.fake.enableSplitView(true);
    const left = e.api.fake.addTab({ url: A, active: false });
    const right = e.api.fake.addTab({ url: B, active: false });
    e.api.fake.addTab({ url: 'https://stay.example/', active: true });
    e.api.fake.setCreateSplit('ok');
    await e.api.tabs.createSplit?.([left.id, right.id]);
    await value('stash.tabs', { tabIds: [left.id] });
    expect(await openUrls()).toEqual(['https://stay.example/']);
    expect(await undo('stash.save')).toMatchObject({ ok: true });
    expect((await openUrls()).sort()).toEqual([A, B, 'https://stay.example/'].sort());

    const [a, b] = await Promise.all(
      [A, B].map(async (url) =>
        (await e.api.tabs.query({})).find((t) => (t.url || t.pendingUrl) === url)
      )
    );
    for (const t of [a, b]) e.api.fake.completeLoad(t?.id as number);
    await e.api.tabs.move(b?.id as number, { index: (a?.index as number) + 1 });
    const pair = await Promise.all([a, b].map((t) => e.api.tabs.get(t?.id as number)));
    const [x, y] = pair.sort((p, q) => p.index - q.index);
    await e.api.tabs.createSplit?.([x?.id as number, y?.id as number]);
    await value('stash.tabs', { tabIds: [a?.id], exact: true });
    expect(await openUrls()).toContain(B);
    expect(await openUrls()).not.toContain(A);
  });
});

describe('closed tabs come back as they were', () => {
  const urls = async (windowId = 1) =>
    (await e.api.tabs.query({ windowId }))
      .sort((a, b) => a.index - b.index)
      .map((t) => t.url || (t.pendingUrl as string))
      .filter((url) => url.startsWith('https:'))
      .map((url) => new URL(url).host[0]);
  const four = () =>
    ['a', 'b', 'c', 'd'].map(
      (n) => e.api.fake.addTab({ url: `https://${n}.example/`, active: n === 'd' }).id
    );

  it.each([
    'stash.save',
    'bulk.close',
    'snooze.create',
  ] as const)('%s: in order, in one group, in their own window', async (kind) => {
    await e.api.windows.create({ url: 'https://z.example/', focused: false });
    const [a, b, c] = four() as [number, number, number];
    const groupId = await e.api.tabs.group({ tabIds: [a, b, c] });
    await e.api.tabGroups.update(groupId, { title: 'Trip', color: 'red' });
    for (const id of [a, b, c]) e.api.fake.completeLoad(id);
    if (kind === 'stash.save') await value('stash.tabs', { tabIds: [a, b, c] });
    else if (kind === 'snooze.create') {
      const wakeAt = e.now() + 86_400_000;
      const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
      await e.api.tabs.update(a, { active: true });
      expect(await value('snooze.create', { scope: 'group', wakeAt }, popup)).toBeTruthy();
    } else {
      const sessionId = await getOrCreateSessionId(e.api);
      await e.db.history.put({
        id: 'old',
        at: e.now(),
        expiresAt: e.now() + 1e9,
        kind,
        label: 'Closed 3 tabs',
        place: 'dialog',
        status: 'done',
        parts: await Promise.all(
          [a, b, c].map(async (id, i) => {
            const t = await e.api.tabs.get(id);
            const group = { title: 'Trip', color: 'red', collapsed: false };
            const { url, title, windowId, index } = t;
            const payload = { url, title, windowId, index, groupId, group, sessionId };
            return { id: `t-${i}`, done: true, undone: false, payload };
          })
        ),
      });
      for (const id of [a, b, c]) await e.api.tabs.remove(id);
    }
    expect(await urls()).toEqual(['d']);
    expect(await undo(kind)).toMatchObject({ ok: true });
    expect(await urls()).toEqual(['a', 'b', 'c', 'd']);
    const groups = await e.api.tabGroups.query({});
    expect(groups.map((g) => [g.title, g.color])).toEqual([['Trip', 'red']]);
    expect((await e.api.tabs.query({ groupId: groups[0]?.id })).length).toBe(3);
  });

  it('after a restart they come back too, in a group of their own', async () => {
    const [a, b] = four() as [number, number];
    const groupId = await e.api.tabs.group({ tabIds: [a, b] });
    await value('stash.tabs', { tabIds: [a, b] });
    const { id } = await latest('stash.save');
    const row = await e.db.history.get(id);
    await e.db.history.update(id, {
      parts: row?.parts.map((p) => ({
        ...p,
        payload: { ...(p.payload as object), sessionId: 'before', windowId: 99 },
      })),
    });
    // The old id now names somebody else's group.
    const [c] = (await e.api.tabs.query({})).filter((t) => t.url === 'https://c.example/');
    const other = await e.api.tabs.group({ tabIds: [c?.id as number] });
    expect(other).not.toBe(groupId);
    expect(await undo('stash.save')).toMatchObject({ ok: true });
    expect((await urls()).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(await e.api.tabs.query({ groupId: other })).toHaveLength(1);
  });

  it('a private page left open beside a saved one does not stop Undo', async () => {
    await e.sites.create({ pattern: 'b.example', private: true });
    e.api.fake.enableSplitView(true);
    e.api.fake.setCreateSplit('ok');
    const [a, b] = four() as [number, number];
    await e.api.tabs.createSplit?.([a, b]);
    await value('stash.tabs', { tabIds: [a] });
    expect((await urls()).sort()).toEqual(['b', 'c', 'd']);
    expect(await undo('stash.save')).toMatchObject({ ok: true });
    expect((await urls()).sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('when Chrome refuses one, the old Undo leaves the step to be tried again', async () => {
    four();
    const run = async (args: object) => value('commands.run', args);
    await run({ id: 'close-others' });
    const { id } = await latest('bulk.close');
    const create = e.api.tabs.create;
    e.api.tabs.create = async (o) => {
      if (o.url === 'https://b.example/') throw new Error('no');
      return create(o);
    };
    await value('tabs.bulkUndo', { id });
    e.api.tabs.create = create;
    expect((await latest('bulk.close')).status).not.toBe('undone');
    await value('history.undo', { id });
    expect((await urls()).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect((await latest('bulk.close')).status).toBe('undone');
  });

  it('a snooze done again after it woke still wakes, and its alarm is set', async () => {
    const [a] = four() as [number];
    e.api.fake.completeLoad(a);
    const wakeAt = e.now() + 86_400_000;
    await value('snooze.create', { tabIds: [a], wakeAt });
    const [row] = await e.db.snoozes.toArray();
    const id = row?.id as string;
    await value('snooze.wakeNow', { id });
    await undo('snooze.create');
    await e.api.alarms.clear('snooze');
    for (const t of await e.api.tabs.query({})) e.api.fake.completeLoad(t.id);
    await value('history.redo', { id: (await latest('snooze.create')).id });
    expect(await urls()).not.toContain('a');
    expect(await e.api.alarms.get('snooze')).toBeDefined();
    await value('snooze.wakeNow', { id });
    expect(await urls()).toContain('a');
  });
});

it('replacing a split pane never puts a private title in History', async () => {
  e.api.fake.enableSplitView(true);
  e.api.fake.setCreateSplit('ok');
  await e.sites.create({ pattern: 'bank.example', private: true });
  const secret = e.api.fake.addTab({
    url: 'https://bank.example/',
    title: 'My balance',
    active: false,
  });
  const here = e.api.fake.addTab({ url: A, active: true });
  const other = e.api.fake.addTab({ url: B, active: false });
  await e.api.tabs.createSplit?.([secret.id, here.id]);
  const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
  const r = await value('layouts.openBeside', { tabId: other.id, replace: true }, popup);
  expect(r).toMatchObject({ done: true });
  expect((await latest('layouts.change')).label).toBe('Replaced the other pane');
  expect(JSON.stringify(await e.db.history.toArray())).not.toMatch(/balance|bank/);
});

describe('a deleted rule', () => {
  const save = async (rule: object) => (await value('sites.save', { rule })).rule;

  it('that the screen brought back already is not made twice', async () => {
    const rule = await save({ pattern: 'a.example', shelf: 'never' });
    await value('sites.delete', { id: rule.id });
    await save({ pattern: 'a.example', shelf: 'never' });
    expect(await undo('sites.delete')).toMatchObject({ ok: true });
    expect(e.sites.rules().filter((r) => r.pattern === 'a.example')).toHaveLength(1);
  });

  describe('with another rule for the same address there already', () => {
    const twins = async (gone: object, stays: object) => {
      const kept = await save({ pattern: 'a.example', ...stays });
      const rule = await save({ pattern: 'a.example', ...gone });
      await value('sites.delete', { id: rule.id });
      return kept.id as string;
    };
    const rules = () => e.sites.rules().filter((r) => r.pattern === 'a.example');
    const redo = async (kind: string) => value('history.redo', { id: (await latest(kind)).id });

    it.each([
      ['sites.delete', { shelf: 'slow' }],
      ['sites.delete', { shelf: 'never' }],
      ['sites.private', { private: true }],
    ])('%s of %o: Undo makes it again, and doing it again takes only that one', async (kind, gone) => {
      const kept = await twins(gone, { shelf: 'never' });
      expect(await undo(kind)).toMatchObject({ ok: true, notes: [] });
      expect(rules()).toHaveLength(2);
      expect(rules().find((r) => r.id !== kept)).toMatchObject(gone);
      expect(e.sites.isPrivateUrl(A)).toBe(kind === 'sites.private');
      await redo(kind);
      expect(rules()).toMatchObject([{ id: kept, shelf: 'never' }]);
    });

    it('Undo of making one never deletes the other', async () => {
      await save({ pattern: 'a.example', private: true });
      const made = await save({ pattern: 'a.example', private: true });
      const step = (await steps())[0];
      await e.sites.remove(made.id);
      await value('history.undo', { id: step?.id });
      expect(rules()).toHaveLength(1);
      expect(e.sites.isPrivateUrl(A)).toBe(true);
    });
  });

  it('deleted again never takes a newer rule for that site', async () => {
    const rule = await save({ pattern: 'a.example', shelf: 'never' });
    await value('sites.delete', { id: rule.id });
    await save({ pattern: 'a.example', shelf: 'slow' });
    const step = await latest('sites.delete');
    expect((await value('history.undo', { id: step.id })).notes).toHaveLength(1);
    await value('history.redo', { id: step.id });
    expect(e.sites.rules().find((r) => r.pattern === 'a.example')?.shelf).toBe('slow');
  });
});

it('Undo of an older change to a test user keeps the newer one', async () => {
  const user = { name: 'Admin', pattern: 'http://localhost/*' };
  const { profile } = await value('dev.profiles.save', { ...user, localStorage: { t: '1' } });
  const first = await latest('dev.profile');
  await value('dev.profiles.save', { id: profile.id, ...user, localStorage: { t: '2' } });
  expect((await value('history.undo', { id: first.id })).notes).toEqual([
    'Left alone: changed since.',
  ]);
  expect((await e.db.authProfiles.get(profile.id))?.localStorage).toEqual({ t: '2' });
  const change = (await steps()).find((s) => s.id !== first.id);
  await value('history.undo', { id: change?.id });
  expect((await e.db.authProfiles.get(profile.id))?.localStorage).toEqual({ t: '1' });
});

it('deleting the saved text takes it out of every Undo', async () => {
  const HTTP = 'http://dup.example/a';
  const HTTPS = 'https://dup.example/a';
  for (const url of [HTTP, HTTPS, A]) await tag(url, ['x']);
  for (const p of await e.db.pages.toArray()) {
    await e.db.excerpts.put({ key: p.key, text: 'secret words', capturedAt: 1 });
  }
  await value('health.merge', { keys: [HTTP, HTTPS] });
  await value('reading.add', { keys: [A] });
  await value('reading.remove', { keys: [A], deletePages: true });
  const all = async () =>
    JSON.stringify([
      await e.db.meta.toArray(),
      await e.db.history.toArray(),
      await e.db.excerpts.toArray(),
    ]);
  expect(await all()).toContain('secret words');
  const { deleteAllText } = await import('../domain/search/store');
  await deleteAllText(e.db, e.locks);
  expect(await all()).not.toContain('secret words');
  expect(await undo('reading.change')).toMatchObject({ ok: true });
  expect(await undo('archive.merge')).toMatchObject({ ok: true });
  expect(await e.db.pages.count()).toBe(3);
  expect(await e.db.excerpts.count()).toBe(0);
});

describe('tags', () => {
  it('Undo of an added tag leaves the page’s other tags', async () => {
    await tag(A, ['old']);
    await value('tags.tagPage', { url: A, tags: ['old', 'new'] });
    expect((await latest('tags.change')).label).toBe('Tagged with #new');
    await undo('tags.change');
    expect(await names(A)).toEqual(['old']);
  });

  it('Undo of an added tag takes it out of the bookmark’s title too', async () => {
    await e.api.storage.sync.set({ 'tagged.settings': { tags: { titleTags: true } } });
    const t = e.api.fake.addTab({ url: A, title: 'Page', active: false });
    e.api.fake.addTab({ url: B, active: true });
    await value('stash.tabs', { tabIds: [t.id] });
    await value('tags.tagPage', { url: A, tags: ['new'] });
    const title = async () => (await e.api.bookmarks.search({ url: A }))[0]?.title;
    expect(await title()).toContain('#new');
    await undo('tags.change');
    expect(await title()).not.toContain('#new');
    await value('history.redo', { id: (await latest('tags.change')).id });
    expect(await title()).toContain('#new');
  });

  it('adding only tags it has makes no step', async () => {
    await tag(A, ['old']);
    await value('tags.tagPage', { url: A, tags: ['old'] });
    expect(await steps()).toEqual([]);
  });

  it('Undo of a color keeps a rename, and a newer color', async () => {
    await tag(A, ['work']);
    await value('tags.setColor', { name: 'work', color: 'red' });
    const id = (await e.db.tags.toArray())[0]?.id as string;
    await e.db.tags.update(id, { name: 'job', key: 'job' });
    expect(await undo('tags.subtree')).toMatchObject({ ok: true });
    expect(await e.db.tags.get(id)).toMatchObject({ name: 'job' });
    expect((await e.db.tags.get(id))?.colorSet).toBeUndefined();

    await value('tags.setColor', { name: 'job', color: 'red' });
    const step = await latest('tags.subtree');
    await value('tags.setColor', { name: 'job', color: 'blue' });
    await value('history.undo', { id: step.id });
    expect((await e.db.tags.get(id))?.color).toBe('blue');
  });
});

describe('merged pages', () => {
  const HTTP = 'http://dup.example/a';
  const HTTPS = 'https://dup.example/a';
  const merged = async () => {
    await tag(HTTP, ['one']);
    await tag(HTTPS, ['two']);
    await value('health.merge', { keys: [HTTP, HTTPS] });
  };

  it('are recorded, and Undo keeps a note written since', async () => {
    await merged();
    expect(await e.db.pages.count()).toBe(1);
    const kept = (await e.db.pages.toArray())[0]?.key as string;
    await e.db.pages.update(kept, { note: 'written since' });
    expect(await undo('archive.merge')).toMatchObject({ ok: true });
    expect(await names(HTTP)).toEqual(['one']);
    expect(await names(HTTPS)).toEqual(['two']);
    expect((await e.db.pages.get(kept))?.note).toBe('written since');
  });

  it('come back from History after 20 newer merges pushed it off the list', async () => {
    await merged();
    await e.db.meta.delete('archive.mergeUndo');
    expect(await undo('archive.merge')).toMatchObject({ ok: true });
    expect(await e.db.pages.count()).toBe(2);
    expect(await e.db.meta.get('archive.mergeUndo')).toBeUndefined();
  });

  it('a failed old Undo does not mark the step as undone', async () => {
    await merged();
    const { id } = await latest('archive.merge');
    await e.db.meta.delete('archive.mergeUndo');
    expect((await value('health.mergeUndo', { id })).summary).toMatch(/nothing to undo/);
    expect((await latest('archive.merge')).status).toBe('done');
  });

  it('two merges waiting on the locks do not stop each other', async () => {
    await merged();
    const { id } = await latest('archive.merge');
    const deps = { api: e.api, db: e.db, locks: e.locks, now: e.now, isPrivate: () => false };
    await Promise.all([value('history.undo', { id }), mergeDuplicates(deps, [A, B])]);
    expect(await e.db.pages.count()).toBe(2);
  });
});

it('a failed old Undo of Tidy does not mark the step as undone', async () => {
  await e.db.history.put({
    id: 'gone',
    at: e.now(),
    expiresAt: e.now() + 1e9,
    kind: 'tidy.apply',
    label: 'Tidied tabs',
    place: 'popup',
    status: 'done',
    parts: [{ id: 'td-0', done: true, undone: false, payload: { mode: 'group' } }],
  });
  await value('tidy.undo', { id: 'gone' });
  expect((await latest('tidy.apply')).status).toBe('done');
});

describe('Reading', () => {
  const queued = async () => {
    await tag(A, ['read']);
    await value('reading.add', { keys: [A] });
  };

  it('Undo of a status keeps what was read since', async () => {
    await queued();
    await value('reading.status', { keys: [A], status: 'finished' });
    await e.db.reading.update(A, { progress: 0.5 });
    expect(await undo('reading.change')).toMatchObject({ ok: true });
    expect(await e.db.reading.get(A)).toMatchObject({ status: 'unread', progress: 0.5 });
    expect((await e.db.reading.get(A))?.finishedAt).toBeUndefined();
  });

  it('Undo leaves a status that was changed again', async () => {
    await queued();
    await value('reading.status', { keys: [A], status: 'finished' });
    const { id } = await latest('reading.change');
    await e.db.reading.update(A, { status: 'reading' });
    expect((await value('history.undo', { id })).notes).toEqual(['Left alone: changed since.']);
    expect((await e.db.reading.get(A))?.status).toBe('reading');
  });

  it('Undo of a deleted page brings its text back, and keeps a page saved again', async () => {
    await queued();
    await e.db.excerpts.put({ key: A, text: 'words', capturedAt: 1 });
    await value('reading.remove', { keys: [A], deletePages: true });
    expect(await e.db.excerpts.get(A)).toBeUndefined();
    await tag(A, ['again']);
    await e.db.pages.update(A, { note: 'new note' });
    expect(await undo('reading.change')).toMatchObject({ ok: true });
    expect(await names(A)).toEqual(['again', 'read']);
    expect((await e.db.pages.get(A))?.note).toBe('new note');
    expect((await e.db.excerpts.get(A))?.text).toBe('words');
    expect(await e.db.reading.get(A)).toBeDefined();
  });
});

describe('an import', () => {
  async function imported() {
    await tag(A, ['from-file']);
    await tag(B, ['from-file']);
    const { json } = await value('data.export', {});
    await Promise.all([e.db.pages.clear(), e.db.tags.clear()]);
    expect(await value('data.import', { json, includeSettings: false })).toMatchObject({
      ok: true,
    });
  }

  it('leaves a page saved while it ran, however long that took', async () => {
    await tag(A, ['from-file']);
    const { json } = await value('data.export', {});
    await Promise.all([e.db.pages.clear(), e.db.tags.clear()]);
    let free = () => undefined as void;
    const busy = e.locks.request(
      DATA_LOCK,
      () =>
        new Promise<void>((done) => {
          free = done;
        })
    );
    const running = value('data.import', { json, includeSettings: false });
    await new Promise((done) => setTimeout(done, 5));
    await tag(B, ['mine']);
    free();
    await busy;
    await running;
    await undo('import.run');
    expect((await e.db.pages.toArray()).map((p) => p.url)).toEqual([B]);
    expect(await names(B)).toEqual(['mine']);
  });

  it('with a page of a private site can still be undone, without naming it', async () => {
    await tag(A, ['from-file']);
    await tag('https://bank.example/x', ['from-file']);
    const { json } = await value('data.export', {});
    await Promise.all([e.db.pages.clear(), e.db.tags.clear()]);
    await e.sites.create({ pattern: 'bank.example', private: true });
    await value('data.import', { json, includeSettings: false });
    expect(JSON.stringify(await e.db.history.toArray())).not.toContain('bank.example');
    const { notes } = await undo('import.run');
    expect(notes[0]).toMatch(/private sites.* stays/);
    expect((await e.db.pages.toArray()).map((p) => p.url)).toEqual(['https://bank.example/x']);
  });

  it('is taken back whole when nothing changed', async () => {
    await imported();
    expect(await undo('import.run')).toMatchObject({ ok: true, notes: [] });
    expect([await e.db.pages.count(), await e.db.tags.count()]).toEqual([0, 0]);
  });

  it('keeps the pages used since, with their tags', async () => {
    await imported();
    await tag(A, ['mine']);
    const r = await undo('import.run');
    expect(r.notes).toEqual(['1 changed or used since, so kept.']);
    expect((await e.db.pages.toArray()).map((p) => p.url)).toEqual([A]);
    expect(await names(A)).toEqual(['from-file', 'mine']);
  });
});

describe('Clear History', () => {
  it('takes the last steps the old Undo buttons keep, but not those only another place may see', async () => {
    const slots = ['bulkUndo', 'groupUndo', 'reading.undo', 'tags.undo'];
    const wider = ['tagged.tidy.undo', 'archive.mergeUndo'];
    await e.db.meta.bulkPut(
      [...slots, ...wider].map((key) => ({ key, value: { id: key, at: A } }))
    );
    await value('history.clear', {}, await dialog());
    expect((await e.db.meta.bulkGet(slots)).every((r) => r === undefined)).toBe(true);
    expect((await e.db.meta.bulkGet(wider)).every((r) => r !== undefined)).toBe(true);
    await value('history.clear', {});
    expect((await e.db.meta.bulkGet(wider)).every((r) => r === undefined)).toBe(true);
  });
});

it.each([
  'later.example',
  '*.later.example',
  'later.example/docs/*',
])('the deleted rule %s is not named once its site is private', async (pattern) => {
  const { rule } = await value('sites.save', { rule: { pattern, shelf: 'never' } });
  const from = await dialog();
  await value('sites.delete', { id: rule.id }, from);
  expect(JSON.stringify(await steps(from))).toContain('later.example');
  await value('sites.save', { rule: { pattern: 'later.example', private: true } });
  expect(JSON.stringify(await steps(from))).not.toContain('later.example');
  await purgePrivateState({ api: e.api, sites: e.sites, mru: e.mru, db: e.db, locks: e.locks });
  expect((await steps()).map((s) => s.kind)).toEqual(['sites.private']);
});

describe('saved paths', () => {
  const save = async (more = {}) =>
    (
      await value('paths.save', {
        path: {
          site: 'shop.test',
          name: 'Orders',
          path: '/orders',
          params: {},
          tags: ['x'],
          ...more,
        },
      })
    ).path;

  it('on a private part or address are not shown in the dialog', async () => {
    await saveEnvironment(
      e.db,
      { label: 'Staging', origin: 'https://staging.test', site: 'shop.test' },
      e.now
    );
    await save();
    await save({ name: 'Secret', path: '/secret/a' });
    await save({ name: 'There', path: '/there', origin: 'https://staging.test' });
    await e.sites.create({ pattern: 'shop.test/secret', private: true });
    await e.sites.create({ pattern: 'staging.test/there', private: true });
    const shown = await value('paths.list', { host: 'shop.test' }, await dialog());
    expect(shown.paths.map((p: { name: string }) => p.name)).toEqual(['Orders']);
    expect((await value('paths.list', { host: 'shop.test' })).paths).toHaveLength(3);
  });

  it('opening one keeps the name of a page saved before, and names a new one', async () => {
    await tagPage(e.db, { url: 'https://shop.test/orders', title: 'My own name' }, ['y'], e);
    const ids = [(await save()).id, (await save({ name: 'New', path: '/new' })).id];
    await value('paths.open', { ids, base: 'https://shop.test' });
    expect((await e.db.pages.toArray()).map((p) => p.title).sort()).toEqual(['My own name', 'New']);
  });
});

it('a test user the person chose stays, whatever applies by itself', async () => {
  const { registerAutoUsers } = await import('../domain/dev/auto-user');
  const pages = fakePages(e);
  const stop = registerAutoUsers(e);
  const AT = 'http://localhost:3000';
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) {
      await new Promise((done) => setTimeout(done, 0));
      await e.locks.request('auto-users', async () => undefined);
      for (const t of await e.api.tabs.query({})) e.api.fake.completeLoad(t.id);
    }
  };
  const user = (name: string, auto: boolean) =>
    saveProfile(
      e.db,
      { name, pattern: 'http://localhost/*', port: 3000, localStorage: { who: name }, auto },
      e.now
    );
  await user('Auto', true);
  const chosen = await user('Chosen', false);
  e.api.fake.setPermissionAnswer(true);
  await e.api.permissions.request({ origins: ['http://localhost/*'] });
  const tab = await e.api.tabs.create({ url: `${AT}/x`, active: true });
  e.api.fake.completeLoad(tab.id);
  await settle();
  expect(pages.storage(AT)).toEqual({ who: 'Auto' });
  expect(await value('users.use', { id: chosen.id })).toMatchObject({ used: true });
  await settle();
  expect(pages.storage(AT)).toEqual({ who: 'Chosen' });
  // A second tab of that address shares its storage, so it leaves it alone too.
  const second = await e.api.tabs.create({ url: `${AT}/z`, active: false });
  e.api.fake.completeLoad(second.id);
  await settle();
  expect(pages.storage(AT)).toEqual({ who: 'Chosen' });
  await e.api.tabs.update(tab.id, { url: `${AT}/y` });
  await settle();
  expect(pages.storage(AT)).toEqual({ who: 'Chosen' });
  await e.sites.create({ pattern: 'localhost:3000', private: true });
  await purgePrivateState({ api: e.api, sites: e.sites, mru: e.mru, db: e.db, locks: e.locks });
  const kept = (await e.api.storage.session.get('tagged.autoUsers'))['tagged.autoUsers'];
  expect(Object.values(kept as object).flatMap((s) => s.chosen ?? [])).toEqual([]);
  stop();
});

it('choosing a test user waits for one that is applying by itself', async () => {
  const { applyChosen } = await import('../domain/dev/auto-user');
  const pages = fakePages(e);
  const AT = 'http://localhost:3000';
  const profile = await saveProfile(
    e.db,
    { name: 'C', pattern: 'http://localhost/*', localStorage: { who: 'C' } },
    e.now
  );
  e.api.fake.setPermissionAnswer(true);
  await e.api.permissions.request({ origins: ['http://localhost/*'] });
  const tab = await e.api.tabs.create({ url: `${AT}/x`, active: true });
  e.api.fake.completeLoad(tab.id);
  let free = () => undefined as void;
  const auto = e.locks.request(
    'auto-users',
    () =>
      new Promise<void>((done) => {
        free = done;
      })
  );
  const chosen = applyChosen(e, profile, await e.api.tabs.get(tab.id));
  await new Promise((done) => setTimeout(done, 5));
  expect(pages.storage(AT) ?? {}).toEqual({});
  free();
  await auto;
  expect((await chosen).status).toBe('applied');
  expect(pages.storage(AT)).toEqual({ who: 'C' });
});

it('the dialog’s list of addresses leaves out private sites', async () => {
  for (const [label, origin] of [
    ['Shown', 'https://shown.test'],
    ['Secret', 'https://secret.test'],
  ] as const) {
    await saveEnvironment(e.db, { label, origin }, e.now);
  }
  await e.sites.create({ pattern: 'secret.test', private: true });
  const labels = async (from?: unknown) =>
    (await value('dev.list', { filter: '' }, from)).items.map((i: { name: string }) => i.name);
  expect(await labels(await dialog())).toEqual(['Shown']);
  expect(await labels()).toEqual(['Shown', 'Secret']);
});

describe('deleting the saved text waits for a step on its way', () => {
  const HTTP = 'http://dup.example/a';
  const HTTPS = 'https://dup.example/a';
  const everything = async () =>
    JSON.stringify([
      await e.db.meta.toArray(),
      await e.db.history.toArray(),
      await e.db.excerpts.toArray(),
    ]);
  const hold = (name: string) => {
    let free = () => undefined as void;
    const held = e.locks.request(
      name,
      () =>
        new Promise<void>((done) => {
          free = done;
        })
    );
    return async () => {
      free();
      await held;
    };
  };
  const pause = () => new Promise((done) => setTimeout(done, 30));

  it('an article being removed', async () => {
    await tag(A, ['x']);
    await e.db.excerpts.put({ key: A, text: 'secret words', capturedAt: 1 });
    await value('reading.add', { keys: [A] });
    const free = hold(DATA_LOCK);
    const removing = value('reading.remove', { keys: [A], deletePages: true });
    await pause();
    const { deleteAllText } = await import('../domain/search/store');
    const deleting = deleteAllText(e.db, e.locks);
    await pause();
    await free();
    await Promise.all([removing, deleting]);
    expect(await everything()).not.toContain('secret words');
  });

  it('another merge being undone', async () => {
    await e.api.storage.sync.set({ 'tagged.settings': { tags: { titleTags: true } } });
    for (const n of ['1', '2']) {
      for (const url of [HTTP + n, HTTPS + n]) await tag(url, ['x']);
      await e.db.excerpts.put({ key: HTTP + n, text: 'secret words', capturedAt: 1 });
      await value('health.merge', { keys: [HTTP + n, HTTPS + n] });
    }
    const free = hold('tagged-titles');
    const undoing = undo('archive.merge');
    await pause();
    const { deleteAllText } = await import('../domain/search/store');
    const deleting = deleteAllText(e.db, e.locks);
    await pause();
    await free();
    await Promise.all([undoing, deleting]);
    expect(await everything()).not.toContain('secret words');
  });
});

it('a page that never answers does not stop a test user being chosen elsewhere', async () => {
  const { registerAutoUsers, purgePrivateAutoUsers } = await import('../domain/dev/auto-user');
  const pages = fakePages(e);
  const user = { pattern: 'http://localhost/*', port: 3000, localStorage: { who: 'x' } };
  await saveProfile(e.db, { name: 'Auto', ...user, auto: true }, e.now);
  const chosen = await saveProfile(e.db, { name: 'Chosen', ...user, port: 4000 }, e.now);
  e.api.fake.setPermissionAnswer(true);
  await e.api.permissions.request({ origins: ['http://localhost/*'] });
  const hung = await e.api.tabs.create({ url: 'http://localhost:3000/', active: false });
  const run = e.api.scripting.executeScript;
  e.api.scripting.executeScript = ((x: { target: { tabId: number } }) =>
    x.target.tabId === hung.id ? new Promise(() => undefined) : run(x as never)) as never;
  const stop = registerAutoUsers(e);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    e.api.fake.completeLoad(hung.id);
    const tab = await e.api.tabs.create({ url: 'http://localhost:4000/', active: true });
    e.api.fake.completeLoad(tab.id);
    const using = value('users.use', { id: chosen.id });
    const purging = purgePrivateAutoUsers(e, () => true);
    for (let i = 0; i < 20; i += 1) await vi.advanceTimersByTimeAsync(500);
    expect(await using).toMatchObject({ used: true });
    await purging;
    expect(pages.storage('http://localhost:4000')).toEqual({ who: 'x' });
  } finally {
    vi.useRealTimers();
    stop();
  }
}, 4_000);
