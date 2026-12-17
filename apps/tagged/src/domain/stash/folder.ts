import { type ChromeApi, getOtherBookmarksId } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';

export const TAGGED_FOLDER_TITLE = 'Tagged';
export const SHELF_FOLDER_TITLE = 'Shelf';
const FOLDER_ID_KEY = 'taggedFolderId';
const SHELF_FOLDER_ID_KEY = 'shelfFolderId';

/** Looks like ours: only bookmarks, plus at most the "Shelf" subfolder. */
async function looksLikeTaggedFolder(api: ChromeApi, id: string): Promise<boolean> {
  const children = await api.bookmarks.getChildren(id);
  return children.every((n) => n.url !== undefined || n.title === SHELF_FOLDER_TITLE);
}

/**
 * Ensures *Other bookmarks › Tagged* exists and returns its id.
 *  - A stored id that still resolves to a folder is trusted wherever the user moved or however
 *    they renamed it (§7.16 rule 6: followed by id, not by path).
 *  - Otherwise adopt a folder titled "Tagged" directly under Other bookmarks, but only one that
 *    looks like ours (no subfolders except "Shelf"): an unrelated user folder of that name is
 *    left alone.
 *  - Otherwise create one. The id is stored.
 */
export async function ensureTaggedFolder(api: ChromeApi, db: TaggedDb): Promise<string> {
  const stored = await db.meta.get(FOLDER_ID_KEY);
  if (typeof stored?.value === 'string') {
    try {
      const node = await api.bookmarks.get(stored.value);
      if (node.url === undefined) return node.id;
    } catch {
      // The user deleted it; fall through and repair.
    }
  }

  const otherId = await getOtherBookmarksId(api);
  const siblings = await api.bookmarks.getChildren(otherId);
  let folderId: string | undefined;
  for (const node of siblings) {
    if (node.url === undefined && node.title === TAGGED_FOLDER_TITLE) {
      if (await looksLikeTaggedFolder(api, node.id)) {
        folderId = node.id;
        break;
      }
    }
  }
  folderId ??= (await api.bookmarks.create({ parentId: otherId, title: TAGGED_FOLDER_TITLE })).id;
  await db.meta.put({ key: FOLDER_ID_KEY, value: folderId });
  return folderId;
}

/** The stored folder id, without creating anything. */
export async function getStoredTaggedFolderId(db: TaggedDb): Promise<string | undefined> {
  const stored = await db.meta.get(FOLDER_ID_KEY);
  return typeof stored?.value === 'string' ? stored.value : undefined;
}

/**
 * Ensures the *Tagged › Shelf* subfolder exists and returns its id (§5.2).
 *  - A stored id that still resolves to a folder is trusted wherever the user moved it (rule 6).
 *  - Otherwise (never created, or the user deleted it) adopt a folder titled "Shelf" directly
 *    under the Tagged folder, else create one. The id is stored again, so a deleted folder is
 *    repaired on the next sweep.
 */
export async function ensureShelfFolder(api: ChromeApi, db: TaggedDb): Promise<string> {
  const stored = await db.meta.get(SHELF_FOLDER_ID_KEY);
  if (typeof stored?.value === 'string') {
    try {
      const node = await api.bookmarks.get(stored.value);
      if (node.url === undefined) return node.id;
    } catch {
      // Deleted by the user; repair below.
    }
  }
  const taggedId = await ensureTaggedFolder(api, db);
  const children = await api.bookmarks.getChildren(taggedId);
  const found = children.find((n) => n.url === undefined && n.title === SHELF_FOLDER_TITLE);
  const id =
    found?.id ?? (await api.bookmarks.create({ parentId: taggedId, title: SHELF_FOLDER_TITLE })).id;
  await db.meta.put({ key: SHELF_FOLDER_ID_KEY, value: id });
  return id;
}

/** The stored Shelf folder id, without creating anything. */
export async function getStoredShelfFolderId(db: TaggedDb): Promise<string | undefined> {
  const stored = await db.meta.get(SHELF_FOLDER_ID_KEY);
  return typeof stored?.value === 'string' ? stored.value : undefined;
}
