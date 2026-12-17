import { confirmTokenValid, issueConfirmToken } from '../domain/confirm-token';
import type { SnapshotGroup, SnapshotReason, TaggedDb } from '../domain/db';
import {
  deleteSnapshot,
  formatSnapshotTime,
  getSnapshot,
  listSnapshots,
  notOpenCount,
  openKeys,
  RESTORE_CONFIRM_ABOVE,
  type RestoreCounts,
  restoreSnapshotRow,
  restoreSnapshotTab,
  type SnapshotDeps,
  snapshotUsage,
  summariseRestore,
  takeSnapshot,
  type UrlVerdict,
  urlVerdict,
} from '../domain/snapshots';
import { normalisedKey } from '../domain/url-key';
import type { ChromeApi } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';

/** The worker side of the Snapshots view and the snapshot palette commands (M2-3). */

export interface SnapshotSummary {
  id: string;
  takenAt: number;
  reason: SnapshotReason;
  windowCount: number;
  tabCount: number;
  /** Tabs of this snapshot that a restore would open now (not open, and restorable). */
  notOpen: number;
  bytes: number;
}

export interface SnapshotTabView {
  url: string;
  title: string;
  pinned: boolean;
  groupId?: number;
  /** `open`: already open now. `closed`: a restore would open it. `blocked`: a restore skips it. */
  status: 'open' | 'closed' | 'blocked';
  blocked?: Exclude<UrlVerdict, 'ok'>;
}

export interface SnapshotWindowView {
  windowId: number;
  focused: boolean;
  tabs: SnapshotTabView[];
  groups: SnapshotGroup[];
  notOpen: number;
}

export interface SnapshotDetail {
  id: string;
  takenAt: number;
  reason: SnapshotReason;
  windows: SnapshotWindowView[];
}

export async function listSnapshotSummaries(
  api: ChromeApi,
  db: TaggedDb
): Promise<{ snapshots: SnapshotSummary[]; usage: { count: number; bytes: number } }> {
  const [rows, open, usage] = await Promise.all([
    listSnapshots(db, 100),
    openKeys(api),
    snapshotUsage(db),
  ]);
  return {
    snapshots: rows.map((s) => ({
      id: s.id,
      takenAt: s.takenAt,
      reason: s.reason,
      windowCount: s.windows.length,
      tabCount: s.tabCount,
      notOpen: notOpenCount(s, open),
      bytes: s.bytes,
    })),
    usage,
  };
}

export async function snapshotDetail(
  api: ChromeApi,
  db: TaggedDb,
  id: string
): Promise<SnapshotDetail | undefined> {
  const snap = await getSnapshot(db, id);
  if (!snap) return undefined;
  const open = await openKeys(api);
  return {
    id: snap.id,
    takenAt: snap.takenAt,
    reason: snap.reason,
    windows: snap.windows.map((w) => {
      const tabs = w.tabs.map((t): SnapshotTabView => {
        const verdict = urlVerdict(t.url);
        const status =
          verdict !== 'ok' ? 'blocked' : open.has(normalisedKey(t.url)) ? 'open' : 'closed';
        return {
          url: t.url,
          title: t.title,
          pinned: t.pinned,
          ...(t.groupId === undefined ? {} : { groupId: t.groupId }),
          status,
          ...(verdict === 'ok' ? {} : { blocked: verdict }),
        };
      });
      return {
        windowId: w.windowId,
        focused: w.focused,
        tabs,
        groups: w.groups,
        notOpen: tabs.filter((t) => t.status === 'closed').length,
      };
    }),
  };
}

export type RestoreReply =
  | { status: 'not-found'; summary: string }
  | { status: 'confirm'; summary: string; wouldOpen: number }
  | { status: 'restored'; summary: string; counts: RestoreCounts };

