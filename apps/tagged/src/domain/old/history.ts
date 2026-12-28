import { STASH_LOCK } from '../../platform/locks';
import { DATA_LOCK } from '../data/import';
import type { HistoryAdapterDeps } from '../history/adapters/tabs-adapters';
import type { HistoryAdapter, PartOutcome } from '../history/store';
import { applyOldChange, type OldChange } from './old';

const isChange = (v: unknown): v is OldChange => {
  const c = v as Partial<OldChange> | null;
  return (
    typeof c?.key === 'string' &&
    typeof c.url === 'string' &&
    (c.op === 'mark' || c.op === 'remove' || c.op === 'bookmark')
  );
};

export function createOldAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const step =
    (back: boolean): HistoryAdapter['undoPart'] =>
    async (part, _db, _now, isPrivate): Promise<PartOutcome> => {
      const change = part.payload;
      if (!isChange(change)) return { status: 'failed', note: 'Malformed entry.' };
      if (isPrivate?.(change.url) || deps.isPrivate(change.url)) {
        return { status: 'skipped', note: 'Left alone: site is private.' };
      }
      const r = await applyOldChange(deps, change, back);
      if (!r.done) return { status: 'skipped', note: r.note };
      return { status: 'ok', ...(r.change ? { payload: r.change } : {}) };
    };
  return { locks: [STASH_LOCK, DATA_LOCK], undoPart: step(true), redoPart: step(false) };
}
