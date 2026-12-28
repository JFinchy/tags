/**
 * Every write to the reading queue goes through this file, so a later sync (Chrome's reading list,
 * NotebookLM) has one place to watch.
 *
 * Safety: nothing here touches a tab or a bookmark. A page record is created only for a page that
 * has none, is never retitled, and only ever GAINS tags. Each change leaves one Undo record that
 * takes back exactly what it added, so later edits of the person's survive it: an article opened,
 * measured or changed since is kept as it is. Only what the person did writes a record.
 */
import type { PageMeta, TaggedDb } from '../db';
import { holdsNothing, mergeQuotes } from '../quotes/quotes';
import type { ExcerptRow, SummaryRow } from '../search/store';
import { isPersonalised } from '../tags/names';
import { tagPage } from '../tags/tags';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import { READING_UNDO_KEY, type ReadingRow, type ReadingStatus } from './types';

export interface ReadingDeps {
  db: TaggedDb;
  now: () => number;
  isPrivate: (url: string) => boolean;
}

export { READING_UNDO_KEY };

export interface ReadingUndo {
  id: string;
  /** What the person did, to name it on the button. */
  kind: 'add' | 'remove' | 'status' | 'tag';
  /** The status a status change wrote. */
  status?: ReadingStatus;
  /** Each article as an add or a tagging left it (`stateOf`). */
  seen?: Record<string, string>;
  /** Each row as it was; null: there was none. */
  rows: Array<[string, ReadingRow | null]>;
  /** Page records this change made. */
  created: string[];
  /** Page records this change deleted, with the text that goes when a page does. */
  removed: PageMeta[];
  excerpts: ExcerptRow[];
  summaries: SummaryRow[];
  /** Tag ids this change put on pages, and the tags that did not exist before it. */
  tagged: Array<{ key: string; ids: string[] }>;
  newTags: string[];
}

const emptyUndo = (kind: ReadingUndo['kind']): ReadingUndo => ({
  id: crypto.randomUUID(),
  kind,
  rows: [],
  created: [],
  removed: [],
  excerpts: [],
  summaries: [],
  tagged: [],
  newTags: [],
});

export const writeTx = <T>(db: TaggedDb, work: () => Promise<T>) =>
  db.transaction('rw', [db.tags, db.pages, db.reading, db.meta, db.excerpts, db.summaries], work);

export async function readReadingUndo(db: TaggedDb): Promise<ReadingUndo | undefined> {
  return (await db.meta.get(READING_UNDO_KEY))?.value as ReadingUndo | undefined;
}

const keepUndo = (db: TaggedDb, undo: ReadingUndo) =>
  db.meta.put({ key: READING_UNDO_KEY, value: undo });

/** Everything about an article that reading it or editing it moves. Suggestions are not part. */
export const stateOf = (page: PageMeta | undefined, row?: ReadingRow) =>
  JSON.stringify([
    row && [row.words, row.progress, ...(row.keptAt === undefined ? [] : [row.keptAt])],
    page && [
      page.title,
      page.updatedAt,
      page.retrievals,
      page.bookmarkId,
      page.note,
      [...page.tagIds].sort(),
      ...(page.name === undefined ? [] : [page.name]),
    ],
  ]);

/** The articles of an add or a tagging, which Undo checks one by one. */
const sealed = (undo: ReadingUndo) =>
  undo.kind === 'add' ? undo.rows.map(([key]) => key) : undo.tagged.map((t) => t.key);

/**
 * Called once a change is complete, with whatever it did itself (tags, a first measurement, the
 * bookmark of "add and close"). Without this Undo cannot tell, and keeps the articles.
 */
export function sealReadingUndo(deps: ReadingDeps, id: string): Promise<void> {
  const { db } = deps;
  return writeTx(db, async () => {
    const undo = await readReadingUndo(db);
    if (!undo || undo.id !== id) return;
    const seen: Record<string, string> = {};
    for (const key of sealed(undo)) {
      const row = undo.kind === 'add' ? await db.reading.get(key) : undefined;
      seen[key] = stateOf(await db.pages.get(key), row);
    }
    await keepUndo(db, { ...undo, seen });
  });
}

/** An add or a tagging that was never sealed is not offered: it cannot tell what changed since. */
export const sealedOrNeedsNoSeal = (undo: ReadingUndo): boolean =>
  (undo.kind !== 'add' && undo.kind !== 'tag') || undo.seen !== undefined;

