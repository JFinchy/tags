import type { Table } from 'dexie';
import { BOOKMARKS_ROOT_ID, type BookmarkNode, type ChromeApi } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { loadScope, scopeOfNode, walkBookmarks } from '../bookmarks/scope';
import { bookmarkInUse, liveBookmark } from '../context/duplicates';
import { DATA_LOCK } from '../data/import';
import { mergePage } from '../data/merge';
import type { PageMeta, TaggedDb } from '../db';
import { ensureTaggedFolder, getStoredTaggedFolderId } from '../stash/folder';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';

/**
 * Saved pages and bookmarks that were not opened for a long time (`tags-1k0r`). The person decides
 * about each one; nothing is archived or removed by itself.
 *
 * An archived page leaves the lists and is still found by a search. It is archived only as long as
 * nothing happened to it since: opening or tagging it brings it back, with nothing to keep in step.
 */
export const HALF_YEAR = 182 * 86_400_000;
export const YEAR = 365 * 86_400_000;
export const MAX_OLD = 200;
export const KEPT_BOOKMARKS_KEY = 'bookmarks.kept';
const MAX_KEPT = 5_000;

export type OldAction = 'keep' | 'archive' | 'remove' | 'back';

export interface OldDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  isPrivate: (url: string) => boolean;
}

export const isArchived = (page: PageMeta | undefined, lastUsed: number): boolean =>
  page?.archivedAt !== undefined && lastUsed <= page.archivedAt;

export interface OldPage {
  key: string;
  url: string;
  title: string;
  lastUsed: number;
  tags: string[];
}

/** Addresses open anywhere: whatever Tagged remembers, these are in use. */
async function openKeys(api: ChromeApi): Promise<Set<string>> {
  const tabs = await api.tabs.query({});
  return new Set(
    tabs.flatMap((t) => [t.url, t.pendingUrl].flatMap((u) => (u ? [safeKey(u)] : [])))
  );
}
const safeKey = (url: string) => {
  try {
    return normalisedKey(url);
  } catch {
    return url;
  }
};

export async function listOldPages(deps: OldDeps): Promise<{ pages: OldPage[]; total: number }> {
  const { api, db } = deps;
  const now = deps.now();
  const [pages, openings, reading, snoozes, tags, open] = await Promise.all([
    db.pages.toArray(),
    db.openings.toArray(),
    db.reading.toArray(),
    db.snoozes.toArray(),
    db.tags.toArray(),
    openKeys(api),
  ]);
  const openedAt = new Map(openings.map((o) => [o.key, o.entries.at(-1)?.at ?? 0]));
  const readingBy = new Map(reading.map((r) => [r.key, r]));
  // Waiting to come back is a decision of its own, and To read asks about its pages itself.
  const asleep = new Set(
    snoozes.flatMap((s) =>
      s.status === 'woken' || s.status === 'cancelled' ? [] : s.items.map((i) => safeKey(i.url))
    )
  );
  const nameOf = new Map(tags.map((t) => [t.id, t.name]));
  const old = pages.flatMap((p) => {
    // An adopted page is the person's own bookmark: those are asked about in setup.
    if (p.source === 'adopted' || !isHttpUrl(p.url) || deps.isPrivate(p.url)) return [];
    if (open.has(p.key) || asleep.has(p.key)) return [];
    const row = readingBy.get(p.key);
    if (row && row.status !== 'finished') return [];
    const lastUsed = Math.max(
      openedAt.get(p.key) ?? 0,
      p.updatedAt,
      p.createdAt,
      row?.openedAt ?? 0,
      row?.addedAt ?? 0
    );
    if (now - Math.max(lastUsed, p.keptAt ?? 0) < HALF_YEAR || isArchived(p, lastUsed)) return [];
    const names = p.tagIds.flatMap((id) => nameOf.get(id) ?? []).sort();
    return [{ key: p.key, url: p.url, title: p.name || p.title || p.url, lastUsed, tags: names }];
  });
  old.sort((a, b) => a.lastUsed - b.lastUsed || (a.key < b.key ? -1 : 1));
  return { pages: old.slice(0, MAX_OLD), total: old.length };
}

