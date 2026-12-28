import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIDY_UNDO_KEY, undoTidyStash } from '../domain/ai/tidy-undo';
import { pruneAdopted } from '../domain/bookmarks/adopt';
import { detachBookmark } from '../domain/bookmarks/sync';
import { mergeDuplicates, readMergeUndos, undoMerge } from '../domain/context/duplicates';
import { buildExport, importExport, resetData } from '../domain/data';
import { DATA_LOCK } from '../domain/data/import';
import { MAX_PASTE_LINKS } from '../domain/reading/links';
import {
  addToReading,
  markOpened,
  readReadingUndo,
  sealReadingUndo,
  undoReading,
} from '../domain/reading/store';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { createSiteRegistry, purgePrivateState, type SiteRegistry } from '../domain/sites';
import { renameTag, tagPage, untagPage } from '../domain/tags';
import { applyChange, type TagChange, UNDO_KEY, undoChange } from '../domain/tags/subtree';
import { getOrCreateSessionId } from '../platform/session';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';
import type { ReadingItem } from './messages.reading';

/** The Reading page (§7.18): the guarantees, through the same messages the UI sends. */

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = { id: ID, origin: ORIGIN, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: {} };
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
const A = 'https://a.example/rust-async';
const B = 'https://b.example/two';
const SECRET = 'https://secret.test/inbox';

let e: Env;
let sites: SiteRegistry;
let router: ReturnType<typeof createMessageRouter>;

async function makeWorld() {
  const env = makeEnv();
  const registry = createSiteRegistry({ api: env.api, db: env.db, locks: env.locks, now: env.now });
  await registry.ready();
  return { env, registry };
}

beforeEach(async () => {
  ({ env: e, registry: sites } = await makeWorld());
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, locks: e.locks, now: e.now, sites },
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
const items = async (): Promise<ReadingItem[]> => (await value('reading.list', {})).items;
const paste = (text: string) => value('reading.addLinks', { text });
const open = (url: string, title = url, active = false) =>
  e.api.fake.addTab({ url, title, active });
const tagNames = async (url: string) =>
  (await e.db.tags.bulkGet((await e.db.pages.get(url))?.tagIds ?? [])).map((t) => t?.name).sort();
const tabCount = async () => (await e.api.tabs.query({})).length;
const bookmarked = async (url: string) => (await e.api.bookmarks.search({ url })).length;

describe('adding', () => {
  it('keeps the tab open and writes no bookmark', async () => {
    const tab = open(A, 'Rust async', true);
    const r = await value('commands.run', { id: 'add-reading' }, popup);
    expect(r.summary).toBe('Added 1 to Reading');
    expect(await e.api.tabs.get(tab.id)).toBeTruthy();
    expect(await bookmarked(A)).toBe(0);
    expect(await items()).toMatchObject([{ url: A, title: 'Rust async', status: 'unread' }]);
  });

  it('reading.add without close never closes a tab', async () => {
    const tabs = [open(A), open(B)];
    const before = await tabCount();
    await value('reading.add', { tabIds: tabs.map((t) => t.id) }, popup);
    expect(await tabCount()).toBe(before);
  });

  it('"add and close" bookmarks first, and leaves the tab open when that fails', async () => {
    const a = open(A);
    open('https://front.test/', 'front', true);
    const create = vi
      .spyOn(e.api.bookmarks, 'create')
      .mockRejectedValue(new Error('no bookmarks today'));
    const failed = await value('reading.add', { tabIds: [a.id], close: true });
    expect(failed.summary).toContain('1 tab left open');
    expect(await e.api.tabs.get(a.id)).toBeTruthy();
    expect(await items()).toHaveLength(1);
    create.mockRestore();

    const done = await value('reading.add', { tabIds: [a.id], close: true });
    expect(done.summary).toContain('closed 1 tab');
    await expect(e.api.tabs.get(a.id)).rejects.toThrow();
    expect(await bookmarked(A)).toBe(1);
    expect(await items()).toHaveLength(1);
  });

  it('never retitles or retags a saved page, and counts a second add', async () => {
    await tagPage(e.db, { url: A, title: 'Mine' }, ['keep'], { now: e.now });
    await value('reading.add', { keys: [A] });
    const tab = open(A, 'Theirs');
    const again = await value('reading.add', { tabIds: [tab.id] });
    expect(again.summary).toContain('1 already there');
    expect((await e.db.pages.get(A))?.title).toBe('Mine');
    expect(await tagNames(A)).toEqual(['keep']);
  });

  it('previews a pasted list without writing, then adds what it said', async () => {
    await paste(A);
    const text = `${A}\n${B}\n${B}\nftp://x\n`;
    const preview = await value('reading.addLinks', { text, preview: true });
    expect(preview.counts).toEqual({
      found: 2,
      fresh: 1,
      already: 1,
      repeated: 1,
      private: 0,
      notLinks: 1,
      over: 0,
    });
    expect(await items()).toHaveLength(1);
    expect((await paste(text)).added).toBe(1);
    expect(await items()).toHaveLength(2);
  });

  it('counts what is not a web page, one or more', async () => {
    expect((await paste(`${A}\nwords`)).summary).toBe('Added 1 to Reading · 1 not a web page');
    expect((await paste(`${B}\nwords\nmore`)).summary).toBe('Added 1 to Reading · 2 not web pages');
  });

  it('is refused from the popover or popup for pasted lists', async () => {
    expect(await call('reading.addLinks', { text: A }, popup)).toMatchObject({ ok: false });
    expect(await call('reading.list', {}, popup)).toMatchObject({ ok: false });
  });
});

describe('a long pasted list', () => {
  const many = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) => `https://a.example/${from + i}`).join('\n');

  it('says how many are over the limit and hands them back', async () => {
    const text = `[Kept title](https://z.example/last)`;
    const all = `${many(MAX_PASTE_LINKS)}\n${text}\n${many(2, MAX_PASTE_LINKS)}`;
    const preview = await value('reading.addLinks', { text: all, preview: true });
    expect(preview.counts).toMatchObject({ fresh: MAX_PASTE_LINKS, over: 3 });
    const done = await value('reading.addLinks', { text: all });
    expect(done.added).toBe(MAX_PASTE_LINKS);
    expect(done.summary).toContain(`3 more than the ${MAX_PASTE_LINKS} limit, not added`);
    expect(done.rest).toBe(`${text}\n${many(2, MAX_PASTE_LINKS)}`);
    // What is already there does not use up the limit.
    const again = await value('reading.addLinks', { text: all });
    expect(again).toMatchObject({ added: 3, counts: { over: 0 } });
    expect(again.rest).toBeUndefined();
  }, 60_000);
});