/** What the Undo button says. Nothing when the record has nothing left to take back. */
export function undoLabel(
  undo: ReadingUndo,
  tagName: (id: string) => string | undefined
): string | undefined {
  if (undo.kind === 'tag') {
    const names = undo.tagged.flatMap((t) => t.ids.flatMap((id) => tagName(id) ?? []));
    return names.length === 0 ? undefined : `Undo adding ${names.map((n) => `#${n}`).join(' ')}`;
  }
  const n = undo.rows.length;
  if (n === 0) return undefined;
  const articles = `${n} article${n === 1 ? '' : 's'}`;
  if (undo.kind === 'status') return `Undo marking ${articles} ${undo.status}`;
  return `Undo ${undo.kind === 'add' ? 'adding' : 'removing'} ${articles}`;
}

export interface Incoming {
  url: string;
  title?: string;
}

export interface Added {
  added: string[];
  already: string[];
  private: number;
  unsupported: number;
  undoId?: string;
}

/** What a row holds besides where the reading stands: that starts again, the rest stays. */
function beyondReading(row: ReadingRow | undefined): Partial<ReadingRow> {
  if (!row) return {};
  const { openedAt: _o, finishedAt: _f, progress: _p, words: _w, keptAt: _k, ...rest } = row;
  const { suggested: _s, ...unknown } = rest;
  return unknown;
}

/** Puts pages in the queue, saving those Tagged has not saved yet. Never closes anything. */
export function addToReading(deps: ReadingDeps, incoming: readonly Incoming[]): Promise<Added> {
  const { db } = deps;
  return writeTx(db, async () => {
    const out: Added = { added: [], already: [], private: 0, unsupported: 0 };
    const undo = emptyUndo('add');
    const seen = new Set<string>();
    const at = deps.now();
    for (const item of incoming) {
      if (!isHttpUrl(item.url)) {
        out.unsupported += 1;
        continue;
      }
      const url = stripCredentials(item.url);
      const key = normalisedKey(url);
      if (seen.has(key)) continue;
      seen.add(key);
      const page = await db.pages.get(key);
      if (deps.isPrivate(url) || (page && deps.isPrivate(page.url))) {
        out.private += 1;
        continue;
      }
      if (await db.reading.get(key)) {
        // A row whose page is gone is not in the queue: give it its page back.
        if (page) {
          out.already.push(key);
          continue;
        }
      }
      if (!page) {
        await db.pages.add({
          key,
          url,
          title: item.title?.trim().slice(0, 2000) || url,
          tagIds: [],
          createdAt: at,
          updatedAt: at,
          retrievals: 0,
        });
        undo.created.push(key);
      }
      const stale = await db.reading.get(key);
      undo.rows.push([key, stale ?? null]);
      await db.reading.put({ ...beyondReading(stale), key, status: 'unread', addedAt: at });
      out.added.push(key);
    }
    if (out.added.length > 0) {
      await keepUndo(db, undo);
      out.undoId = undo.id;
    }
    return out;
  });
}

/**
 * Adds tags to pages in the queue (never removes one). With `undoId`, the change joins that Undo
 * (an add with its automatic tags is one step); without, it gets its own.
 */
export function tagReading(
  deps: ReadingDeps,
  changes: ReadonlyArray<{ key: string; names: readonly string[] }>,
  undoId?: string
): Promise<{ pages: string[]; undoId?: string }> {
  const { db } = deps;
  return writeTx(db, async () => {
    const current = await readReadingUndo(db);
    const undo = current && current.id === undoId ? current : emptyUndo('tag');
    const had = new Set((await db.tags.toCollection().primaryKeys()) as string[]);
    const pages: string[] = [];
    for (const { key, names } of changes) {
      const page = await db.pages.get(key);
      const row = await db.reading.get(key);
      if (!page || !row || deps.isPrivate(page.url) || names.length === 0) continue;
      const next = await tagPage(db, { url: page.url }, [...names], { now: deps.now });
      const ids = next.tagIds.filter((id) => !page.tagIds.includes(id));
      if (ids.length === 0) continue;
      pages.push(key);
      undo.tagged.push({ key, ids });
      for (const id of ids) if (!had.has(id) && !undo.newTags.includes(id)) undo.newTags.push(id);
    }
    if (pages.length === 0) return { pages };
    await keepUndo(db, undo);
    return { pages, undoId: undo.id };
  });
}

export function setReadingStatus(
  deps: ReadingDeps,
  keys: readonly string[],
  status: ReadingStatus
): Promise<{ changed: number; undoId?: string }> {
  const { db } = deps;
  return writeTx(db, async () => {
    const undo: ReadingUndo = { ...emptyUndo('status'), status };
    for (const row of await db.reading.bulkGet([...new Set(keys)])) {
      if (!row || row.status === status) continue;
      undo.rows.push([row.key, row]);
      const { finishedAt: _, ...rest } = row;
      await db.reading.put({
        ...rest,
        status,
        ...(status === 'finished' ? { finishedAt: deps.now() } : {}),
      });
    }
    if (undo.rows.length === 0) return { changed: 0 };
    await keepUndo(db, undo);
    return { changed: undo.rows.length, undoId: undo.id };
  });
}

