import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { getOrCreateSessionId } from '../../platform/session';
import type { TaggedDb } from '../db';
import { reopenAt } from '../groups/reopen';
import { discardWhenCommitted } from '../snapshots/lazy';
import { openKeys, RESTORE_DEADLINE_MS } from '../snapshots/restore';
import { normalisedKey } from '../url-key';
import { type ClosedTab, UNDO_META_KEY, type UndoRecord } from './close';

/**
 * Undo for the last bulk close: the same tabs come back into the same window at their old
 * indexes, with their groups. If a window was closed meanwhile (it only held tabs that were
 * closed) they come back together in a new window. A page that is already open again (the user
 * reopened it) is not duplicated. A newer bulk close replaces the slot. The slot is used up once
 * every tab is back; if a tab could not be reopened, the remainder stays for another try.
 * More than 10 restored tabs are unloaded until clicked, as a restore from a snapshot is (each is
 * discarded only after its URL committed, so none comes back blank).
 *
 * An Undo is valid for the browser session that made it (window and group ids mean nothing
 * after a restart) and for one hour.
 */

export const UNDO_EAGER_LIMIT = 10;
export const UNDO_MAX_AGE_MS = 60 * 60 * 1000;

export type UndoResult =
  | { status: 'expired' }
  | {
      status: 'undone';
      restored: number;
      alreadyOpen: number;
      /** Could not be reopened; they stay in the Undo slot. */
      failed: number;
    };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function readUndo(db: TaggedDb): Promise<UndoRecord | undefined> {
  const row = await db.meta.get(UNDO_META_KEY);
  return row?.value as UndoRecord | undefined;
}

interface Created {
  closed: ClosedTab;
  tab: Tab;
  windowId: number;
}

async function createInWindow(
  api: ChromeApi,
  records: ClosedTab[],
  windowId: number,
  out: Created[]
): Promise<ClosedTab[]> {
  const failed: ClosedTab[] = [];
  // Ascending indexes: each tab lands where it was because the ones before it are back already.
  for (const closed of [...records].sort((a, b) => a.index - b.index)) {
    try {
      // Never into a group the tab is not part of (Chrome joins a tab created inside one).
      const tab = await reopenAt(api, {
        windowId,
        url: closed.url,
        index: closed.index,
        active: false,
        ...(closed.pinned ? { pinned: true } : {}),
      });
      out.push({ closed, tab, windowId });
    } catch (e) {
      failed.push(closed);
      console.error('[tagged] undo: could not reopen a tab', message(e));
    }
  }
  return failed;
}

async function createInNewWindow(
  api: ChromeApi,
  records: ClosedTab[],
  out: Created[]
): Promise<ClosedTab[]> {
  const sorted = [...records].sort((a, b) => a.index - b.index);
  const [head, ...rest] = sorted;
  if (!head) return [];
  try {
    const win = await api.windows.create({ url: head.url, focused: false });
    const [first] = await api.tabs.query({ windowId: win.id });
    if (first && head.pinned) await api.tabs.update(first.id, { pinned: true });
    if (first) out.push({ closed: head, tab: first, windowId: win.id });
    const originals = new Map<ClosedTab, ClosedTab>();
    const shifted = rest.map((r, i) => {
      const copy = { ...r, index: i + 1 };
      originals.set(copy, r);
      return copy;
    });
    const failed = await createInWindow(api, shifted, win.id, out);
    return [...(first ? [] : [head]), ...failed.map((f) => originals.get(f) as ClosedTab)];
  } catch (e) {
    console.error('[tagged] undo: could not open a window', message(e));
    return sorted;
  }
}

