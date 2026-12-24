/**
 * "Turn folder names into tags" (setup step 2): preview, then batches, then one Undo.
 *
 * It writes only IndexedDB: tags on the page records of bookmarks that are searchable. No bookmark
 * is created, renamed, moved or removed.
 *
 * State is in the `meta` table (no new table):
 *  - `folderTags.job`      where the work is, and which tags it created;
 *  - `folderTags.items`    the pages and tag names planned (gone once it ends);
 *  - `folderTags.batch.N`  what batch N really added.
 * A batch writes its pages, its tags, its record and the job in ONE transaction, so a worker that
 * dies leaves whole batches only. There is one Undo: applying again adds batches to the same record.
 *
 * Undo keeps whenever it is not sure. A page written, opened, put into Reading or summarised since
 * is left exactly as it is, and so is a tag renamed since. Otherwise the page gets back the tags
 * and the `updatedAt` it had, so that an import's Undo still recognises its own page.
 */
import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { loadSelection } from '../bookmarks/scope';
import { syncTitlesForPages } from '../bookmarks/title-sync';
import { readMergeUndos } from '../context/duplicates';
import { DATA_LOCK } from '../data/import';
import type { PageMeta, Tag, TaggedDb } from '../db';
import { pathTag } from '../import/plan';
import { readReadingUndo } from '../reading/store';
import type { SiteLookup } from '../sites/registry';
import { newTag } from '../tags';
import { type MadeTag, madeTag, removeUnusedMadeTags } from '../tags/made';
import { tagKey } from '../tags/names';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import { isGenericFolderName } from './generic-folders';
import { type WalkedFolder, walkFolders } from './walk';

export const FOLDER_BATCH = 200;
/** The importers' cap: these tags never take a page past it. */
export const MAX_TAGS = 20;

const PREFIX = 'folderTags.';
const JOB_KEY = 'folderTags.job';
const ITEMS_KEY = 'folderTags.items';
const BATCH_PREFIX = 'folderTags.batch.';

export interface FolderTagDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
}

export interface FolderProposal {
  folderId: string;
  /** Where the folder is, for the person to read. */
  folder: string;
  tag: string;
  /** Searchable pages directly in the folder. */
  pages: number;
  ticked: boolean;
}

export interface FolderChoice {
  folderId: string;
  tag: string;
}

export interface FolderTagCounts {
  /** Pages that were given a tag. */
  tagged: number;
  /** Tags put on pages. */
  added: number;
  /** Pages that could not take every tag (20 is the most). */
  full: number;
  /** Undo: pages given back as they were. */
  removed: number;
  /** Undo: pages left as they are, because they were used or changed since. */
  kept: number;
  /** Tagged, then their site became private: Undo no longer knows them. */
  left: number;
}

interface Item {
  key: string;
  url: string;
  names: string[];
  /** An earlier run tagged this page: it is not counted a second time. */
  again?: boolean;
}

interface Row {
  key: string;
  url: string;
  /** Finds the record again if its bookmark's address was edited since. */
  bookmarkId?: string;
  added: Array<{ id: string; key: string }>;
  /** `updatedAt` before and after, and the opens at the time. */
  before: number;
  at: number;
  retrievals: number;
  /** Already in Reading or summarised: not a sign of use since. */
  wanted: boolean;
}

interface Job {
  id: string;
  total: number;
  cursor: number;
  batches: number;
  status: 'running' | 'stopped' | 'done' | 'undoing';
  counts: FolderTagCounts;
  tags: MadeTag[];
}

export interface FolderTagState {
  id: string;
  status: Job['status'];
  done: number;
  total: number;
  counts: FolderTagCounts;
}

const state = (j: Job): FolderTagState => ({
  id: j.id,
  status: j.status,
  done: j.cursor,
  total: j.total,
  counts: j.counts,
});

const read = async <T>(db: TaggedDb, key: string): Promise<T | undefined> =>
  (await db.meta.get(key))?.value as T | undefined;
const batchKey = (n: number) => `${BATCH_PREFIX}${n}`;
const saveJob = (db: TaggedDb, job: Job) => db.meta.put({ key: JOB_KEY, value: job });
const exclusively = <T>(deps: FolderTagDeps, fn: () => Promise<T>): Promise<T> =>
  deps.locks.request(DATA_LOCK, fn);