describe('private sites and private windows', () => {
  beforeEach(async () => {
    await sites.create({ pattern: 'secret.test', private: true });
  });

  it('never get in: by tab, by list, by key, by command', async () => {
    const tab = open(SECRET, 'secret', true);
    await value('reading.add', { tabIds: [tab.id] });
    await value('commands.run', { id: 'add-reading-close' }, popup);
    const r = await value('reading.addLinks', { text: `${SECRET}\n${A}` });
    expect(r.counts.private).toBe(1);
    await tagPage(e.db, { url: SECRET }, ['old'], { now: e.now });
    await value('reading.add', { keys: [SECRET] });
    expect((await items()).map((i) => i.url)).toEqual([A]);
    expect(await e.db.reading.count()).toBe(1);
    expect(await e.api.tabs.get(tab.id)).toBeTruthy();
  });

  it('an incognito tab, or its address pasted or added by key, is not stored', async () => {
    const tab = open(B);
    e.api.fake.setIncognito(tab.id, true);
    await value('reading.add', { tabIds: [tab.id] });
    await paste(B);
    await tagPage(e.db, { url: B }, ['x'], { now: e.now });
    await value('reading.add', { keys: [B] });
    expect(await e.db.reading.count()).toBe(0);
  });

  it('an incognito tab stays out even when the same page is open normally too', async () => {
    open(B);
    const tab = open(B);
    e.api.fake.setIncognito(tab.id, true);
    const r = await value('reading.add', { tabIds: [tab.id] });
    expect(r.added).toBe(0);
    expect(await e.db.reading.count()).toBe(0);
  });

  it('a private article is not listed even before the purge has run', async () => {
    await paste(A);
    await sites.create({ pattern: 'a.example', private: true });
    expect(await items()).toEqual([]);
  });

  it('marking a site private removes its records, and Undo cannot bring them back', async () => {
    await paste(`${A}\n${B}`);
    const { undo } = await value('reading.remove', { keys: [B], deletePages: true });
    await paste('https://b.example/three');
    const rule = await sites.create({ pattern: 'a.example', private: true });
    await purgePrivateState({ api: e.api, sites, mru: e.mru, db: e.db, locks: e.locks });
    expect((await e.db.reading.toArray()).map((r) => r.key)).toEqual(['https://b.example/three']);
    await sites.remove(rule.rule.id);
    expect(await items()).toHaveLength(1);
    expect(undo).toBeTruthy();
  });

  it('a private article of an add is forgotten by its Undo record', async () => {
    await paste(`${B}\n${A}`);
    await sites.create({ pattern: 'b.example', private: true });
    await purgePrivateState({ api: e.api, sites, mru: e.mru, db: e.db, locks: e.locks });
    expect(JSON.stringify(await e.db.meta.get('reading.undo'))).not.toContain('b.example');
  });

  it('Undo in History gives back the quotes, beside those saved since', async () => {
    await e.api.storage.local.set({ [UI_NEXT_KEY]: true });
    await paste(B);
    await e.db.pages.update(B, { quotes: [{ text: 'First', at: 1 }] });
    await value('reading.remove', { keys: [B], deletePages: true });
    await paste(B);
    await e.db.pages.update(B, { quotes: [{ text: 'Second', at: 2 }] });
    const { entries } = await value('history.list', {});
    const removed = entries.find((h: { label: string }) => /^Removed/.test(h.label));
    await value('history.undo', { id: removed.id });
    const { quotes } = (await e.db.pages.get(B)) as never as { quotes: { text: string }[] };
    expect(quotes.map((q) => q.text).sort()).toEqual(['First', 'Second']);
  });

  it('a private page in the Undo record is forgotten', async () => {
    await paste(B);
    const { undo } = await value('reading.remove', { keys: [B], deletePages: true });
    await sites.create({ pattern: 'b.example', private: true });
    await purgePrivateState({ api: e.api, sites, mru: e.mru, db: e.db, locks: e.locks });
    expect(JSON.stringify(await e.db.meta.get('reading.undo'))).not.toContain('b.example');
    await value('reading.undo', { id: undo });
    expect(await e.db.pages.get(B)).toBeUndefined();
    expect(await e.db.reading.count()).toBe(0);
  });
});

describe('status', () => {
  const read = async (words: number, progress: number, title = 'Seen') => {
    // Access the person already gave for another feature.
    await e.api.permissions.request({ origins: ['<all_urls>'] });
    for (const t of await e.api.tabs.query({})) if (t.pendingUrl) e.api.fake.completeLoad(t.id);
    e.api.fake.setInjectionHandler(async (i) => [
      {
        result: {
          href: (await e.api.tabs.get(i.target.tabId)).url,
          words,
          progress,
          title,
        },
      },
    ]);
  };

  it('opening from Reading sets "reading"; reaching the end never sets "finished"', async () => {
    await paste(A);
    await value('reading.open', { key: A });
    expect((await items())[0]?.status).toBe('reading');
    await read(1100, 1, 'The title');
    expect((await value('reading.measure', {})).changed).toBe(true);
    expect((await items())[0]).toMatchObject({
      status: 'reading',
      progress: 1,
      words: 1100,
      title: 'The title',
    });
    expect((await e.db.reading.get(A))?.finishedAt).toBeUndefined();
  });

  it('how far never goes back, and an unread article has none', async () => {
    await paste(`${A}\n${B}`);
    await value('reading.open', { key: A });
    await read(10, 0.6);
    await value('reading.measure', {});
    await read(10, 0.2);
    open(B);
    await value('reading.measure', {});
    const byUrl = Object.fromEntries((await items()).map((i) => [i.url, i]));
    expect(byUrl[A]?.progress).toBe(0.6);
    expect(byUrl[B]?.progress).toBeUndefined();
    expect(byUrl[B]?.words).toBe(10);
  });

  it('without page access, length and position stay unknown', async () => {
    await paste(A);
    await value('reading.open', { key: A });
    expect((await value('reading.measure', {})).changed).toBe(false);
    expect((await items())[0]?.words).toBeUndefined();
  });

  it('a finished article stays finished when opened again; Undo restores the old status', async () => {
    await paste(A);
    await value('reading.open', { key: A });
    const before = await e.db.reading.get(A);
    const { undo } = await value('reading.status', { keys: [A], status: 'finished' });
    await value('reading.open', { key: A });
    expect((await items())[0]?.status).toBe('finished');
    await value('reading.undo', { id: undo });
    const { openedAt: _, ...kept } = before!;
    expect(await e.db.reading.get(A)).toMatchObject(kept);
  });
});

