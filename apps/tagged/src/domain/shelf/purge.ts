import { type LockManager, STASH_LOCK } from '../../platform/locks';
import type { TaggedDb } from '../db';

/**
 * A site that turned private leaves the Shelf's Undo list, and the tabs a shelved group holds for
 * Undo. The bookmarks stay where they are, so nothing is lost; the saved group keeps its pages.
 */
export function purgePrivateShelfUndo(
  deps: { db: TaggedDb; locks: LockManager },
  isPrivate: (url: string) => boolean
): Promise<void> {
  const { db } = deps;
  return deps.locks.request(STASH_LOCK, () =>
    db.transaction('rw', db.shelfLog, db.stashedGroups, async () => {
      for (const group of await db.stashedGroups.toArray()) {
        const { shelf, ...saved } = group;
        if (!shelf) continue;
        const tabs = shelf.tabs.filter((t) => !isPrivate(t.url));
        if (tabs.length === shelf.tabs.length) continue;
        await db.stashedGroups.put(tabs.length ? { ...saved, shelf: { ...shelf, tabs } } : saved);
      }
      for (const entry of await db.shelfLog.toArray()) {
        if (entry.groupStashId === undefined) {
          if (isPrivate(entry.url)) await db.shelfLog.delete(entry.id);
          continue;
        }
        const tabs = (await db.stashedGroups.get(entry.groupStashId))?.shelf?.tabs;
        const [first] = tabs ?? [];
        if (isPrivate(entry.url) && !first) await db.shelfLog.delete(entry.id);
        else if (isPrivate(entry.url) && first) {
          await db.shelfLog.update(entry.id, { url: first.url, tabCount: tabs?.length });
        }
      }
    })
  );
}