export async function folderTagsStatus(deps: FolderTagDeps): Promise<FolderTagState | null> {
  const job = await read<Job>(deps.db, JOB_KEY);
  return job ? state(job) : null;
}

// ---- preview ----------------------------------------------------------------------------------

/** The folders the person has made searchable. */
async function searchableFolders(deps: FolderTagDeps): Promise<WalkedFolder[]> {
  const selection = await loadSelection(deps.api, deps.db);
  const chosen = new Set(selection.folderIds);
  return (await walkFolders(deps.api, deps.db)).filter(
    (f) => selection.all || f.ids.some((id) => chosen.has(id))
  );
}

/** The folder's bookmarks that are pages Tagged may tag: http(s), not private, once each. */
function pagesIn(deps: FolderTagDeps, folder: WalkedFolder): string[] {
  const keys = new Set<string>();
  for (const b of folder.bookmarks) {
    if (!isHttpUrl(b.url) || deps.sites.isPrivateUrl(b.url)) continue;
    keys.add(normalisedKey(stripCredentials(b.url)));
  }
  return [...keys];
}

/** The tag for a folder: its parents' names that mean something, then its own. */
function proposedTag(folder: WalkedFolder, containers: ReadonlySet<string>): string {
  const parents = folder.path.slice(0, -1).filter((title, i) => {
    return !containers.has(folder.ids[i] as string) && !isGenericFolderName(title);
  });
  return pathTag([...parents, folder.title]);
}

export async function previewFolderTags(deps: FolderTagDeps): Promise<FolderProposal[]> {
  await deps.sites.ready();
  const folders = await searchableFolders(deps);
  // The top of each path is one of Chrome's own folders.
  const containers = new Set(folders.map((f) => f.ids[0] as string));
  const out: FolderProposal[] = [];
  for (const folder of folders) {
    const pages = pagesIn(deps, folder).length;
    const tag = proposedTag(folder, containers);
    if (pages === 0) continue;
    out.push({
      folderId: folder.id,
      folder: folder.path.join(' / '),
      tag,
      pages,
      ticked: tag !== '' && !folder.container && !isGenericFolderName(folder.title),
    });
  }
  return out;
}

// ---- start ------------------------------------------------------------------------------------

/** The name the person gave, cleaned and held to the depth limit; '' when nothing is left. */
export const cleanFolderTag = (raw: string): string => pathTag(raw.split('/'));

export type FolderStartResult =
  | { ok: true; state: FolderTagState }
  | { ok: false; error: 'nothing' | 'unfinished'; message: string };

async function plan(deps: FolderTagDeps, choices: readonly FolderChoice[]): Promise<Item[]> {
  const chosen = new Map(choices.map((c) => [c.folderId, cleanFolderTag(c.tag)]));
  const wanted = new Map<string, Map<string, string>>();
  for (const folder of await searchableFolders(deps)) {
    const name = chosen.get(folder.id);
    if (!name) continue;
    for (const key of pagesIn(deps, folder)) {
      const names = wanted.get(key) ?? new Map<string, string>();
      if (!names.has(tagKey(name))) names.set(tagKey(name), name);
      wanted.set(key, names);
    }
  }
  const tags = new Map((await deps.db.tags.toArray()).map((t) => [t.key, t.id]));
  const records = await deps.db.pages.bulkGet([...wanted.keys()]);
  const before = new Set(
    (await deps.db.meta.where('key').startsWith(BATCH_PREFIX).toArray()).flatMap((found) =>
      (found.value as Row[]).map((r) => r.key)
    )
  );
  const items: Item[] = [];
  let i = 0;
  for (const [key, names] of wanted) {
    const page = records[i++];
    if (!page || page.tagIds.length >= MAX_TAGS) continue;
    const missing = [...names].filter(([k]) => !page.tagIds.includes(tags.get(k) ?? ''));
    if (missing.length === 0) continue;
    const item: Item = { key, url: page.url, names: missing.map(([, name]) => name) };
    if (before.has(key)) item.again = true;
    items.push(item);
  }
  return items;
}