export async function runSnapshotRestore(
  { api, db, locks }: { api: ChromeApi; db: TaggedDb; locks: LockManager },
  args: { id: string; windowIds?: number[]; confirmed?: boolean }
): Promise<RestoreReply> {
  const snap = await getSnapshot(db, args.id);
  if (!snap) return { status: 'not-found', summary: 'That snapshot no longer exists.' };
  const res = await restoreSnapshotRow(api, snap, {
    locks,
    ...(args.windowIds === undefined ? {} : { windowIds: args.windowIds }),
    ...(args.confirmed === undefined ? {} : { confirmed: args.confirmed }),
  });
  if (res.status === 'confirm') {
    return {
      status: 'confirm',
      wouldOpen: res.wouldOpen,
      summary: `This opens ${res.wouldOpen} tabs (more than ${RESTORE_CONFIRM_ABOVE}). Restore them?`,
    };
  }
  if (res.status === 'not-found')
    return { status: 'not-found', summary: 'That snapshot no longer exists.' };
  return { status: 'restored', summary: summariseRestore(res.counts), counts: res.counts };
}

export async function runSnapshotTabRestore(
  api: ChromeApi,
  db: TaggedDb,
  args: { id: string; windowId: number; tabIndex: number },
  targetWindowId: number | undefined
): Promise<{ status: string; summary: string }> {
  const snap = await getSnapshot(db, args.id);
  if (!snap) return { status: 'not-found', summary: 'That snapshot no longer exists.' };
  const res = await restoreSnapshotTab(api, snap, args, targetWindowId);
  switch (res.status) {
    case 'opened':
      return { status: 'opened', summary: 'Opened the tab' };
    case 'already-open':
      return { status: 'already-open', summary: 'That page is already open.' };
    case 'blocked':
      return {
        status: 'blocked',
        summary: 'Browser, file and extension pages cannot be restored.',
      };
    case 'not-found':
      return { status: 'not-found', summary: 'That tab is not in the snapshot.' };
  }
}

export { deleteSnapshot };

/** The "Snapshot now" command. */
export async function runSnapshotNow(deps: SnapshotDeps): Promise<string> {
  const r = await takeSnapshot(deps, 'manual');
  switch (r.status) {
    case 'stored':
      return `Snapshot saved (${r.snapshot.tabCount} tabs)`;
    case 'unchanged':
      return `Nothing has changed since the last snapshot (${r.snapshot.tabCount} tabs)`;
    case 'skipped':
      return 'Your open tabs are too large to record.';
    default:
      return 'There are no open tabs to record.';
  }
}

export type RestoreLastReply =
  | { status: 'none'; summary: string }
  | { status: 'confirm'; summary: string; token: string }
  | { status: 'restored'; summary: string };

/**
 * "Restore last snapshot": the newest snapshot that has tabs which are closed now (so the newest
 * snapshot that "differs from the current state" in the way a restore can act on). It always asks
 * first, naming the snapshot and the number of tabs; the confirmation is bound to that snapshot
 * and count, so a newer snapshot or a changed browser asks again.
 */
export async function runRestoreLast(
  deps: SnapshotDeps,
  confirmToken: string | undefined
): Promise<RestoreLastReply> {
  const [rows, open] = await Promise.all([listSnapshots(deps.db, 100), openKeys(deps.api)]);
  for (const snap of rows) {
    const count = notOpenCount(snap, open);
    if (count === 0) continue;
    const base = `${snap.id}:${count}`;
    const when = formatSnapshotTime(snap.takenAt, deps.now());
    if (!confirmTokenValid(confirmToken, base, deps.now())) {
      return {
        status: 'confirm',
        token: issueConfirmToken(base, deps.now()),
        summary: `Restore ${count} ${count === 1 ? 'tab' : 'tabs'} from ${when}? Enter to confirm`,
      };
    }
    const res = await restoreSnapshotRow(deps.api, snap, { locks: deps.locks, confirmed: true });
    if (res.status !== 'restored')
      return { status: 'none', summary: 'That snapshot no longer exists.' };
    return { status: 'restored', summary: summariseRestore(res.counts) };
  }
  return { status: 'none', summary: 'Every tab of your snapshots is open already.' };
}
