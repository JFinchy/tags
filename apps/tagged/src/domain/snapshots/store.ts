import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import type { Snapshot, SnapshotReason, TaggedDb } from '../db';
import { isHttpUrl } from '../url-key';
import { type CaptureOptions, captureSnapshot, estimateBytes } from './capture';
import { pruneSnapshots } from './retention';

/**
 * Taking, storing and pruning snapshots (M2-3).
 *
 *  - Never an empty snapshot: a capture with 0 tabs writes nothing.
 *  - "Newest" is the highest `seq` (write order), never the greatest `takenAt`: a wrong clock
 *    cannot make a row newest forever.
 *  - A snapshot whose hash equals the NEWEST stored one is not added: that row's `takenAt` is set
 *    to now instead (it is "still true as of now", and a row stamped by a wrong clock comes back
 *    to real time). A safety reason (before a bulk close or Shelf) replaces the row's `reason`.
 *    This also makes the 60 s safety-snapshot rate limit unnecessary: an unchanged state always
 *    reuses the newest row, at any age, so a burst of bulk closes writes one row at most.
 *  - An AUTOMATIC snapshot (alarm, startup, before Shelf) is skipped when no http(s) page is open:
 *    a browser that restarted on the new-tab page must not become "the newest snapshot" and
 *    shadow the good ones. A manual snapshot and the one before a bulk close are exempt: the user
 *    asked, or tabs are about to close.
 *  - A row over 10 MB is stored without titles; if it is still over, it is not stored at all (a
 *    bulk close then refuses, correctly).
 *  - Pruning (`pruneSnapshots`) runs after every write, in the same lock.
 */

export const MAX_SNAPSHOT_ROW_BYTES = 10_000_000;
const AUTOMATIC_REASONS: ReadonlySet<SnapshotReason> = new Set([
  'alarm',
  'startup',
  'before-shelf',
]);

export const SNAPSHOT_LOCK = 'tagged-snapshots';

export interface SnapshotDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  /** `chrome-extension://<id>`, so Tagged's own pages are not recorded. */
  extensionOrigin?: string;
  /** Per-row hard cap; tests lower it. Default `MAX_SNAPSHOT_ROW_BYTES`. */
  maxRowBytes?: number;
  /**
   * Whether a URL is on a private site: such tabs are not recorded (§7.16 rule 5). Required, so a
   * new snapshot path cannot forget it; pass `() => false` only where no site rules exist (tests).
   */
  isPrivate: (url: string) => boolean;
  /** Waits until `isPrivate` can answer (the site rules are read). Without it the guard fails closed. */
  ready?: () => Promise<void>;
}

export type TakeResult =
  | { status: 'stored'; snapshot: Snapshot }
  /** Same hash as the newest row: it was kept and its time moved forward. */
  | { status: 'unchanged'; snapshot: Snapshot }
  /** No tab worth recording; nothing was written. */
  | { status: 'empty' }
  | { status: 'skipped'; reason: 'nothing-restored' | 'too-large' };

const captureOptions = (deps: SnapshotDeps): CaptureOptions => ({
  ...(deps.extensionOrigin === undefined ? {} : { extensionOrigin: deps.extensionOrigin }),
  isPrivate: deps.isPrivate,
});

export function takeSnapshot(deps: SnapshotDeps, reason: SnapshotReason): Promise<TakeResult> {
  return deps.locks.request(SNAPSHOT_LOCK, async (): Promise<TakeResult> => {
    await deps.ready?.();
    const at = deps.now();
    let snap = await captureSnapshot(deps.api, at, reason, captureOptions(deps));
    if (snap.tabCount === 0) return { status: 'empty' };
    if (
      AUTOMATIC_REASONS.has(reason) &&
      !snap.windows.some((w) => w.tabs.some((t) => isHttpUrl(t.url)))
    ) {
      return { status: 'skipped', reason: 'nothing-restored' };
    }
    const limit = deps.maxRowBytes ?? MAX_SNAPSHOT_ROW_BYTES;
    if (snap.bytes > limit) {
      // Titles are the optional part: the URLs are what a restore needs.
      const windows = snap.windows.map((w) => ({
        ...w,
        tabs: w.tabs.map((t) => ({ ...t, title: '' })),
      }));
      snap = { ...snap, windows, bytes: estimateBytes(windows) };
      if (snap.bytes > limit) {
        console.error(
          `[tagged] snapshot: ${snap.bytes} bytes is over the ${limit}-byte cap; not stored`
        );
        return { status: 'skipped', reason: 'too-large' };
      }
    }
    const newest = await newestSnapshot(deps.db);
    let result: TakeResult;
    if (newest && newest.hash === snap.hash) {
      const patch: Partial<Snapshot> = { takenAt: at };
      if (reason === 'before-bulk-close' || reason === 'before-shelf') patch.reason = reason;
      await deps.db.snapshots.update(newest.id, patch);
      result = { status: 'unchanged', snapshot: { ...newest, ...patch } };
    } else {
      snap = { ...snap, seq: (newest?.seq ?? 0) + 1 };
      await deps.db.snapshots.put(snap);
      result = { status: 'stored', snapshot: snap };
    }
    await pruneStored(deps.db, at);
    return result;
  });
}