export function startFolderTags(
  deps: FolderTagDeps,
  choices: readonly FolderChoice[]
): Promise<FolderStartResult> {
  return exclusively(deps, async (): Promise<FolderStartResult> => {
    const old = await read<Job>(deps.db, JOB_KEY);
    if (old?.status === 'running' || old?.status === 'undoing') {
      return {
        ok: false,
        error: 'unfinished',
        message:
          old.status === 'undoing'
            ? 'An Undo is unfinished. Finish it first.'
            : 'Tagging is unfinished. Continue, stop or undo it first.',
      };
    }
    await deps.sites.ready();
    const items = await plan(deps, choices);
    if (items.length === 0) {
      return { ok: false, error: 'nothing', message: 'There is nothing to add.' };
    }
    const job: Job = {
      id: crypto.randomUUID(),
      total: items.length,
      cursor: 0,
      batches: old?.batches ?? 0,
      status: 'running',
      counts: old?.counts ?? { tagged: 0, added: 0, full: 0, removed: 0, kept: 0, left: 0 },
      tags: old?.tags ?? [],
    };
    await deps.db.transaction('rw', deps.db.meta, async () => {
      await saveJob(deps.db, job);
      await deps.db.meta.put({ key: ITEMS_KEY, value: items });
    });
    return { ok: true, state: state(job) };
  });
}

// ---- one batch --------------------------------------------------------------------------------

const wantedNow = async (db: TaggedDb, key: string): Promise<boolean> =>
  (await db.reading.get(key)) !== undefined || (await db.summaries.get(key)) !== undefined;

/**
 * Tags one batch of pages. The tags, pages, Reading and summaries are each read once for the whole
 * batch, and written once: reading them page by page made 10,000 pages take a minute. Needs the
 * batch's transaction.
 */
async function tagBatch(deps: FolderTagDeps, job: Job, items: readonly Item[]): Promise<Row[]> {
  const { db } = deps;
  const keys = items.map((i) => i.key);
  const [all, pages, reading, summaries] = await Promise.all([
    db.tags.toArray(),
    db.pages.bulkGet(keys),
    db.reading.bulkGet(keys),
    db.summaries.bulkGet(keys),
  ]);
  const byKey = new Map(all.map((t) => [t.key, t]));
  const byId = new Map(all.map((t) => [t.id, t]));
  const created: Tag[] = [];
  const changed: PageMeta[] = [];
  const rows: Row[] = [];
  for (const [i, item] of items.entries()) {
    const page = pages[i];
    if (!page || normalisedKey(page.url) !== item.key) continue;
    const held = new Set(page.tagIds.map((id) => byId.get(id)?.key));
    const missing = item.names.filter((n) => !held.has(tagKey(n)));
    const names = missing.slice(0, Math.max(0, MAX_TAGS - page.tagIds.length));
    if (names.length < missing.length) job.counts.full += 1;
    if (names.length === 0) continue;
    const at = deps.now();
    const added = names.map((name) => {
      let tag = byKey.get(tagKey(name));
      if (!tag) {
        tag = newTag(name, at);
        byKey.set(tag.key, tag);
        byId.set(tag.id, tag);
        created.push(tag);
      }
      return tag;
    });
    changed.push({ ...page, tagIds: [...page.tagIds, ...added.map((t) => t.id)], updatedAt: at });
    if (!item.again) job.counts.tagged += 1;
    job.counts.added += added.length;
    rows.push({
      key: item.key,
      url: page.url,
      ...(page.bookmarkId === undefined ? {} : { bookmarkId: page.bookmarkId }),
      added: added.map((t) => ({ id: t.id, key: t.key })),
      before: page.updatedAt,
      at,
      retrievals: page.retrievals,
      wanted: reading[i] !== undefined || summaries[i] !== undefined,
    });
  }
  await db.tags.bulkAdd(created);
  await db.pages.bulkPut(changed);
  job.tags.push(...created.map(madeTag));
  return rows;
}

