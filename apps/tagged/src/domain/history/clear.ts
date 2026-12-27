import type { Place } from '../../background/access';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { TIDY_UNDO_KEY } from '../ai/tidy-undo';
import { UNDO_META_KEY } from '../bulk/close';
import { MERGE_UNDO_KEY } from '../context/merge-undo-key';
import { DATA_LOCK } from '../data/import';
import type { TaggedDb } from '../db';
import { GROUP_UNDO_META_KEY } from '../groups/arrange';
import { READING_UNDO_KEY } from '../reading/types';
import { UNDO_KEY as TAGS_UNDO_KEY } from '../tags/subtree';
import { canPlaceAccess, HISTORY_LOCK } from './store';

/** What the old interface's own Undo buttons keep: the last step of each kind, with addresses. */
const SLOTS: ReadonlyArray<readonly [key: string, place: Place]> = [
  [UNDO_META_KEY, 'dialog'],
  [GROUP_UNDO_META_KEY, 'dialog'],
  [READING_UNDO_KEY, 'dialog'],
  [TAGS_UNDO_KEY, 'dialog'],
  [TIDY_UNDO_KEY, 'popup'],
  [MERGE_UNDO_KEY, 'popup'],
];

/**
 * Forgets every step `place` can see. A step still under way stays, or a close that is half done
 * could no longer be undone (the locks wait for the ones that write to a slot); so does one made in
 * a place with more rights than the caller.
 */
export function clearHistory(db: TaggedDb, locks: LockManager, place: Place): Promise<number> {
  const work = () =>
    db.transaction('rw', db.history, db.meta, async () => {
      await db.meta.bulkDelete(SLOTS.filter(([, at]) => canPlaceAccess(at, place)).map(([k]) => k));
      return db.history
        .filter((row) => row.status !== 'pending' && canPlaceAccess(row.place, place))
        .delete();
    });
  return locks.request(STASH_LOCK, () =>
    locks.request(DATA_LOCK, () => locks.request(HISTORY_LOCK, work))
  );
}