type Marks = Pick<PageMeta, 'archivedAt' | 'keptAt'>;
export interface GoneBookmark {
  parentId?: string;
  index?: number;
  title: string;
  url: string;
}
interface Text {
  key: string;
  text: string;
}
export type OldChange =
  | { op: 'mark'; key: string; url: string; before: Marks; after: Marks; made?: PageMeta }
  | {
      op: 'remove';
      key: string;
      url: string;
      page: PageMeta;
      reading?: { key: string };
      excerpt?: Text;
      summary?: Text;
      bookmark?: GoneBookmark;
    }
  | { op: 'bookmark'; key: string; url: string; bookmark: GoneBookmark };

function withMarks(page: PageMeta, marks: Marks): PageMeta {
  const { archivedAt: _a, keptAt: _k, ...rest } = page;
  return {
    ...rest,
    ...(marks.archivedAt === undefined ? {} : { archivedAt: marks.archivedAt }),
    ...(marks.keptAt === undefined ? {} : { keptAt: marks.keptAt }),
  };
}
const marksOf = (p: PageMeta): Marks => ({
  ...(p.archivedAt === undefined ? {} : { archivedAt: p.archivedAt }),
  ...(p.keptAt === undefined ? {} : { keptAt: p.keptAt }),
});
const sameMarks = (a: Marks, b: Marks) => a.archivedAt === b.archivedAt && a.keptAt === b.keptAt;

/** Writes the step that can be undone, together with the change or before it. */
export type Recorder = (changes: readonly OldChange[]) => Promise<unknown>;
const noRecord: Recorder = async () => undefined;

/** Keeps, archives or brings back. `updatedAt` stays: it says when the page was last used. */
export async function markPages(
  deps: Pick<OldDeps, 'db' | 'now' | 'isPrivate'>,
  keys: readonly string[],
  action: Exclude<OldAction, 'remove'>,
  record = noRecord
): Promise<OldChange[]> {
  const { db } = deps;
  const at = deps.now();
  return db.transaction('rw', db.pages, db.history, async () => {
    const pages = (await db.pages.bulkGet([...new Set(keys)])).flatMap((p) =>
      p && !deps.isPrivate(p.url) ? [p] : []
    );
    const changes = pages.map((p) => {
      const before = marksOf(p);
      const after: Marks = action === 'archive' ? { ...before, archivedAt: at } : { keptAt: at };
      return { op: 'mark' as const, key: p.key, url: p.url, before, after };
    });
    await db.pages.bulkPut(pages.map((p, i) => withMarks(p, changes[i]?.after ?? {})));
    await record(changes);
    return changes;
  });
}

/** Opening an archived page from Tagged brings it back, whether or not openings are counted. */
export async function bringBackOpened(
  deps: Pick<OldDeps, 'db' | 'now' | 'isPrivate'>,
  key: string
): Promise<void> {
  if ((await deps.db.pages.get(key))?.archivedAt !== undefined) {
    await markPages(deps, [key], 'back');
  }
}

/**
 * Takes saved pages out of Tagged. The bookmark goes along only when Tagged made it and nothing
 * else needs it. The caller holds `STASH_LOCK` and `DATA_LOCK`.
 */
