import { DAY_MS } from '../settings';

/**
 * Snapshot retention (reset proposal §7.16 rule 1, §3.8), as a pure function of the stored list
 * and the clock, so it is table-testable and a missed run costs nothing (rule 2).
 *
 *  - Every snapshot from the last 24 hours is kept.
 *  - For the 7 days before that, the newest snapshot of each LOCAL calendar day is kept (a day is
 *    a calendar day, not 24 hours: a 23- or 25-hour DST day is still one day), and so is the day's
 *    richest one (most restorable tabs), when that is another row.
 *  - Anything older than 7 days goes.
 *  - The newest 3 snapshots (by write order, `seq`) are always kept, whatever their age: a laptop
 *    shut for 10 days must not wake up with no backup. Each is at most 10 MB (a per-snapshot cap
 *    at write time), so they bound the total.
 *  - A snapshot dated in the future (the clock was set back) counts as brand new and is kept;
 *    only age ever deletes, so a wrong clock can never cost data. The caps below still bound it.
 *    (`pruneStored` also rewrites every such row's `takenAt` to now, so it ages from then on.)
 *  - Then two caps, oldest first, never touching the protected newest 3: at most
 *    `MAX_SNAPSHOTS` rows and `MAX_SNAPSHOT_BYTES` of estimated JSON.
 */

export const SNAPSHOT_RECENT_MS = DAY_MS;
export const SNAPSHOT_MAX_AGE_MS = 7 * DAY_MS;
export const SNAPSHOT_ALWAYS_KEEP = 3;
export const MAX_SNAPSHOTS = 2000;
export const MAX_SNAPSHOT_BYTES = 40_000_000;

export interface SnapshotStub {
  id: string;
  takenAt: number;
  bytes: number;
  /** Write order (higher is newer); a row without one is ordered by `takenAt`. */
  seq?: number;
  /** Tabs a restore can open. Absent counts as 0. */
  restorable?: number;
}

export interface RetentionOptions {
  /** The calendar day of an instant, as a comparable string. Default: the machine's local day. */
  dayOf?: (ms: number) => string;
  maxSnapshots?: number;
  maxBytes?: number;
}

export function localDayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** Newest write first: by `seq` (a wrong clock cannot reorder writes), then time, then id. */
const bySeqDesc = (a: SnapshotStub, b: SnapshotStub): number =>
  (b.seq ?? b.takenAt) - (a.seq ?? a.takenAt) || b.takenAt - a.takenAt || (a.id < b.id ? -1 : 1);

const byTimeDesc = (a: SnapshotStub, b: SnapshotStub): number =>
  b.takenAt - a.takenAt || bySeqDesc(a, b);

/**
 * For each calendar day within the window: its newest snapshot AND its richest one (most
 * restorable tabs; the newest of equals). A day's last snapshot can be a near-empty state (a
 * browser that restarted on the new-tab page); the day's good one must not go with it.
 */
function dayKeepers(list: readonly SnapshotStub[], now: number, dayOf: (ms: number) => string) {
  const newest = new Map<string, SnapshotStub>();
  const richest = new Map<string, SnapshotStub>();
  for (const s of [...list].sort(byTimeDesc)) {
    if (Math.max(0, now - s.takenAt) > SNAPSHOT_MAX_AGE_MS) continue;
    const day = dayOf(s.takenAt);
    if (!newest.has(day)) newest.set(day, s);
    const best = richest.get(day);
    if (!best || (s.restorable ?? 0) > (best.restorable ?? 0)) richest.set(day, s);
  }
  return new Set([...newest.values(), ...richest.values()].map((s) => s.id));
}

/** The ids to delete. Never throws; an empty list deletes nothing. */
export function pruneSnapshots(
  list: readonly SnapshotStub[],
  now: number,
  options: RetentionOptions = {}
): string[] {
  const dayOf = options.dayOf ?? localDayKey;
  const maxSnapshots = options.maxSnapshots ?? MAX_SNAPSHOTS;
  const maxBytes = options.maxBytes ?? MAX_SNAPSHOT_BYTES;
  const newestFirst = [...list].sort(bySeqDesc);
  const keep = new Set<string>();
  const protectedIds = new Set(newestFirst.slice(0, SNAPSHOT_ALWAYS_KEEP).map((s) => s.id));
  for (const id of protectedIds) keep.add(id);

  const perDay = dayKeepers(list, now, dayOf);
  for (const s of newestFirst) {
    const age = Math.max(0, now - s.takenAt);
    if (age <= SNAPSHOT_RECENT_MS || (age <= SNAPSHOT_MAX_AGE_MS && perDay.has(s.id))) {
      keep.add(s.id);
    }
  }

  // Caps: drop the oldest kept rows that are not protected until both hold. This can evict a day's
  // richest row; accepted, since it needs volumes far past normal use and the newest 3 stay.
  let kept = newestFirst.filter((s) => keep.has(s.id));
  let bytes = kept.reduce((n, s) => n + s.bytes, 0);
  for (
    let i = kept.length - 1;
    i >= 0 && (kept.length > maxSnapshots || bytes > maxBytes);
    i -= 1
  ) {
    const s = kept[i] as SnapshotStub;
    if (protectedIds.has(s.id)) continue;
    keep.delete(s.id);
    bytes -= s.bytes;
    kept = kept.filter((k) => k !== s);
  }
  return list.filter((s) => !keep.has(s.id)).map((s) => s.id);
}
