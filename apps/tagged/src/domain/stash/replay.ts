import { type ChromeApi, isBookmarkNotFound } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import type { PendingClose, TaggedDb } from '../db';
import { workCollapseOptions } from '../settings';
import { finishGroupTrims } from '../shelf/group-shelf';
import { recordShelfLog, shelfLogId } from '../shelf/log';
import { normalisedKey, stripCredentials } from '../url-key';
import { closeIfUnchanged } from './close';
import { getStoredShelfFolderId, getStoredTaggedFolderId } from './folder';
import { finishStashedGroups } from './group';
import { coveredByGroup, type HeldRules, settleHeld } from './held';
import { ASKING_REASON } from './remove';
import { recordArchivedPage } from './stash';

/**
 * Worker-start replay of the close journal (§7.16 rule 1). It closes a tab only when it can PROVE
 * the tab is the one that was stashed:
 *   the row's session id is the current session, AND `tabs.get(row.tabId)` succeeds, AND that
 *   tab's URL (strict) equals the row's, AND it is not pinned, AND the bookmark verifies.
 * Anything short of that leaves every tab open:
 *   - bookmark verified, tab can't be proven (old session, navigated, pinned): `completedUnproven`,
 *     the row is deleted (the page is safe in the bookmark);
 *   - bookmark verified, tab gone: `completed`, row deleted;
 *   - no bookmark id (the worker died before recording it): look for a bookmark for that URL in the
 *     Tagged folder and adopt it, else needs-attention;
 *   - the bookmark can't be verified, or the row already failed: `needsAttention`. Never auto-close;
 *   - the row is `removing` (the page asked "Leave site?"): never closed again. It is finished if
 *     the tab is gone, and otherwise waits (`held.ts`).
 */

export interface ReplayResult {
  /** The tab was already closed: finished, row deleted. */
  completed: number;
  /** The tab was proven to be the stashed one, and has now been closed. */
  retried: number;
  /** The bookmark is safe but the tab was left open (old session, navigated, or pinned). */
  completedUnproven: number;
  /** Rows that had no bookmark id and were matched to an existing bookmark. */
  adopted: number;
  /** Rows whose close failed again; they stay for the next replay. */
  stillFailing: number;
  /** Rows the user must look at (shown in the undo list). */
  needsAttention: PendingClose[];
}

/** After this many failed replay attempts a row stops retrying and is shown to the user. */
export const MAX_REPLAY_ATTEMPTS = 5;
/** A same-session close is only retried while the row is younger than this. */
export const MAX_RETRY_AGE_MS = 2 * 60_000;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function listNeedsAttention(db: TaggedDb): Promise<PendingClose[]> {
  return db.pendingClose.where('status').equals('failed').sortBy('createdAt');
}

export function replayJournal(
  api: ChromeApi,
  db: TaggedDb,
  options: HeldRules & { now: () => number; locks: LockManager }
): Promise<ReplayResult> {
  return options.locks.request(STASH_LOCK, async () => {
    await options.ready?.();
    const result = await replayLocked(api, db, options.now, options.isPrivate);
    // After the rows: the pages of tabs that did close are recorded by now.
    await finishStashedGroups(api, db, options.now).catch((e) =>
      console.error('[tagged] could not finish a stashed group', e)
    );
    return result;
  });
}