async function removeLocked(
  deps: OldDeps,
  keys: readonly string[],
  record = noRecord
): Promise<{ changes: OldChange[]; stuck: number }> {
  const { api, db } = deps;
  const wanted = [...new Set(keys)];
  // A tab of that page is being saved and closed right now.
  const closing = new Set((await db.pendingClose.toArray()).map((r) => r.normalisedUrl));
  const pages = (await db.pages.bulkGet(wanted)).flatMap((p) =>
    p && p.source !== 'adopted' && !deps.isPrivate(p.url) && !closing.has(p.key) ? [p] : []
  );
  const going = new Set(pages.map((p) => p.key));
  const ctx = await loadScope(api, db);
  const ours = new Map<string, { id: string; bookmark: GoneBookmark }>();
  for (const p of pages) {
    const node = await liveBookmark(api, p.bookmarkId);
    if (!node?.url || (await scopeOfNode(api, ctx, node)) !== 'tagged') continue;
    if (await bookmarkInUse(db, node.id, going)) continue;
    const { id, parentId, index, title, url } = node;
    ours.set(p.key, {
      id,
      bookmark: {
        title,
        url,
        ...(parentId === undefined ? {} : { parentId }),
        ...(index === undefined ? {} : { index }),
      },
    });
  }
  const tables = [db.pages, db.reading, db.excerpts, db.summaries];
  const changes = await db.transaction('rw', [...tables, db.history], async () => {
    const out: OldChange[] = [];
    for (const { key } of pages) {
      // As it is now: it may have been tagged while the bookmarks were read.
      const page = await db.pages.get(key);
      if (!page) continue;
      const reading = await db.reading.get(key);
      const excerpt = await db.excerpts.get(key);
      const summary = await db.summaries.get(key);
      const bookmark = ours.get(key)?.bookmark;
      out.push({
        op: 'remove',
        key,
        url: page.url,
        page,
        ...(reading ? { reading } : {}),
        ...(excerpt ? { excerpt } : {}),
        ...(summary ? { summary } : {}),
        ...(bookmark ? { bookmark } : {}),
      });
      for (const table of tables) await (table as Table<unknown, string>).delete(key);
    }
    await record(out);
    return out;
  });
  let stuck = 0;
  for (const c of changes) {
    const id = ours.get(c.key)?.id;
    if (id)
      await api.bookmarks.remove(id).catch(() => {
        stuck += 1;
      });
  }
  return { changes, stuck };
}

export const removePages = (deps: OldDeps, keys: readonly string[], record = noRecord) =>
  deps.locks.request(STASH_LOCK, () =>
    deps.locks.request(DATA_LOCK, () => removeLocked(deps, keys, record))
  );

/** Puts a bookmark back where it was, or at the end of `fallback` when that folder is gone. */
async function putBack(
  api: ChromeApi,
  b: GoneBookmark,
  fallback: () => Promise<string | undefined>
) {
  const parent = b.parentId
    ? await api.bookmarks.get(b.parentId).catch(() => undefined)
    : undefined;
  const parentId = parent && parent.url === undefined ? parent.id : await fallback();
  const size = parent ? (await api.bookmarks.getChildren(parent.id)).length : 0;
  return api.bookmarks.create({
    title: b.title,
    url: b.url,
    ...(parentId === undefined ? {} : { parentId }),
    ...(parent && b.index !== undefined ? { index: Math.min(b.index, size) } : {}),
  });
}

