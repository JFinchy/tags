import { type ChromeApi, WINDOW_ID_NONE } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import type { ShelfLogEntry, TaggedDb } from '../db';
import { reopenAt } from '../groups/reopen';
import { resplit } from '../layouts/pairs';
import { DAY_MS } from '../settings';
import { getStoredShelfFolderId } from '../stash/folder';
import { normalisedKey } from '../url-key';
import { undoGroupEntry } from './group-undo';

/**
 * The Shelf undo list (reset proposal §3.8, M2). One row per tab the sweep closed. Rows are kept
 * for 7 days or the newest 200, whichever is smaller; the sweep prunes.
 */

export const SHELF_LOG_MAX_AGE_MS = 7 * DAY_MS;
export const SHELF_LOG_MAX_ENTRIES = 200;

/** Deterministic, so a replayed journal row can't log the same close twice. */
export const shelfLogId = (journalKey: string, createdAt: number) => `${journalKey}@${createdAt}`;

/** Writes the entry unless one with that id exists (an undone entry must stay undone). */
export async function recordShelfLog(db: TaggedDb, entry: ShelfLogEntry): Promise<void> {
  await db.transaction('rw', db.shelfLog, async () => {
    if (!(await db.shelfLog.get(entry.id))) await db.shelfLog.put(entry);
  });
}

/** Drops entries older than 7 days, then all but the newest 200. */
export async function pruneShelfLog(db: TaggedDb, now: number): Promise<number> {
  const old = await db.shelfLog
    .where('shelvedAt')
    .below(now - SHELF_LOG_MAX_AGE_MS)
    .primaryKeys();
  await db.shelfLog.bulkDelete(old);
  let removed = old.length;
  const remaining = await db.shelfLog.count();
  if (remaining > SHELF_LOG_MAX_ENTRIES) {
    const excess = await db.shelfLog
      .orderBy('shelvedAt')
      .limit(remaining - SHELF_LOG_MAX_ENTRIES)
      .primaryKeys();
    await db.shelfLog.bulkDelete(excess);
    removed += excess.length;
  }
  return removed;
}

/** Newest first. */
export async function listShelfLog(db: TaggedDb, limit = SHELF_LOG_MAX_ENTRIES) {
  return db.shelfLog.orderBy('shelvedAt').reverse().limit(limit).toArray();
}

export type BookmarkOutcome =
  | 'removed'
  | 'missing'
  | 'moved' // no longer in the Shelf folder
  | 'changed' // a different URL now
  | 'shared'; // another undo-list entry still uses it

export type UndoResult =
  | {
      status: 'undone';
      tabId: number;
      bookmark: BookmarkOutcome;
      title: string;
      url: string;
      /** A group entry: how many tabs came back, and that it was a group. */
      group?: { tabs: number; alreadyOpen: number };
    }
  | { status: 'already-undone' }
  | { status: 'not-found' }
  | { status: 'failed'; error: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Reopens the page: original window and index when possible, else the last focused window. */
async function reopen(
  api: ChromeApi,
  entry: ShelfLogEntry,
  active: boolean
): Promise<{ tabId: number }> {
  // Window ids are only meaningful within the browser session that wrote them: after a restart an
  // id can belong to an unrelated window, so an entry from an older session uses the last focused.
  let windowAlive = false;
  try {
    if (entry.sessionId === (await getOrCreateSessionId(api))) {
      windowAlive = (await api.windows.get(entry.windowId)).id !== WINDOW_ID_NONE;
    }
  } catch {
    // The window is gone.
  }
  let created: { id: number } | undefined;
  if (windowAlive) {
    try {
      created = await reopenAt(api, {
        url: entry.url,
        windowId: entry.windowId,
        index: entry.index,
        active,
      });
    } catch {
      created = undefined; // fall through to the last focused window
    }
  }
  if (!created) {
    try {
      created = await api.tabs.create({ url: entry.url, active });
    } catch {
      // No window at all: open one with the page.
      const win = await api.windows.create({ url: entry.url, focused: active });
      const [first] = await api.tabs.query({ windowId: win.id });
      if (!first) throw new Error('the new window has no tab');
      created = first;
    }
  }
  return { tabId: created.id };
}

/**
 * Undo one Shelf close. The order is the point (§7.16 rule 1's mirror image):
 *   1. reopen the URL;  2. verify the tab exists;  3. only then remove the Shelf bookmark, and
 *   only if it is still there, still in the Shelf folder, still for the same URL and no other
 *   undo entry depends on it;  4. mark the entry undone. Undoing twice is a no-op.
 * A failure before step 3 leaves the bookmark and the entry untouched.
 */
export function undoShelf(
  api: ChromeApi,
  db: TaggedDb,
  target: { id: string } | { last: true },
  options: { locks: LockManager; now: () => number; active?: boolean }
): Promise<UndoResult> {
  return options.locks.request(STASH_LOCK, async (): Promise<UndoResult> => {
    let entry: ShelfLogEntry | undefined;
    if ('id' in target) {
      entry = await db.shelfLog.get(target.id);
    } else {
      entry = (await listShelfLog(db)).find((e) => e.undoneAt === undefined);
    }
    if (!entry) return { status: 'not-found' };
    if (entry.undoneAt !== undefined) return { status: 'already-undone' };

    if (entry.groupStashId !== undefined) {
      const r = await undoGroupEntry(api, db, entry, options);
      if (r.status === 'failed') return r;
      return {
        status: 'undone',
        tabId: r.tabId,
        bookmark: r.bookmark === 'removed' ? 'removed' : 'moved',
        title: r.title,
        url: r.url,
        group: { tabs: r.tabs, alreadyOpen: r.alreadyOpen },
      };
    }

    let tabId: number;
    try {
      ({ tabId } = await reopen(api, entry, options.active ?? false));
      await api.tabs.get(tabId); // 2. it really exists
    } catch (e) {
      return { status: 'failed', error: `could not reopen the tab: ${message(e)}` };
    }

    await resplit(api, db, [tabId]);
    const bookmark = await removeShelfBookmark(api, db, entry);
    try {
      await db.shelfLog.update(entry.id, { undoneAt: options.now() });
      const page = await db.pages.get(normalisedKey(entry.url));
      if (page?.bookmarkId === entry.bookmarkId && bookmark === 'removed') {
        await db.pages.update(page.key, { bookmarkId: undefined });
      }
    } catch (e) {
      return { status: 'failed', error: `reopened, but could not record the undo: ${message(e)}` };
    }
    return { status: 'undone', tabId, bookmark, title: entry.title, url: entry.url };
  });
}

async function removeShelfBookmark(
  api: ChromeApi,
  db: TaggedDb,
  entry: ShelfLogEntry
): Promise<BookmarkOutcome> {
  let node: Awaited<ReturnType<ChromeApi['bookmarks']['get']>>;
  try {
    node = await api.bookmarks.get(entry.bookmarkId);
  } catch {
    return 'missing';
  }
  const shelfFolder = await getStoredShelfFolderId(db);
  if (shelfFolder === undefined || node.parentId !== shelfFolder) return 'moved';
  if (node.url === undefined || normalisedKey(node.url) !== normalisedKey(entry.url)) {
    return 'changed';
  }
  const others = await db.shelfLog
    .where('bookmarkId')
    .equals(entry.bookmarkId)
    .filter((e) => e.id !== entry.id && e.undoneAt === undefined)
    .count();
  if (others > 0) return 'shared';
  try {
    await api.bookmarks.remove(entry.bookmarkId);
    return 'removed';
  } catch {
    return 'missing';
  }
}
