import { BOOKMARKS_ROOT_ID, type BookmarkNode, type ChromeApi } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import { getStoredShelfFolderId, getStoredTaggedFolderId } from '../stash/folder';

/** Setup reads the person's bookmark tree with this one walk. It only ever reads. */

export interface WalkedFolder {
  id: string;
  title: string;
  /** One of Chrome's own top folders (Bookmarks bar, Other bookmarks, ...), whatever its language. */
  container: boolean;
  /** Ids from the top folder down to this one. */
  ids: string[];
  /** Titles of the same folders. */
  path: string[];
  /** The bookmarks directly in this folder. */
  bookmarks: BookmarkNode[];
}

/** Every folder outside Tagged's own, depth first in the person's order. */
export async function walkFolders(api: ChromeApi, db: TaggedDb): Promise<WalkedFolder[]> {
  const ours = new Set(
    [await getStoredTaggedFolderId(db), await getStoredShelfFolderId(db)].filter(Boolean)
  );
  const out: WalkedFolder[] = [];
  const stack: Array<Omit<WalkedFolder, 'bookmarks'>> = [];
  const push = (nodes: BookmarkNode[], ids: string[], path: string[]) => {
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const node = nodes[i] as BookmarkNode;
      if (node.url !== undefined || ours.has(node.id)) continue;
      stack.push({
        id: node.id,
        title: node.title,
        container: ids.length === 0,
        ids: [...ids, node.id],
        path: [...path, node.title],
      });
    }
  };
  push(await api.bookmarks.getChildren(BOOKMARKS_ROOT_ID), [], []);
  const seen = new Set<string>();
  while (stack.length > 0) {
    const folder = stack.pop() as Omit<WalkedFolder, 'bookmarks'>;
    if (seen.has(folder.id)) continue;
    seen.add(folder.id);
    let children: BookmarkNode[];
    try {
      children = await api.bookmarks.getChildren(folder.id);
    } catch {
      continue; // removed while walking
    }
    out.push({ ...folder, bookmarks: children.filter((c) => c.url !== undefined) });
    push(children, folder.ids, folder.path);
  }
  return out;
}