async function regroup(api: ChromeApi, created: Created[], sameSession: boolean): Promise<void> {
  const sets = new Map<string, Created[]>();
  for (const c of created) {
    if (c.closed.groupId === undefined) continue;
    const key = `${c.windowId}:${c.closed.windowId}:${c.closed.groupId}`;
    sets.set(key, [...(sets.get(key) ?? []), c]);
  }
  for (const members of sets.values()) {
    const first = members[0] as Created;
    const oldId = first.closed.groupId as number;
    const ids = members.map((m) => m.tab.id);
    try {
      // In another browser session the old id names some other group.
      const live = sameSession ? await api.tabGroups.get(oldId).catch(() => undefined) : undefined;
      // Never into a group that is shared with other people: the tabs come back ungrouped.
      if (live?.shared === true) continue;
      if (live && live.windowId === first.windowId) {
        await api.tabs.group({ tabIds: ids, groupId: oldId });
        continue;
      }
      const id = await api.tabs.group({
        tabIds: ids,
        createProperties: { windowId: first.windowId },
      });
      const g = first.closed.group;
      if (g)
        await api.tabGroups.update(id, { title: g.title, color: g.color, collapsed: g.collapsed });
    } catch (e) {
      console.error('[tagged] undo: could not regroup', message(e));
    }
  }
}

/**
 * Opens closed tabs again, all of one step at once: only together do they come back in order and
 * in one group. In another browser session the old windows mean nothing: a normal one takes them.
 */
export async function reopenTabs(
  api: ChromeApi,
  tabs: readonly ClosedTab[],
  sameSession: boolean
): Promise<{ created: Created[]; failed: ClosedTab[] }> {
  const windows = await api.windows.getAll();
  const live = new Set(windows.map((w) => w.id));
  const normal = windows.find((w) => w.incognito !== true && (w.type ?? 'normal') === 'normal');
  const byWindow = new Map<number, ClosedTab[]>();
  for (const t of tabs) byWindow.set(t.windowId, [...(byWindow.get(t.windowId) ?? []), t]);
  const created: Created[] = [];
  const failed: ClosedTab[] = [];
  for (const [old, records] of byWindow) {
    const windowId = sameSession ? (live.has(old) ? old : undefined) : normal?.id;
    failed.push(
      ...(windowId === undefined
        ? await createInNewWindow(api, records, created)
        : await createInWindow(api, records, windowId, created))
    );
  }
  await regroup(api, created, sameSession);
  return { created, failed };
}

/** Why an Undo record is no longer usable, or undefined when it is. */
export async function staleness(
  api: ChromeApi,
  record: UndoRecord,
  now: number
): Promise<'session' | 'age' | undefined> {
  if (record.sessionId === undefined || record.sessionId !== (await getOrCreateSessionId(api))) {
    return 'session';
  }
  // A clock that went backwards (negative age) is not a reason to drop it.
  return now - record.closedAt > UNDO_MAX_AGE_MS ? 'age' : undefined;
}

export async function undoBulkClose(
  api: ChromeApi,
  db: TaggedDb,
  undoId: string,
  now: number
): Promise<UndoResult> {
  const record = await readUndo(db);
  if (!record || record.id !== undoId) return { status: 'expired' };
  if (await staleness(api, record, now)) {
    await db.meta.delete(UNDO_META_KEY).catch(() => undefined);
    return { status: 'expired' };
  }
  const open = await openKeys(api);
  let alreadyOpen = 0;
  const wanted = record.tabs.filter((t) => {
    if (open.has(normalisedKey(t.url))) {
      alreadyOpen += 1;
      return false;
    }
    return true;
  });
  const { created, failed } = await reopenTabs(api, wanted, true);
  let restored = created.length;
  if (created.length > UNDO_EAGER_LIMIT) {
    // Every tab that is not showing is unloaded, each only once its URL has committed (the
    // active tab of a new window stays loaded).
    const settled = await discardWhenCommitted(
      api,
      created.filter((c) => c.tab.active !== true).map((c) => c.tab),
      { deadlineAt: Date.now() + RESTORE_DEADLINE_MS }
    );
    restored -= settled.filter((s) => s.outcome === 'gone').length;
  }
  if (failed.length === 0) {
    await db.meta.delete(UNDO_META_KEY).catch(() => undefined);
  } else {
    // Keep what could not be reopened, so the user can try again. Reopened tabs are skipped then.
    await db.meta
      .put({ key: UNDO_META_KEY, value: { ...record, tabs: failed } satisfies UndoRecord })
      .catch(() => undefined);
  }
  return { status: 'undone', restored, alreadyOpen, failed: failed.length };
}
