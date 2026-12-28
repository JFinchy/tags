import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import { confirmTokenValid, issueConfirmToken } from '../confirm-token';
import type { TagColor, TaggedDb } from '../db';
import { inSharedGroup, sharedGroupIdsOrUnknown } from '../groups/shared';
import { cyrb53 } from '../snapshots/capture';
import { ensureSafetySnapshot, type SnapshotDeps } from '../snapshots/store';
import { removeTab } from '../stash/remove';
import {
  BULK_CONFIRM_ABOVE,
  type CloseAction,
  groupOf,
  isRecoverableUrl,
  type PlanContext,
  planClose,
  type SkipCounts,
  siteKey,
  tabUrl,
} from './plan';

/**
 * Bulk close (§3.8, §7.16 in spirit). The user closing many tabs on purpose does not bookmark them;
 * what stands between them and a mistake is, in order:
 *  1. above 10 tabs the caller must confirm the exact set (`token`);
 *  2. a snapshot is taken FIRST, and if that fails nothing is closed;
 *  3. every tab is re-read right before it is closed, and one that navigated to another site,
 *     was pinned, started playing sound or got a pending close is left open;
 *  4. every tab to close must be in that snapshot as a page a restore can open (else it stays);
 *  5. the Undo record (one slot, in `meta`) is written BEFORE the first tab closes and trimmed to
 *     what closed after, so Undo can bring exactly those tabs back, even after a worker restart.
 * Never closed: pinned tabs, audible tabs, the tab the palette runs in, a tab with a pending
 * close-journal row. The whole thing runs under the stash lock, so it cannot overlap a stash or
 * a Shelf sweep.
 */

export const UNDO_META_KEY = 'bulkUndo';

export interface ClosedTab {
  url: string;
  title: string;
  windowId: number;
  index: number;
  /** The tab's group when it was closed (its old id; the group may be gone since). */
  groupId?: number;
  group?: { title: string; color: TagColor; collapsed: boolean };
  pinned?: boolean;
  /** Copies of the page left open: an extra one was closed, so an open one is no reason to skip it. */
  left?: number;
}

export interface UndoRecord {
  id: string;
  closedAt: number;
  /** The browser session it belongs to: window and group ids mean nothing in another one. */
  sessionId?: string;
  /** The safety snapshot of a bulk close. Tidy's stash has bookmarks instead. */
  snapshotId?: string;
  tabs: ClosedTab[];
}

export interface BulkDeps extends SnapshotDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
}

export interface BulkCloseRequest {
  action: CloseAction;
  host: Tab;
  protectedIds: ReadonlySet<number>;
  /** The token of a confirmation prompt, when the caller is answering one. */
  confirm?: string;
  /** Close nothing outside this set: what a preview listed (M4-5). */
  only?: ReadonlySet<number>;
}

export type BulkCloseResult =
  | { status: 'nothing'; skipped: SkipCounts }
  | { status: 'confirm'; count: number; token: string; skipped: SkipCounts }
  | { status: 'refused'; error: string }
  | {
      status: 'closed';
      closed: number;
      skipped: SkipCounts;
      /** Left open because they changed after the plan was made. */
      changed: number;
      failed: number;
      /** Left open (for now) because their page is asking before it closes. */
      asking?: number;
      askingUrls?: string[];
      undoId: string;
      snapshotId: string;
    };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Identifies the set a confirmation was shown for (the token adds the time): another set needs another confirmation. */
export const confirmToken = (action: CloseAction, ids: readonly number[]): string =>
  `${action}:${ids.length}:${cyrb53([...ids].sort((a, b) => a - b).join(','))}`;

async function pendingJournalTabIds(api: ChromeApi, db: TaggedDb): Promise<Set<number>> {
  const sessionId = await getOrCreateSessionId(api);
  const rows = await db.pendingClose.toArray();
  return new Set(rows.filter((r) => r.sessionId === sessionId).map((r) => r.tabId));
}