/** One step back, or forward again. The caller holds `STASH_LOCK` and `DATA_LOCK`. */
export async function applyOldChange(
  deps: OldDeps,
  change: OldChange,
  back: boolean
): Promise<{ done: true; change?: OldChange } | { done: false; note: string }> {
  const { api, db } = deps;
  if (change.op === 'mark') {
    const [from, to] = back ? [change.after, change.before] : [change.before, change.after];
    return db.transaction('rw', db.pages, async () => {
      const page = await db.pages.get(change.key);
      if (!page && !back && change.made) {
        await db.pages.put(withMarks(change.made, to));
        return { done: true as const };
      }
      if (!page || !sameMarks(marksOf(page), from)) {
        return { done: false as const, note: 'That page changed since.' };
      }
      // It was made only to be archived, and holds nothing else.
      const untouched = page.tagIds.length === 0 && !page.note && !page.name && !page.quotes;
      if (back && change.made && untouched) await db.pages.delete(page.key);
      else await db.pages.put(withMarks(page, to));
      return { done: true as const };
    });
  }
  if (change.op === 'bookmark') {
    if (back) {
      if (await liveBookmark(api, change.key)) return { done: true };
      await putBack(api, change.bookmark, async () => undefined);
      return { done: true };
    }
    const [node] = (await api.bookmarks.search({ url: change.bookmark.url })).filter(
      (n) => n.parentId === change.bookmark.parentId && n.title === change.bookmark.title
    );
    if (!node) return { done: false, note: 'That bookmark is no longer there.' };
    await api.bookmarks.remove(node.id);
    return { done: true };
  }
  if (!back) {
    const { changes } = await removeLocked(deps, [change.key]);
    return changes[0]
      ? { done: true, change: changes[0] }
      : { done: false, note: 'That page is no longer there.' };
  }
  const { bookmarkId, ...bare } = change.page;
  // Without a bookmark of ours to put back, the record points where it did.
  const page: PageMeta = change.bookmark ? bare : change.page;
  const tables = [db.pages, db.reading, db.excerpts, db.summaries];
  await db.transaction('rw', tables, async () => {
    const now = await db.pages.get(change.key);
    await db.pages.put(now ? mergePage(now, page) : page);
    const rows: Array<[Table<{ key: string }, string>, { key: string } | undefined]> = [
      [db.reading as never, change.reading],
      [db.excerpts as never, change.excerpt],
      [db.summaries as never, change.summary],
    ];
    for (const [table, row] of rows) {
      if (row && !(await table.get(row.key))) await table.put(row);
    }
  });
  if (change.bookmark && !(await liveBookmark(api, (await db.pages.get(change.key))?.bookmarkId))) {
    const node = await putBack(api, change.bookmark, () => ensureTaggedFolder(api, db));
    await db.pages.update(change.key, { bookmarkId: node.id });
  }
  return { done: true };
}

export interface OldBookmark {
  id: string;
  url: string;
  title: string;
  /** The folder it is in. */
  folder: string;
  /** Absent: Chrome never saw it opened. */
  lastUsed?: number;
}

const readKept = async (db: TaggedDb): Promise<Record<string, number>> => {
  const value = (await db.meta.get(KEPT_BOOKMARKS_KEY))?.value;
  return typeof value === 'object' && value !== null ? (value as Record<string, number>) : {};
};

/** The person's own bookmarks that were not opened for a year, or never. Reads no history. */
export async function listOldBookmarks(deps: OldDeps) {
  const { api, db } = deps;
  const now = deps.now();
  const taggedId = await getStoredTaggedFolderId(db);
  const roots = (await api.bookmarks.getChildren(BOOKMARKS_ROOT_ID)).filter(
    // Set by an organization: nobody can change those.
    (n) => n.folderType !== 'managed'
  );
  const seen = new Set<string>();
  const nodes: BookmarkNode[] = [];
  for (const r of roots) nodes.push(...(await walkBookmarks(api, r.id, taggedId, seen)));
  const [kept, open, openings, pages] = await Promise.all([
    readKept(db),
    openKeys(api),
    db.openings.toArray(),
    db.pages.toArray(),
  ]);
  const openedAt = new Map(openings.map((o) => [o.key, o.entries.at(-1)?.at ?? 0]));
  const pageBy = new Map(pages.map((p) => [p.key, p]));
  const names = new Map<string, string>();
  const never: OldBookmark[] = [];
  const year: OldBookmark[] = [];
  for (const n of nodes) {
    if (!isHttpUrl(n.url) || deps.isPrivate(n.url)) continue;
    const key = safeKey(stripCredentials(n.url));
    if (open.has(key) || now - (Object.hasOwn(kept, n.id) ? (kept[n.id] ?? 0) : 0) < YEAR) continue;
    if (pageBy.get(key)?.archivedAt !== undefined) continue;
    const lastUsed = Math.max(n.dateLastUsed ?? 0, openedAt.get(key) ?? 0);
    // A new one was not opened again yet, which says nothing.
    if (now - Math.max(lastUsed, n.dateAdded ?? 0) < (lastUsed ? YEAR : HALF_YEAR)) continue;
    if (n.parentId && !names.has(n.parentId)) {
      names.set(
        n.parentId,
        (await api.bookmarks.get(n.parentId).catch(() => undefined))?.title ?? ''
      );
    }
    const row: OldBookmark = {
      id: n.id,
      url: n.url,
      title: n.title.trim() || n.url,
      folder: names.get(n.parentId ?? '') ?? '',
      ...(lastUsed ? { lastUsed } : {}),
    };
    (lastUsed ? year : never).push(row);
  }
  year.sort((a, b) => (a.lastUsed ?? 0) - (b.lastUsed ?? 0));
  return {
    never: never.slice(0, MAX_OLD),
    year: year.slice(0, MAX_OLD),
    total: { never: never.length, year: year.length },
  };
}

