/**
 * The import itself (M5-1): preview, then batches, then one Undo.
 *
 * State lives in the `meta` table (no new table):
 *  - `importers.job`      where the import is;
 *  - `importers.items`    the pages still to do (gone once the import ends);
 *  - `importers.batch.N`  what batch N set out to do, written BEFORE any bookmark, and marked
 *                         done in the same transaction as its pages. So after a crash the batch is
 *                         finished from its own record: nothing is made twice and Undo knows every
 *                         bookmark that is ours.
 *  - `importers.next`     the one row whose bookmark is being made: written before the create, so
 *                         that a worker that dies before saving the id claims only that one.
 *
 * One `step` does one batch, so the page that asked stays responsive and can stop between two.
 * Undo has one slot: the last import that added something.
 *
 * Locks, in this order everywhere: stash (bookmarks in the Tagged folder), data (import, reset),
 * titles (keeps the bookmark observer from indexing a bookmark before its page is written).
 */
import { bookmarkNodeExists, type ChromeApi } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { syncTitlesForPages, TITLES_LOCK, titleTagsEnabled } from '../bookmarks/title-sync';
import { readMergeUndos } from '../context/duplicates';
import { DATA_LOCK } from '../data/import';
import type { PageMeta, Tag, TaggedDb } from '../db';
import { readReadingUndo } from '../reading/store';
import type { SiteLookup } from '../sites/registry';
import { getStoredTaggedFolderId } from '../stash/folder';
import { loadFolderState } from '../stash/stash';
import { tagPage } from '../tags';
import { colorForName, tagKey } from '../tags/names';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import { findByName, saveWorkspace } from '../workspaces/store';
import { MAX_WORKSPACE_NAME, MAX_WORKSPACES } from '../workspaces/types';
import { type ImportFormat, type ImportParseError, PARSE_ERROR_TEXT, parseImport } from './formats';
import { type Planned, planLinks, type Skipped } from './plan';

export const IMPORT_JOB_KEY = 'importers.job';
export const IMPORT_ITEMS_KEY = 'importers.items';
export const IMPORT_BATCH_PREFIX = 'importers.batch.';
/** The bookmark ids of the unfinished batch, and how far its Undo got. Small, and no addresses. */
const IMPORT_MADE_KEY = 'importers.made';
const IMPORT_UNDONE_KEY = 'importers.undone';
const IMPORT_NEXT_KEY = 'importers.next';
export const IMPORT_BATCH = 100;

export type Mapping = 'tag' | 'workspace';

export interface ImporterDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
}

export interface ImportCounts {
  added: number;
  /** Already saved: the import gave them tags or a bookmark, and changed nothing else. */
  updated: number;
  unchanged: number;
  failed: number;
  private: number;
  /** Set by Undo: kept because they were changed since. */
  kept: number;
  removed: number;
  /** Imported, then their site became private: Undo no longer knows them. */
  left: number;
}

interface MadeTag {
  id: string;
  key: string;
  name: string;
  color: string;
  createdAt: number;
}

interface Job {
  id: string;
  /** SHA-256 of the file's text: running the same file again keeps the one Undo for both. */
  source: string;
  format: ImportFormat;
  mapping: Mapping;
  total: number;
  cursor: number;
  batches: number;
  status: 'running' | 'stopped' | 'done' | 'undoing';
  counts: ImportCounts;
  tags: MadeTag[];
  workspaces: Array<{ id: string; updatedAt: number }>;
  /** Undo only: rows (`batch:n`) of a page a later batch already counted as kept. */
  counted?: string[];
}

/** What one batch does to one page. */
interface Row {
  /** Its place in the batch as planned: how the small progress records name it. */
  n: number;
  item: Planned;
  /** There was no page record when the batch was planned. */
  created: boolean;
  /** No live bookmark existed, so the batch makes one, titled `title`. */
  make: boolean;
  title: string;
  /** The bookmark the import made (only then: a bookmark that was there is never recorded). */
  bookmarkId?: string;
  /** The tags the import put on the page. */
  added?: Array<{ id: string; key: string }>;
  /** `updatedAt` as the import left it. */
  updatedAt?: number;
  failed?: boolean;
  /** Written by someone else since the batch was planned: Undo takes nothing but our tags. */
  foreign?: boolean;
}

interface Batch {
  at: number;
  size: number;
  done: boolean;
  rows: Row[];
  /** The collection tags of this batch's pages, for the workspaces. */
  collections: string[];
  unchanged: number;
  private: number;
}

interface Made {
  batch: number;
  ids: Record<number, string>;
}

/** The row of the unfinished batch whose bookmark was last about to be made. */
interface Next {
  batch: number;
  n: number;
}

