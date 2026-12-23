import { type LockManager, STASH_LOCK } from '../../platform/locks';
import type { TaggedDb } from '../db';
import { UNDO_META_KEY, type UndoRecord } from './close';

/**
 * A site that turned private: its tabs leave the persisted bulk Undo record (§7.16 rule 5), and
 * the record goes when nothing is left. Runs under the same lock as a bulk close.
 */
export function purgePrivateUndo(
  deps: { db: TaggedDb; locks: LockManager },
  isPrivate: (url: string) => boolean
): Promise<void> {
  return deps.locks.request(STASH_LOCK, async () => {
    const row = await deps.db.meta.get(UNDO_META_KEY);
    const record = row?.value as UndoRecord | undefined;
    if (!record || !Array.isArray(record.tabs)) return;
    const tabs = record.tabs.filter((t) => !isPrivate(t.url));
    if (tabs.length === record.tabs.length) return;
    if (tabs.length === 0) await deps.db.meta.delete(UNDO_META_KEY);
    else await deps.db.meta.put({ key: UNDO_META_KEY, value: { ...record, tabs } });
  });
}
