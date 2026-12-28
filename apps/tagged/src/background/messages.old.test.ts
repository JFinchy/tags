import { afterEach, beforeEach, expect, it } from 'vitest';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { normalisedKey } from '../domain/url-key';
import { writePresentingState } from '../domain/visibility/filter';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE } from './messages';
import { mintPopoverUrl } from './popover';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const NOW = Date.UTC(2026, 11, 28);
const url = (n: number) => `https://old.example/${n}`;
const page = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 999, url: `${ORIGIN}/tagged.html` },
};
let e: Env;
let clock = NOW;
let router: ReturnType<typeof createMessageRouter>;

beforeEach(async () => {
  e = makeEnv();
  clock = NOW;
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: () => clock },
    { extensionId: ID, origin: ORIGIN }
  );
  await e.api.storage.local.set({ [UI_NEXT_KEY]: true });
  const at = NOW - 300 * 86_400_000;
  for (const n of [1, 2]) {
    await e.db.pages.put({
      key: normalisedKey(url(n)),
      url: url(n),
      title: `Old ${n}`,
      tagIds: [],
      createdAt: at,
      updatedAt: at,
      retrievals: 0,
    });
  }
});
afterEach(() => e.close());

const send = (op: string, args: unknown = {}, sender: unknown = page) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never);
// biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
async function value(op: string, args: unknown = {}, sender: unknown = page): Promise<any> {
  const r = await send(op, args, sender);
  if (!r?.ok) throw new Error(`${op}: ${r && !r.ok ? r.error : 'none'}`);
  return r.value;
}
async function dialog() {
  const tab = await e.api.tabs.create({ url: 'https://host.example/', active: true });
  await e.api.windows.update(tab.windowId, { focused: true });
  const at = await mintPopoverUrl(e.api, tab.id, 'palette', (p) => `${ORIGIN}${p}`);
  return { id: ID, url: at, frameId: 5, tab: await e.api.tabs.get(tab.id) };
}
const keys = [1, 2].map((n) => normalisedKey(url(n)));

it('asks once a month in one line, and not while presenting', async () => {
  const { item } = await value('news.get');
  expect(item).toMatchObject({ kind: 'old', go: 'old-pages', yes: 'Look at them' });
  await value('news.later', { id: item.id });
  expect((await value('news.get')).item).toBeNull();
  clock = Date.UTC(2027, 0, 3);
  expect((await value('news.get')).item?.kind).toBe('old');
  await writePresentingState(e.api, { on: true } as never);
  expect((await value('news.get')).item).toBeNull();
  expect((await send('old.pages'))?.ok).toBe(false);
});

it('undoes and redoes a removal through History, naming what it was', async () => {
  const { summary, step } = await value('old.do', { keys: [keys[0]], action: 'remove' });
  expect(summary).toBe('Removed “Old 1”');
  expect(await e.db.pages.count()).toBe(1);
  expect((await value('history.undo', { id: step })).ok).toBe(true);
  expect(await e.db.pages.count()).toBe(2);
  expect((await value('history.redo', { id: step })).ok).toBe(true);
  expect(await e.db.pages.count()).toBe(1);
  expect((await value('old.do', { keys: [keys[0]], action: 'remove' })).step).toBeUndefined();
});

it('the dialog over a website may archive, and may not remove pages or see bookmarks', async () => {
  const over = await dialog();
  expect((await send('old.do', { keys, action: 'remove' }, over))?.ok).toBe(false);
  expect((await send('old.bookmarks', {}, over))?.ok).toBe(false);
  expect((await send('old.doBookmarks', { ids: ['1'], action: 'remove' }, over))?.ok).toBe(false);
  expect(await e.db.pages.count()).toBe(2);
  expect((await value('old.do', { keys, action: 'archive' }, over)).summary).toBe(
    'Archived 2 pages'
  );
  expect((await value('old.pages')).total).toBe(0);
});

it('refuses anything but a short list of names and a known answer', async () => {
  for (const bad of [
    {},
    { keys: [], action: 'keep' },
    { keys: [1], action: 'keep' },
    { keys, action: 'toString' },
    { keys: Array.from({ length: 201 }, (_, i) => `k${i}`), action: 'keep' },
  ]) {
    expect((await send('old.do', bad))?.ok, JSON.stringify(bad).slice(0, 60)).toBe(false);
  }
});

it('a bookmark that would not go is not put back twice', async () => {
  const marks = await Promise.all(
    [1, 2].map((n) => e.api.bookmarks.create({ title: `Mark ${n}`, url: `https://m.example/${n}` }))
  );
  e.api.fake.failNext('bookmarks.remove', new Error('busy'));
  const { summary, step } = await value('old.doBookmarks', {
    ids: marks.map((m) => m.id),
    action: 'remove',
  });
  expect(summary).toBe('Deleted 1 bookmark');
  await value('history.undo', { id: step });
  const left = await e.api.bookmarks.search('m.example');
  expect(left.map((m) => m.title).sort()).toEqual(['Mark 1', 'Mark 2']);
});

it('opening an archived page from Tagged brings it back, also when openings are not counted', async () => {
  const { search } = (await e.api.storage.sync.get('search')) as { search?: object };
  await e.api.storage.sync.set({ search: { ...search, retrievalCounter: false } });
  for (const [i, open] of [
    () => value('results.open', { target: { kind: 'archive', key: keys[0] } }),
    () => value('tabs.smallWindow', { key: keys[1], url: url(2) }),
  ].entries()) {
    await value('old.do', { keys: [keys[i]], action: 'archive' });
    expect((await value('tabs.list', { filter: 'archived' })).counts.archived).toBe(1);
    clock += 60_000;
    await open();
    const row = await e.db.pages.get(keys[i] as string);
    expect(row?.archivedAt).toBeUndefined();
    expect(row?.keptAt).toBe(clock);
  }
  expect((await value('old.pages')).total).toBe(0);
});

it('a page that is only open in a private window does not open in a small one', async () => {
  const secret = 'https://secret.example/';
  const win = e.api.fake.addWindow();
  const tab = e.api.fake.addTab({ windowId: win.id, url: secret, active: true });
  e.api.fake.setIncognito(tab.id, true);
  const r = await send('tabs.smallWindow', { key: normalisedKey(secret), url: secret });
  expect(r?.ok).toBe(false);
});

it('deletes nothing when the step to undo it cannot be saved', async () => {
  const mark = await e.api.bookmarks.create({ title: 'Mark', url: 'https://m.example/1' });
  const failing = () => {
    throw new Error('disk full');
  };
  e.db.history.hook('creating', failing);
  const marks = await send('old.doBookmarks', { ids: [mark.id], action: 'remove' });
  const pages = await send('old.do', { keys, action: 'remove' });
  e.db.history.hook('creating').unsubscribe(failing);
  expect([marks?.ok, pages?.ok]).toEqual([false, false]);
  expect(await e.api.bookmarks.search('m.example')).toHaveLength(1);
  expect(await e.db.pages.count()).toBe(2);
});