/** Written in the same transaction as each row it counts, so a row is never counted twice. */
interface Undone {
  batch: number;
  rows: number[];
  removed: number;
  kept: number;
  counted: string[];
}

const madeIn = async (db: TaggedDb, batch: number): Promise<Made> => {
  const made = await read<Made>(db, IMPORT_MADE_KEY);
  return made?.batch === batch ? made : { batch, ids: {} };
};
/** The row that may have a bookmark whose id was never saved. */
const begunIn = async (db: TaggedDb, batch: number): Promise<number | undefined> => {
  const next = await read<Next>(db, IMPORT_NEXT_KEY);
  return next?.batch === batch ? next.n : undefined;
};

export interface ImportState {
  id: string;
  format: ImportFormat;
  status: Job['status'];
  done: number;
  total: number;
  counts: ImportCounts;
}

const state = (j: Job): ImportState => ({
  id: j.id,
  format: j.format,
  status: j.status,
  done: j.cursor,
  total: j.total,
  counts: j.counts,
});

const read = async <T>(db: TaggedDb, key: string): Promise<T | undefined> =>
  (await db.meta.get(key))?.value as T | undefined;
const batchKey = (n: number) => `${IMPORT_BATCH_PREFIX}${n}`;
const saveJob = (db: TaggedDb, job: Job) => db.meta.put({ key: IMPORT_JOB_KEY, value: job });
const saveBatch = (db: TaggedDb, key: string, batch: Batch) =>
  db.meta.put({ key: key, value: batch });

const exclusively = <T>(deps: ImporterDeps, fn: () => Promise<T>): Promise<T> =>
  deps.locks.request(STASH_LOCK, () => deps.locks.request(DATA_LOCK, fn));

export async function importStatus(deps: ImporterDeps): Promise<ImportState | null> {
  const job = await read<Job>(deps.db, IMPORT_JOB_KEY);
  return job ? state(job) : null;
}

// ---- preview ----------------------------------------------------------------------------------

export interface PreviewRequest {
  text: string;
  format?: ImportFormat;
  mapping: Mapping;
}

export interface Preview {
  ok: true;
  format: ImportFormat;
  newPages: number;
  alreadySaved: number;
  /** Of `alreadySaved`: those that would gain a tag or a bookmark. */
  toUpdate: number;
  skipped: Skipped;
  newTags: number;
  tagNames: string[];
  newWorkspaces: number;
  sample: string[];
}

export type PreviewError = { ok: false; error: ImportParseError; message: string };

async function analyse(deps: ImporterDeps, request: PreviewRequest) {
  const parsed = parseImport(request.text, request.format);
  if (!parsed.ok) {
    return { ok: false as const, error: parsed.error, message: PARSE_ERROR_TEXT[parsed.error] };
  }
  await deps.sites.ready();
  const { pages, skipped } = planLinks(parsed.links, {
    isPrivate: (url) => deps.sites.isPrivateUrl(url),
    now: deps.now(),
  });
  skipped.unreadable = parsed.unreadable;
  const tags = new Map((await deps.db.tags.toArray()).map((t) => [t.key, t]));
  const records = await deps.db.pages.bulkGet(pages.map((p) => p.key));
  const newTags = new Map<string, string>();
  let newPages = 0;
  let toUpdate = 0;
  for (const [i, item] of pages.entries()) {
    for (const name of item.tags) {
      if (!tags.has(tagKey(name))) newTags.set(tagKey(name), name);
    }
    const record = records[i];
    if (!record) newPages += 1;
    else if (
      record.bookmarkId === undefined ||
      item.tags.some((name) => {
        const tag = tags.get(tagKey(name));
        return !tag || !record.tagIds.includes(tag.id);
      }) ||
      !(await bookmarkNodeExists(deps.api, record.bookmarkId))
    ) {
      toUpdate += 1;
    }
  }
  let newWorkspaces = 0;
  if (request.mapping === 'workspace') {
    const names = new Set(
      pages.flatMap((p) => (p.collection ? [workspaceName(p.collection)] : []))
    );
    for (const name of names) if (!(await findByName(deps.db, name))) newWorkspaces += 1;
    const room = MAX_WORKSPACES - (await deps.db.workspaces.count());
    newWorkspaces = Math.max(0, Math.min(newWorkspaces, room));
  }
  const preview: Preview = {
    ok: true,
    format: parsed.format,
    newPages,
    alreadySaved: pages.length - newPages,
    toUpdate,
    skipped,
    newTags: newTags.size,
    tagNames: [...newTags.values()].slice(0, 50),
    newWorkspaces,
    sample: pages.slice(0, 5).map((p) => p.title),
  };
  return { ok: true as const, preview, pages, skipped };
}

