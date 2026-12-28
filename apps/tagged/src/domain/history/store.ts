import type { Place } from '../../background/access';
import type { LockManager } from '../../platform/locks';
import type { TaggedDb } from '../db';
import { historyMentionsPrivate } from './purge';
import type { HistoryPart, HistoryRow } from './types';

export const HISTORY_RETENTION_MS = 7 * 86_400_000;
export const HISTORY_LOCK = 'tagged:history';

const PLACE_RANK: Record<Place, number> = {
  dialog: 0,
  popup: 1,
  page: 2,
};

export const canPlaceAccess = (entryPlace: Place, callerPlace: Place): boolean =>
  PLACE_RANK[callerPlace] >= PLACE_RANK[entryPlace];

export interface NewHistoryInput {
  id?: string;
  kind: string;
  label: string;
  place: Place;
  parts: Array<Omit<HistoryPart, 'done' | 'undone'> & { done?: boolean; undone?: boolean }>;
  at: number;
  /** Optional URLs touched by this entry; if any is private, the entry is not recorded. */
  urls?: readonly string[];
  incognito?: boolean;
  isPrivate?: (url: string) => boolean;
}

export type PartOutcome =
  /** `payload`: what a redo must remember in place of what the part held. */
  | { status: 'ok'; payload?: unknown }
  | { status: 'skipped'; note: string }
  | { status: 'failed'; note: string };

export interface HistoryAdapter {
  /** Taken before `HISTORY_LOCK`, in this order: what the adapter changes is guarded by them. */
  locks?: readonly string[];
  undoPart(
    part: HistoryPart,
    db: TaggedDb,
    now: number,
    isPrivate?: (url: string) => boolean
  ): Promise<PartOutcome>;
  /** For parts that can only be undone together. One outcome for each, in the same order. */
  undoTogether?(
    parts: readonly HistoryPart[],
    db: TaggedDb,
    now: number,
    isPrivate?: (url: string) => boolean
  ): Promise<PartOutcome[]>;
  redoPart(
    part: HistoryPart,
    db: TaggedDb,
    now: number,
    isPrivate?: (url: string) => boolean
  ): Promise<PartOutcome>;
}

export interface HistoryStepResult {
  ok: boolean;
  status: HistoryRow['status'] | 'refused' | 'not-found';
  notes: string[];
}

function buildRow(input: NewHistoryInput, status: HistoryRow['status']): HistoryRow | undefined {
  if (input.incognito) return undefined;
  if (input.isPrivate && input.urls?.some((u) => input.isPrivate?.(u))) return undefined;
  return {
    id: input.id ?? crypto.randomUUID(),
    at: input.at,
    expiresAt: input.at + HISTORY_RETENTION_MS,
    kind: input.kind,
    label: input.label,
    place: input.place,
    status,
    parts: input.parts.map((p) => ({
      id: p.id,
      done: p.done ?? status === 'done',
      undone: p.undone ?? false,
      payload: p.payload,
    })),
  };
}

/** Write-ahead entry written BEFORE any tab closes or opens. */
export async function beginHistoryStep(
  db: TaggedDb,
  input: NewHistoryInput
): Promise<HistoryRow | undefined> {
  const row = buildRow(input, 'pending');
  if (!row) return undefined;
  await db.history.put(row);
  return row;
}

