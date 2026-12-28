import type { Table } from 'dexie';
import { type ChromeApi, isBookmarkNotFound } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { loadScope, scopeOfNode } from '../bookmarks/scope';
import { retitleBookmark, TITLES_LOCK, titleTagsEnabled } from '../bookmarks/title-sync';
import { DATA_LOCK } from '../data/import';
import { mergePage } from '../data/merge';
import type { PageMeta, TaggedDb } from '../db';
import { carryReading, sameReading } from '../reading/store';
import type { ReadingRow } from '../reading/types';
import { ensureTaggedFolder } from '../stash/folder';
import { isHttpUrl } from '../url-key';
import { MERGE_UNDO_KEY, type MergedText } from './merge-undo-key';

/**
 * Duplicate saved pages (§7.13 archive health): records that differ only by http/https, `www.`, a
 * trailing slash or tracking parameters. Merging is the person's click, has Undo, and:
 *  - keeps every tag and every note (both texts when they differ);
 *  - keeps a bookmark: an extra one is removed only after the kept one is read back, only inside
 *    the Tagged folder, and only when nothing else points at it;
 *  - never involves adopted bookmarks (the person's own) or private sites.
 */
export { MERGE_UNDO_KEY };
const MAX_UNDO = 20;
const TRACKING = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid)$/i;

export function looseKey(url: string): string {
  try {
    const u = new URL(url);
    for (const name of [...u.searchParams.keys()]) {
      if (TRACKING.test(name)) u.searchParams.delete(name);
    }
    const host = u.host.replace(/^www\./, '');
    // A port of its own can serve two different things over http and https.
    const scheme = u.port ? u.protocol : '';
    return `${scheme}${host}${u.pathname.replace(/\/$/, '')}${u.search}${u.hash}`;
  } catch {
    return url;
  }
}

export interface HealthDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  isPrivate: (url: string) => boolean;
}

const eligible = (p: PageMeta, isPrivate: (url: string) => boolean) =>
  p.source === undefined && isHttpUrl(p.url) && !isPrivate(p.url) && !isPrivate(p.key);

