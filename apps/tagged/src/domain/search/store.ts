/**
 * The derived search tables (`embeddings`, `excerpts`): rebuildable, never exported, and gone when
 * their page is deleted or its site turns private.
 */

import Dexie from 'dexie';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { MERGE_UNDO_KEY } from '../context/merge-undo-key';
import { DATA_LOCK } from '../data/import';
import type { TaggedDb } from '../db';
import { HISTORY_LOCK } from '../history/store';
import { READING_UNDO_KEY } from '../reading/types';

export interface EmbeddingRow {
  /** Page identity: the `pages` key. */
  key: string;
  model: string;
  /** SHA-256 of the embedded text. */
  hash: string;
  vector: Float32Array;
}

export interface ExcerptRow {
  key: string;
  text: string;
  capturedAt: number;
}

export interface SummaryRow {
  key: string;
  text: string;
  /** SHA-256 of the page text it was made from: another text means the summary is stale. */
  hash: string;
  source?: 'local' | 'builtin';
  model?: string;
  createdAt: number;
}

const revisions = new WeakMap<TaggedDb, number>();
/** Moves whenever vectors change, so a cached copy knows it is stale. */
export const revision = (db: TaggedDb) => revisions.get(db) ?? 0;
export const bumpRevision = (db: TaggedDb) => revisions.set(db, revision(db) + 1);

/**
 * The index's generation. Remove, reset, turning off, a privacy purge and a (re)download move it,
 * so work begun before writes nothing: every write re-reads it in its own transaction.
 */
const GENERATION_KEY = 'tagged.meaning.generation';

export const readGeneration = async (db: TaggedDb): Promise<number> =>
  Number((await db.meta.get(GENERATION_KEY))?.value ?? 0);

export const bumpGeneration = (db: TaggedDb): Promise<void> =>
  db.transaction('rw', db.meta, async () => {
    await db.meta.put({ key: GENERATION_KEY, value: (await readGeneration(db)) + 1 });
  });

/** Pages the model could not embed while it could embed other text, by content hash. */
const FAILED_KEY = 'tagged.meaning.failed';
const GIVE_UP_AFTER = 3;
export type Failures = Record<string, { hash: string; attempts: number }>;

export const readFailures = async (db: TaggedDb): Promise<Failures> =>
  ((await db.meta.get(FAILED_KEY))?.value as Failures | undefined) ?? {};
export const writeFailures = async (db: TaggedDb, failures: Failures): Promise<void> => {
  await db.meta.put({ key: FAILED_KEY, value: failures });
};
export const givenUp = (failures: Failures, key: string): boolean =>
  (failures[key]?.attempts ?? 0) >= GIVE_UP_AFTER;

export async function deleteDerived(db: TaggedDb, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await db.transaction('rw', db.meta, db.embeddings, db.excerpts, db.summaries, async () => {
    await db.embeddings.bulkDelete(keys);
    await db.excerpts.bulkDelete(keys);
    await db.summaries.bulkDelete(keys);
    const failures = await readFailures(db);
    const listed = keys.filter((key) => key in failures);
    if (listed.length === 0) return;
    for (const key of listed) delete failures[key];
    await writeFailures(db, failures);
  });
  bumpRevision(db);
}

export async function clearDerived(db: TaggedDb): Promise<void> {
  await db.transaction('rw', db.meta, db.embeddings, db.excerpts, db.summaries, async () => {
    await bumpGeneration(db);
    await db.summaries.clear();
    await db.embeddings.clear();
    await db.excerpts.clear();
    await db.meta.delete(FAILED_KEY);
    await dropUndoText(db);
  });
  bumpRevision(db);
}

/** "Delete the captured text" also means the copies kept to undo a merge or a delete. */
async function dropUndoText(db: TaggedDb) {
  const merges = await db.meta.get(MERGE_UNDO_KEY);
  if (Array.isArray(merges?.value)) {
    const value = merges.value.map(({ text: _text, ...undo }: { text?: unknown }) => undo);
    await db.meta.put({ key: MERGE_UNDO_KEY, value });
  }
  const reading = await db.meta.get(READING_UNDO_KEY);
  if (typeof reading?.value === 'object' && reading.value !== null) {
    const value = { ...reading.value, excerpts: [], summaries: [] };
    await db.meta.put({ key: READING_UNDO_KEY, value });
  }
}