export async function previewImport(
  deps: ImporterDeps,
  request: PreviewRequest
): Promise<Preview | PreviewError> {
  const result = await analyse(deps, request);
  return result.ok ? result.preview : result;
}

// ---- start ------------------------------------------------------------------------------------

async function fingerprint(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export type StartResult =
  | { ok: true; state: ImportState }
  | PreviewError
  /** Everything is already here: nothing is started, and the last import's Undo stays. */
  | { ok: false; error: 'nothing' | 'unfinished'; message: string };

export function startImport(deps: ImporterDeps, request: PreviewRequest): Promise<StartResult> {
  return exclusively(deps, async (): Promise<StartResult> => {
    const old = await read<Job>(deps.db, IMPORT_JOB_KEY);
    if (old?.status === 'running' || old?.status === 'undoing') {
      return {
        ok: false,
        error: 'unfinished',
        message: 'An import is unfinished. Resume, stop or undo it first.',
      };
    }
    const result = await analyse(deps, request);
    if (!result.ok) return result;
    const { preview, pages } = result;
    if (preview.newPages + preview.toUpdate + preview.newWorkspaces === 0) {
      return { ok: false, error: 'nothing', message: 'There is nothing new to import.' };
    }
    const source = await fingerprint(request.text);
    // The same file again (after Stop, or to retry failures) goes on in the same Undo record.
    const same = old?.source === source ? old : undefined;
    const job: Job = {
      id: crypto.randomUUID(),
      source,
      format: preview.format,
      mapping: request.mapping,
      total: pages.length,
      cursor: 0,
      batches: same?.batches ?? 0,
      status: 'running',
      counts: {
        added: 0,
        updated: 0,
        unchanged: 0,
        failed: 0,
        private: 0,
        kept: 0,
        removed: 0,
        left: same?.counts.left ?? 0,
      },
      tags: same?.tags ?? [],
      workspaces: same?.workspaces ?? [],
    };
    await deps.db.transaction('rw', deps.db.meta, async () => {
      if (!same) await clearImportState(deps.db);
      await saveJob(deps.db, job);
      await deps.db.meta.put({ key: IMPORT_ITEMS_KEY, value: pages });
    });
    return { ok: true, state: state(job) };
  });
}

// ---- one batch --------------------------------------------------------------------------------

async function planBatch(deps: ImporterDeps, job: Job): Promise<Batch> {
  const { api, db } = deps;
  const items = (await read<Array<Planned | null>>(db, IMPORT_ITEMS_KEY)) ?? [];
  const slice = items.slice(job.cursor, job.cursor + IMPORT_BATCH);
  const usable = slice.filter((i): i is Planned => i !== null && !deps.sites.isPrivateUrl(i.url));
  let unchanged = 0;
  const folder = await loadFolderState(api, db);
  const records = await db.pages.bulkGet(usable.map((i) => i.key));
  const tags = new Map((await db.tags.toArray()).map((t) => [t.key, t.id]));
  const rows: Row[] = [];
  for (const [n, item] of usable.entries()) {
    const page = records[n];
    const live =
      page?.bookmarkId !== undefined &&
      (await bookmarkNodeExists(api, page.bookmarkId))?.url !== undefined;
    const missingTag = item.tags.some((name) => {
      const id = tags.get(tagKey(name));
      return id === undefined || !page?.tagIds.includes(id);
    });
    if (page && live && !missingTag) {
      unchanged += 1;
      continue;
    }
    rows.push({
      n: rows.length,
      item,
      created: !page,
      make: !live && !folder.byUrl.has(item.key),
      title: page ? (page.titleBase ?? page.title) : item.title,
    });
  }
  return {
    at: deps.now(),
    size: slice.length,
    done: false,
    rows,
    collections: [...new Set(usable.flatMap((i) => (i.collection ? [i.collection] : [])))],
    unchanged,
    private: slice.length - usable.length,
  };
}

/** Whether this bookmark may be one an unfinished batch made and has not recorded as a page yet. */
export async function isUnfinishedImportBookmark(
  db: TaggedDb,
  node: { id: string; title: string; url?: string }
): Promise<boolean> {
  const job = await read<Job>(db, IMPORT_JOB_KEY);
  if (job?.status !== 'running' || node.url === undefined) return false;
  const batch = await read<Batch>(db, batchKey(job.batches));
  if (!batch || batch.done) return false;
  const key = normalisedKey(stripCredentials(node.url));
  const { ids } = await madeIn(db, job.batches);
  const begun = await begunIn(db, job.batches);
  return batch.rows.some(
    (r) =>
      r.item.key === key &&
      r.title === node.title &&
      (ids[r.n] === node.id || (r.n === begun && ids[r.n] === undefined))
  );
}

/** A close journal row for this address: a stash has, or may have, taken the bookmark over. */
const journaled = async (db: TaggedDb, key: string): Promise<boolean> =>
  (await db.pendingClose.where('normalisedUrl').equals(key).count()) > 0;

/**
 * The bookmark of the row a dead worker had begun is ours if it is there with the row's title.
 * Its id is saved at once, so that dying again does not lose it.
 */
async function claimBegun(
  db: TaggedDb,
  batch: Batch,
  made: Made,
  byUrl: ReadonlyMap<string, { id: string; title: string }>
): Promise<void> {
  const begun = await begunIn(db, made.batch);
  const row = batch.rows.find((r) => r.n === begun);
  if (!row || made.ids[row.n] !== undefined) return;
  const found = byUrl.get(row.item.key);
  if (!found || (found.title !== row.title && !found.title.startsWith(`${row.title} #`))) return;
  made.ids[row.n] = found.id;
  await db.meta.put({ key: IMPORT_MADE_KEY, value: made });
}

/**
 * Makes and checks the bookmarks a batch needs, saving each id as soon as it exists. Returns the
 * bookmark each page should point at; a page whose own pointer is alive is not in the map.
 */
async function writeBookmarks(
  deps: ImporterDeps,
  batch: Batch,
  made: Made
): Promise<Map<Row, string>> {
  const { api, db } = deps;
  const out = new Map<Row, string>();
  const folder = await loadFolderState(api, db);
  await claimBegun(db, batch, made, folder.byUrl);
  for (const row of batch.rows) {
    row.bookmarkId = made.ids[row.n];
    const found = folder.byUrl.get(row.item.key);
    const pointer = (await db.pages.get(row.item.key))?.bookmarkId;
    const live =
      pointer !== undefined && (await bookmarkNodeExists(api, pointer))?.url !== undefined;
    if (found) {
      if (!live) out.set(row, found.id);
      continue;
    }
    if (!row.make || live) continue;
    await db.meta.put({ key: IMPORT_NEXT_KEY, value: { batch: made.batch, n: row.n } });
    try {
      const node = await api.bookmarks.create({
        parentId: folder.id,
        title: row.title,
        url: row.item.url,
      });
      const checked = await api.bookmarks.get(node.id);
      if (!isHttpUrl(checked.url) || normalisedKey(checked.url) !== row.item.key) {
        throw new Error('bookmark does not match');
      }
      row.bookmarkId = node.id;
      out.set(row, node.id);
      folder.byUrl.set(row.item.key, checked);
    } catch {
      row.failed = true;
      continue;
    }
    made.ids[row.n] = row.bookmarkId;
    await db.meta.put({ key: IMPORT_MADE_KEY, value: made });
  }
  return out;
}

/** Writes one page. Returns the row as Undo will read it; `row` itself is left alone. */
async function commitRow(
  deps: ImporterDeps,
  job: Job,
  batch: Batch,
  planned: Row,
  bookmarkId: string | undefined,
  titleTags: boolean
): Promise<Row> {
  const { db } = deps;
  const row: Row = { ...planned };
  const { item } = row;
  if (row.failed) {
    job.counts.failed += 1;
    return row;
  }
  let page = await db.pages.get(item.key);
  // Anything that wrote this page after the batch was planned owns it, and its bookmark.
  if ((await journaled(db, item.key)) || (page && (row.created || page.updatedAt >= batch.at))) {
    row.foreign = true;
    row.bookmarkId = undefined;
  }
  const ours = row.created && !page;
  if (ours) {
    page = {
      key: item.key,
      url: item.url,
      title: item.title,
      tagIds: [],
      ...(bookmarkId === undefined ? {} : { bookmarkId }),
      createdAt: item.createdAt ?? batch.at,
      updatedAt: batch.at,
      retrievals: 0,
      ...(item.note ? { note: item.note } : {}),
    };
    await db.pages.put(page);
  }
  // A record that went away after the batch was planned is not brought back.
  if (!page) return row;
  row.created = ours;
  const before = new Set(page.tagIds);
  let after = page;
  if (item.tags.length > 0) {
    const known = new Set((await db.tags.toArray()).map((t) => t.id));
    const held = new Set((await db.tags.bulkGet(page.tagIds)).map((t) => t?.key));
    if (item.tags.some((name) => !held.has(tagKey(name)))) {
      after = await tagPage(db, { url: item.url }, item.tags, { now: () => batch.at });
    }
    const added = (await db.tags.bulkGet(after.tagIds.filter((id) => !before.has(id)))).flatMap(
      (t) => (t ? [t] : [])
    );
    row.added = added.map((t) => ({ id: t.id, key: t.key }));
    for (const t of added) {
      if (!known.has(t.id)) {
        job.tags.push({
          id: t.id,
          key: t.key,
          name: t.name,
          color: t.color,
          createdAt: t.createdAt,
        });
      }
    }
  }
  // Only a dead or missing pointer is in the map (`writeBookmarks`).
  if (bookmarkId !== undefined) {
    await db.pages.update(item.key, {
      bookmarkId,
      // So that hashtags already in a page's title (saved or imported) are not read back as tags.
      ...(titleTags && after.titleBase === undefined ? { titleBase: row.title } : {}),
    });
  }
  row.updatedAt = after.updatedAt;
  if (ours) job.counts.added += 1;
  else job.counts.updated += 1;
  return row;
}

const ROLLBACK = new Error('rollback');

/** Tries each row on its own, writing nothing, and marks those that cannot be written. */
async function markBadRows(
  deps: ImporterDeps,
  job: Job,
  batch: Batch,
  bookmarks: Map<Row, string>,
  titleTags: boolean
): Promise<number> {
  const { db } = deps;
  let bad = 0;
  for (const row of batch.rows) {
    if (row.failed) continue;
    try {
      await db.transaction('rw', [db.tags, db.pages, db.pendingClose], async () => {
        await commitRow(deps, structuredClone(job), batch, row, bookmarks.get(row), titleTags);
        throw ROLLBACK;
      });
    } catch (e) {
      if (e === ROLLBACK) continue;
      row.failed = true;
      bad += 1;
    }
  }
  return bad;
}

export const workspaceName = (tag: string): string =>
  tag.replaceAll('/', ' / ').slice(0, MAX_WORKSPACE_NAME).trim();

async function addWorkspaces(
  deps: ImporterDeps,
  job: Job,
  collections: readonly string[]
): Promise<void> {
  for (const tag of collections) {
    const name = workspaceName(tag);
    if (await findByName(deps.db, name)) continue;
    if ((await deps.db.workspaces.count()) >= MAX_WORKSPACES) return;
    const made = await saveWorkspace(
      deps.db,
      { name, color: colorForName(tag), include: [tag], exclude: [] },
      deps.now()
    );
    job.workspaces.push({ id: made.id, updatedAt: made.updatedAt });
  }
}

/** Does (or finishes) the batch at `job.batches`. The caller holds the stash and data locks. */
async function runBatch(deps: ImporterDeps, job: Job): Promise<string[]> {
  const { db } = deps;
  await deps.sites.ready();
  return deps.locks.request(TITLES_LOCK, async () => {
    const titleTags = await titleTagsEnabled(deps.api);
    const key = batchKey(job.batches);
    let batch = await read<Batch>(db, key);
    if (!batch) {
      batch = await planBatch(deps, job);
      // The record of what is about to happen, before anything happens.
      await saveBatch(db, key, batch);
    }
    const made = await madeIn(db, job.batches);
    const planned = batch.rows;
    batch.rows = planned.filter((r) => !deps.sites.isPrivateUrl(r.item.url));
    job.counts.left += planned.filter(
      (r) => made.ids[r.n] !== undefined && !batch.rows.includes(r)
    ).length;
    const bookmarks = await writeBookmarks(deps, batch, made);
    const done = batch;
    const commit = (next: Job) =>
      db.transaction(
        'rw',
        [db.tags, db.pages, db.meta, db.workspaces, db.pendingClose],
        async () => {
          const rows: Row[] = [];
          for (const row of done.rows) {
            rows.push(await commitRow(deps, next, done, row, bookmarks.get(row), titleTags));
          }
          if (next.mapping === 'workspace') await addWorkspaces(deps, next, done.collections);
          next.counts.unchanged += done.unchanged;
          next.counts.private += done.private;
          next.cursor = Math.min(next.total, next.cursor + done.size);
          next.batches += 1;
          // An empty batch means there is nothing left to take.
          if (next.cursor >= next.total || done.size === 0) {
            next.status = 'done';
            await db.meta.delete(IMPORT_ITEMS_KEY);
          }
          await saveBatch(db, key, { ...done, rows, done: true });
          await db.meta.bulkDelete([IMPORT_MADE_KEY, IMPORT_NEXT_KEY]);
          await saveJob(db, next);
        }
      );
    // On a copy, so that a commit that rolls back leaves the job as it was.
    let next = structuredClone(job);
    try {
      await commit(next);
    } catch (error) {
      // One row that cannot be written must not hold up the rest, or Stop and Undo.
      if ((await markBadRows(deps, job, done, bookmarks, titleTags)) === 0) throw error;
      next = structuredClone(job);
      await commit(next);
    }
    Object.assign(job, next);
    return done.rows.map((r) => r.item.key);
  });
}

/** One batch of the running import. Safe to call again at any time. */
export async function stepImport(deps: ImporterDeps, id: string): Promise<ImportState | null> {
  const { job, keys } = await exclusively(deps, async () => {
    const job = await read<Job>(deps.db, IMPORT_JOB_KEY);
    if (job?.id !== id || job.status !== 'running') return { job, keys: [] };
    return { job, keys: await runBatch(deps, job) };
  });
  await syncTitlesForPages(deps, keys);
  return job ? state(job) : null;
}

/** Finishes a batch that a crash left halfway, so that what exists is all recorded. */
async function settle(deps: ImporterDeps, job: Job): Promise<string[]> {
  if (job.status !== 'running') return [];
  return (await read<Batch>(deps.db, batchKey(job.batches))) ? runBatch(deps, job) : [];
}

/** Ends the import where it is. What was imported stays, and can still be undone. */
export async function stopImport(deps: ImporterDeps, id: string): Promise<ImportState | null> {
  const { job, keys } = await exclusively(deps, async () => {
    const job = await read<Job>(deps.db, IMPORT_JOB_KEY);
    if (job?.id !== id || job.status !== 'running') return { job, keys: [] };
    const keys = await settle(deps, job);
    if (job.status === 'running') job.status = 'stopped';
    await deps.db.transaction('rw', deps.db.meta, async () => {
      await deps.db.meta.delete(IMPORT_ITEMS_KEY);
      await saveJob(deps.db, job);
    });
    return { job, keys };
  });
  await syncTitlesForPages(deps, keys);
  return job ? state(job) : null;
}

// ---- undo -------------------------------------------------------------------------------------

/** Whether the bookmark the import made is still as it was made (or already gone). */
async function bookmarkUntouched(
  deps: ImporterDeps,
  row: Row,
  folderId: string | undefined
): Promise<boolean> {
  if (row.bookmarkId === undefined) return true;
  const node = await bookmarkNodeExists(deps.api, row.bookmarkId);
  if (!node) return true;
  return (
    node.parentId === folderId &&
    node.url !== undefined &&
    normalisedKey(node.url) === row.item.key &&
    (node.title === row.title ||
      // `#tags` in titles writes our own tags after it.
      ((await titleTagsEnabled(deps.api)) && node.title.startsWith(`${row.title} #`)))
  );
}

/** Whether a page the import created holds nothing but what the import gave it. */
function pristine(page: PageMeta, row: Row, tagKeys: Array<string | undefined>): boolean {
  const ours = new Set((row.added ?? []).map((t) => t.id));
  return (
    // A tag renamed since makes the page the person's.
    tagKeys.every((key, i) => key === row.added?.find((t) => t.id === page.tagIds[i])?.key) &&
    page.updatedAt === row.updatedAt &&
    page.title === row.item.title &&
    (page.note ?? '') === (row.item.note ?? '') &&
    page.retrievals === 0 &&
    page.tagIds.every((id) => ours.has(id)) &&
    (page.bookmarkId === undefined ||
      row.bookmarkId === undefined ||
      page.bookmarkId === row.bookmarkId)
  );
}

type Outcome = 'removed' | 'kept' | undefined;
/** The database half of undoing one row, run in the transaction that records it as done. */
type Apply = () => Promise<Outcome>;
const nothing: Apply = async () => undefined;
const keep: Apply = async () => 'kept';

/**
 * Decides one row and takes its bookmark back. The bookmark goes first: a crash in between leaves
 * a record that the next try still removes, while the other order would leave a bookmark that gets
 * indexed again. Whenever it is not sure that something is the import's, it keeps it.
 */
async function undoRow(deps: ImporterDeps, row: Row, folderId: string | undefined): Promise<Apply> {
  const { api, db } = deps;
  if (row.failed || row.updatedAt === undefined) return nothing;
  const page = await db.pages.get(row.item.key);
  const stashed = await journaled(db, row.item.key);
  const bookmarkSame = await bookmarkUntouched(deps, row, folderId);
  const removeBookmark = async () => {
    const id = row.bookmarkId;
    if (id !== undefined && bookmarkSame && (await bookmarkNodeExists(api, id))) {
      await api.bookmarks.remove(id);
    }
  };
  /** The page as it was decided on, or nothing if it was written since. */
  const still = async () => {
    const now = await db.pages.get(row.item.key);
    return now?.updatedAt === page?.updatedAt ? now : undefined;
  };
  const added = row.added ?? [];

  if (row.created) {
    if (stashed || row.foreign) return page ? keep : nothing;
    if (!page) {
      // Deleted from Reading, whose Undo brings it back as it was: its bookmark waits for it.
      const removed = (await readReadingUndo(db))?.removed ?? [];
      if (removed.some((p) => p.key === row.item.key)) return keep;
      await removeBookmark();
      // Folded into another page by a duplicate merge, whose Undo can bring it back: say so.
      const merged = (await readMergeUndos(db)).some((u) =>
        u.losers.some((p) => p.key === row.item.key)
      );
      return merged ? keep : nothing;
    }
    const tagKeys = (await db.tags.bulkGet(page.tagIds)).map((t) => t?.key);
    // Neither a summary nor a place in Reading writes to the page, but the person asked for it.
    const wanted = async () =>
      (await db.summaries.get(row.item.key)) !== undefined ||
      (await db.reading.get(row.item.key)) !== undefined;
    if (!pristine(page, row, tagKeys) || !bookmarkSame || (await wanted())) return keep;
    await removeBookmark();
    return async () => {
      if (!(await still()) || (await wanted())) return 'kept';
      await db.pages.delete(row.item.key);
      return 'removed';
    };
  }

  if (!page) {
    if (!stashed) await removeBookmark();
    return nothing;
  }
  // A page saved before the import is only touched if nothing has written it since.
  if (stashed || page.updatedAt !== row.updatedAt) {
    return added.length > 0 || row.bookmarkId !== undefined || row.foreign ? keep : nothing;
  }
  const now = await db.tags.bulkGet(added.map((t) => t.id));
  // A tag renamed since is the person's now.
  const renamed = added.filter((t, i) => now[i] !== undefined && now[i]?.key !== t.key);
  const drop = new Set(added.filter((t) => !renamed.includes(t)).map((t) => t.id));
  const kept = renamed.length > 0 || !bookmarkSame || row.foreign === true;
  await removeBookmark();
  return async () => {
    const current = await still();
    if (!current) return 'kept';
    const tagIds = current.tagIds.filter((id) => !drop.has(id));
    const changed = tagIds.length !== current.tagIds.length;
    const unbind =
      bookmarkSame && row.bookmarkId !== undefined && current.bookmarkId === row.bookmarkId;
    if (changed || unbind) {
      await db.pages.put({
        ...current,
        tagIds,
        ...(unbind ? { bookmarkId: undefined } : {}),
        ...(changed ? { updatedAt: deps.now() } : {}),
      });
    }
    return kept ? 'kept' : undefined;
  };
}

/** Where each address sits in the batches before `n`: the same file, run again, has it twice. */
async function rowsBefore(db: TaggedDb, n: number): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const batches = await db.meta.bulkGet(Array.from({ length: n }, (_, b) => batchKey(b)));
  for (const [b, found] of batches.entries()) {
    for (const row of (found?.value as Batch | undefined)?.rows ?? []) {
      out.set(row.item.key, [...(out.get(row.item.key) ?? []), `${b}:${row.n}`]);
    }
  }
  return out;
}