async function runBatch(deps: FolderTagDeps, job: Job): Promise<string[]> {
  const { db } = deps;
  return db.transaction('rw', [db.tags, db.pages, db.meta, db.reading, db.summaries], async () => {
    const items = (await read<Array<Item | null>>(db, ITEMS_KEY)) ?? [];
    const slice = items.slice(job.cursor, job.cursor + FOLDER_BATCH);
    const rows = await tagBatch(
      deps,
      job,
      slice.filter((i): i is Item => i !== null && !deps.sites.isPrivateUrl(i.url))
    );
    await db.meta.put({ key: batchKey(job.batches), value: rows });
    job.batches += 1;
    job.cursor = Math.min(job.total, job.cursor + slice.length);
    if (job.cursor >= job.total || slice.length === 0) {
      job.status = 'done';
      await db.meta.delete(ITEMS_KEY);
    }
    await saveJob(db, job);
    return rows.map((r) => r.key);
  });
}

/** One batch of the running job. Safe to call again at any time. */
export async function stepFolderTags(
  deps: FolderTagDeps,
  id: string
): Promise<FolderTagState | null> {
  await deps.sites.ready();
  const { job, keys } = await exclusively(deps, async () => {
    const job = await read<Job>(deps.db, JOB_KEY);
    if (job?.id !== id || job.status !== 'running') return { job, keys: [] };
    return { job, keys: await runBatch(deps, job) };
  });
  await syncTitlesForPages(deps, keys);
  return job ? state(job) : null;
}

/** Pauses the work where it is. What was tagged stays, and can be undone or continued. */
export function stopFolderTags(deps: FolderTagDeps, id: string): Promise<FolderTagState | null> {
  return exclusively(deps, async () => {
    const job = await read<Job>(deps.db, JOB_KEY);
    if (job?.id !== id || job.status !== 'running') return job ? state(job) : null;
    job.status = 'stopped';
    await saveJob(deps.db, job);
    return state(job);
  });
}

/**
 * Takes a stopped run up again. Its own call, not a side effect of `step`: another page still
 * asking for batches must not undo the person's Stop.
 */
export function continueFolderTags(
  deps: FolderTagDeps,
  id: string
): Promise<FolderTagState | null> {
  return exclusively(deps, async () => {
    const job = await read<Job>(deps.db, JOB_KEY);
    if (job?.id !== id || job.status !== 'stopped') return job ? state(job) : null;
    job.status = 'running';
    await saveJob(deps.db, job);
    return state(job);
  });
}

// ---- undo -------------------------------------------------------------------------------------

type Outcome = 'removed' | 'kept' | undefined;

/** Takes back one row, keeping whenever it is not sure. Needs the undo transaction. */
async function undoRow(deps: FolderTagDeps, row: Row): Promise<Outcome> {
  const { db } = deps;
  const page = await db.pages.get(row.key);
  if (!page) {
    // The bookmark's address was edited: the record moved, tags and all.
    const moved = row.bookmarkId
      ? await db.pages.where('bookmarkId').equals(row.bookmarkId).first()
      : undefined;
    if (moved && row.added.some((t) => moved.tagIds.includes(t.id))) return 'kept';
    // Merged away or removed from Reading: an Undo there can bring it back, tags and all.
    const held = [
      ...(await readMergeUndos(db)).flatMap((u) => u.losers),
      ...((await readReadingUndo(db))?.removed ?? []),
    ];
    return held.some((p) => p.key === row.key) ? 'kept' : undefined;
  }
  const mine = row.added.filter((t) => page.tagIds.includes(t.id));
  const used =
    page.updatedAt !== row.at ||
    page.retrievals !== row.retrievals ||
    (!row.wanted && (await wantedNow(db, row.key)));
  if (used) return mine.length > 0 ? 'kept' : undefined;
  const tags = await db.tags.bulkGet(mine.map((t) => t.id));
  // A tag renamed since is the person's now.
  const drop = new Set(mine.filter((t, i) => (tags[i]?.key ?? t.key) === t.key).map((t) => t.id));
  const renamed = drop.size < mine.length;
  await db.pages.put({
    ...page,
    tagIds: page.tagIds.filter((id) => !drop.has(id)),
    updatedAt: renamed ? deps.now() : row.before,
  });
  return renamed ? 'kept' : 'removed';
}