/** The copies in History. */
function dropHistoryText(db: TaggedDb, locks: LockManager): Promise<void> {
  return locks.request(HISTORY_LOCK, async () => {
    await db.history
      .filter((row) => ['archive.merge', 'reading.change', 'pages.old'].includes(row.kind))
      .modify((row) => {
        for (const part of row.parts) {
          const payload = part.payload as Record<string, unknown> | null;
          delete payload?.excerpt;
          delete payload?.summary;
          delete (payload?.record as { text?: unknown } | undefined)?.text;
        }
      });
  });
}

/**
 * Deletes the text of every page, and the vectors made from it, wherever a copy is. Takes the
 * stash, data and History locks: not for a caller that holds one.
 */
export async function deleteAllText(db: TaggedDb, locks: LockManager): Promise<void> {
  // A merge, an Undo or a removal on its way holds text it has read: it is waited for.
  await locks.request(STASH_LOCK, () =>
    locks.request(DATA_LOCK, async () => {
      await bumpGeneration(db);
      await deleteDerived(db, (await db.excerpts.toCollection().primaryKeys()) as string[]);
      await db.transaction('rw', db.meta, () => dropUndoText(db));
      await dropHistoryText(db, locks);
    })
  );
}

/** Every way a page record goes (delete, bulkDelete, clear) takes its derived rows with it. */
export function purgeWithPages(db: TaggedDb): void {
  db.pages.hook('deleting', (key, _page, transaction) => {
    transaction.on('complete', () => {
      // Outside the finished transaction: the derived tables were never part of it.
      Dexie.ignoreTransaction(() => deleteDerived(db, [key as string])).catch((e) =>
        console.error('[tagged] could not drop derived rows', e)
      );
    });
  });
}

/** A stash writes the excerpt before the page record: until then a young one is no orphan. */
const UNSAVED_MS = 10 * 60_000;

/**
 * The orphaned or private `keys` to drop now: all but the excerpts a stash may still be saving.
 * Private text goes whatever its age. One "from the future" (the clock was set back) counts as
 * young, so a clock jump never deletes what was just captured.
 */
export async function droppable(
  db: TaggedDb,
  keys: string[],
  isPrivate: (url: string) => boolean,
  now: number
): Promise<string[]> {
  const [excerpts, pages] = await Promise.all([db.excerpts.bulkGet(keys), db.pages.bulkGet(keys)]);
  return keys.filter((key, i) => {
    const excerpt = excerpts[i];
    const page = pages[i];
    if (!excerpt || now - excerpt.capturedAt >= UNSAVED_MS) return true;
    return isPrivate(key) || (page !== undefined && isPrivate(page.url));
  });
}

/** Drops the derived rows of private pages (a site's rule changed). */
export async function purgePrivateDerived(
  db: TaggedDb,
  isPrivate: (url: string) => boolean,
  now: number,
  /** A site's rule changed: stop running work even if nothing is stored yet. */
  ruleChanged = false
): Promise<void> {
  // `pages` is keyed by normalised URL, so the key itself answers the guard.
  const keys = new Set<string>([
    ...((await db.embeddings.toCollection().primaryKeys()) as string[]),
    ...((await db.excerpts.toCollection().primaryKeys()) as string[]),
    ...((await db.summaries.toCollection().primaryKeys()) as string[]),
    ...Object.keys(await readFailures(db)),
  ]);
  const pages = await db.pages.bulkGet([...keys]);
  const bad = [...keys].filter((key, i) => {
    const page = pages[i];
    return !page || isPrivate(page.url) || isPrivate(key);
  });
  const drop = await droppable(db, bad, isPrivate, now);
  if (ruleChanged || drop.length > 0) await bumpGeneration(db);
  await deleteDerived(db, drop);
}