export async function planNow(deps: BulkDeps, req: BulkCloseRequest) {
  const [tabs, journalTabIds, windows] = await Promise.all([
    req.action === 'close-site-all' || req.action === 'close-listed'
      ? deps.api.tabs.query({})
      : deps.api.tabs.query({ windowId: req.host.windowId }),
    pendingJournalTabIds(deps.api, deps.db),
    deps.api.windows.getAll(),
  ]);
  const normalWindowIds = new Set(
    windows.filter((w) => w.type === undefined || w.type === 'normal').map((w) => w.id)
  );
  // A group that cannot be described is treated as shared: a bulk path fails toward leaving tabs alone.
  const shared =
    (await sharedGroupIdsOrUnknown(deps.api)) ??
    new Set(tabs.map((t) => groupOf(t)).filter((g): g is number => g !== undefined));
  const ctx: PlanContext = {
    sharedGroupIds: shared,
    host: req.host,
    protectedIds: req.protectedIds,
    journalTabIds,
    normalWindowIds,
    isPrivate: deps.isPrivate,
  };
  const plan = planClose(req.action, tabs, ctx);
  const { only } = req;
  if (!only) return req.action === 'close-listed' ? { ...plan, candidates: [] } : plan;
  return { ...plan, candidates: plan.candidates.filter((t) => only.has(t.id)) };
}

/** What a close would do right now, without doing it. */
export async function previewBulkClose(deps: BulkDeps, req: BulkCloseRequest) {
  const plan = await planNow(deps, req);
  return { count: plan.candidates.length, skipped: plan.skipped, site: plan.site };
}

export function bulkClose(deps: BulkDeps, req: BulkCloseRequest): Promise<BulkCloseResult> {
  return deps.locks
    .request(STASH_LOCK, () => bulkCloseLocked(deps, req))
    .catch((e): BulkCloseResult => ({ status: 'refused', error: message(e) }));
}

async function bulkCloseLocked(deps: BulkDeps, req: BulkCloseRequest): Promise<BulkCloseResult> {
  const { api, db } = deps;
  if (req.host.incognito === true) {
    return { status: 'refused', error: 'Bulk actions are not available in private windows.' };
  }
  const plan = await planNow(deps, req);
  if (plan.candidates.length === 0) return { status: 'nothing', skipped: plan.skipped };

  const ids = plan.candidates.map((t) => t.id);
  const base = confirmToken(req.action, ids);
  if (ids.length > BULK_CONFIRM_ABOVE && !confirmTokenValid(req.confirm, base, deps.now())) {
    return {
      status: 'confirm',
      count: ids.length,
      token: issueConfirmToken(base, deps.now()),
      skipped: plan.skipped,
    };
  }

  // Safety first: if the snapshot cannot be written, nothing closes.
  const safety = await ensureSafetySnapshot(deps, 'before-bulk-close');
  if (!safety.ok) {
    return {
      status: 'refused',
      error: `Nothing was closed: Tagged could not save a snapshot first (${safety.error}).`,
    };
  }
  // The invariant behind "Undo never loses a tab": a tab is closed only if the snapshot just
  // written holds its URL as a page a restore can open.
  const kept = await restorableUrls(db, safety.snapshotId);
  if (!kept) {
    return { status: 'refused', error: 'Nothing was closed: the snapshot could not be read back.' };
  }

  const journalTabIds = await pendingJournalTabIds(api, db);
  const planned = new Map(plan.candidates.map((t) => [t.id, t]));
  const skipped: SkipCounts = { ...plan.skipped };

  // The Undo record is written BEFORE the first tab closes (every planned tab, trimmed to the
  // tabs that really closed at the end). A worker that dies mid-loop leaves an Undo that works:
  // tabs that were never closed are open, and Undo skips open pages.
  const undoId = `${deps.now()}-${ids.length}`;
  const sessionId = await getOrCreateSessionId(api);
  const entries = new Map<number, ClosedTab>();
  await Promise.all(
    plan.candidates.map(async (t) => {
      entries.set(t.id, await describeClosed(api, t, t.index));
    })
  );
  const previous = await db.meta.get(UNDO_META_KEY).catch(() => undefined);
  const record = (closedIds: readonly number[]): UndoRecord => ({
    id: undoId,
    closedAt: deps.now(),
    sessionId,
    snapshotId: safety.snapshotId,
    tabs: closedIds.map((id) => entries.get(id) as ClosedTab),
  });
  try {
    await db.meta.put({ key: UNDO_META_KEY, value: record(ids) });
  } catch (e) {
    return {
      status: 'refused',
      error: `Nothing was closed: Tagged could not save the Undo record first (${message(e)}).`,
    };
  }

  const closedIds: number[] = [];
  let changed = 0;
  let failed = 0;
  const askingIds: number[] = [];
  const askingUrls: string[] = [];
  // Read again right before closing: a group can become shared after the plan was made.
  const sharedNow = await sharedGroupIdsOrUnknown(api);
  for (const id of ids) {
    let fresh: Tab;
    try {
      fresh = await api.tabs.get(id);
    } catch {
      continue; // already closed
    }
    const stillFair =
      !fresh.pinned &&
      fresh.audible !== true &&
      fresh.incognito !== true &&
      !req.protectedIds.has(fresh.id) &&
      !journalTabIds.has(fresh.id) &&
      (sharedNow === undefined ? groupOf(fresh) === undefined : !inSharedGroup(fresh, sharedNow)) &&
      !deps.isPrivate(tabUrl(fresh)) &&
      siteKey(tabUrl(fresh)) === siteKey(tabUrl(planned.get(id) as Tab));
    if (!stillFair) {
      changed += 1;
      continue;
    }
    if (!kept.has(keptKey(fresh.windowId, tabUrl(fresh)))) {
      // It navigated since the snapshot (same site): that page is not in the snapshot, so it stays.
      if (isRecoverableUrl(tabUrl(fresh))) changed += 1;
      else skipped.unrecoverable += 1;
      continue;
    }
    // Where it sat when the plan was made: closing its neighbours shifts the live indexes.
    entries.set(id, await describeClosed(api, fresh, (planned.get(id) as Tab).index));
    try {
      const outcome = await removeTab(api, id);
      if (outcome === 'closed') closedIds.push(id);
      else if (outcome === 'asking') {
        askingIds.push(id);
        askingUrls.push(fresh.url || fresh.pendingUrl || '');
      } else changed += 1;
    } catch (e) {
      failed += 1;
      console.error('[tagged] bulk close: could not close a tab', message(e));
    }
  }
  // Trim the record to what closed. If that write fails the planned-tabs record stays, which is a
  // superset and still works (Undo skips tabs that are open, so a tab the user closed by hand since is
  // the only one it could reopen; rare, accepted). A tab that is asking may still close, so it stays
  // on record. If none closed or asked, the earlier Undo comes back; if some only asked, they are
  // added to it.
  if (closedIds.length > 0 || askingIds.length > 0) {
    const kept = record([...closedIds, ...askingIds]);
    if (closedIds.length === 0) kept.tabs = withEarlier(previous?.value, sessionId, kept.tabs);
    await db.meta.put({ key: UNDO_META_KEY, value: kept }).catch((e) => {
      console.error('[tagged] bulk close: could not trim the undo record', message(e));
    });
  } else {
    const restoreOld = async () =>
      previous ? void (await db.meta.put(previous)) : db.meta.delete(UNDO_META_KEY);
    await restoreOld().catch(() => undefined);
  }
  return {
    status: 'closed',
    closed: closedIds.length,
    skipped,
    changed,
    failed,
    ...(askingIds.length > 0 ? { asking: askingIds.length, askingUrls } : {}),
    undoId,
    snapshotId: safety.snapshotId,
  };
}