/** Opening from Reading: unread becomes reading. A finished article stays finished. */
export function markOpened(deps: ReadingDeps, key: string): Promise<void> {
  const { db } = deps;
  return db.transaction('rw', db.reading, async () => {
    const row = await db.reading.get(key);
    if (!row) return;
    await db.reading.put({
      ...row,
      status: row.status === 'unread' ? 'reading' : row.status,
      openedAt: deps.now(),
    });
  });
}

/** Takes articles off the queue. The saved page stays unless `deletePages`; bookmarks always do. */
export function removeFromReading(
  deps: ReadingDeps,
  keys: readonly string[],
  deletePages: boolean
): Promise<{ removed: number; undoId?: string }> {
  const { db } = deps;
  return writeTx(db, async () => {
    const undo = emptyUndo('remove');
    for (const row of await db.reading.bulkGet([...new Set(keys)])) {
      if (!row) continue;
      undo.rows.push([row.key, row]);
      await db.reading.delete(row.key);
      const page = deletePages ? await db.pages.get(row.key) : undefined;
      if (page) {
        undo.removed.push(page);
        const excerpt = await db.excerpts.get(page.key);
        const summary = await db.summaries.get(page.key);
        if (excerpt) undo.excerpts.push(excerpt);
        if (summary) undo.summaries.push(summary);
        await db.pages.delete(page.key);
      }
    }
    if (undo.rows.length === 0) return { removed: 0 };
    await keepUndo(db, undo);
    return { removed: undo.rows.length, undoId: undo.id };
  });
}

/** A page this module made that nothing has been put on since. */
const untouched = (p: PageMeta) =>
  holdsNothing(p) && p.bookmarkId === undefined && p.retrievals === 0;

/** Whether the article has moved on from what the change being undone left. */
async function changedSince(db: TaggedDb, undo: ReadingUndo, key: string): Promise<boolean> {
  const page = await db.pages.get(key);
  if (undo.kind === 'tag') return page !== undefined && undo.seen?.[key] !== stateOf(page);
  const row = await db.reading.get(key);
  if (!row) return false;
  // An add writes unread and never opened: anything else is the person's reading.
  return (
    row.status !== 'unread' || row.openedAt !== undefined || undo.seen?.[key] !== stateOf(page, row)
  );
}

export interface Undone {
  undone: boolean;
  keys: string[];
  /** Articles left as they are, because they were opened or changed since. */
  kept: number;
  /** Whether any page, row or tag was actually changed: what it was may have been merged away. */
  changed: boolean;
}

/** Takes back the change with this id, once. Private pages are never brought back. */
export function undoReading(deps: ReadingDeps, id: string): Promise<Undone> {
  return writeTx(deps.db, async () => {
    const undo = await readReadingUndo(deps.db);
    if (!undo || undo.id !== id) return { undone: false, keys: [], kept: 0, changed: false };
    return takeBack(deps, undo);
  });
}