async function replayLocked(
  api: ChromeApi,
  db: TaggedDb,
  now: () => number,
  isPrivate: HeldRules['isPrivate']
): Promise<ReplayResult> {
  const result: ReplayResult = {
    completed: 0,
    retried: 0,
    completedUnproven: 0,
    adopted: 0,
    stillFailing: 0,
    needsAttention: [],
  };
  // A group Shelf whose record trim failed after a partial close: redo it first.
  await finishGroupTrims(db).catch(() => undefined);
  const rows = (await db.pendingClose.toArray()).sort((a, b) => a.createdAt - b.createdAt);
  if (rows.length === 0) return result;
  const sessionId = await getOrCreateSessionId(api);

  const attention = async (row: PendingClose, error: string) => {
    const failed: PendingClose = { ...row, status: 'failed', error, updatedAt: now() };
    await db.pendingClose.put(failed);
    result.needsAttention.push(failed);
  };

  // A failed attempt counts toward the cap; at the cap the row is surfaced instead of retried forever.
  const retryLater = async (row: PendingClose, error: string) => {
    const attempts = (row.attempts ?? 0) + 1;
    if (attempts >= MAX_REPLAY_ATTEMPTS) {
      await attention({ ...row, attempts }, `gave up after ${attempts} attempts: ${error}`);
      return;
    }
    await db.pendingClose.update(row.key, { error, attempts, updatedAt: now() });
    result.stillFailing += 1;
  };

  const work = await workCollapseOptions(api);
  const savePage = (row: PendingClose, bookmarkId: string) =>
    recordArchivedPage(
      db,
      {
        key: row.normalisedUrl,
        url: stripCredentials(row.url),
        title: row.title,
        bookmarkId,
        at: now(),
      },
      work
    );

  for (const row of rows) {
    if (row.status === 'failed') {
      result.needsAttention.push(row);
      continue;
    }
    if (row.removing && row.sessionId === sessionId) {
      const state = await settleHeld(api, db, row, now, isPrivate).catch(() => 'waiting' as const);
      if (state === 'finished') result.completed += 1;
      else if (state === 'dropped') result.completedUnproven += 1;
      else result.stillFailing += 1;
      continue;
    }

    let bookmarkId = row.bookmarkId;
    if (bookmarkId === undefined) {
      const found = await findStashedBookmark(api, db, row.normalisedUrl, row.reason);
      if (!found) {
        await attention(row, 'interrupted before a bookmark was recorded, and none was found');
        continue;
      }
      // Adopting a user-created bookmark in the Tagged folder is intentional: the page is saved
      // either way, and closing a tab still requires the tab-identity proof below.
      bookmarkId = found;
      await db.pendingClose.update(row.key, { status: 'bookmarked', bookmarkId, updatedAt: now() });
      result.adopted += 1;
    }

    try {
      const node = await api.bookmarks.get(bookmarkId);
      if (node.url === undefined || normalisedKey(node.url) !== row.normalisedUrl) {
        await attention(row, 'bookmark does not match the journal row');
        continue;
      }
    } catch (e) {
      if (isBookmarkNotFound(e)) await attention(row, `bookmark is missing: ${message(e)}`);
      else await retryLater(row, `bookmark verify failed: ${message(e)}`);
      continue;
    }

    // Tab ids from another session mean nothing, and a late retry must not surprise the user:
    // only a young row is retried. Anything else just finishes, with the tab left open.
    if (row.sessionId !== sessionId || now() - row.createdAt >= MAX_RETRY_AGE_MS) {
      // Nothing new is written about a site that has turned private.
      if (isPrivate?.(row.url)) {
        await db.pendingClose.delete(row.key);
        result.completedUnproven += 1;
        continue;
      }
      if (row.reason === 'shelf' && !(await coveredByGroup(db, bookmarkId))) {
        // A Shelf close that was interrupted and cannot be proven: the tab stays open and the
        // bookmark stays in Shelf. Say so in the undo list (pre-marked undone: there is nothing
        // to reopen) so the Shelf view is not silent about it.
        try {
          await recordShelfLog(db, {
            id: shelfLogId(row.key, row.createdAt),
            sessionId: row.sessionId,
            url: row.url,
            title: row.title,
            bookmarkId,
            windowId: row.windowId ?? 0,
            index: row.index ?? 0,
            shelvedAt: now(),
            undoneAt: now(),
            interrupted: true,
          });
        } catch (e) {
          await retryLater(row, `could not record the interrupted shelf entry: ${message(e)}`);
          continue;
        }
      }
      // Unless the tab is provably still open, it may have closed before its page was recorded.
      const stillOpen =
        row.sessionId === sessionId &&
        (await api.tabs.get(row.tabId).then(
          () => true,
          () => false
        ));
      if (!stillOpen) {
        try {
          await savePage(row, bookmarkId);
        } catch (e) {
          await retryLater(row, `could not record the page: ${message(e)}`);
          continue;
        }
      }
      await db.pendingClose.delete(row.key);
      result.completedUnproven += 1;
      continue;
    }

    // A `snooze` close is only ever finished for a snooze that names this tab: without one the
    // tab would turn into a plain stash that never wakes. It stays open, the row goes to the user.
    if (row.reason === 'snooze' && !(await snoozeReferences(db, row))) {
      await attention(row, 'no snooze refers to this tab, so it was left open');
      continue;
    }

    await db.pendingClose.update(row.key, { removing: true, updatedAt: now() });
    const closed = await closeIfUnchanged(api, row.tabId, row.normalisedUrl, {
      allowPinned: false,
      requireInactive: true,
      // A Shelf close is automatic, so it keeps every guard the sweep had.
      ...(row.reason === 'shelf' ? { requireSilent: true, requireUngrouped: true } : {}),
    });
    if (closed === 'asking') {
      await db.pendingClose.update(row.key, { error: ASKING_REASON, updatedAt: now() });
      result.stillFailing += 1;
      continue;
    }
    if (typeof closed === 'object') {
      await db.pendingClose.update(row.key, { removing: false });
      await retryLater(row, `tab close failed: ${closed.error}`);
      continue;
    }
    if (closed === 'closed' || closed === 'gone') {
      // The worker died before finishing: the Shelf undo entry first, then the page record, and
      // only then may the row go.
      try {
        if (row.reason === 'shelf' && !(await coveredByGroup(db, bookmarkId))) {
          await recordShelfLog(db, {
            id: shelfLogId(row.key, row.createdAt),
            sessionId: row.sessionId,
            url: row.url,
            title: row.title,
            bookmarkId,
            windowId: row.windowId ?? 0,
            index: row.index ?? 0,
            shelvedAt: now(),
          });
        }
        await savePage(row, bookmarkId);
      } catch (e) {
        await retryLater(row, `could not record the closed tab: ${message(e)}`);
        continue;
      }
    }
    await db.pendingClose.delete(row.key);
    if (closed === 'closed') result.retried += 1;
    else if (closed === 'gone') result.completed += 1;
    else result.completedUnproven += 1;
  }
  return result;
}

async function snoozeReferences(db: TaggedDb, row: PendingClose): Promise<boolean> {
  const rows = await db.snoozes.where('status').anyOf('pending', 'sleeping', 'waking').toArray();
  return rows.some(
    (r) => r.sessionId === row.sessionId && r.items.some((i) => i.tabId === row.tabId)
  );
}

async function findStashedBookmark(
  api: ChromeApi,
  db: TaggedDb,
  normalisedUrl: string,
  reason: PendingClose['reason']
): Promise<string | undefined> {
  const folderId =
    reason === 'shelf' ? await getStoredShelfFolderId(db) : await getStoredTaggedFolderId(db);
  if (folderId === undefined) return undefined;
  try {
    const children = await api.bookmarks.getChildren(folderId);
    return children.find((n) => n.url !== undefined && normalisedKey(n.url) === normalisedUrl)?.id;
  } catch {
    return undefined;
  }
}
