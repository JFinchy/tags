import { afterEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../test-support/env';
import type { PageMeta } from '../db';
import { buildTabList } from '../tabs/list';
import { normalisedKey } from '../url-key';
import {
  applyOldChange,
  changeBookmarks,
  HALF_YEAR,
  listOldBookmarks,
  listOldPages,
  markPages,
  type OldChange,
  removePages,
  YEAR,
} from './old';

const envs: Array<ReturnType<typeof makeEnv>> = [];
afterEach(() => {
  for (const env of envs.splice(0)) env.close();
});

async function setup() {
  const env = makeEnv();
  envs.push(env);
  await env.sites.ready();
  // The made-up clock starts near zero, where nothing can be half a year old.
  const now = Date.UTC(2026, 11, 28);
  const page = async (url: string, age: number, extra: Partial<PageMeta> = {}) => {
    const key = normalisedKey(url);
    const at = now - age;
    await env.db.pages.put({
      key,
      url,
      title: url,
      tagIds: [],
      createdAt: at,
      updatedAt: at,
      retrievals: 0,
      ...extra,
    });
    return key;
  };
  const deps = {
    api: env.api,
    db: env.db,
    mru: env.mru,
    locks: env.locks,
    now: () => now,
    sites: env.sites,
    isPrivate: (url: string) => env.sites.isPrivateUrl(url),
  };
  const old = async () => (await listOldPages(deps)).pages.map((p) => p.url);
  const saved = async (args = {}) =>
    (await buildTabList(deps, { filter: 'saved', ...args })).saved.map((i) => i.url);
  return { env, deps, now, page, old, saved };
}
const OLD = HALF_YEAR + 86_400_000;

describe('saved pages not opened for half a year', () => {
  it('counts from the last sign of use, and leaves out what is in use some other way', async () => {
    const { env, now, page, old } = await setup();
    await page('https://a.example/', OLD);
    await page('https://fresh.example/', HALF_YEAR - 86_400_000);
    await page('https://adopted.example/', OLD, { source: 'adopted' });
    await page('https://kept.example/', OLD, { keptAt: now - 1_000 });
    await page('https://kept-long-ago.example/', 3 * OLD, { keptAt: now - OLD });
    const opened = await page('https://opened.example/', OLD);
    await env.db.openings.put({
      key: opened,
      url: 'https://opened.example/',
      entries: [{ at: now - 5_000 }],
    });
    await page('https://in-a-tab.example/', OLD);
    env.api.fake.addTab({ url: 'https://in-a-tab.example/' });
    const reading = await page('https://to-read.example/', OLD);
    await env.db.reading.put({
      key: reading,
      url: 'https://to-read.example/',
      title: 'x',
      status: 'unread',
      addedAt: now - OLD,
    } as never);
    expect(await old()).toEqual(['https://kept-long-ago.example/', 'https://a.example/']);
  });

  it('archived pages leave the lists and counts, and a search still finds them', async () => {
    const { deps, page, old, saved } = await setup();
    const key = await page('https://a.example/', OLD);
    await page('https://b.example/', 1_000);
    await markPages(deps, [key], 'archive');
    expect(await old()).toEqual([]);
    expect(await saved()).toEqual(['https://b.example/']);
    expect(await saved({ query: 'a.example', filter: 'all' })).toEqual(['https://a.example/']);
    expect(await saved({ filter: 'archived' })).toEqual(['https://a.example/']);
    const { counts } = await buildTabList(deps);
    expect(counts).toMatchObject({ archived: 1, saved: 1, untagged: counts.all });
  });

  it('comes back by itself once it is opened or tagged again', async () => {
    const { env, deps, now, page, saved } = await setup();
    const opened = await page('https://a.example/', OLD);
    const tagged = await page('https://b.example/', OLD);
    await markPages(deps, [opened, tagged], 'archive');
    expect(await saved()).toEqual([]);
    const later = now + 60_000;
    await env.db.openings.put({ key: opened, url: 'https://a.example/', entries: [{ at: later }] });
    await env.db.pages.update(tagged, { updatedAt: later });
    expect((await saved()).sort()).toEqual(['https://a.example/', 'https://b.example/']);
  });

  it('undo puts back what was there before, but not over a later answer', async () => {
    const { env, deps, page, old } = await setup();
    const key = await page('https://a.example/', OLD, { keptAt: 5 });
    const [change] = (await markPages(deps, [key], 'archive')) as [OldChange];
    expect(await applyOldChange(deps, change, true)).toEqual({ done: true });
    expect(await env.db.pages.get(key)).toMatchObject({ keptAt: 5 });
    expect(await old()).toEqual(['https://a.example/']);
    await applyOldChange(deps, change, false);
    await markPages(deps, [key], 'back');
    expect((await applyOldChange(deps, change, true)).done).toBe(false);
    expect((await env.db.pages.get(key))?.archivedAt).toBeUndefined();
  });

  it('removes the page with its own bookmark and notes, and undo brings all of it back', async () => {
    const { env, deps, page } = await setup();
    const { ensureTaggedFolder } = await import('../stash/folder');
    const folder = await ensureTaggedFolder(env.api, env.db);
    const mark = await env.api.bookmarks.create({
      parentId: folder,
      title: 'A #work',
      url: 'https://a.example/',
    });
    const key = await page('https://a.example/', OLD, { bookmarkId: mark.id, note: 'Mine' });
    const { changes, stuck } = await removePages(deps, [key]);
    expect(stuck).toBe(0);
    expect(await env.db.pages.get(key)).toBeUndefined();
    expect(await env.api.bookmarks.getChildren(folder)).toEqual([]);
    expect((await applyOldChange(deps, changes[0] as OldChange, true)).done).toBe(true);
    const back = await env.db.pages.get(key);
    expect(back?.note).toBe('Mine');
    const [again] = await env.api.bookmarks.getChildren(folder);
    expect(again).toMatchObject({ title: 'A #work', id: back?.bookmarkId });
  });

  it('never deletes a bookmark of the person, one in use, or a page that is being closed', async () => {
    const { env, deps, page } = await setup();
    const theirs = await env.api.bookmarks.create({ title: 'Mine', url: 'https://a.example/' });
    const key = await page('https://a.example/', OLD, { bookmarkId: theirs.id });
    const busy = await page('https://busy.example/', OLD);
    await env.db.pendingClose.put({
      key: 'k',
      normalisedUrl: busy,
      url: 'https://busy.example/',
      title: 'x',
      status: 'pending',
    } as never);
    const { changes } = await removePages(deps, [key, busy]);
    expect(changes.map((c) => c.key)).toEqual([key]);
    expect(await env.api.bookmarks.get(theirs.id)).toBeTruthy();
    expect(await env.db.pages.get(busy)).toBeTruthy();
  });

  it('a private site is neither listed nor changed', async () => {
    const { env, deps, page, old } = await setup();
    const key = await page('https://bank.example/', OLD);
    await env.sites.create({ pattern: 'bank.example', private: true });
    expect(await old()).toEqual([]);
    expect(await markPages(deps, [key], 'archive')).toEqual([]);
    expect((await removePages(deps, [key])).changes).toEqual([]);
  });
});

describe('bookmarks nobody opens', () => {
  async function marks() {
    const s = await setup();
    const { env, now } = s;
    const add = async (url: string, dates: { dateAdded: number; dateLastUsed?: number }) => {
      const n = await env.api.bookmarks.create({ title: url, url });
      env.api.fake.setBookmarkDates(n.id, dates);
      return n.id;
    };
    const ago = (ms: number) => now - ms;
    const never = await add('https://never.example/', { dateAdded: ago(3 * YEAR) });
    const year = await add('https://year.example/', {
      dateAdded: ago(3 * YEAR),
      dateLastUsed: ago(YEAR + 1e9),
    });
    await add('https://new.example/', { dateAdded: ago(1e9) });
    await add('https://used.example/', { dateAdded: ago(3 * YEAR), dateLastUsed: ago(1e9) });
    const typed = await add('https://typed.example/', { dateAdded: ago(3 * YEAR) });
    await env.db.openings.put({
      key: normalisedKey('https://typed.example/'),
      url: 'https://typed.example/',
      entries: [{ at: ago(1_000) }],
    });
    const list = async () => {
      const r = await listOldBookmarks(s.deps);
      return { never: r.never.map((b) => b.id), year: r.year.map((b) => b.id) };
    };
    return { ...s, never, year, typed, list };
  }

  it('tells never from long ago, and believes Tagged too when it saw the page opened', async () => {
    const { list, never, year } = await marks();
    expect(await list()).toEqual({ never: [never], year: [year] });
  });

  it('kept ones are not asked about again, and nothing about them is changed', async () => {
    const { env, deps, list, never, year } = await marks();
    expect(await changeBookmarks(deps, [never], 'keep')).toEqual([]);
    expect(await list()).toEqual({ never: [], year: [year] });
    expect(await env.db.pages.count()).toBe(0);
  });

  it('archive leaves the bookmark where it is, and undo leaves no page behind', async () => {
    const { env, deps, list, never } = await marks();
    const [change] = (await changeBookmarks(deps, [never], 'archive')) as [OldChange];
    expect(await env.api.bookmarks.get(never)).toBeTruthy();
    expect((await list()).never).toEqual([]);
    expect((await buildTabList(deps)).counts).toMatchObject({ saved: 0, archived: 1 });
    await applyOldChange(deps, change, true);
    expect(await env.db.pages.count()).toBe(0);
    expect((await list()).never).toEqual([never]);
  });

  it('delete can be undone into the same folder and place', async () => {
    const { env, deps, year } = await marks();
    const before = await env.api.bookmarks.get(year);
    const [change] = (await changeBookmarks(deps, [year], 'remove')) as [OldChange];
    await expect(env.api.bookmarks.get(year)).rejects.toThrow();
    await applyOldChange(deps, change, true);
    const [back] = await env.api.bookmarks.search({ url: 'https://year.example/' });
    expect(back).toMatchObject({
      parentId: before.parentId,
      index: before.index,
      title: before.title,
    });
  });

  it('never touches a bookmark in Tagged’s own folder', async () => {
    const { env, deps } = await marks();
    const { ensureTaggedFolder } = await import('../stash/folder');
    const parentId = await ensureTaggedFolder(env.api, env.db);
    const own = await env.api.bookmarks.create({
      parentId,
      title: 'x',
      url: 'https://own.example/',
    });
    env.api.fake.setBookmarkDates(own.id, { dateAdded: 1 });
    expect(await changeBookmarks(deps, [own.id], 'remove')).toEqual([]);
    expect(await env.api.bookmarks.get(own.id)).toBeTruthy();
  });
});