describe('tags', () => {
  beforeEach(async () => {
    await tagPage(e.db, { url: 'https://c.example/', title: 'c' }, ['rust'], { now: e.now });
  });

  it('suggests only, unless the person turned on applying clear matches', async () => {
    await paste(`[All about Rust](${A})`);
    expect((await items())[0]).toMatchObject({ tags: [], suggested: ['rust'] });
    expect(await tagNames(A)).toEqual([]);
  });

  it('applies clear matches when turned on, and Undo takes back exactly that', async () => {
    await sites.create({ pattern: 'a.example', defaultTags: ['fresh-tag'] });
    await value('reading.prefs', { autoApply: true });
    const r = await paste(`[All about Rust](${A})`);
    expect(await tagNames(A)).toEqual(['fresh-tag', 'rust']);
    await value('reading.undo', { id: r.undo });
    expect(await e.db.pages.get(A)).toBeUndefined();
    expect(await e.db.reading.count()).toBe(0);
    expect((await e.db.tags.toArray()).map((t) => t.name)).toEqual(['rust']);
  });

  it('Undo keeps tags, notes and pages the person has changed since', async () => {
    await tagPage(e.db, { url: B, title: 'All about Rust' }, ['mine'], { now: e.now });
    await value('reading.prefs', { autoApply: true });
    const r = await value('reading.add', { keys: [B] });
    await tagPage(e.db, { url: B }, ['later'], { now: e.now });
    await value('reading.undo', { id: r.undo });
    expect(await tagNames(B)).toEqual(['later', 'mine', 'rust']);
    expect(await items()).toHaveLength(1);

    const made = await paste(A);
    await tagPage(e.db, { url: A }, ['added-after'], { now: e.now });
    await value('reading.undo', { id: made.undo });
    expect(await tagNames(A)).toEqual(['added-after']);
    expect(await items()).toHaveLength(2);
  });

  it('applying one suggestion adds that tag and nothing else; no tag is ever lost', async () => {
    await tagPage(e.db, { url: A, title: 'All about Rust' }, ['mine'], { now: e.now });
    await value('reading.add', { keys: [A] });
    const r = await value('reading.tag', { key: A, tags: ['rust'] });
    expect(await tagNames(A)).toEqual(['mine', 'rust']);
    await value('reading.undo', { id: r.undo });
    expect(await tagNames(A)).toEqual(['mine']);
  });
});

describe('removing', () => {
  it('keeps the saved page unless asked, and Undo puts back exactly what was there', async () => {
    await paste(`${A}\n${B}`);
    await tagPage(e.db, { url: B }, ['t'], { now: e.now });
    await value('reading.remove', { keys: [A], deletePages: false });
    expect(await e.db.pages.get(A)).toBeTruthy();

    const excerpt = { key: B, text: 'captured', capturedAt: 1 };
    await e.db.excerpts.put(excerpt);
    const rowB = await e.db.reading.get(B);
    const pageB = await e.db.pages.get(B);
    const { undo } = await value('reading.remove', { keys: [B], deletePages: true });
    expect(await e.db.pages.get(B)).toBeUndefined();
    await vi.waitFor(async () => expect(await e.db.excerpts.count()).toBe(0));
    await value('reading.undo', { id: undo });
    expect(await e.db.excerpts.get(B)).toEqual(excerpt);
    expect(await e.db.pages.get(B)).toEqual(pageB);
    expect(await e.db.reading.get(B)).toEqual(rowB);
    // Once only.
    expect((await value('reading.undo', { id: undo })).summary).toContain('nothing left');
  });

  it('a saved page that leaves takes its article out of the list', async () => {
    await paste(A);
    await e.db.pages.delete(A);
    expect(await items()).toEqual([]);
  });

  it('an adopted page in Reading is not dropped when its bookmark goes', async () => {
    const page = {
      key: A,
      url: A,
      title: 'A',
      tagIds: [],
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
      source: 'adopted' as const,
      bookmarkId: '99',
    };
    await e.db.pages.put(page);
    await value('reading.add', { keys: [A] });
    await detachBookmark(e.db, '99');
    await pruneAdopted(e.db, new Set());
    expect(await items()).toHaveLength(1);
  });
});

describe('merging saved pages', () => {
  it('the kept page takes the place in Reading, and merge Undo takes it back', async () => {
    const tracked = `${B}?utm_source=x`;
    await tagPage(e.db, { url: B }, ['k'], { now: e.now });
    await paste(tracked);
    const deps = { api: e.api, db: e.db, locks: e.locks, now: e.now, isPrivate: () => false };
    const merged = await mergeDuplicates(deps as never, [B, tracked]);
    expect(merged.status).toBe('merged');
    expect((await items()).map((i) => i.url)).toEqual([B]);
    await undoMerge(deps as never, (merged as { undoId: string }).undoId);
    expect((await items()).map((i) => i.url)).toEqual([tracked]);
    expect(await e.db.reading.count()).toBe(1);
  });
});

describe('Reset, export and import', () => {
  it('reset clears the queue, its Undo and its preferences', async () => {
    await value('reading.prefs', { layout: 'list', autoApply: true });
    await paste(A);
    await resetData({ api: e.api, db: e.db, locks: e.locks, now: e.now });
    expect(await e.db.reading.count()).toBe(0);
    expect(await e.db.meta.get('reading.undo')).toBeUndefined();
    expect(await e.api.storage.local.get('tagged.reading')).toEqual({});
  });

  const exportNow = async () =>
    (await buildExport(e.api, e.db, { now: e.now, appVersion: '1', sites })).json;

  it('round-trips the queue; local state wins; private rows never come in', async () => {
    await paste(`${A}\n${B}`);
    await value('reading.status', { keys: [A], status: 'finished' });
    const json = await exportNow();
    expect(JSON.parse(json).reading).toHaveLength(2);
    expect(JSON.parse(json).reading[0]).not.toHaveProperty('suggested');

    const other = await makeWorld();
    try {
      await other.registry.create({ pattern: 'b.example', private: true });
      const report = await importExport(
        {
          api: other.env.api,
          db: other.env.db,
          locks: other.env.locks,
          now: other.env.now,
          sites: other.registry,
        },
        json,
        { includeSettings: false }
      );
      expect(report).toMatchObject({ ok: true, readingAdded: 1 });
      const { suggested: _, ...exported } = (await e.db.reading.get(A))!;
      expect(await other.env.db.reading.toArray()).toEqual([exported]);
    } finally {
      other.env.close();
    }

    await value('reading.status', { keys: [A], status: 'unread' });
    await importExport({ api: e.api, db: e.db, locks: e.locks, now: e.now, sites }, json, {
      includeSettings: false,
    });
    expect((await e.db.reading.get(A))?.status).toBe('unread');
  });

  it('exports an adopted page that is only in Reading, and no private one', async () => {
    await e.db.pages.put({
      key: A,
      url: A,
      title: 'A',
      tagIds: [],
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
      source: 'adopted',
    });
    await value('reading.add', { keys: [A] });
    await paste(B);
    await sites.create({ pattern: 'b.example', private: true });
    const file = JSON.parse(await exportNow());
    expect(file.reading.map((r: { key: string }) => r.key)).toEqual([A]);
  });
});

