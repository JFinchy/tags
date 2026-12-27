import type { TaggedDb } from '../domain/db';
import {
  createHistoryAdapters,
  type HistoryAdapterDeps,
  type HistoryKind,
} from '../domain/history/adapters';
import {
  HISTORY_LOCK,
  type HistoryStepResult,
  type NewHistoryInput,
  recordHistoryInTx,
  undoHistoryStep,
} from '../domain/history/store';
import type { HistoryRow } from '../domain/history/types';
import type { LockManager } from '../platform/locks';
import type { Place } from './access';

export type HistoryWireDeps = HistoryAdapterDeps & {
  locks: LockManager;
};

/**
 * A row as the screens get it: of what each part keeps for Undo, only the title and address. The
 * rest can be private: a test user's sign-in.
 */
export const shownRow = (row: HistoryRow): HistoryRow => ({
  ...row,
  parts: row.parts.map((part) => {
    const { title, url } = (part.payload ?? {}) as { title?: unknown; url?: unknown };
    return {
      ...part,
      payload: {
        ...(typeof title === 'string' ? { title } : {}),
        ...(typeof url === 'string' ? { url } : {}),
      },
    };
  }),
});

/** Does `work`, and names the step it left in History, if it left one. */
export async function stepLeftBy<T>(
  deps: { db: TaggedDb; now: () => number },
  work: () => Promise<T>
): Promise<{ value: T; step?: string }> {
  const since = deps.now();
  const steps = () =>
    deps.db.history
      .where('at')
      .aboveOrEqual(since)
      .primaryKeys()
      .catch(() => [] as string[]);
  const before = await steps();
  const value = await work();
  const step = (await steps()).find((id) => !before.includes(id));
  return step ? { value, step } : { value };
}

/** Best-effort History recording for mutating handlers (never fails the primary action). */
export async function recordHistorySafe(
  db: TaggedDb,
  input: Omit<NewHistoryInput, 'kind'> & { kind: HistoryKind }
): Promise<HistoryRow | undefined> {
  try {
    return await recordHistoryInTx(db, input);
  } catch {
    // History recording must not block or corrupt the user's primary action.
    return undefined;
  }
}

/**
 * Marks a History row with matching `id` as `undone` after an old-interface Undo endpoint succeeds,
 * so pressing Undo in the new interface afterwards is an idempotent no-op.
 */
export async function markHistoryUndoneById(
  db: TaggedDb,
  locks: LockManager,
  id: string,
  now: number
): Promise<void> {
  try {
    await locks.request(HISTORY_LOCK, async () => {
      const row = await db.history.get(id);
      if (!row || row.status === 'undone') return;
      await db.history.update(id, {
        status: 'undone',
        undoneAt: now,
        parts: row.parts.map((p) => ({ ...p, undone: true })),
      });
    });
  } catch {
    // Best-effort sync.
  }
}

/**
 * Runs an old-interface Undo with History fallback and idempotency:
 * 1. If a History row with `id` is already `undone`, returns immediately (never double-undoes).
 * 2. Runs the legacy fallback; if it reports expired/nothing, falls back to `undoHistoryStep`
 *    so 7-day History outlives the legacy 1-hour / session expiry.
 * 3. If the legacy undo brought everything back, marks the matching History row `undone`.
 */
export async function bridgeLegacyUndo(
  deps: HistoryWireDeps,
  id: string,
  place: Place,
  runLegacy: () => Promise<{
    expired: boolean;
    summary: string;
    restored?: number;
    /** Not back yet: the step can be undone again. */
    left?: number;
  }>
): Promise<{ summary: string; restored: number; historyResult?: HistoryStepResult }> {
  const existing = await deps.db.history.get(id).catch(() => undefined);
  if (existing?.status === 'undone') {
    return { summary: 'Already undone.', restored: 0 };
  }
  const legacy = await runLegacy();
  if (!legacy.expired) {
    if (!legacy.left) await markHistoryUndoneById(deps.db, deps.locks, id, deps.now());
    return { summary: legacy.summary, restored: legacy.restored ?? 0 };
  }
  if (!existing) {
    return { summary: legacy.summary, restored: 0 };
  }
  const res = await undoHistoryStep(
    {
      db: deps.db,
      locks: deps.locks,
      now: deps.now,
      adapters: createHistoryAdapters(deps),
      isPrivate: deps.isPrivate,
    },
    id,
    place
  );
  return {
    summary: res.ok ? 'Undone from History.' : (res.notes[0] ?? legacy.summary),
    restored: res.ok ? existing.parts.length : 0,
    historyResult: res,
  };
}