/** Undoes the newest batch, row by row, so that a crash neither repeats nor miscounts a row. */
async function undoBatch(deps: ImporterDeps, job: Job): Promise<string[]> {
  const { db } = deps;
  const n = job.batches - 1;
  const key = batchKey(n);
  const rows = (await read<Batch>(db, key))?.rows ?? [];
  const saved = await read<Undone>(db, IMPORT_UNDONE_KEY);
  const undone =
    saved?.batch === n ? saved : { batch: n, rows: [], removed: 0, kept: 0, counted: [] };
  const counted = new Set(job.counted);
  let before: Map<string, string[]> | undefined;
  const folderId = await getStoredTaggedFolderId(db);
  const gone = new Set(undone.rows);
  for (const row of rows.filter((r) => !gone.has(r.n)).reverse()) {
    // A row that cannot be undone is kept; it never holds up the others.
    const apply = await undoRow(deps, row, folderId).catch(() => keep);
    await db.transaction('rw', [db.pages, db.meta, db.summaries, db.reading], async () => {
      const outcome = await apply();
      if (outcome === 'removed') undone.removed += 1;
      if (outcome === 'kept') {
        // One page is one in the message: its rows in older batches do not count it again.
        if (!counted.has(`${n}:${row.n}`)) undone.kept += 1;
        before ??= await rowsBefore(db, n);
        undone.counted.push(...(before.get(row.item.key) ?? []));
      }
      undone.rows.push(row.n);
      await db.meta.put({ key: IMPORT_UNDONE_KEY, value: undone });
    });
  }
  const next = {
    ...job,
    batches: n,
    counted: [...new Set([...(job.counted ?? []), ...undone.counted])],
    counts: {
      ...job.counts,
      removed: job.counts.removed + undone.removed,
      kept: job.counts.kept + undone.kept,
    },
  };
  await db.transaction('rw', db.meta, async () => {
    await db.meta.bulkDelete([key, IMPORT_UNDONE_KEY]);
    await saveJob(db, next);
  });
  Object.assign(job, next);
  return rows.map((r) => r.item.key);
}