describe('Undo belongs to what the person did', () => {
  const access = async (words = 100, progress = 0, title = 'Seen', href?: string) => {
    await e.api.permissions.request({ origins: ['<all_urls>'] });
    for (const t of await e.api.tabs.query({})) if (t.pendingUrl) e.api.fake.completeLoad(t.id);
    e.api.fake.setInjectionHandler(async (i) => [
      {
        result: {
          href: href ?? (await e.api.tabs.get(i.target.tabId)).url,
          words,
          progress,
          title,
        },
      },
    ]);
  };
  const undoId = async () => (await value('reading.list', {})).undo as string | undefined;
  const label = async () => (await value('reading.list', {})).undoLabel as string | undefined;
  const rust = () =>
    tagPage(e.db, { url: 'https://c.example/', title: 'c' }, ['rust'], { now: e.now });

  it('measuring never applies tags or takes the Undo slot; it refreshes suggestions', async () => {
    await rust();
    await value('reading.prefs', { autoApply: true });
    await paste(`${A}\n${B}`);
    await e.db.pages.update(B, { note: 'precious note' });
    const { undo } = await value('reading.remove', { keys: [B], deletePages: true });
    open(A);
    await access(100, 0, 'All about Rust');
    await value('reading.measure', {});
    expect((await items())[0]).toMatchObject({
      title: 'All about Rust',
      tags: [],
      suggested: ['rust'],
    });
    expect(await undoId()).toBe(undo);
    await value('reading.undo', { id: undo });
    expect((await e.db.pages.get(B))?.note).toBe('precious note');
  });

  it('names the change on offer', async () => {
    await paste(`${A}\n${B}`);
    expect(await label()).toBe('Undo adding 2 articles');
    await value('reading.status', { keys: [A], status: 'finished' });
    expect(await label()).toBe('Undo marking 1 article finished');
    await value('reading.remove', { keys: [A], deletePages: false });
    expect(await label()).toBe('Undo removing 1 article');
    await value('reading.tag', { key: B, tags: ['nope'] });
    expect(await label()).toBe('Undo removing 1 article');
  });

  it('Undo of an add keeps articles opened, measured or changed since, and counts them', async () => {
    const C = 'https://c.example/opened';
    const D = 'https://d.example/noted';
    const E = 'https://e.example/untouched';
    // B has a title already: only its length can show it was measured.
    const r = await paste([A, `[Seen](${B})`, C, D, E].join('\n'));
    await value('reading.open', { key: C });
    open(B);
    await access(500);
    await value('reading.measure', {});
    await tagPage(e.db, { url: A }, ['mine'], { now: e.now });
    await e.db.pages.update(D, { note: 'n' });
    const done = await value('reading.undo', { id: r.undo });
    expect(done.summary).toBe('Undone. Kept 4 articles opened or changed since.');
    expect((await items()).map((i) => i.url).sort()).toEqual([A, B, C, D]);
    expect(await e.db.pages.get(E)).toBeUndefined();
  });

  it('Undo of an add keeps an article that was only opened', async () => {
    const r = await paste(A);
    await value('reading.open', { key: A });
    await value('reading.undo', { id: r.undo });
    expect(await items()).toMatchObject([{ url: A, status: 'reading' }]);
  });

  it('a tag removed and added again by hand is not taken off', async () => {
    await rust();
    await tagPage(e.db, { url: B, title: 'All about Rust' }, ['mine'], { now: e.now });
    await value('reading.prefs', { autoApply: true });
    for (const change of ['add', 'chip']) {
      if (change === 'chip') {
        await untagPage(e.db, B, 'rust', { now: e.now });
        await value('reading.prefs', { autoApply: false });
      }
      const r =
        change === 'add'
          ? await value('reading.add', { keys: [B] })
          : await value('reading.tag', { key: B, tags: ['rust'] });
      await untagPage(e.db, B, 'rust', { now: e.now });
      await tagPage(e.db, { url: B }, ['rust'], { now: e.now });
      const done = await value('reading.undo', { id: r.undo });
      expect(done.summary).toContain('kept');
      expect(await tagNames(B)).toEqual(['mine', 'rust']);
    }
  });

  it('keeps an article opened while the add was still going', async () => {
    const deps = { db: e.db, now: e.now, isPrivate: () => false };
    const r = await addToReading(deps, [{ url: A }]);
    await markOpened(deps, A);
    await sealReadingUndo(deps, r.undoId as string);
    await undoReading(deps, r.undoId as string);
    expect((await e.db.reading.get(A))?.status).toBe('reading');
  });

  it('keeps a page it made that got a note while the add was still going', async () => {
    const deps = { db: e.db, now: e.now, isPrivate: () => false };
    const r = await addToReading(deps, [{ url: A }]);
    await e.db.pages.update(A, { note: 'typed meanwhile' });
    await sealReadingUndo(deps, r.undoId as string);
    await undoReading(deps, r.undoId as string);
    expect((await e.db.pages.get(A))?.note).toBe('typed meanwhile');
    expect(await e.db.reading.count()).toBe(0);
  });

  it('Undo of "add and close" takes the articles off and keeps the bookmarked pages', async () => {
    const tab = open(A);
    open('https://front.test/', 'front', true);
    const r = await value('reading.add', { tabIds: [tab.id], close: true });
    const done = await value('reading.undo', { id: r.undo });
    expect(done.summary).toBe('Undone.');
    expect(await e.db.reading.count()).toBe(0);
    expect((await e.db.pages.get(A))?.bookmarkId).toBeDefined();
  });

  it('Undo of a status keeps what was read since', async () => {
    await paste(A);
    const { undo } = await value('reading.status', { keys: [A], status: 'finished' });
    await value('reading.open', { key: A });
    await value('reading.undo', { id: undo });
    expect(await e.db.reading.get(A)).toMatchObject({ status: 'unread' });
    expect((await e.db.reading.get(A))?.openedAt).toBeDefined();
    expect((await e.db.reading.get(A))?.finishedAt).toBeUndefined();
  });

  const store = () => ({ db: e.db, now: e.now, isPrivate: () => false });

  it('Undo of a removal does not write over a row that is back, as an import leaves it', async () => {
    await paste(A);
    const r = await value('reading.remove', { keys: [A], deletePages: false });
    await e.db.reading.put({ key: A, status: 'finished', addedAt: 1 });
    const done = await value('reading.undo', { id: r.undo });
    expect(done.summary).toBe('Nothing was undone: kept 1 article opened or changed since.');
    expect((await e.db.reading.get(A))?.status).toBe('finished');
  });

  it('Undo of a status keeps an article whose status has changed again', async () => {
    await paste(A);
    await value('reading.status', { keys: [A], status: 'finished' });
    const r = await value('reading.status', { keys: [A], status: 'unread' });
    await value('reading.open', { key: A });
    const done = await value('reading.undo', { id: r.undo });
    expect(done.summary).toBe('Nothing was undone: kept 1 article opened or changed since.');
    expect((await e.db.reading.get(A))?.status).toBe('reading');
  });

  it('sealing an older change leaves the newer one unsealed', async () => {
    const first = await addToReading(store(), [{ url: A }]);
    await addToReading(store(), [{ url: B }]);
    await sealReadingUndo(store(), first.undoId as string);
    expect((await readReadingUndo(e.db))?.seen).toBeUndefined();
  });

  it('an old id undoes nothing', async () => {
    const first = await paste(A);
    await paste(B);
    const done = await value('reading.undo', { id: first.undo });
    expect(done.summary).toContain('nothing left');
    expect(await items()).toHaveLength(2);
  });

  it('keeps a tag it created that another page uses by now', async () => {
    await sites.create({ pattern: 'a.example', defaultTags: ['fresh'] });
    await value('reading.prefs', { autoApply: true });
    const r = await paste(A);
    await tagPage(e.db, { url: 'https://c.example/p' }, ['fresh'], { now: e.now });
    await value('reading.undo', { id: r.undo });
    expect(await tagNames('https://c.example/p')).toEqual(['fresh']);
  });

  it('never restores a page whose site turned private, purge run or not', async () => {
    await paste(B);
    await e.db.excerpts.put({ key: B, text: 'x', capturedAt: 1 });
    const { undo } = await value('reading.remove', { keys: [B], deletePages: true });
    await sites.create({ pattern: 'b.example', private: true });
    await value('reading.undo', { id: undo });
    expect(await e.db.pages.get(B)).toBeUndefined();
    expect(await e.db.reading.count()).toBe(0);
    expect(await e.db.excerpts.count()).toBe(0);
  });

  it('a page saved again since keeps what it gained, and newer text', async () => {
    await paste(B);
    await e.db.pages.update(B, { note: 'old note' });
    await e.db.excerpts.put({ key: B, text: 'old', capturedAt: 1 });
    const { undo } = await value('reading.remove', { keys: [B], deletePages: true });
    await vi.waitFor(async () => expect(await e.db.excerpts.count()).toBe(0));
    await tagPage(e.db, { url: B, title: 'Again' }, ['new'], { now: e.now });
    await e.db.excerpts.put({ key: B, text: 'newer', capturedAt: 2 });
    await value('reading.undo', { id: undo });
    expect(await e.db.pages.get(B)).toMatchObject({ title: 'Again', note: 'old note' });
    expect(await tagNames(B)).toEqual(['new']);
    expect((await e.db.excerpts.get(B))?.text).toBe('newer');
  });

  it('a private window cannot add', async () => {
    const tab = open(A);
    // The popup was opened over a private window.
    const asker = open('https://front.test/', 'front', true);
    e.api.fake.setIncognito(asker.id, true);
    const r = await call('reading.add', { tabIds: [tab.id] }, popup);
    expect(r).toMatchObject({ ok: true, value: { added: 0 } });
    expect(await e.db.reading.count()).toBe(0);
  });

  it('a tab that moved on while it was read says nothing about the article', async () => {
    await paste(A);
    open(A);
    await access(900, 0, 'Elsewhere', B);
    expect((await value('reading.measure', {})).changed).toBe(false);
    expect((await items())[0]?.words).toBeUndefined();
  });

  it('"add and close" leaves alone a tab that was not queued', async () => {
    await sites.create({ pattern: 'secret.test', private: true });
    const tabs = [open(A), open(SECRET)];
    open('https://front.test/', 'front', true);
    const r = await value('reading.add', { tabIds: tabs.map((t) => t.id), close: true });
    expect(r.summary).toContain('closed 1 tab');
    expect(r.summary).not.toContain('left open');
  });
});