/** Undoes the newest batch. A page is counted once, however many batches have it. */
async function undoBatch(deps: FolderTagDeps, job: Job): Promise<string[]> {
  const { db } = deps;
  const tables = [db.tags, db.pages, db.meta, db.reading, db.summaries];
  return db.transaction('rw', tables, async () => {
    const n = job.batches - 1;
    const rows = (await read<Row[]>(db, batchKey(n))) ?? [];
    const olderKeys = Array.from({ length: n }, (_, i) => batchKey(i));
    const older = (await db.meta.bulkGet(olderKeys)).map((m) => (m?.value as Row[]) ?? []);
    const earlier = new Set(older.flat().map((r) => r.key));
    const kept = new Set<string>();
    for (const row of rows) {
      if (deps.sites.isPrivateUrl(row.url)) {
        job.counts.left += 1;
        kept.add(row.key);
        continue;
      }
      const outcome = await undoRow(deps, row);
      if (outcome === 'kept') {
        kept.add(row.key);
        job.counts.kept += 1;
      }
      if (outcome === 'removed' && !earlier.has(row.key)) job.counts.removed += 1;
    }
    // A kept page is left alone for good.
    for (const [i, list] of older.entries()) {
      const rest = list.filter((r) => !kept.has(r.key));
      if (rest.length < list.length) await db.meta.put({ key: batchKey(i), value: rest });
    }
    await db.meta.delete(batchKey(n));
    job.batches = n;
    await saveJob(db, job);
    return rows.map((r) => r.key);
  });
}

/** Takes back one batch, newest first; call until `status` is `undone`. */
export async function undoFolderTags(
  deps: FolderTagDeps,
  id: string
): Promise<{ status: 'expired' } | { status: 'undoing' | 'undone'; counts: FolderTagCounts }> {
  await deps.sites.ready();
  const { result, keys } = await exclusively(deps, async () => {
    const { db } = deps;
    const job = await read<Job>(db, JOB_KEY);
    if (job?.id !== id) return { result: { status: 'expired' as const }, keys: [] };
    if (job.status !== 'undoing') {
      job.status = 'undoing';
      job.counts = { ...job.counts, removed: 0, kept: 0 };
      await db.transaction('rw', db.meta, async () => {
        await db.meta.delete(ITEMS_KEY);
        await saveJob(db, job);
      });
    }
    const keys = job.batches > 0 ? await undoBatch(deps, job) : [];
    if (job.batches > 0)
      return { result: { status: 'undoing' as const, counts: job.counts }, keys };
    await db.transaction('rw', [db.tags, db.pages, db.workspaces, db.meta], async () => {
      await removeUnusedMadeTags(db, job.tags);
      await clearFolderTagState(db);
    });
    return { result: { status: 'undone' as const, counts: job.counts }, keys };
  });
  await syncTitlesForPages(deps, keys);
  return result;
}

// ---- housekeeping -----------------------------------------------------------------------------

export async function clearFolderTagState(db: TaggedDb): Promise<void> {
  await db.meta.where('key').startsWith(PREFIX).delete();
}

/** A site turned private: its addresses leave the planned items and the Undo record. */
export function purgePrivateFolderTags(
  deps: { db: TaggedDb; locks: LockManager },
  isPrivate: (url: string) => boolean
): Promise<void> {
  const { db } = deps;
  return deps.locks.request(DATA_LOCK, async () => {
    await db.transaction('rw', db.meta, async () => {
      const items = await read<Array<Item | null>>(db, ITEMS_KEY);
      if (items?.some((i) => i && isPrivate(i.url))) {
        // Holes keep the cursor right.
        const value = items.map((i) => (i && isPrivate(i.url) ? null : i));
        await db.meta.put({ key: ITEMS_KEY, value });
      }
      const gone = new Set<string>();
      for (const found of await db.meta.where('key').startsWith(BATCH_PREFIX).toArray()) {
        const rows = found.value as Row[];
        const rest = rows.filter((r) => !isPrivate(r.url));
        if (rest.length === rows.length) continue;
        for (const r of rows) if (!rest.includes(r)) gone.add(r.key);
        await db.meta.put({ key: found.key, value: rest });
      }
      const job = await read<Job>(db, JOB_KEY);
      if (job && gone.size > 0) {
        job.counts.left += gone.size;
        await saveJob(db, job);
      }
    });
  });
}