export async function findDuplicatePages(deps: Pick<HealthDeps, 'db' | 'isPrivate'>) {
  const groups = new Map<string, PageMeta[]>();
  for (const p of await deps.db.pages.toArray()) {
    if (!eligible(p, deps.isPrivate)) continue;
    const key = looseKey(p.url);
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

/** Like `mergePage`, but a second note is added under the first instead of dropped. */
function mergeKeepingNotes(keep: PageMeta, other: PageMeta): PageMeta {
  const merged = mergePage(keep, other);
  const a = keep.note?.trim();
  const b = other.note?.trim();
  if (a && b && !a.includes(b)) merged.note = `${keep.note}\n\n${other.note}`;
  return merged;
}

interface RemovedBookmark {
  id: string;
  pageKey: string;
  parentId?: string;
  index?: number;
  title: string;
  url: string;
}

export interface MergeUndo {
  /** The removed pages' places in Reading, and the one the kept page was given. */
  reading?: { gone: ReadingRow[]; given?: ReadingRow };
  id: string;
  at: number;
  keeperBefore: PageMeta;
  merged: PageMeta;
  losers: PageMeta[];
  bookmarks: RemovedBookmark[];
  groups: Array<{ id: string; pageKeys: string[] }>;
  /** The saved text and summaries of the pages as they were, and what the kept one was given. */
  text?: MergedText;
  /** Set once Undo has put the records back, so running it again only finishes the bookmarks. */
  recordsDone?: boolean;
}

export async function readMergeUndos(db: TaggedDb): Promise<MergeUndo[]> {
  const raw = (await db.meta.get(MERGE_UNDO_KEY))?.value;
  return Array.isArray(raw) ? (raw as MergeUndo[]) : [];
}

const writeMergeUndos = async (db: TaggedDb, list: MergeUndo[]) => {
  if (list.length === 0) await db.meta.delete(MERGE_UNDO_KEY);
  else await db.meta.put({ key: MERGE_UNDO_KEY, value: list.slice(-MAX_UNDO) });
};

/** The live bookmark, `undefined` when it is gone; a transient failure rejects. */
export async function liveBookmark(api: ChromeApi, id: string | undefined) {
  if (id === undefined) return undefined;
  try {
    const node = await api.bookmarks.get(id);
    return node.url === undefined ? undefined : node;
  } catch (e) {
    if (isBookmarkNotFound(e)) return undefined;
    throw e;
  }
}

/** Whether something outside this merge still needs bookmark `id`. */
export async function bookmarkInUse(db: TaggedDb, id: string, merging: ReadonlySet<string>) {
  if ((await db.shelfLog.where('bookmarkId').equals(id).count()) > 0) return true;
  const groups = await db.stashedGroups.toArray();
  if (groups.some((g) => g.shelf?.tabs.some((t) => t.bookmarkId === id))) return true;
  const pointing = await db.pages.where('bookmarkId').equals(id).toArray();
  return pointing.some((p) => !merging.has(p.key));
}

export type MergeResult =
  | { status: 'merged'; undoId: string; summary: string; keptKey: string }
  | { status: 'refused'; summary: string };

export function mergeDuplicates(deps: HealthDeps, keys: string[]): Promise<MergeResult> {
  return deps.locks.request(STASH_LOCK, () =>
    deps.locks.request(DATA_LOCK, () => mergeLocked(deps, keys))
  );
}

async function mergeLocked(deps: HealthDeps, keys: string[]): Promise<MergeResult> {
  const { api, db } = deps;
  const refused = (summary: string): MergeResult => ({ status: 'refused', summary });
  // A page that asked "Leave site?" may wait for days: it only holds up a merge of that page.
  const busy = await db.pendingClose
    .filter((r) => !r.removing || keys.includes(r.normalisedUrl))
    .count();
  if (busy > 0) {
    return refused('A close is in progress. Try again in a moment.');
  }
  const pages = (await db.pages.bulkGet([...new Set(keys)])).flatMap((p) =>
    p && eligible(p, deps.isPrivate) ? [p] : []
  );
  if (pages.length < 2 || new Set(pages.map((p) => looseKey(p.url))).size !== 1) {
    return refused('Those pages are no longer duplicates.');
  }
  const live = new Map<string, boolean>();
  for (const p of pages) {
    const node = await liveBookmark(api, p.bookmarkId);
    live.set(p.key, !!node?.url && looseKey(node.url) === looseKey(p.url));
  }
  const score = (p: PageMeta) =>
    (live.get(p.key) ? 4 : 0) + (p.url.startsWith('https:') ? 2 : 0) + (p.tagIds.length ? 1 : 0);
  const [keeper, ...losers] = [...pages].sort(
    (a, b) => score(b) - score(a) || b.updatedAt - a.updatedAt
  ) as [PageMeta, ...PageMeta[]];
  // No verified bookmark to keep: point at whatever exists and remove nothing.
  let fallbackId: string | undefined;
  if (!live.get(keeper.key)) {
    for (const p of losers) {
      if (await liveBookmark(api, p.bookmarkId)) {
        fallbackId = p.bookmarkId;
        break;
      }
    }
  }

  const merging = new Set(pages.map((p) => p.key));
  const candidates: RemovedBookmark[] = [];
  if (live.get(keeper.key)) {
    const ctx = await loadScope(api, db);
    for (const p of losers) {
      const node = await liveBookmark(api, p.bookmarkId);
      if (!node?.url || node.id === keeper.bookmarkId || looseKey(node.url) !== looseKey(p.url)) {
        continue;
      }
      if ((await scopeOfNode(api, ctx, node)) !== 'tagged') continue;
      if (await bookmarkInUse(db, node.id, merging)) continue;
      candidates.push({
        id: node.id,
        pageKey: p.key,
        parentId: node.parentId,
        index: node.index,
        title: node.title,
        url: node.url,
      });
    }
  }

  // Tags and notes can change while the bookmarks are read (the popup takes neither lock), so
  // everything is decided from what the pages say inside the transaction that changes them.
  const written = await db.transaction(
    'rw',
    [db.pages, db.stashedGroups, db.meta, db.excerpts, db.summaries, db.reading],
    () => writeMerge(deps, [keeper, ...losers], candidates, fallbackId)
  );
  if (!written) return refused('Those pages changed just now. Try again.');
  const { undo, merged } = written;
  let stuck = false;
  for (const b of undo.bookmarks) {
    // Read the kept one again right before each removal.
    if (!(await liveBookmark(api, merged.bookmarkId))) break;
    try {
      await api.bookmarks.remove(b.id);
    } catch {
      stuck = true;
      break;
    }
  }
  await retitleKept(deps, merged);
  const summary = `Merged ${pages.length} saved pages into one`;
  return {
    status: 'merged',
    undoId: undo.id,
    keptKey: keeper.key,
    summary: stuck ? `${summary}. A bookmark could not be removed, so it is still there.` : summary,
  };
}

/** The record changes of a merge, from the pages as they are now. Runs inside one transaction. */
async function writeMerge(
  deps: HealthDeps,
  planned: [PageMeta, ...PageMeta[]],
  candidates: RemovedBookmark[],
  fallbackId: string | undefined
) {
  const { db } = deps;
  const now = await db.pages.bulkGet(planned.map((p) => p.key));
  const still = now.flatMap((p, i) =>
    p && eligible(p, deps.isPrivate) && looseKey(p.url) === looseKey(planned[i]?.url ?? '')
      ? [p]
      : []
  );
  if (still.length !== planned.length) return undefined;
  const [keeper, ...losers] = still as [PageMeta, ...PageMeta[]];
  const merged: PageMeta = {
    ...losers.reduce(mergeKeepingNotes, keeper),
    retrievals: Math.max(...still.map((p) => p.retrievals)),
    updatedAt: deps.now(),
  };
  if (fallbackId !== undefined) merged.bookmarkId = fallbackId;
  const byKey = new Map(losers.map((p) => [p.key, p]));
  const loserKeys = new Set(byKey.keys());
  const groups = (await db.stashedGroups.toArray()).filter((g) =>
    g.pageKeys.some((k) => loserKeys.has(k))
  );
  const undo: MergeUndo = {
    id: crypto.randomUUID(),
    at: deps.now(),
    keeperBefore: keeper,
    merged,
    losers,
    // Only while the records still point where they did when the bookmarks were checked.
    bookmarks:
      keeper.bookmarkId === planned[0].bookmarkId
        ? candidates.filter((b) => byKey.get(b.pageKey)?.bookmarkId === b.id)
        : [],
    groups: groups.map((g) => ({ id: g.id, pageKeys: g.pageKeys })),
    reading: await carryReading(db, [...loserKeys], keeper.key),
    text: await moveText(
      db,
      still.map((p) => p.key)
    ),
  };
  await writeMergeUndos(db, [...(await readMergeUndos(db)), undo]);
  await db.pages.put(merged);
  await db.pages.bulkDelete([...loserKeys]);
  for (const g of groups) {
    const pageKeys = [...new Set(g.pageKeys.map((k) => (loserKeys.has(k) ? keeper.key : k)))];
    await db.stashedGroups.update(g.id, { pageKeys });
  }
  return { undo, merged };
}

const present = <T>(rows: Array<T | undefined>) => rows.filter((r): r is T => r !== undefined);
const newest = <T>(rows: T[], at: (row: T) => number) =>
  rows.reduce<T | undefined>((best, r) => (!best || at(r) > at(best) ? r : best), undefined);

/** Gives the kept page (`keys[0]`) the newest text and summary any of the pages had. */
async function moveText(db: TaggedDb, keys: string[]): Promise<MergedText> {
  const keeper = keys[0] as string;
  const excerpts = present(await db.excerpts.bulkGet(keys));
  const summaries = present(await db.summaries.bulkGet(keys));
  const excerpt = newest(excerpts, (r) => r.capturedAt);
  const summary = newest(summaries, (r) => r.createdAt);
  const text: MergedText = { excerpts, summaries };
  if (excerpt) {
    text.keptExcerpt = { ...excerpt, key: keeper };
    await db.excerpts.put(text.keptExcerpt);
  }
  if (summary) {
    text.keptSummary = { ...summary, key: keeper };
    await db.summaries.put(text.keptSummary);
  }
  return text;
}

/**
 * Gives every page its own rows back. The kept page's row changes only while it is still the one
 * the merge gave it, so anything captured or summarised since stays.
 */
async function restoreRows<T extends { key: string; text: string }>(
  table: Table<T, string>,
  rows: T[],
  given: T | undefined,
  keeper: string
) {
  for (const row of rows) {
    if (row.key !== keeper && !(await table.get(row.key))) await table.put(row);
  }
  if (!given || (await table.get(keeper))?.text !== given.text) return;
  const own = rows.find((r) => r.key === keeper);
  if (own) await table.put(own);
  else await table.delete(keeper);
}

/** With `#tags` in titles on, makes the kept bookmark's title say what its record says. */
async function retitleKept(deps: HealthDeps, page: PageMeta): Promise<void> {
  const { api, db } = deps;
  if (!(await titleTagsEnabled(api))) return;
  await deps.locks.request(TITLES_LOCK, async () => {
    const current = (await db.pages.get(page.key)) ?? page;
    const node = await liveBookmark(api, current.bookmarkId);
    if (node) await retitleBookmark(deps, await loadScope(api, db), node, current);
  });
}

/** The kept page without what the merge added to it; anything changed since stays. */
function unmerge(current: PageMeta, { keeperBefore: was, merged }: MergeUndo): PageMeta {
  const added = new Set(merged.tagIds.filter((id) => !was.tagIds.includes(id)));
  const back = <K extends keyof PageMeta>(key: K) =>
    current[key] === merged[key] ? was[key] : current[key];
  let note = back('note');
  if (note === current.note && was.note && merged.note?.startsWith(was.note)) {
    const appended = merged.note.slice(was.note.length);
    if (appended) note = current.note?.replace(appended, '');
  }
  const out: PageMeta = {
    ...current,
    url: back('url'),
    title: back('title'),
    createdAt: back('createdAt'),
    updatedAt: back('updatedAt'),
    tagIds: current.tagIds.filter((id) => !added.has(id)),
    retrievals: current.retrievals - (merged.retrievals - was.retrievals),
  };
  const optional = {
    note,
    name: back('name'),
    bookmarkId: back('bookmarkId'),
    source: back('source'),
    quotes:
      JSON.stringify(current.quotes) === JSON.stringify(merged.quotes)
        ? was.quotes
        : current.quotes,
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value === undefined) delete out[key as keyof typeof optional];
    else Object.assign(out, { [key]: value });
  }
  return out;
}

/** A stashed group's keys with the merged-away pages back, keeping later changes to the group. */
function unmergeKeys(now: string[], before: string[], keeper: string, losers: Set<string>) {
  const asMerged = [...new Set(before.map((k) => (losers.has(k) ? keeper : k)))];
  if (now.join('\n') === asMerged.join('\n')) return before;
  const at = now.indexOf(keeper);
  // The person took the merged page out of the group since: nothing to put back.
  if (at < 0) return now;
  const back = before.filter((k) => losers.has(k) && !now.includes(k));
  const stays = before.includes(keeper);
  return [...now.slice(0, stays ? at + 1 : at), ...back, ...now.slice(at + 1)];
}

export interface UndoneMerge {
  summary: string;
  undone: boolean;
}

export function undoMerge(deps: HealthDeps, undoId: string): Promise<UndoneMerge> {
  return deps.locks.request(STASH_LOCK, () =>
    deps.locks.request(DATA_LOCK, () => undoMergeRecord(deps, undoId))
  );
}

/**
 * The caller holds `STASH_LOCK` and `DATA_LOCK`. `kept`: History's copy, for a merge that has left
 * the list of the last 20. It goes back in the list, which is where a half-done Undo is resumed.
 */
export async function undoMergeRecord(
  deps: HealthDeps,
  undoId: string,
  kept?: MergeUndo
): Promise<UndoneMerge> {
  const { api, db } = deps;
  let list = await readMergeUndos(db);
  if (kept && !list.some((u) => u.id === undoId)) list = [kept, ...list.slice(1 - MAX_UNDO)];
  const undo = list.find((u) => u.id === undoId);
  if (!undo) return { summary: 'There is nothing to undo.', undone: false };
  const save = (next: MergeUndo) =>
    writeMergeUndos(
      db,
      list.map((u) => (u.id === undoId ? next : u))
    );
  const record: MergeUndo = { ...undo, bookmarks: [...undo.bookmarks], recordsDone: true };
  // Records first (without their removed bookmark ids), so the bookmark events find them.
  if (!undo.recordsDone) {
    const removed = new Set(undo.bookmarks.map((b) => b.id));
    const losers = new Set(undo.losers.map((p) => p.key));
    const tables = [db.pages, db.stashedGroups, db.meta, db.excerpts, db.summaries, db.reading];
    await db.transaction('rw', tables, async () => {
      for (const p of undo.losers) {
        const existing = await db.pages.get(p.key);
        const back =
          p.bookmarkId !== undefined && removed.has(p.bookmarkId)
            ? { ...p, bookmarkId: undefined }
            : p;
        await db.pages.put(existing ? mergeKeepingNotes(existing, back) : back);
      }
      const current = await db.pages.get(undo.merged.key);
      if (current) await db.pages.put(unmerge(current, undo));
      for (const g of undo.groups) {
        const now = await db.stashedGroups.get(g.id);
        if (!now) continue;
        const pageKeys = unmergeKeys(now.pageKeys, g.pageKeys, undo.merged.key, losers);
        await db.stashedGroups.update(g.id, { pageKeys });
      }
      const keeper = undo.merged.key;
      const { text } = undo;
      // The row the kept page was given goes, unless it was read or marked since.
      const given = undo.reading?.given;
      if (given && sameReading(await db.reading.get(given.key), given)) {
        await db.reading.delete(given.key);
      }
      for (const row of undo.reading?.gone ?? []) {
        if (!(await db.reading.get(row.key))) await db.reading.put(row);
      }
      if (text) {
        await restoreRows(db.excerpts, text.excerpts, text.keptExcerpt, keeper);
        await restoreRows(db.summaries, text.summaries, text.keptSummary, keeper);
      }
      await save(record);
    });
  }
  for (const [i, b] of undo.bookmarks.entries()) {
    if (await liveBookmark(api, b.id)) {
      await db.pages.update(b.pageKey, { bookmarkId: b.id });
      continue;
    }
    const parent = b.parentId
      ? await api.bookmarks.get(b.parentId).catch(() => undefined)
      : undefined;
    const node = await api.bookmarks.create({
      parentId: parent?.id ?? (await ensureTaggedFolder(api, db)),
      title: b.title,
      url: b.url,
    });
    // Remembered at once: a second run must find it, not make another.
    record.bookmarks[i] = { ...b, id: node.id };
    await save(record);
    await db.pages.update(b.pageKey, { bookmarkId: node.id });
  }
  await retitleKept(deps, undo.keeperBefore);
  await writeMergeUndos(
    db,
    list.filter((u) => u.id !== undoId)
  );
  return { summary: 'Merge undone', undone: true };
}

export async function purgePrivateMergeUndo(db: TaggedDb, isPrivate: (url: string) => boolean) {
  const list = await readMergeUndos(db);
  const kept = list.filter(
    (u) => ![u.keeperBefore, ...u.losers].some((p) => isPrivate(p.url) || isPrivate(p.key))
  );
  if (kept.length !== list.length) await writeMergeUndos(db, kept);
}