/** The tags and workspaces the import made, when nothing uses them and nobody edited them. */
async function removeExtras(deps: ImporterDeps, job: Job): Promise<void> {
  const { db } = deps;
  await db.transaction('rw', [db.tags, db.pages, db.workspaces, db.meta], async () => {
    for (const made of job.workspaces) {
      const w = await db.workspaces.get(made.id);
      if (w?.updatedAt === made.updatedAt) await db.workspaces.delete(made.id);
    }
    const named = new Set(
      (await db.workspaces.toArray()).flatMap((w) => [...w.include, ...w.exclude].map(tagKey))
    );
    // The Undo of a duplicate merge, or of removing from Reading, writes pages back, tags and all.
    const heldPages = [
      ...(await readMergeUndos(db)).flatMap((u) => u.losers),
      ...((await readReadingUndo(db))?.removed ?? []),
    ];
    const held = new Set(heldPages.flatMap((p) => p.tagIds));
    for (const made of job.tags) {
      const tag: Tag | undefined = await db.tags.get(made.id);
      const same =
        tag?.key === made.key &&
        tag.name === made.name &&
        tag.color === made.color &&
        tag.colorSet !== true &&
        tag.createdAt === made.createdAt;
      if (!same || named.has(made.key) || held.has(made.id)) continue;
      if ((await db.pages.where('tagIds').equals(made.id).count()) === 0) {
        await db.tags.delete(made.id);
      }
    }
    await db.meta.delete(IMPORT_JOB_KEY);
  });
}