/** Trims and finalizes a write-ahead entry after the action runs. */
export async function finishHistoryStep(
  db: TaggedDb,
  id: string,
  completedPartIds: readonly string[],
  label?: string,
  locks?: LockManager,
  payloadPatches?: Readonly<Record<string, Record<string, unknown>>>
): Promise<HistoryRow | undefined> {
  const run = async (): Promise<HistoryRow | undefined> => {
    const existing = await db.history.get(id);
    if (!existing) return undefined;
    if (existing.status !== 'pending') return existing;
    const doneSet = new Set(completedPartIds);
    const parts = existing.parts
      .filter((p) => doneSet.has(p.id))
      .map((p) => {
        const patch = payloadPatches?.[p.id];
        const payload =
          patch && typeof p.payload === 'object' && p.payload !== null
            ? { ...(p.payload as Record<string, unknown>), ...patch }
            : p.payload;
        return { ...p, done: true, undone: false, payload };
      });
    if (parts.length === 0) {
      await db.history.delete(id);
      return undefined;
    }
    const updated: HistoryRow = {
      ...existing,
      status: 'done',
      parts,
      ...(label === undefined ? {} : { label }),
    };
    await db.history.update(id, {
      status: 'done',
      parts,
      ...(label === undefined ? {} : { label }),
    });
    return updated;
  };
  if (locks) return locks.request(HISTORY_LOCK, run);
  return run();
}

/** Records a completed DB-only change inside the caller's active transaction. */
export async function recordHistoryInTx(
  db: TaggedDb,
  input: NewHistoryInput
): Promise<HistoryRow | undefined> {
  const row = buildRow(input, 'done');
  if (!row) return undefined;
  await db.history.put(row);
  return row;
}

/** Deletes entries older than 7 days. */
export async function pruneHistory(db: TaggedDb, now: number): Promise<number> {
  const expired = await db.history.filter((row) => row.expiresAt <= now).primaryKeys();
  if (expired.length > 0) await db.history.bulkDelete(expired);
  return expired.length;
}

/** Lists non-expired entries visible to `place`, newest first. */
export async function listHistory(
  db: TaggedDb,
  place: Place,
  now: number,
  limit = 50,
  isPrivate?: (url: string) => boolean
): Promise<HistoryRow[]> {
  await pruneHistory(db, now);
  const all = await db.history.orderBy('at').reverse().toArray();
  return all
    .filter(
      (row) =>
        canPlaceAccess(row.place, place) && !(isPrivate && historyMentionsPrivate(row, isPrivate))
    )
    .slice(0, limit);
}

export interface HistoryRunnerDeps {
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  adapters: Readonly<Record<string, HistoryAdapter>>;
  isPrivate?: (url: string) => boolean;
}

/** `HISTORY_LOCK` is always the last one taken, so an adapter must not ask for its own inside. */
async function underLocks<T>(
  { db, locks, adapters }: HistoryRunnerDeps,
  id: string,
  work: () => Promise<T>
): Promise<T> {
  const kind = (await db.history.get(id))?.kind;
  const names = [...((kind && adapters[kind]?.locks) || []), HISTORY_LOCK];
  return names.reduceRight<() => Promise<T>>(
    (next, name) => () => locks.request(name, next),
    work
  )();
}

/**
 * Undoes one entry idempotently under `HISTORY_LOCK`. Marks `status: 'undone'` ONLY once every
 * part has succeeded/skipped; re-running Undo retries only remaining parts.
 */
