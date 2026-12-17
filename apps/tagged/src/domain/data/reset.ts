import type { ChromeApi } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { NOTICE_KEY } from '../bookmarks/notice';
import { ADOPTED_KEY, taggedTreeBookmarks } from '../bookmarks/scope';
import { applyTitleTags, titleTagsEnabled } from '../bookmarks/title-sync';
import type { TaggedDb } from '../db';
import { RETRIEVAL_META_KEY } from '../retrieval/counter';
import { SETTINGS_KEY } from '../settings';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import { DATA_LOCK } from './import';

/**
 * Reset (Settings > Data, type `reset`). Clears tags, pages, stashed groups, the Shelf log,
 * retrieval counts and the adopted-folder choice, and returns the settings to
 * their defaults (so Shelf ends up off).
 *
 * DATA SAFETY: no bookmark is deleted, moved or retitled by the reset itself. The one title write
 * is undoing `#tags` in Tagged-tree titles when that setting was on, so no stale suffixes stay
 * behind with the tags gone.
 *
 * Decision: while the close journal has ANY row (pending, bookmarked or failed) the reset is
 * REFUSED with "a close is in progress", rather than clearing around it: a journal row is the
 * only proof of a tab that was bookmarked but maybe not closed (§7.16 rule 1).
 * Takes the stash lock, so a reset never races a stash or a Shelf sweep.
 */

export const RESET_CONFIRM = 'reset';

export type ResetResult =
  | { status: 'reset'; pages: number; tags: number }
  | { status: 'blocked'; reason: 'close-in-progress'; rows: number; message: string };

export interface ResetDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now?: () => number;
}

/**
 * The Tagged folder and its bookmarks are ours and survive a reset, and so do the stored folder
 * ids (`taggedFolderId`, `shelfFolderId`). The page records are gone, so index the bookmarks
 * inside the stored Tagged tree again as plain records, so the pages Tagged saved stay findable.
 * Nothing is searched for by name: a folder is ours only because its id was stored. Reads
 * bookmarks only.
 */
async function reindexTaggedTree(deps: ResetDeps, now: () => number): Promise<number> {
  const { api, db } = deps;
  let n = 0;
  try {
    for (const b of await taggedTreeBookmarks(api, db)) {
      if (!isHttpUrl(b.url)) continue;
      const url = stripCredentials(b.url);
      const key = normalisedKey(url);
      if (await db.pages.get(key)) continue;
      const at = now();
      await db.pages.put({
        key,
        url,
        title: b.title.trim() || url,
        tagIds: [],
        bookmarkId: b.id,
        createdAt: at,
        updatedAt: at,
        retrievals: 0,
      });
      n += 1;
    }
  } catch {
    // Best effort: the bookmark observers index the rest as events arrive.
  }
  return n;
}

export function resetData(deps: ResetDeps): Promise<ResetResult> {
  return deps.locks.request(STASH_LOCK, () =>
    deps.locks.request(DATA_LOCK, async (): Promise<ResetResult> => {
      const { api, db } = deps;
      const rows = await db.pendingClose.count();
      if (rows > 0) {
        return {
          status: 'blocked',
          reason: 'close-in-progress',
          rows,
          message: 'A close is in progress, so nothing was reset. Try again in a moment.',
        };
      }
      if (await titleTagsEnabled(api)) await applyTitleTags(deps, false);
      const counts = await db.transaction(
        'rw',
        db.tags,
        db.pages,
        db.stashedGroups,
        db.shelfLog,
        db.meta,
        async () => {
          const out = { pages: await db.pages.count(), tags: await db.tags.count() };
          await Promise.all([
            db.tags.clear(),
            db.pages.clear(),
            db.stashedGroups.clear(),
            db.shelfLog.clear(),
          ]);
          // The folder-id rows stay: the Tagged folder and its bookmarks are kept.
          await db.meta.bulkDelete([RETRIEVAL_META_KEY, NOTICE_KEY]);
          return out;
        }
      );
      await api.storage.local.remove(ADOPTED_KEY);
      await api.storage.sync.remove(SETTINGS_KEY);
      await reindexTaggedTree(deps, deps.now ?? Date.now);
      return { status: 'reset', ...counts };
    })
  );
}