/**
 * Takes back one batch of the last import, newest first; call until `status` is `undone`. Removes
 * only what the import added and nobody changed since.
 */
export async function undoImport(
  deps: ImporterDeps,
  id: string
): Promise<{ status: 'expired' } | { status: 'undoing' | 'undone'; counts: ImportCounts }> {
  const { result, keys } = await exclusively(deps, async () => {
    const { db } = deps;
    const job = await read<Job>(db, IMPORT_JOB_KEY);
    if (job?.id !== id) return { result: { status: 'expired' as const }, keys: [] };
    const settled = await settle(deps, job);
    if (job.status !== 'undoing') {
      job.status = 'undoing';
      await db.transaction('rw', db.meta, async () => {
        await db.meta.delete(IMPORT_ITEMS_KEY);
        await saveJob(db, job);
      });
    }
    const keys = job.batches > 0 ? [...settled, ...(await undoBatch(deps, job))] : settled;
    if (job.batches > 0)
      return { result: { status: 'undoing' as const, counts: job.counts }, keys };
    await removeExtras(deps, job);
    return { result: { status: 'undone' as const, counts: job.counts }, keys };
  });
  await syncTitlesForPages(deps, keys);
  return result;
}

// ---- housekeeping -----------------------------------------------------------------------------

export async function clearImportState(db: TaggedDb): Promise<void> {
  await db.meta.where('key').startsWith('importers.').delete();
}

