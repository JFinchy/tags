import type { LockManager } from '../../platform/locks';
import type { SnapshotWindow, TaggedDb } from '../db';
import { countRestorable, countTabs, estimateBytes, hashWindows } from './capture';
import { SNAPSHOT_ALWAYS_KEEP } from './retention';
import { SNAPSHOT_LOCK } from './store';

/** The windows without the private tabs (and without the windows and groups that leave empty). */
function withoutPrivate(
  windows: readonly SnapshotWindow[],
  isPrivate: (url: string) => boolean
): SnapshotWindow[] {
  const out: SnapshotWindow[] = [];
  for (const w of windows) {
    const tabs = w.tabs.filter((t) => !isPrivate(t.url));
    if (tabs.length === 0) continue;
    const used = new Set(tabs.map((t) => t.groupId));
    out.push({ ...w, tabs, groups: w.groups.filter((g) => used.has(g.id)) });
  }
  return out;
}

/**
 * A site that turned private: its tabs are taken out of the stored snapshot rows (§7.16 rule 5).
 * Each touched row gets its tab count, restorable count, hash and size recomputed. A row left with
 * no tabs is deleted, except one of the newest 3 (retention's floor: a backup is never deleted
 * here, it just stops holding the private page). Returns the number of rows changed.
 */
export function purgePrivateSnapshots(
  deps: { db: TaggedDb; locks: LockManager },
  isPrivate: (url: string) => boolean
): Promise<number> {
  return deps.locks.request(SNAPSHOT_LOCK, async () => {
    const { db } = deps;
    const newest = new Set(
      (await db.snapshots
        .orderBy('seq')
        .reverse()
        .limit(SNAPSHOT_ALWAYS_KEEP)
        .primaryKeys()) as string[]
    );
    const touched: string[] = [];
    await db.snapshots.each((r) => {
      if (r.windows.some((w) => w.tabs.some((t) => isPrivate(t.url)))) touched.push(r.id);
    });
    let changed = 0;
    for (const id of touched) {
      const r = await db.snapshots.get(id);
      if (!r) continue;
      const windows = withoutPrivate(r.windows, isPrivate);
      const tabCount = countTabs(windows);
      if (tabCount === 0 && !newest.has(id)) {
        await db.snapshots.delete(id);
      } else {
        await db.snapshots.put({
          ...r,
          windows,
          tabCount,
          hash: hashWindows(windows),
          bytes: estimateBytes(windows),
          restorable: countRestorable(windows),
        });
      }
      changed += 1;
    }
    return changed;
  });
}
