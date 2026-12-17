import { bookmarkNodeExists, type ChromeApi } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import type { PageMeta, TaggedDb } from '../db';
import {
  ensureShelfFolder,
  ensureTaggedFolder,
  getStoredShelfFolderId,
  getStoredTaggedFolderId,
} from '../stash/folder';
import { setNotice } from './notice';
import { desiredTitle, titleTagsEnabled } from './title-sync';

/**
 * Folder repair (reset proposal §7.16 rule 6): the user deleted the Tagged folder, or its Shelf
 * subfolder, in Chrome's bookmark manager.
 *
 * Decisions:
 *  - **Tagged folder deleted:** recreate it (`ensureTaggedFolder`), then re-create a bookmark for
 *    every page whose stored `bookmarkId` no longer resolves and is not adopted. Each gets the
 *    new id. One notice records it ("Tagged folder was deleted. Recreated it with 42 pages.").
 *    Pages that merely carry tags or a note, with no bookmark ever, are NOT given one: nothing
 *    pointed into the folder for them, and a bookmark nobody asked for is clutter.
 *  - **Shelf folder deleted:** only the Shelf folder is recreated, empty. Pages that sat in it
 *    are NOT re-created: Shelf puts pages there on purpose to get them out of the way, and
 *    deleting the folder is the user clearing them. Their records keep tags and notes; only the
 *    dead bookmark pointer is cleared. The same holds when the whole Tagged tree is deleted: pages
 *    that were in Shelf come back as records without a bookmark, not as Tagged bookmarks.
 *  - Takes the stash lock, so it never interleaves with a stash or a sweep. Idempotent: it only
 *    acts when the STORED id equals the lost id and no longer resolves, so the burst of events a
 *    folder deletion can cause (one per child, then the folder) produces exactly one repair.
 */

export interface RepairDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
}

export type RepairResult =
  | { status: 'noop' }
  | { status: 'repaired'; folderId: string; recreated: number; failed: number; shelfPages: number };

const resolvesToFolder = async (api: ChromeApi, id: string): Promise<boolean> => {
  // Only "not found" means gone; a transient failure rejects, so no repair runs on a guess.
  const node = await bookmarkNodeExists(api, id);
  return node !== undefined && node.url === undefined;
};

const resolvesToBookmark = async (api: ChromeApi, id: string): Promise<boolean> => {
  return (await bookmarkNodeExists(api, id))?.url !== undefined;
};

/** Whether the stored Tagged folder id exists but no longer resolves. */
export async function taggedFolderIsLost(
  api: ChromeApi,
  db: TaggedDb
): Promise<string | undefined> {
  const stored = await getStoredTaggedFolderId(db);
  return stored !== undefined && !(await resolvesToFolder(api, stored)) ? stored : undefined;
}

export async function shelfFolderIsLost(api: ChromeApi, db: TaggedDb): Promise<string | undefined> {
  const stored = await getStoredShelfFolderId(db);
  return stored !== undefined && !(await resolvesToFolder(api, stored)) ? stored : undefined;
}

export function repairTaggedFolder(deps: RepairDeps, lostId: string): Promise<RepairResult> {
  return deps.locks.request(STASH_LOCK, async (): Promise<RepairResult> => {
    const { api, db } = deps;
    // Re-check inside the lock: an earlier repair (or a stash) may already have replaced it.
    if ((await getStoredTaggedFolderId(db)) !== lostId) return { status: 'noop' };
    if (await resolvesToFolder(api, lostId)) return { status: 'noop' };

    const shelved = new Set(
      (await db.shelfLog.toArray()).filter((e) => e.undoneAt === undefined).map((e) => e.bookmarkId)
    );
    // Read the pages BEFORE the folder is recreated, so the new bookmarks cannot be mistaken for old pointers.
    const pointing = await db.pages
      .filter((p) => p.bookmarkId !== undefined && p.source !== 'adopted')
      .toArray();
    const dead: PageMeta[] = [];
    let shelfPages = 0;
    const toClear: PageMeta[] = [];
    for (const page of pointing) {
      const id = page.bookmarkId as string;
      if (await resolvesToBookmark(api, id)) continue;
      if (shelved.has(id)) {
        shelfPages += 1;
        toClear.push(page);
      } else dead.push(page);
    }

    const folderId = await ensureTaggedFolder(api, db);
    const titleTags = await titleTagsEnabled(api);
    let recreated = 0;
    let failed = 0;
    for (const page of dead) {
      try {
        const title = titleTags ? await desiredTitle(db, page) : page.title;
        const node = await api.bookmarks.create({ parentId: folderId, title, url: page.url });
        await db.pages.update(page.key, { bookmarkId: node.id });
        recreated += 1;
      } catch {
        failed += 1; // left as it was; the next repair or stash tries again
      }
    }
    for (const page of toClear) await db.pages.update(page.key, { bookmarkId: undefined });

    const text =
      failed === 0
        ? `Tagged folder was deleted. Recreated it with ${recreated} page${recreated === 1 ? '' : 's'}.`
        : `Tagged folder was deleted. Recreated it with ${recreated} page${recreated === 1 ? '' : 's'}; ${failed} could not be restored.`;
    await setNotice(db, text, deps.now());
    return { status: 'repaired', folderId, recreated, failed, shelfPages };
  });
}

export function repairShelfFolder(deps: RepairDeps, lostId: string): Promise<RepairResult> {
  return deps.locks.request(STASH_LOCK, async (): Promise<RepairResult> => {
    const { api, db } = deps;
    if ((await getStoredShelfFolderId(db)) !== lostId) return { status: 'noop' };
    if (await resolvesToFolder(api, lostId)) return { status: 'noop' };
    // Pages that were shelved keep their records; only the pointer to the deleted bookmark goes.
    const shelved = (await db.shelfLog.toArray())
      .filter((e) => e.undoneAt === undefined)
      .map((e) => e.bookmarkId);
    let cleared = 0;
    if (shelved.length > 0) {
      const pages = await db.pages.where('bookmarkId').anyOf(shelved).toArray();
      for (const page of pages) {
        if (page.source === 'adopted') continue;
        await db.pages.update(page.key, { bookmarkId: undefined });
        cleared += 1;
      }
    }
    const folderId = await ensureShelfFolder(api, db);
    await setNotice(db, 'Shelf folder was deleted. Recreated it empty.', deps.now());
    return { status: 'repaired', folderId, recreated: 0, failed: 0, shelfPages: cleared };
  });
}
