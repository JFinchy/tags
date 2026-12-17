import { BOOKMARKS_ROOT_ID, type BookmarkNode, type ChromeApi } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import { getStoredShelfFolderId, getStoredTaggedFolderId } from '../stash/folder';

/**
 * Where a bookmark lives, which decides what Tagged may do with it (reset proposal §7.16 rule 6
 * and the M2-2b data-safety rule):
 *
 *  - `tagged`: inside the Tagged folder tree (Tagged and Tagged › Shelf), found by the STORED
 *    folder id. Tagged owns these: it may create, retitle and remove them.
 *  - `adopted`: inside a folder the user chose to include in search (or anywhere, with "All
 *    bookmarks"), but not inside the Tagged tree. Tagged only READS these. It never calls
 *    `bookmarks.update`, `move` or `remove` on one.
 *  - `elsewhere`: everything else. Ignored.
 */

export type Scope = 'tagged' | 'adopted' | 'elsewhere';

/** The user's choice of bookmarks to include in search. Folder ids are per device, so `storage.local`. */
export interface AdoptedSelection {
  all: boolean;
  folderIds: string[];
}

export const ADOPTED_KEY = 'tagged.adopted';
export const EMPTY_SELECTION: AdoptedSelection = { all: false, folderIds: [] };

export const isSelectionActive = (s: AdoptedSelection): boolean => s.all || s.folderIds.length > 0;

/** Reads the stored selection, tolerating anything: junk reads as "nothing adopted". Never rejects. */
export async function readSelection(api: ChromeApi): Promise<AdoptedSelection> {
  try {
    const raw = (await api.storage.local.get(ADOPTED_KEY))[ADOPTED_KEY];
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
      return { ...EMPTY_SELECTION };
    const r = raw as Record<string, unknown>;
    const ids = Array.isArray(r.folderIds)
      ? r.folderIds.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : [];
    return { all: r.all === true, folderIds: [...new Set(ids)] };
  } catch {
    return { ...EMPTY_SELECTION };
  }
}

export async function writeSelection(api: ChromeApi, selection: AdoptedSelection): Promise<void> {
  await api.storage.local.set({
    [ADOPTED_KEY]: { all: selection.all, folderIds: [...new Set(selection.folderIds)] },
  });
}

/**
 * The stored selection with every folder that no longer exists (deleted, or turned into a
 * bookmark) dropped, and the Tagged folder, the Shelf folder and anything inside the Tagged tree
 * removed (they are always ours, never listed, and never `adopted`).
 * The cleaned selection is written back when it changed: a deleted folder disappears quietly.
 */
export async function loadSelection(api: ChromeApi, db: TaggedDb): Promise<AdoptedSelection> {
  const stored = await readSelection(api);
  const taggedId = await getStoredTaggedFolderId(db);
  const shelfId = await getStoredShelfFolderId(db);
  const taggedOnly: ScopeContext = { taggedId, adopted: EMPTY_SELECTION };
  const live: string[] = [];
  for (const id of stored.folderIds) {
    if (id === taggedId || id === shelfId || id === BOOKMARKS_ROOT_ID) continue;
    try {
      const node = await api.bookmarks.get(id);
      if (node.url !== undefined) continue;
      if ((await scopeOfNode(api, taggedOnly, node)) === 'tagged') continue;
      live.push(id);
    } catch {
      // Deleted by the user: dropped quietly.
    }
  }
  const cleaned = { all: stored.all, folderIds: live };
  if (live.length !== stored.folderIds.length) await writeSelection(api, cleaned);
  return cleaned;
}

export interface ScopeContext {
  taggedId: string | undefined;
  adopted: AdoptedSelection;
}

export async function loadScope(api: ChromeApi, db: TaggedDb): Promise<ScopeContext> {
  return { taggedId: await getStoredTaggedFolderId(db), adopted: await readSelection(api) };
}

const MAX_DEPTH = 64;

/** The scope of an existing node, by walking up its ancestors. A node that no longer exists is `elsewhere`. */
export async function scopeOfNode(
  api: ChromeApi,
  ctx: ScopeContext,
  node: BookmarkNode
): Promise<Scope> {
  if (node.id === ctx.taggedId) return 'tagged';
  let adopted = ctx.adopted.all || ctx.adopted.folderIds.includes(node.id);
  let parentId = node.parentId;
  for (let depth = 0; parentId !== undefined && depth < MAX_DEPTH; depth += 1) {
    if (parentId === ctx.taggedId) return 'tagged';
    if (ctx.adopted.folderIds.includes(parentId)) adopted = true;
    if (parentId === BOOKMARKS_ROOT_ID) break;
    try {
      parentId = (await api.bookmarks.get(parentId)).parentId;
    } catch {
      return 'elsewhere';
    }
  }
  return adopted ? 'adopted' : 'elsewhere';
}

export async function scopeOf(api: ChromeApi, ctx: ScopeContext, id: string): Promise<Scope> {
  try {
    return await scopeOfNode(api, ctx, await api.bookmarks.get(id));
  } catch {
    return 'elsewhere';
  }
}

/** Every URL bookmark under `rootId` (depth first), skipping the folder `skipFolderId` and its subtree. */
export async function walkBookmarks(
  api: ChromeApi,
  rootId: string,
  skipFolderId?: string,
  seen: Set<string> = new Set()
): Promise<BookmarkNode[]> {
  const out: BookmarkNode[] = [];
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (seen.has(id) || id === skipFolderId) continue;
    seen.add(id);
    let children: BookmarkNode[];
    try {
      children = await api.bookmarks.getChildren(id);
    } catch {
      continue; // removed while walking
    }
    // Push folders in reverse so the walk keeps the user's order.
    const folders: string[] = [];
    for (const child of children) {
      if (child.url !== undefined) out.push(child);
      else folders.push(child.id);
    }
    for (let i = folders.length - 1; i >= 0; i -= 1) stack.push(folders[i] as string);
  }
  return out;
}

/** Every bookmark inside the Tagged tree (Tagged and Shelf, any depth). Empty when there is no stored folder. */
export async function taggedTreeBookmarks(api: ChromeApi, db: TaggedDb): Promise<BookmarkNode[]> {
  const taggedId = await getStoredTaggedFolderId(db);
  if (taggedId === undefined) return [];
  return walkBookmarks(api, taggedId);
}