describe('an add that is still running', () => {
  const links = Array.from({ length: 30 }, (_, i) => `https://a.example/${i}`);
  const deps = () => ({ db: e.db, now: e.now, isPrivate: () => false });

  it('an Undo queued behind it takes everything back', async () => {
    const request = e.locks.request.bind(e.locks);
    let queued: Promise<{ kept: number }> | undefined;
    vi.spyOn(e.locks, 'request').mockImplementation((name, fn) => {
      const run = request(name, fn);
      if (name === DATA_LOCK) {
        queued ??= request(name, async () =>
          undoReading(deps(), (await readReadingUndo(e.db))?.id as string)
        );
      }
      return run;
    });
    await paste(links.join('\n'));
    expect(await queued).toMatchObject({ kept: 0 });
    expect(await e.db.reading.count()).toBe(0);
  });

  it('an Undo queued behind a clicked suggestion takes its tag back', async () => {
    await paste(A);
    await e.db.reading.update(A, { suggested: [{ name: 'rust' }] });
    const request = e.locks.request.bind(e.locks);
    let queued: Promise<{ kept: number }> | undefined;
    vi.spyOn(e.locks, 'request').mockImplementation((name, fn) => {
      const run = request(name, fn);
      if (name === DATA_LOCK) {
        queued ??= request(name, async () =>
          undoReading(deps(), (await readReadingUndo(e.db))?.id as string)
        );
      }
      return run;
    });
    await value('reading.tag', { key: A, tags: ['rust'] });
    expect(await queued).toMatchObject({ kept: 0 });
    expect(await tagNames(A)).toEqual([]);
  });

  it('the length read while adding does not count as a change since', async () => {
    await e.api.permissions.request({ origins: ['<all_urls>'] });
    const tab = open(A);
    e.api.fake.completeLoad(tab.id);
    e.api.fake.setInjectionHandler(async () => [
      { result: { href: A, words: 900, progress: 0, title: 't' } },
    ]);
    const r = await value('reading.add', { tabIds: [tab.id] });
    expect((await e.db.reading.get(A))?.words).toBe(900);
    expect((await value('reading.undo', { id: r.undo })).summary).toBe('Undone.');
  });

  it('offers no Undo until "add and close" has finished', async () => {
    const tab = open(A);
    open('https://front.test/', 'front', true);
    const create = e.api.bookmarks.create.bind(e.api.bookmarks);
    const during: unknown[] = [];
    vi.spyOn(e.api.bookmarks, 'create').mockImplementation(async (args) => {
      during.push((await value('reading.list', {})).undo);
      return create(args);
    });
    const r = await value('reading.add', { tabIds: [tab.id], close: true });
    expect(during.length).toBeGreaterThan(0);
    expect(during.every((u) => u === undefined)).toBe(true);
    expect((await value('reading.list', {})).undo).toBe(r.undo);
  });

  it('a worker killed during an add leaves no Undo on offer, after a purge too', async () => {
    await addToReading(deps(), [{ url: A }, { url: B }]);
    expect((await value('reading.list', {})).undo).toBeUndefined();
    await sites.create({ pattern: 'b.example', private: true });
    await purgePrivateState({ api: e.api, sites, mru: e.mru, db: e.db, locks: e.locks });
    const after = await value('reading.list', {});
    expect(after.undo).toBeUndefined();
    expect(after.undoLabel).toBeUndefined();
  });
});