export async function undoHistoryStep(
  deps: HistoryRunnerDeps,
  id: string,
  place: Place
): Promise<HistoryStepResult> {
  return underLocks(deps, id, async () => {
    const row = await deps.db.history.get(id);
    if (!row) return { ok: false, status: 'not-found', notes: ['History entry not found.'] };
    if (!canPlaceAccess(row.place, place)) {
      return { ok: false, status: 'refused', notes: ['Not allowed from this place.'] };
    }
    if (deps.isPrivate && historyMentionsPrivate(row, deps.isPrivate)) {
      return { ok: false, status: 'refused', notes: ['Entry references a private site.'] };
    }
    if (row.status === 'undone') return { ok: true, status: 'undone', notes: [] };
    const adapter = deps.adapters[row.kind];
    if (!adapter) return { ok: false, status: row.status, notes: ['No undo handler available.'] };

    const now = deps.now();
    const notes: string[] = [];
    let failed = false;
    const parts: HistoryPart[] = [...row.parts];
    const wrong = (err: unknown): PartOutcome => ({
      status: 'failed',
      note: err instanceof Error ? err.message : 'Undo failed.',
    });
    const left = parts.filter((p) => !p.undone);
    const together = adapter.undoTogether
      ? await adapter
          .undoTogether(left, deps.db, now, deps.isPrivate)
          .catch((err): PartOutcome[] => left.map(() => wrong(err)))
      : undefined;
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const part = parts[i] as HistoryPart;
      if (part.undone) continue;
      const outcome =
        together?.[left.indexOf(part)] ??
        (await adapter.undoPart(part, deps.db, now, deps.isPrivate).catch(wrong));
      if (outcome.status === 'failed') {
        failed = true;
        notes.push(outcome.note);
        continue;
      }
      if (outcome.status === 'skipped') notes.push(outcome.note);
      parts[i] = { ...part, undone: true };
      await deps.db.history.update(row.id, { parts: [...parts], status: 'partial' });
    }

    const allUndone = parts.every((p) => p.undone);
    const status: HistoryRow['status'] = allUndone ? 'undone' : 'partial';
    await deps.db.history.update(row.id, {
      parts,
      status,
      ...(allUndone ? { undoneAt: now } : {}),
    });
    return { ok: !failed && allUndone, status, notes };
  });
}

/** Redoes one undone entry idempotently under `HISTORY_LOCK`. */
export async function redoHistoryStep(
  deps: HistoryRunnerDeps,
  id: string,
  place: Place
): Promise<HistoryStepResult> {
  return underLocks(deps, id, async () => {
    const row = await deps.db.history.get(id);
    if (!row) return { ok: false, status: 'not-found', notes: ['History entry not found.'] };
    if (!canPlaceAccess(row.place, place)) {
      return { ok: false, status: 'refused', notes: ['Not allowed from this place.'] };
    }
    if (deps.isPrivate && historyMentionsPrivate(row, deps.isPrivate)) {
      return { ok: false, status: 'refused', notes: ['Entry references a private site.'] };
    }
    if (row.status === 'pending') {
      return { ok: false, status: 'pending', notes: ['Nothing to redo: action did not finish.'] };
    }
    if (row.status === 'done') return { ok: true, status: 'done', notes: [] };
    if (!row.parts.some((p) => p.undone)) {
      return { ok: false, status: row.status, notes: ['Nothing to redo.'] };
    }
    const adapter = deps.adapters[row.kind];
    if (!adapter) return { ok: false, status: row.status, notes: ['No redo handler available.'] };

    const now = deps.now();
    const notes: string[] = [];
    let failed = false;
    const parts: HistoryPart[] = [...row.parts];
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i] as HistoryPart;
      if (!part.undone) continue;
      let outcome: PartOutcome;
      try {
        outcome = await adapter.redoPart(part, deps.db, now, deps.isPrivate);
      } catch (err) {
        outcome = {
          status: 'failed',
          note: err instanceof Error ? err.message : 'Redo failed.',
        };
      }
      if (outcome.status === 'failed') {
        failed = true;
        notes.push(outcome.note);
        continue;
      }
      if (outcome.status === 'skipped') notes.push(outcome.note);
      parts[i] = {
        ...part,
        undone: false,
        done: true,
        ...(outcome.status === 'ok' && outcome.payload !== undefined
          ? { payload: outcome.payload }
          : {}),
      };
      await deps.db.history.update(row.id, { parts: [...parts], status: 'partial' });
    }

    const allDone = parts.every((p) => !p.undone);
    const noneDone = parts.every((p) => p.undone);
    const status: HistoryRow['status'] = allDone ? 'done' : noneDone ? 'undone' : 'partial';
    await deps.db.history.update(row.id, {
      parts,
      status,
      ...(allDone ? { redoneAt: now } : {}),
    });
    return { ok: !failed && allDone, status, notes };
  });
}