/** The most recently WRITTEN snapshot (highest `seq`). */
export async function newestSnapshot(db: TaggedDb): Promise<Snapshot | undefined> {
  return db.snapshots.orderBy('seq').reverse().first();
}

/** Applies retention to the stored rows (only ids, times and sizes are read through the indexes). */
export async function pruneStored(db: TaggedDb, now: number): Promise<number> {
  // A row dated in the future (the clock was set back) would keep age 0 forever and pile up: pull
  // every one back to now, so it ages like any other row from here on.
  await db.snapshots.where('takenAt').above(now).modify({ takenAt: now });
  const column = async (index: 'takenAt' | 'bytes' | 'seq' | 'restorable') => {
    const [keys, ids] = await Promise.all([
      db.snapshots.orderBy(index).keys(),
      db.snapshots.orderBy(index).primaryKeys(),
    ]);
    return new Map(ids.map((id, i) => [id, keys[i] as number]));
  };
  const [takenAt, bytes, seq, restorable] = await Promise.all([
    column('takenAt'),
    column('bytes'),
    column('seq'),
    column('restorable'),
  ]);
  const stubs = [...takenAt].map(([id, at]) => ({
    id,
    takenAt: at,
    bytes: bytes.get(id) ?? 0,
    ...(seq.has(id) ? { seq: seq.get(id) as number } : {}),
    restorable: restorable.get(id) ?? 0,
  }));
  const drop = pruneSnapshots(stubs, now);
  if (drop.length > 0) await db.snapshots.bulkDelete(drop);
  return drop.length;
}

export interface SnapshotUsage {
  count: number;
  bytes: number;
}

export async function snapshotUsage(db: TaggedDb): Promise<SnapshotUsage> {
  const sizes = (await db.snapshots.orderBy('bytes').keys()) as number[];
  return { count: sizes.length, bytes: sizes.reduce((n, b) => n + b, 0) };
}

export type SafetyResult = { ok: true; snapshotId: string } | { ok: false; error: string };

/**
 * A snapshot right before something closes tabs (Shelf, a bulk close). Never throws: a failure
 * is a value, so the caller decides (a bulk close refuses; a Shelf sweep logs and goes on, because
 * its bookmark-first pipeline is its own safety net).
 */
export async function ensureSafetySnapshot(
  deps: SnapshotDeps,
  reason: 'before-shelf' | 'before-bulk-close'
): Promise<SafetyResult> {
  try {
    const taken = await takeSnapshot(deps, reason);
    if (taken.status === 'stored' || taken.status === 'unchanged') {
      return { ok: true, snapshotId: taken.snapshot.id };
    }
    if (taken.status === 'skipped' && taken.reason === 'too-large') {
      return { ok: false, error: 'The open tabs are too large to record.' };
    }
    return { ok: false, error: 'There is no open tab to record.' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Newest written first. Whole rows, so keep `limit` small. */
export function listSnapshots(db: TaggedDb, limit = 100): Promise<Snapshot[]> {
  return db.snapshots.orderBy('seq').reverse().limit(limit).toArray();
}

export const getSnapshot = (db: TaggedDb, id: string): Promise<Snapshot | undefined> =>
  db.snapshots.get(id);

export async function deleteSnapshot(db: TaggedDb, id: string): Promise<boolean> {
  const had = (await db.snapshots.get(id)) !== undefined;
  if (had) await db.snapshots.delete(id);
  return had;
}