describe('suggestions follow the tags', () => {
  const suggested = async () => (await items())[0]?.suggested;
  const clock = () => ({ now: e.now });
  beforeEach(async () => {
    await tagPage(e.db, { url: 'https://c.example/p' }, ['rust'], clock());
    await paste(`[All about Rust](${A})`);
    expect(await suggested()).toEqual(['rust']);
  });

  it('a renamed tag is suggested by its new name, and the old name is never recreated', async () => {
    await renameTag(e.db, 'rust', 'rustlang', clock());
    expect(await suggested()).toEqual(['rustlang']);
    const stale = await value('reading.tag', { key: A, tags: ['rust'] });
    expect(stale.summary).toBe('That tag was renamed or deleted. Nothing was added.');
    expect((await e.db.tags.toArray()).map((t) => t.name)).toEqual(['rustlang']);
    await value('reading.tag', { key: A, tags: ['rustlang'] });
    expect(await tagNames(A)).toEqual(['rustlang']);
  });

  it('a deleted tag is no longer suggested, and a click does not bring it back', async () => {
    await applyChange(e.db, { op: 'delete', name: 'rust', scope: 'only' }, e.now());
    expect(await suggested()).toEqual([]);
    await value('reading.tag', { key: A, tags: ['rust'] });
    expect(await e.db.tags.count()).toBe(0);
  });

  it('follows a tag merged into another', async () => {
    await tagPage(e.db, { url: 'https://d.example/p' }, ['lang'], clock());
    await renameTag(e.db, 'rust', 'lang', clock());
    expect(await suggested()).toEqual(['lang']);
  });

  it('a suggestion for a tag that did not exist yet follows it once it does', async () => {
    await sites.create({ pattern: 'b.example', defaultTags: ['later'] });
    await paste(B);
    await tagPage(e.db, { url: 'https://d.example/p' }, ['later'], clock());
    await renameTag(e.db, 'later', 'sooner', clock());
    expect((await items()).find((i) => i.url === B)?.suggested).toEqual(['sooner']);
  });
});

describe('other delete paths', () => {
  const GROUP = '00000000-0000-4000-8000-000000000001';
  it('a stashed group short of a page says so when restored', async () => {
    await paste(`${A}\n${B}`);
    await e.db.stashedGroups.put({
      id: GROUP,
      title: 'Read',
      color: 'blue',
      pageKeys: [A, B],
      stashedAt: 1,
    });
    await value('reading.remove', { keys: [B], deletePages: true });
    open('https://front.test/', 'front', true);
    const r = await value('commands.run', { id: `restore-group:${GROUP}` }, popup);
    expect(r.summary).toBe('Restored group "Read" (1 tab) · 1 page is no longer saved');
  });

  it('says the tags and note go with a deleted page', async () => {
    await paste(A);
    const r = await value('reading.remove', { keys: [A], deletePages: true });
    expect(r.summary).toBe(
      'Removed 1 article and deleted the saved page with its tags and note. Any bookmark stays, so the page can come back without them.'
    );
  });
});

describe('merge Undo and Reading', () => {
  const tracked = `${B}?utm_source=x`;
  const deps = () => ({ api: e.api, db: e.db, locks: e.locks, now: e.now, isPrivate: () => false });
  const merge = async () => {
    const merged = await mergeDuplicates(deps() as never, [B, tracked]);
    return (merged as { undoId: string }).undoId;
  };

  it('leaves no record behind for the merged page, and Undo gives it back', async () => {
    await tagPage(e.db, { url: B }, ['k'], { now: e.now });
    await paste(`${B}\n${tracked}`);
    await value('reading.status', { keys: [tracked], status: 'finished' });
    const before = await e.db.reading.toArray();
    const undo = await merge();
    expect((await e.db.reading.toArray()).map((r) => r.key)).toEqual([B]);
    await undoMerge(deps() as never, undo);
    expect(await e.db.reading.toArray()).toEqual(before);
  });

  it('Undo of a merge does not write over a merged row that is back', async () => {
    await tagPage(e.db, { url: B }, ['k'], { now: e.now });
    await paste(tracked);
    const undo = await merge();
    await e.db.reading.put({ key: tracked, status: 'finished', addedAt: 1 });
    await undoMerge(deps() as never, undo);
    expect((await e.db.reading.get(tracked))?.status).toBe('finished');
  });

  it('keeps the place it gave the kept page once that was read since', async () => {
    await tagPage(e.db, { url: B }, ['k'], { now: e.now });
    await paste(tracked);
    const undo = await merge();
    await value('reading.status', { keys: [B], status: 'finished' });
    await undoMerge(deps() as never, undo);
    expect((await e.db.reading.get(B))?.status).toBe('finished');
    expect((await e.db.reading.get(tracked))?.status).toBe('unread');
  });

  const NOTHING = 'Nothing was undone: what it changed was merged or removed since.';

  it('Undo of an add says nothing was undone when a merge took the article', async () => {
    await tagPage(e.db, { url: B }, ['k'], { now: e.now });
    const added = await paste(tracked);
    await merge();
    expect((await value('reading.undo', { id: added.undo })).summary).toBe(NOTHING);
    expect(await e.db.reading.count()).toBe(1);
  });

  it('Undo of a removal says so too, when the page was merged away', async () => {
    await tagPage(e.db, { url: B }, ['k'], { now: e.now });
    await paste(tracked);
    const removed = await value('reading.remove', { keys: [tracked], deletePages: false });
    await merge();
    expect((await value('reading.undo', { id: removed.undo })).summary).toBe(NOTHING);
    expect(await e.db.reading.count()).toBe(0);
  });
});