/**
 * A site turned private: its addresses leave the pending items and the Undo record (the pages
 * themselves stay, hidden, like every saved page of a private site).
 */
export function purgePrivateImport(
  deps: { db: TaggedDb; locks: LockManager },
  isPrivate: (url: string) => boolean
): Promise<void> {
  const { db } = deps;
  return deps.locks.request(DATA_LOCK, async () => {
    await db.transaction('rw', db.meta, async () => {
      const items = await read<Array<Planned | null>>(db, IMPORT_ITEMS_KEY);
      if (items?.some((i) => i && isPrivate(i.url))) {
        // Holes keep the cursor right.
        const value = items.map((i) => (i && isPrivate(i.url) ? null : i));
        await db.meta.put({ key: IMPORT_ITEMS_KEY, value });
      }
      let left = 0;
      for (const row of await db.meta.where('key').startsWith(IMPORT_BATCH_PREFIX).toArray()) {
        const batch = row.value as Batch;
        const rows = batch.rows.filter((r) => !isPrivate(r.item.url));
        if (rows.length === batch.rows.length) continue;
        // What was imported stays, hidden; count it so that Undo can say so.
        const made = await read<Made>(db, IMPORT_MADE_KEY);
        left += batch.rows.filter(
          (r) =>
            !rows.includes(r) &&
            !r.failed &&
            (batch.done ? r.updatedAt !== undefined : made?.ids[r.n] !== undefined)
        ).length;
        await saveBatch(db, row.key, { ...batch, rows });
      }
      const job = await read<Job>(db, IMPORT_JOB_KEY);
      if (job && left > 0) {
        job.counts.left += left;
        await saveJob(db, job);
      }
    });
  });
}
