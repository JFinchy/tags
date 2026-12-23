import { type ChromeApi, WINDOW_ID_NONE } from '../../platform/chrome-api';
import { getOrCreateSessionId } from '../../platform/session';
import type { ShelfLogEntry, StashedGroup, TaggedDb } from '../db';
import { reopenAt } from '../groups/reopen';
import { resplit } from '../layouts/pairs';
import { openKeys } from '../snapshots/restore';
import { normalisedKey } from '../url-key';

/**
 * Undo for a group the sweep shelved as a unit (§7.11): the same order as a tab's Undo (§7.16
 * rule 1's mirror image).
 *   1. reopen the pages, in their old order, in the window they sat in if it still exists in this
 *      browser session (else the last focused one); a page that is already open again is not
 *      opened twice;
 *   2. verify the tabs exist, and put the reopened ones back in a group with the old title and colour;
 *   3. only then remove each bookmark, and only one that is still in the dated subfolder and still
 *      for that page (a bookmark the person moved or changed stays), then the subfolder if it is
 *      empty. Folders and bookmarks the person added are never touched;
 *   4. mark the entry undone and drop the group's stash row. Undoing twice is a no-op.
 * A failure before step 3 leaves every bookmark and the entry as they were.
 */

export type GroupUndoOutcome =
  | {
      status: 'undone';
      tabId: number;
      tabs: number;
      /** Pages that were open already and so not opened again. */
      alreadyOpen: number;
      bookmark: 'removed' | 'kept';
      title: string;
      url: string;
    }
  | { status: 'failed'; error: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function targetWindow(api: ChromeApi, record: StashedGroup): Promise<number | undefined> {
  const shelf = record.shelf;
  if (!shelf) return undefined;
  try {
    // Window ids only mean something inside the browser session that wrote them.
    if (shelf.sessionId !== (await getOrCreateSessionId(api))) return undefined;
    const w = await api.windows.get(shelf.windowId);
    return w.id === WINDOW_ID_NONE ? undefined : w.id;
  } catch {
    return undefined;
  }
}

export async function undoGroupEntry(
  api: ChromeApi,
  db: TaggedDb,
  entry: ShelfLogEntry,
  options: { now: () => number; active?: boolean }
): Promise<GroupUndoOutcome> {
  const record = entry.groupStashId ? await db.stashedGroups.get(entry.groupStashId) : undefined;
  const shelf = record?.shelf;
  if (!record || !shelf) return { status: 'failed', error: 'the group record is missing' };

  // 1. Reopen.
  let windowId = await targetWindow(api, record);
  const open = await openKeys(api);
  const opened: number[] = [];
  const present: number[] = []; // every page of the group that is open now, reopened or not
  let alreadyOpen = 0;
  try {
    const wanted = [...shelf.tabs].sort((a, b) => a.index - b.index);
    for (const [i, t] of wanted.entries()) {
      const key = normalisedKey(t.url);
      if (open.has(key)) {
        alreadyOpen += 1;
        continue;
      }
      let created: { id: number; windowId: number };
      try {
        created = await reopenAt(api, {
          url: t.url,
          active: (options.active ?? false) && i === 0,
          ...(windowId === undefined ? {} : { windowId, index: t.index }),
        });
      } catch (e) {
        if (windowId === undefined) throw e;
        // The window went away between the check and the call: the last focused one it is.
        windowId = undefined;
        created = await reopenAt(api, {
          url: t.url,
          active: (options.active ?? false) && i === 0,
        });
      }
      windowId ??= created.windowId;
      open.add(key);
      opened.push(created.id);
      present.push(created.id);
    }
    // 2. They really exist.
    for (const id of opened) await api.tabs.get(id);
  } catch (e) {
    return { status: 'failed', error: `could not reopen the tabs: ${message(e)}` };
  }
  if (opened.length > 0 && windowId !== undefined) {
    try {
      const gid = await api.tabs.group({ tabIds: opened, createProperties: { windowId } });
      await api.tabGroups.update(gid, { title: record.title, color: record.color });
    } catch (e) {
      // The pages are back; only the grouping failed. Say nothing worse than that.
      console.error('[tagged] shelf undo: could not regroup the tabs', message(e));
    }
  }

  await resplit(api, db, opened);

  // 3. Bookmarks, then the subfolder.
  let removedAll = true;
  for (const t of shelf.tabs) {
    if (!(await removeOwnBookmark(api, db, t.bookmarkId, shelf.folderId, t.url)))
      removedAll = false;
  }
  try {
    const left = await api.bookmarks.getChildren(shelf.folderId);
    if (left.length === 0) await api.bookmarks.remove(shelf.folderId);
    else removedAll = false;
  } catch {
    // The folder is gone, or not removable: nothing to do.
  }

  // 4. Book-keeping.
  try {
    await db.transaction('rw', db.shelfLog, db.stashedGroups, async () => {
      await db.shelfLog.update(entry.id, { undoneAt: options.now() });
      await db.stashedGroups.delete(record.id);
    });
  } catch (e) {
    return { status: 'failed', error: `reopened, but could not record the undo: ${message(e)}` };
  }
  return {
    status: 'undone',
    tabId: present[0] ?? opened[0] ?? -1,
    tabs: opened.length,
    alreadyOpen,
    bookmark: removedAll ? 'removed' : 'kept',
    title: record.title,
    url: shelf.tabs[0]?.url ?? entry.url,
  };
}

/** Removes the bookmark only if it is still ours: in the subfolder, for the same page. */
async function removeOwnBookmark(
  api: ChromeApi,
  db: TaggedDb,
  bookmarkId: string,
  folderId: string,
  url: string
): Promise<boolean> {
  try {
    const node = await api.bookmarks.get(bookmarkId);
    if (node.parentId !== folderId) return false;
    if (node.url === undefined || normalisedKey(node.url) !== normalisedKey(url)) return false;
    await api.bookmarks.remove(bookmarkId);
  } catch {
    return false;
  }
  try {
    const page = await db.pages.get(normalisedKey(url));
    if (page?.bookmarkId === bookmarkId) await db.pages.update(page.key, { bookmarkId: undefined });
  } catch {
    // The archive row keeps a stale id; the bookmark sync repairs it.
  }
  return true;
}