describe('measuring', () => {
  const measure = async (words: number, progress: number) => {
    await e.api.permissions.request({ origins: ['<all_urls>'] });
    for (const t of await e.api.tabs.query({})) if (t.pendingUrl) e.api.fake.completeLoad(t.id);
    e.api.fake.setInjectionHandler(async (i) => [
      { result: { href: (await e.api.tabs.get(i.target.tabId)).url, words, progress, title: 't' } },
    ]);
    await value('reading.measure', {});
    return (await items())[0];
  };

  it('a clearly different reading replaces the old one; a near one never lowers it', async () => {
    await paste(A);
    await value('reading.open', { key: A });
    expect(await measure(9000, 1)).toMatchObject({ words: 9000, progress: 1 });
    expect(await measure(8000, 0.2)).toMatchObject({ words: 9000, progress: 1 });
    expect(await measure(100, 0.1)).toMatchObject({ words: 100, progress: 0.1 });
    const again = await measure(4000, 0);
    expect(again).toMatchObject({ words: 4000 });
    expect(again?.progress).toBeUndefined();
  });

  it('nothing scrolled says nothing about how far', async () => {
    await paste(A);
    await value('reading.open', { key: A });
    expect((await measure(100, 0))?.progress).toBeUndefined();
  });
});

describe('tag changes reach what the Undos hold', () => {
  const tracked = `${B}?utm_source=x`;
  const clock = () => ({ now: e.now });
  const removeA = async () => {
    await tagPage(e.db, { url: A }, ['rust'], clock());
    await paste(A);
    return (await value('reading.remove', { keys: [A], deletePages: true })).undo as string;
  };
  const tagLang = () => tagPage(e.db, { url: 'https://d.example/p' }, ['lang'], clock());
  /** As the Tags view does it: recorded, so it has an Undo. */
  const change = (c: TagChange) => applyChange(e.db, c, e.now(), { rules: [] });
  const merge = () => change({ op: 'rename', name: 'rust', to: 'lang' });

  const offered = (id: string) => async (names: string[]) => {
    const known = await e.db.tags.toArray();
    await e.db.reading.update(id, {
      suggested: names.map((name) => ({ name, id: known.find((t) => t.name === name)?.id })),
    });
  };
  const suggestedOn = async () => (await items())[0]?.suggested;
  const untag = () => undoChange(e.db, e.now(), []);

  it.each([
    { had: ['rust'] },
    { had: ['rust', 'lang'] },
    { had: ['lang'] },
  ])('Undo of a tag merge puts suggestions $had back', async ({ had }) => {
    await tagPage(e.db, { url: 'https://c.example/p' }, ['rust'], clock());
    await tagLang();
    await paste(A);
    await offered(A)(had);
    await merge();
    await untag();
    expect(await suggestedOn()).toEqual(had);
    await value('reading.tag', { key: A, tags: had.slice(0, 1) });
    expect(await tagNames(A)).toEqual(had.slice(0, 1));
  });

  it('Undo of a tag merge reaches the suggestions of an article held by an Undo', async () => {
    await tagPage(e.db, { url: 'https://c.example/p' }, ['rust'], clock());
    await tagLang();
    await paste(A);
    await offered(A)(['rust']);
    const removed = await value('reading.remove', { keys: [A], deletePages: false });
    await merge();
    await untag();
    await value('reading.undo', { id: removed.undo });
    expect(await suggestedOn()).toEqual(['rust']);
  });

  it('a removed page comes back with the tag its own was merged into', async () => {
    const undo = await removeA();
    await tagLang();
    await renameTag(e.db, 'rust', 'lang', clock());
    await value('reading.undo', { id: undo });
    expect(await tagNames(A)).toEqual(['lang']);
  });

  it.each([
    'the tag change first',
    'the removal first',
  ])('both Undone, %s: the page has its old tag', async (order) => {
    const undo = await removeA();
    await tagLang();
    await merge();
    const tagUndo = () => undoChange(e.db, e.now(), []);
    if (order === 'the tag change first') await tagUndo();
    await value('reading.undo', { id: undo });
    if (order === 'the removal first') await tagUndo();
    expect(await tagNames(A)).toEqual(['rust']);
  });

  it('a removed page does not come back holding a deleted tag', async () => {
    const undo = await removeA();
    await change({ op: 'delete', name: 'rust', scope: 'all' });
    await value('reading.undo', { id: undo });
    expect((await e.db.pages.get(A))?.tagIds).toEqual([]);
  });

  it('a row the Reading Undo puts back offers the tag under its new name', async () => {
    await tagPage(e.db, { url: 'https://c.example/p' }, ['rust'], clock());
    await paste(`[All about Rust](${A})`);
    const { undo } = await value('reading.remove', { keys: [A], deletePages: false });
    await tagLang();
    await merge();
    await value('reading.undo', { id: undo });
    expect((await items())[0]?.suggested).toEqual(['lang']);
  });

  it('a row a merge Undo puts back offers the tag under its new name', async () => {
    await tagPage(e.db, { url: 'https://c.example/p' }, ['rust'], clock());
    await tagPage(e.db, { url: B }, ['k'], clock());
    await paste(`[All about Rust](${tracked})`);
    const deps = { api: e.api, db: e.db, locks: e.locks, now: e.now, isPrivate: () => false };
    const merged = await mergeDuplicates(deps as never, [B, tracked]);
    await tagLang();
    await renameTag(e.db, 'rust', 'lang', clock());
    await undoMerge(deps as never, (merged as { undoId: string }).undoId);
    const offered = (await items()).find((i) => i.url === tracked)?.suggested;
    expect(offered).toContain('lang');
    expect(offered).not.toContain('rust');
  });

  it('a change that fails moves neither the suggestions nor what the Undo holds', async () => {
    await tagPage(e.db, { url: 'https://c.example/p' }, ['rust'], clock());
    await paste(`[All about Rust](${B})`);
    await removeA();
    await tagLang();
    const before = [await e.db.reading.toArray(), await e.db.meta.get('reading.undo')];
    e.db.meta.hook('creating', (_, row) => {
      if (row.key === UNDO_KEY) throw new Error('disk full');
    });
    await expect(merge()).rejects.toThrow('disk full');
    expect([await e.db.reading.toArray(), await e.db.meta.get('reading.undo')]).toEqual(before);
  });
});