/** The earlier Undo's tabs (from this browser session) followed by `tabs`, each page once. */
function withEarlier(previous: unknown, sessionId: string, tabs: ClosedTab[]): ClosedTab[] {
  const earlier = previous as UndoRecord | undefined;
  if (earlier?.sessionId !== sessionId) return tabs;
  const listed = new Set(tabs.map((t) => keptKey(t.windowId, t.url)));
  return [...earlier.tabs.filter((t) => !listed.has(keptKey(t.windowId, t.url))), ...tabs];
}

const keptKey = (windowId: number, url: string) => `${windowId} ${url}`;

/**
 * The pages a restore can open from this snapshot row, as window + URL (a popup tab that shares a
 * URL with a normal-window tab is not covered by it), or undefined if the row is gone.
 */
async function restorableUrls(db: TaggedDb, snapshotId: string): Promise<Set<string> | undefined> {
  const row = await db.snapshots.get(snapshotId).catch(() => undefined);
  if (!row) return undefined;
  const urls = new Set<string>();
  for (const w of row.windows)
    for (const t of w.tabs) if (isRecoverableUrl(t.url)) urls.add(keptKey(w.windowId, t.url));
  return urls;
}

/** Everything needed to put this tab back where it is now. Read before it closes. */
export async function describeClosed(api: ChromeApi, tab: Tab, index: number): Promise<ClosedTab> {
  const gid = groupOf(tab);
  const record: ClosedTab = {
    url: tabUrl(tab),
    title: tab.title ?? '',
    windowId: tab.windowId,
    index,
    ...(tab.pinned ? { pinned: true } : {}),
  };
  if (gid === undefined) return record;
  record.groupId = gid;
  try {
    const g = await api.tabGroups.get(gid);
    record.group = { title: g.title ?? '', color: g.color, collapsed: g.collapsed };
  } catch {
    // The group info is a nicety; the tab still comes back.
  }
  return record;
}