/** Keeps, archives or deletes bookmarks. Answers what changed; keeping one changes nothing. */
export async function changeBookmarks(
  deps: OldDeps,
  ids: readonly string[],
  action: 'keep' | 'archive' | 'remove',
  record = noRecord
): Promise<OldChange[]> {
  const { api, db } = deps;
  const at = deps.now();
  const taggedScope = await loadScope(api, db);
  const nodes: Array<BookmarkNode & { url: string }> = [];
  for (const id of new Set(ids)) {
    const node = await liveBookmark(api, id);
    if (!node || !isHttpUrl(node.url) || deps.isPrivate(node.url)) continue;
    if ((await scopeOfNode(api, taggedScope, node)) === 'tagged') continue;
    nodes.push({ ...node, url: node.url });
  }
  if (action === 'keep') {
    await db.transaction('rw', db.meta, async () => {
      const all = { ...(await readKept(db)), ...Object.fromEntries(nodes.map((n) => [n.id, at])) };
      const newest = Object.entries(all).sort((a, b) => b[1] - a[1]);
      await db.meta.put({
        key: KEPT_BOOKMARKS_KEY,
        value: Object.fromEntries(newest.slice(0, MAX_KEPT)),
      });
    });
    return [];
  }
  if (action === 'archive') {
    return db.transaction('rw', db.pages, db.history, async () => {
      const out: OldChange[] = [];
      for (const n of nodes) {
        const url = stripCredentials(n.url);
        const key = normalisedKey(url);
        const have = await db.pages.get(key);
        // No pointer to the bookmark: it is not one Tagged looks after.
        const made: PageMeta = {
          key,
          url,
          title: n.title.trim() || url,
          tagIds: [],
          createdAt: at,
          updatedAt: at,
          retrievals: 0,
        };
        const before = have ? marksOf(have) : {};
        const after: Marks = { ...before, archivedAt: at };
        await db.pages.put(withMarks(have ?? made, after));
        out.push({ op: 'mark', key, url, before, after, ...(have ? {} : { made }) });
      }
      await record(out);
      return out;
    });
  }
  const planned = nodes.map(({ id, parentId, index, title, url }) => ({
    op: 'bookmark' as const,
    key: id,
    url,
    bookmark: {
      title,
      url,
      ...(parentId === undefined ? {} : { parentId }),
      ...(index === undefined ? {} : { index }),
    },
  }));
  // Before the first one goes: undoing leaves alone what is still there.
  if (planned.length > 0) await record(planned);
  const out: OldChange[] = [];
  for (const change of planned) {
    const gone = await api.bookmarks.remove(change.key).then(
      () => true,
      () => false
    );
    if (gone) out.push(change);
  }
  return out;
}