describe('Tidy Undo of a page put in Reading since', () => {
  /** As a Tidy stash leaves a page it had no record of: tagged, bookmarked, and recorded. */
  async function tidied() {
    open(A, 'a', true);
    await tagPage(e.db, { url: A }, ['tidy'], { now: e.now });
    const mark = await e.api.bookmarks.create({ title: 'a', url: A });
    await e.db.pages.update(A, { bookmarkId: mark.id });
    await e.db.meta.put({
      key: TIDY_UNDO_KEY,
      value: {
        id: 't',
        sessionId: await getOrCreateSessionId(e.api),
        at: e.now(),
        pages: [
          {
            key: A,
            after: await e.db.pages.get(A),
            bookmark: { id: mark.id, title: 'a', url: A, parentId: mark.parentId },
          },
        ],
        tags: await e.db.tags.toArray(),
        groups: [],
      },
    });
    await value('reading.add', { keys: [A] });
  }
  const undo = () => undoTidyStash({ api: e.api, db: e.db, locks: e.locks, now: e.now }, 't');
  const allTags = async () => (await e.db.tags.toArray()).map((t) => t.name).sort();

  it('loses the tags and the bookmark Tidy gave it', async () => {
    await tidied();
    await undo();
    expect(await items()).toMatchObject([{ url: A, tags: [] }]);
    expect(await allTags()).toEqual([]);
    expect(await bookmarked(A)).toBe(0);
  });

  it('keeps a tag the person added since, and loses only those of Tidy', async () => {
    await tidied();
    await tagPage(e.db, { url: A }, ['mine'], { now: e.now });
    await undo();
    expect(await tagNames(A)).toEqual(['mine']);
    expect(await allTags()).toEqual(['mine']);
    expect(await bookmarked(A)).toBe(0);
  });

  it('is left alone, bookmark and tags, once it has a note', async () => {
    await tidied();
    await e.db.pages.update(A, { note: 'mine' });
    expect((await undo()).said).toContain('1 edited since, so kept');
    expect(await tagNames(A)).toEqual(['tidy']);
    expect(await bookmarked(A)).toBe(1);
  });
});

describe('a queued page and the rest of Tagged', () => {
  const queued = async () => (await items()).map((i) => i.url).sort();
  const openUrls = async () => (await e.api.tabs.query({})).map((t) => t.url || t.pendingUrl);
  const split = async () => {
    open('https://front.test/', 'front', true);
    const a = open(A);
    const b = open(B);
    e.api.fake.setSplitView([a.id, b.id]);
    return { a, b };
  };

  it('"add and close" on one pane of a split closes only the page it adds', async () => {
    const { a } = await split();
    const r = await value('reading.add', { tabIds: [a.id], close: true });
    expect(r.summary).toContain('closed 1 tab');
    expect(await openUrls()).toContain(B);
    expect(await openUrls()).not.toContain(A);
    expect(await queued()).toEqual([A]);
  });

  it('stashing both panes leaves the queued one in Reading', async () => {
    const { a, b } = await split();
    await value('reading.add', { tabIds: [a.id] });
    await value('stash.tabs', { tabIds: [b.id] });
    expect(await openUrls()).not.toContain(A);
    expect(await openUrls()).not.toContain(B);
    expect(await queued()).toEqual([A]);
  });

  it('"Shelve now" leaves it in Reading', async () => {
    open('https://front.test/', 'front', true);
    const a = open(A);
    await value('reading.add', { tabIds: [a.id] });
    await value('shelf.settings.set', { patch: { enabled: true } });
    await value('shelf.shelve', { tabId: a.id });
    expect(await openUrls()).not.toContain(A);
    expect(await queued()).toEqual([A]);
  });

  it('a suspended tab stays queued, is not measured, and can still be added and closed', async () => {
    open('https://front.test/', 'front', true);
    const a = open(A);
    await value('reading.add', { tabIds: [a.id] });
    expect(await value('tabs.suspend', { tabIds: [a.id] })).toMatchObject({ suspended: 1 });
    const now = (await e.api.tabs.query({})).find((t) => t.url === A);
    expect(now?.discarded).toBe(true);
    expect(await value('reading.measure', {})).toEqual({ changed: false });
    await value('reading.add', { tabIds: [now?.id], close: true });
    expect(await openUrls()).not.toContain(A);
    expect(await queued()).toEqual([A]);
  });

  it('merged, then made private: no Undo can bring it back to the queue', async () => {
    const tracked = `${B}?utm_source=x`;
    await tagPage(e.db, { url: B }, ['k'], { now: e.now });
    await paste(tracked);
    const deps = { api: e.api, db: e.db, locks: e.locks, now: e.now, isPrivate: () => false };
    const merged = await mergeDuplicates(deps as never, [B, tracked]);
    await sites.create({ pattern: 'b.example', private: true });
    await purgePrivateState({ api: e.api, sites, mru: e.mru, db: e.db, locks: e.locks });
    expect(await readMergeUndos(e.db)).toEqual([]);
    await undoMerge(deps as never, (merged as { undoId: string }).undoId);
    expect(await e.db.reading.count()).toBe(0);
  });

  it('Undo of a Tidy stash keeps a page put in Reading since', async () => {
    open(A, 'a', true);
    await tagPage(e.db, { url: A }, [], { now: e.now });
    const after = await e.db.pages.get(A);
    await e.db.meta.put({
      key: TIDY_UNDO_KEY,
      value: {
        id: 't',
        sessionId: await getOrCreateSessionId(e.api),
        at: e.now(),
        pages: [{ key: A, after }],
        tags: [],
        groups: [],
      },
    });
    await value('reading.add', { keys: [A] });
    await undoTidyStash({ api: e.api, db: e.db, locks: e.locks, now: e.now }, 't');
    expect(await queued()).toEqual([A]);
  });
});