/** The same for a record History kept, however many changes came after it. */
export function takeBack(deps: ReadingDeps, undo: ReadingUndo): Promise<Undone> {
  const { db } = deps;
  return writeTx(db, async () => {
    let changed = false;
    const keys = new Set<string>();
    const kept = new Set<string>();
    if (undo.kind === 'add' || undo.kind === 'tag') {
      for (const key of sealed(undo)) if (await changedSince(db, undo, key)) kept.add(key);
    }
    for (const { key, ids } of undo.tagged) {
      const page = await db.pages.get(key);
      if (!page || kept.has(key)) continue;
      keys.add(key);
      changed ||= page.tagIds.some((t) => ids.includes(t));
      await db.pages.put({
        ...page,
        tagIds: page.tagIds.filter((t) => !ids.includes(t)),
        updatedAt: deps.now(),
      });
    }
    for (const tagId of undo.newTags) {
      const tag = await db.tags.get(tagId);
      if (tag && isPersonalised(tag)) continue;
      if ((await db.pages.where('tagIds').equals(tagId).count()) === 0) await db.tags.delete(tagId);
    }
    for (const page of undo.removed) {
      if (deps.isPrivate(page.url)) continue;
      keys.add(page.key);
      changed = true;
      const now = await db.pages.get(page.key);
      // Saved again since: what it has gained stays, what it had comes back.
      await db.pages.put(
        now
          ? {
              ...page,
              ...now,
              tagIds: [...new Set([...page.tagIds, ...now.tagIds])],
              note: now.note ?? page.note,
              quotes: mergeQuotes(page.quotes, now.quotes),
              bookmarkId: now.bookmarkId ?? page.bookmarkId,
              createdAt: Math.min(page.createdAt, now.createdAt),
              retrievals: Math.max(page.retrievals, now.retrievals),
            }
          : page
      );
    }
    for (const row of undo.excerpts) {
      if (!deps.isPrivate(row.key) && !(await db.excerpts.get(row.key))) await db.excerpts.put(row);
    }
    for (const row of undo.summaries) {
      if (!deps.isPrivate(row.key) && !(await db.summaries.get(row.key)))
        await db.summaries.put(row);
    }
    for (const [key, row] of undo.rows) {
      if (kept.has(key)) continue;
      keys.add(key);
      if (!row) {
        changed ||= (await db.reading.get(key)) !== undefined;
        await db.reading.delete(key);
      } else if (deps.isPrivate(key) || !(await db.pages.get(key))) continue;
      else {
        const now = await db.reading.get(key);
        if (!now) {
          changed = true;
          await db.reading.put(row);
        } else if (undo.kind !== 'status') kept.add(key);
        else if (now.status !== undo.status) kept.add(key);
        else {
          // Only the status goes back; what was read since stays.
          const { finishedAt: _, ...rest } = now;
          changed = true;
          await db.reading.put({
            ...rest,
            status: row.status,
            ...(row.finishedAt === undefined ? {} : { finishedAt: row.finishedAt }),
          });
        }
      }
    }
    for (const key of undo.created) {
      const page = await db.pages.get(key);
      if (!page || kept.has(key) || !untouched(page)) continue;
      changed = true;
      await db.pages.delete(key);
    }
    if ((await readReadingUndo(db))?.id === undo.id) await db.meta.delete(READING_UNDO_KEY);
    return { undone: true, keys: [...keys], kept: kept.size, changed };
  });
}

export interface ReadingEntry {
  row: ReadingRow;
  page: PageMeta;
}

/** The queue: rows whose page is saved and not private. */
export async function listReading(deps: ReadingDeps): Promise<ReadingEntry[]> {
  const rows = await deps.db.reading.toArray();
  const pages = await deps.db.pages.bulkGet(rows.map((r) => r.key));
  return rows.flatMap((row, i) => {
    const page = pages[i];
    return page && !deps.isPrivate(row.key) && !deps.isPrivate(page.url) ? [{ row, page }] : [];
  });
}

/** A site that turned private leaves the queue, and the Undo record forgets it. */
export function purgePrivateReading(
  db: TaggedDb,
  isPrivate: (url: string) => boolean
): Promise<void> {
  return writeTx(db, async () => {
    const keys = (await db.reading.toCollection().primaryKeys()) as string[];
    const pages = await db.pages.bulkGet(keys);
    const gone = keys.filter((key, i) => {
      const page = pages[i];
      return isPrivate(key) || (page !== undefined && isPrivate(page.url));
    });
    if (gone.length > 0) await db.reading.bulkDelete(gone);
    const undo = await readReadingUndo(db);
    if (!undo) return;
    const out = new Set(gone);
    const hidden = (key: string) => out.has(key) || isPrivate(key);
    await keepUndo(db, {
      ...undo,
      rows: undo.rows.filter(([key]) => !hidden(key)),
      created: undo.created.filter((key) => !hidden(key)),
      removed: undo.removed.filter((p) => !hidden(p.key) && !isPrivate(p.url)),
      excerpts: undo.excerpts.filter((r) => !hidden(r.key)),
      summaries: undo.summaries.filter((r) => !hidden(r.key)),
      tagged: undo.tagged.filter((t) => !hidden(t.key)),
      // Stays absent on a record that was never sealed.
      ...(undo.seen
        ? { seen: Object.fromEntries(Object.entries(undo.seen).filter(([key]) => !hidden(key))) }
        : {}),
    });
  });
}

/**
 * Saved pages merged, or a bookmark's address edited: the kept page takes the place in the queue
 * if it had none, and the pages that went lose theirs. Needs a `rw` transaction on `reading`.
 */
export async function carryReading(db: TaggedDb, from: readonly string[], to: string) {
  const gone = (await db.reading.bulkGet(from.filter((k) => k !== to))).flatMap((r) => r ?? []);
  await db.reading.bulkDelete(gone.map((r) => r.key));
  const [first] = gone;
  if (!first || (await db.reading.get(to))) return { gone };
  const given: ReadingRow = { ...first, key: to };
  await db.reading.put(given);
  return { gone, given };
}

/** Whether a row is still the one a merge gave: nothing opened, marked or read since. */
export const sameReading = (a: ReadingRow | undefined, b: ReadingRow) =>
  a !== undefined &&
  (['status', 'openedAt', 'finishedAt', 'progress', 'words', 'keptAt'] as const).every(
    (k) => a[k] === b[k]
  );
