import {
  type ChromeApi,
  PRIVATE_WINDOW_MESSAGE,
  TAB_GROUP_ID_NONE,
  type Tab,
} from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import type { Snooze, SnoozeItem, SnoozeUntil, TaggedDb } from '../db';
import { reopenInNormalWindow } from '../groups/reopen';
import { inSharedGroup, isGrouped, sharedGroupIdsOrUnknown } from '../groups/shared';
import { resplit } from '../layouts/pairs';
import type { SiteLookup } from '../sites/registry';
import { discardWhenCommitted } from '../snapshots/lazy';
import { openKeys } from '../snapshots/restore';
import {
  abandonStash,
  finishStash,
  isStashableUrl,
  loadFolderState,
  type PreparedStash,
  prepareStash,
  STASH_MODE,
  type StashMode,
} from '../stash/stash';
import { normalisedKey } from '../url-key';
import { validWakeAt } from './presets';
import { refuseUntil, seenNow } from './until';

/**
 * Snooze (§7.13): close tabs now, have them come back at a set time.
 *
 * Creating goes through the stash pipeline, so a snoozed page is never lost:
 *   journal row (reason 'snooze') -> bookmark in Tagged -> verify -> re-read EVERY tab ->
 *   write the snooze row -> close. The snooze row is written after the bookmark exists and before
 *   the first tab closes: a crash after the close leaves a snooze that will wake, and a crash
 *   before it leaves open tabs and a row that is trimmed to what really closed.
 * Never snoozed: pages on private sites, tabs in groups shared with other people, non-web pages,
 * private-window tabs (the whole request is refused with a message, nothing closes).
 *
 * Waking is recomputed from stored state, never from counting alarm firings (§7.16 rule 2):
 *   the `snooze` alarm points at the earliest `wakeAt` among unfinished snoozes; the handler, every
 *   worker start and "Wake now" call `wakeDueSnoozes`, which takes each due row to `waking`, opens
 *   only the pages that are not already open (strict key), then marks it `woken`. A crash between
 *   the two leaves `waking`; the next run opens what is still missing and finishes. A woken or
 *   cancelled row is never acted on again, so waking twice is a no-op. The bookmark always stays.
 */

export const SNOOZE_ALARM = 'snooze';
export const SNOOZE_LOCK = 'tagged-snooze';
export const BACK_BADGE_KEY = 'snoozeBackBadge';
/** Beside the badge: the ids of the snoozes that are back because of what they waited for. */
export const BACK_WHY_KEY = 'snoozeBackWhy';
const NOTIFICATION_PREFIX = 'snooze|';
const MAX_ITEMS = 200;
/** A wake that keeps failing is tried this many times, then marked `failed` ("Wake now" retries). */
export const MAX_WAKE_ATTEMPTS = 5;
/**
 * Minutes to wait after the 1st, 2nd, ... failed wake attempt: one entry per retry before the
 * cap (the nth failure waits `WAKE_BACKOFF_MIN[n-1]`). FIXES item 6 also listed a 240-min wait,
 * but with a 5-attempt cap the 5th failure gives up before any wait is set for it, so the
 * unreachable entry is dropped rather than the shipped cap being extended to 6.
 */
export const WAKE_BACKOFF_MIN = [1, 5, 15, 60] as const;

export interface SnoozeDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
}

export type SnoozeResult =
  | {
      status: 'snoozed';
      id: string;
      tabs: number;
      wakeAt: number;
      group?: string;
      /** Tabs not snoozed because their page is asking before it closes. */
      asking?: number;
    }
  | { status: 'refused'; error: string }
  | { status: 'failed'; error: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const SNOOZE_MODE: StashMode = { ...STASH_MODE, reason: 'snooze' };

export interface SnoozeRequest {
  /** The tabs to snooze (a tab, or a selection). Ignored when `groupId` is given. */
  tabIds?: readonly number[];
  /** Snooze every tab of this group and recreate the group on wake. */
  groupId?: number;
  /** With `until`: the limit. */
  wakeAt: number;
  until?: SnoozeUntil;
}

/** The earliest wake time among snoozes that are not finished, or undefined. */
async function earliestWake(db: TaggedDb): Promise<number | undefined> {
  const rows = await db.snoozes.where('status').anyOf('sleeping', 'waking').toArray();
  // A row that failed to wake waits out its backoff; `failed` rows are not in the list at all.
  // A `waking` row is due on its backoff alone: a failed "Wake now" on a row that is not due
  // yet must retry at nextAttemptAt, not hours later at the (future) wakeAt.
  return rows.length === 0
    ? undefined
    : Math.min(
        ...rows.map((r) =>
          r.status === 'waking' ? (r.nextAttemptAt ?? 0) : Math.max(r.wakeAt, r.nextAttemptAt ?? 0)
        )
      );
}

/** Points the `snooze` alarm at the earliest unfinished wake time (idempotent; clears when none). */
export async function syncSnoozeAlarm(deps: Pick<SnoozeDeps, 'api' | 'db' | 'now'>): Promise<void> {
  try {
    const at = await earliestWake(deps.db);
    if (at === undefined) await deps.api.alarms.clear(SNOOZE_ALARM);
    else await deps.api.alarms.create(SNOOZE_ALARM, { when: Math.max(at, deps.now() + 1_000) });
  } catch (e) {
    console.error('[tagged] snooze: could not set the alarm', message(e));
  }
}

export async function createSnooze(deps: SnoozeDeps, req: SnoozeRequest): Promise<SnoozeResult> {
  if (!validWakeAt(req.wakeAt, deps.now())) {
    return { status: 'refused', error: 'Pick a time within the next year.' };
  }
  return deps.locks
    .request(STASH_LOCK, () => createLocked(deps, req))
    .catch((e): SnoozeResult => ({ status: 'failed', error: message(e) }));
}

async function createLocked(deps: SnoozeDeps, req: SnoozeRequest): Promise<SnoozeResult> {
  const { api, db, now } = deps;
  await deps.sites.ready();
  const no = req.until && (await refuseUntil(deps, req.until));
  if (no) return { status: 'refused', error: no };
  const shared = await sharedGroupIdsOrUnknown(api);
  if (shared === undefined) {
    return {
      status: 'refused',
      error: 'Could not tell which tab groups are shared, so nothing was snoozed.',
    };
  }

  // Which tabs.
  let tabs: Tab[];
  let group: Snooze['group'];
  let groupId: number | undefined;
  if (req.groupId !== undefined) {
    const g = await api.tabGroups.get(req.groupId).catch(() => undefined);
    if (!g) return { status: 'refused', error: 'That group is gone.' };
    if (g.shared === true) {
      return {
        status: 'refused',
        error: 'This group is shared with other people, so it cannot be snoozed.',
      };
    }
    groupId = g.id;
    group = { title: g.title ?? '', color: g.color };
    tabs = (await api.tabs.query({ windowId: g.windowId, groupId: g.id })).sort(
      (a, b) => a.index - b.index
    );
  } else {
    const ids = [...new Set(req.tabIds ?? [])];
    tabs = [];
    for (const id of ids) {
      const t = await api.tabs.get(id).catch(() => undefined);
      if (t) tabs.push(t);
    }
    tabs.sort((a, b) => a.windowId - b.windowId || a.index - b.index);
  }
  if (tabs.length === 0) return { status: 'refused', error: 'There is nothing to snooze.' };
  if (tabs.length > MAX_ITEMS)
    return { status: 'refused', error: `Snooze up to ${MAX_ITEMS} tabs at a time.` };
  for (const t of tabs) {
    if (t.incognito === true) return { status: 'refused', error: PRIVATE_WINDOW_MESSAGE };
    if (inSharedGroup(t, shared)) {
      return {
        status: 'refused',
        error: 'A tab in a group shared with other people cannot be snoozed.',
      };
    }
    if (!isStashableUrl(t.url))
      return { status: 'refused', error: 'Only web pages can be snoozed.' };
    if (deps.sites.isPrivateUrl(t.url)) {
      return {
        status: 'refused',
        error: 'A page on a private site cannot be snoozed: Tagged never saves it.',
      };
    }
  }

  // The snooze row comes FIRST, as `pending`: a worker that dies anywhere below leaves a row that
  // names these tabs, so replay may finish closing them and recovery turns the row into a real
  // snooze (or drops it when nothing closed). A journal row with no snooze row is never closed.
  const sessionId = await getOrCreateSessionId(api);
  const id = globalThis.crypto.randomUUID();
  const seen = await seenNow(api, req.until);
  const toItem = (t: Tab, url: string, title: string): SnoozeItem => ({
    url,
    title,
    pinned: t.pinned,
    index: t.index,
    tabId: t.id,
  });
  const makeRow = (list: SnoozeItem[], status: Snooze['status']): Snooze => ({
    id,
    wakeAt: req.wakeAt,
    createdAt: now(),
    items: list,
    ...(group ? { group } : {}),
    windowId: tabs[0]?.windowId as number,
    sessionId,
    status,
    ...(req.until ? { until: req.until } : {}),
    ...(seen ? { seen } : {}),
  });
  try {
    await db.snoozes.put(
      makeRow(
        tabs.map((t) => toItem(t, t.url as string, t.title ?? (t.url as string))),
        'pending'
      )
    );
  } catch (e) {
    return { status: 'failed', error: `could not save the snooze: ${message(e)}` };
  }
  const dropRow = () => db.snoozes.delete(id).catch(() => undefined);

  // Journal -> bookmark -> verify, for every tab; nothing closes yet.
  let folder: ReturnType<typeof loadFolderState> | undefined;
  const getFolder = () => {
    folder ??= loadFolderState(api, db);
    return folder;
  };
  const prepared: PreparedStash[] = [];
  const mode: StashMode = {
    ...SNOOZE_MODE,
    // A tab whose group became shared since the check is left open.
    canClose: async (tab) => {
      const fresh = await api.tabs.get(tab.id);
      const now2 = await sharedGroupIdsOrUnknown(api, fresh.windowId);
      return now2 !== undefined && !inSharedGroup(fresh, now2);
    },
  };
  for (const tab of tabs) {
    const r = await prepareStash(
      api,
      db,
      tab,
      tab.url as string,
      now,
      async () => sessionId,
      getFolder,
      mode
    );
    if (r.kind === 'failed') {
      for (const p of prepared) await abandonStash(db, p);
      await dropRow();
      return { status: 'failed', error: r.error };
    }
    prepared.push(r.prepared);
  }

  // Read every tab again before the first close.
  for (const p of prepared) {
    const fresh = await api.tabs.get(p.tab.id).catch(() => undefined);
    const stillShared = fresh ? !(await notSharedNow(api, fresh)) : true;
    const sameGroup = groupId === undefined || fresh?.groupId === groupId;
    if (!fresh || stillShared || !sameGroup || fresh.incognito === true) {
      for (const q of prepared) await abandonStash(db, q);
      await dropRow();
      return {
        status: 'refused',
        error: 'The tabs changed while snoozing, so nothing was closed. Try again.',
      };
    }
  }

  const closed: PreparedStash[] = [];
  let firstError: string | undefined;
  let asking = 0;
  for (const p of prepared) {
    const outcome = await finishStash(api, db, p);
    if (outcome.kind === 'stashed') closed.push(p);
    else if (outcome.kind === 'failed') {
      firstError = outcome.error;
      // A page that is asking does not stop the other tabs.
      if (!outcome.asking) break;
      asking += 1;
    }
  }
  if (closed.length === 0) {
    // Nothing closed: abandon every prepared journal row like the partial path below, or replay
    // would raise "no snooze refers to this tab" attention for tabs that are open and bookmarked.
    for (const p of prepared) await abandonStash(db, p);
    await dropRow();
    return { status: 'failed', error: firstError ?? 'no tab could be closed' };
  }
  for (const p of prepared.filter((x) => !closed.includes(x))) await abandonStash(db, p);
  try {
    await db.snoozes.update(id, {
      status: 'sleeping',
      items: closed.map((p) => toItem(p.tab, p.url, p.title)),
    });
  } catch (e) {
    // The tabs are closed and saved; the row stays `pending` and recovery at worker start finishes it.
    console.error('[tagged] snooze: could not mark the snooze as sleeping', message(e));
  }
  await syncSnoozeAlarm(deps);
  return {
    status: 'snoozed',
    id,
    tabs: closed.length,
    ...(asking > 0 ? { asking } : {}),
    wakeAt: req.wakeAt,
    ...(group ? { group: group.title } : {}),
  };
}

/**
 * Worker start, after the close journal was replayed: a snooze left `pending` by a worker that
 * died while creating it. What really closed becomes a sleeping snooze; if nothing closed the
 * row is dropped and the tabs simply stay open. A tab counts as closed only when it cannot be
 * open any more: in this browser session that means its `tabId` is gone (a URL match would
 * mistake a copy of the page in another tab for the snoozed one, and a navigated-away tab for a
 * closed one). Tab ids from an earlier session mean nothing, so an earlier-session row's tabs
 * all count as closed — a strict-key wake later skips any page that is already open.
 */
export async function recoverPendingSnoozes(
  deps: Pick<SnoozeDeps, 'api' | 'db' | 'locks' | 'now'>
): Promise<{ recovered: number; dropped: number }> {
  const out = { recovered: 0, dropped: 0 };
  await deps.locks.request(STASH_LOCK, async () => {
    const rows = await deps.db.snoozes.where('status').equals('pending').toArray();
    if (rows.length === 0) return;
    const sessionId = await getOrCreateSessionId(deps.api);
    const openTabIds = new Set((await deps.api.tabs.query({})).map((t) => t.id));
    // Only for legacy items that carry no tab id: their URL is all there is.
    const open = await openKeys(deps.api);
    for (const row of rows) {
      const closedItems =
        row.sessionId === sessionId
          ? row.items.filter((i) =>
              i.tabId === undefined ? !open.has(normalisedKey(i.url)) : !openTabIds.has(i.tabId)
            )
          : row.items;
      if (closedItems.length === 0) {
        await deps.db.snoozes.delete(row.id);
        out.dropped += 1;
      } else {
        await deps.db.snoozes.update(row.id, { status: 'sleeping', items: closedItems });
        out.recovered += 1;
      }
    }
  });
  await syncSnoozeAlarm(deps);
  return out;
}

async function notSharedNow(api: ChromeApi, tab: Tab): Promise<boolean> {
  if (tab.groupId === undefined || tab.groupId === TAB_GROUP_ID_NONE) return true;
  const s = await sharedGroupIdsOrUnknown(api, tab.windowId);
  return s !== undefined && !s.has(tab.groupId);
}

// ---- waking ----------------------------------------------------------------------------------

export interface WakeResult {
  /** Snoozes taken from sleeping to woken this run. */
  woken: number;
  /** Tabs opened. */
  reopened: number;
  /** The notification was shown (only with the permission). */
  notified: boolean;
}

export interface WakeOptions {
  /** Wake exactly these snoozes now, due or not ("Wake now"). */
  ids?: readonly string[];
}

export async function wakeDueSnoozes(
  deps: SnoozeDeps,
  options: WakeOptions = {}
): Promise<WakeResult> {
  const result: WakeResult = { woken: 0, reopened: 0, notified: false };
  const manual = options.ids !== undefined;
  try {
    return await deps.locks.request(SNOOZE_LOCK, async () => {
      const t = deps.now();
      // `failed` rows are only ever woken by hand ("Wake now"): the alarm ignores them.
      const rows = await deps.db.snoozes
        .where('status')
        .anyOf('sleeping', 'waking', 'failed')
        .toArray();
      const due = rows
        .filter((r) =>
          options.ids
            ? options.ids.includes(r.id)
            : r.status !== 'failed' &&
              // A `waking` row is due on its backoff alone (see earliestWake): otherwise a failed
              // "Wake now" on a not-yet-due row would only be retried once its wakeAt passes.
              (r.status === 'waking'
                ? (r.nextAttemptAt ?? 0) <= t
                : r.wakeAt <= t && (r.nextAttemptAt ?? 0) <= t)
        )
        .sort((a, b) => a.wakeAt - b.wakeAt);
      const windows = new Set<number>();
      const why: string[] = [];
      for (const row of due) {
        let r: WakeOne;
        try {
          r = await wakeOne(deps, row, manual);
        } catch (e) {
          r = { finished: false, opened: 0, windows: [], error: message(e) };
        }
        if (r.finished) {
          if (row.happened && r.opened > 0) why.push(row.id);
          result.woken += 1;
          result.reopened += r.opened;
          for (const w of r.windows) windows.add(w);
        } else if (r.error !== undefined) {
          await noteWakeFailure(deps, row.id, r.error);
        }
      }
      if (result.reopened > 0)
        result.notified = await announce(deps, result.reopened, [...windows][0], why);
      await syncSnoozeAlarm(deps);
      return result;
    });
  } catch (e) {
    console.error('[tagged] snooze: wake failed', message(e));
    await syncSnoozeAlarm(deps);
    return result;
  }
}

interface WakeOne {
  finished: boolean;
  opened: number;
  windows: number[];
  /** Set when this attempt really failed (not when the row was simply not wakeable). */
  error?: string;
}

/** Counts a failed attempt: back off, and after the cap give up (`failed`; the bookmark stays). */
async function noteWakeFailure(deps: SnoozeDeps, id: string, error: string): Promise<void> {
  console.error('[tagged] snooze: wake attempt failed', error);
  const row = await deps.db.snoozes.get(id);
  if (!row || (row.status !== 'sleeping' && row.status !== 'waking')) return;
  const attempts = (row.attempts ?? 0) + 1;
  if (attempts >= MAX_WAKE_ATTEMPTS) {
    await deps.db.snoozes.update(id, { status: 'failed', attempts, lastError: error });
    return;
  }
  const wait = WAKE_BACKOFF_MIN[attempts - 1] ?? WAKE_BACKOFF_MIN[WAKE_BACKOFF_MIN.length - 1];
  await deps.db.snoozes.update(id, {
    attempts,
    lastError: error,
    nextAttemptAt: deps.now() + (wait as number) * 60_000,
  });
}

/** The tab `opened` by this wake, as it is now; `undefined` once the person has used or closed it. */
async function untouched(api: ChromeApi, opened: Tab): Promise<Tab | undefined> {
  const now = await api.tabs.get(opened.id).catch(() => undefined);
  if (!now || (now.active && !opened.active)) return undefined;
  return now.lastAccessed === opened.lastAccessed ? now : undefined;
}

async function wakeOne(deps: SnoozeDeps, row: Snooze, manual: boolean): Promise<WakeOne> {
  const { api, db } = deps;
  // 1. `waking` first: from here a retry knows the tabs may be partly open. The status is read
  // again here: a snooze cancelled (or already woken) since the list was read is left alone.
  const current = await db.snoozes.get(row.id);
  const wakeable =
    current &&
    (current.status === 'sleeping' ||
      current.status === 'waking' ||
      (manual && current.status === 'failed'));
  if (!current || !wakeable) return { finished: false, opened: 0, windows: [] };
  await db.snoozes.update(row.id, {
    status: 'waking',
    ...(manual ? { attempts: 0, nextAttemptAt: 0 } : {}),
  });

  // 2. Open only what was not open before this wake (strict key) and was not opened by an earlier
  // attempt. With the old window gone: the focused normal window, else a new one.
  const open = await openKeys(api);
  const sessionId = await getOrCreateSessionId(api);
  // Back beside what it waited for, else where it was.
  const back = current.back?.sessionId === sessionId ? current.back : undefined;
  const oldWindow = back?.windowId ?? (row.sessionId === sessionId ? row.windowId : undefined);
  let windowId: number | undefined;
  if (oldWindow !== undefined) {
    windowId = await api.windows.get(oldWindow).then(
      (w) => w.id,
      () => undefined
    );
  }
  const items = current.items.map((i) => ({ ...i }));
  // Pages this snooze itself opened are not "already open": two tabs on one page both come back.
  const ours = new Set(
    items.filter((i) => i.openedAt !== undefined).map((i) => normalisedKey(i.url))
  );
  // Only the tabs opened by THIS run are grouped and unloaded, as they were when opened.
  const made = new Map<number, Tab>();
  // Tabs of earlier attempts that still show their page: a split pane may need its partner.
  const earlier: number[] = [];
  for (const item of [...items].sort((a, b) => a.index - b.index)) {
    const key = normalisedKey(item.url);
    if (item.openedAt !== undefined) {
      // Opened by an earlier attempt: never opened again, even if the person closed it since.
      // Its id means something only in the session that wrote it.
      const tab =
        item.openedTabId === undefined || item.openedSessionId !== sessionId
          ? undefined
          : await api.tabs.get(item.openedTabId).catch(() => undefined);
      if (tab && normalisedKey(tab.url || tab.pendingUrl || '') === key) earlier.push(tab.id);
      continue;
    }
    if (open.has(key) && !ours.has(key)) continue;
    let tab: Tab;
    try {
      tab = await reopenInNormalWindow(api, {
        url: item.url,
        pinned: item.pinned,
        ...(windowId === undefined ? {} : { windowId }),
        ...(windowId === undefined || (back && back.index === undefined)
          ? {}
          : { index: back?.index === undefined ? item.index : back.index + made.size }),
      });
    } catch (e) {
      if (windowId === undefined) {
        return { finished: false, opened: made.size, windows: [], error: message(e) };
      }
      windowId = undefined; // the window went away between the check and the call
      try {
        tab = await reopenInNormalWindow(api, { url: item.url, pinned: item.pinned });
      } catch (e2) {
        return { finished: false, opened: made.size, windows: [], error: message(e2) };
      }
    }
    windowId ??= tab.windowId;
    made.set(tab.id, tab);
    // Progress is written right away: a retry after a crash opens only what is still missing.
    item.openedAt = deps.now();
    item.openedTabId = tab.id;
    item.openedSessionId = sessionId;
    await db.snoozes.update(row.id, { items });
  }

  // 3. A group is recreated around what was opened (a retry joins the group the first attempt made).
  if (row.group && made.size > 0) {
    try {
      // Re-read just before grouping: the person may have acted since a tab was opened. A tab
      // they closed would make `tabs.group` throw, one they grouped or used is theirs, and a
      // pinned tab never joins a group.
      const fresh: Tab[] = [];
      for (const t of made.values()) {
        const now = await untouched(api, t);
        if (now && !now.pinned && !isGrouped(now)) fresh.push(now);
      }
      const groupWindow = fresh[0]?.windowId;
      if (fresh.length > 0 && groupWindow !== undefined) {
        // A group id from another session names some other group; a shared one is not ours.
        const joined =
          current.wakeGroupId === undefined || current.wakeSessionId !== sessionId
            ? undefined
            : await api.tabGroups.get(current.wakeGroupId).then(
                (g) => (g.shared === true ? undefined : g.id),
                () => undefined
              );
        const tabIds = fresh.map((c) => c.id);
        if (joined !== undefined) {
          await api.tabs.group({ tabIds, groupId: joined });
        } else {
          const gid = await api.tabs.group({ tabIds, createProperties: { windowId: groupWindow } });
          await api.tabGroups.update(gid, { title: row.group.title, color: row.group.color });
          await db.snoozes.update(row.id, { wakeGroupId: gid, wakeSessionId: sessionId });
        }
      }
    } catch (e) {
      console.error('[tagged] snooze: could not regroup the tabs', message(e));
    }
  }

  // Panes of a split come back as a split (§7.15), before anything is unloaded.
  await resplit(api, db, [...earlier, ...made.keys()]);

  // 4. Lazy: the tabs load when the person gets to them. Asked again for each, after the wait
  // for its address: a tab used, pinned or shared by then stays loaded.
  await discardWhenCommitted(api, [...made.values()], {
    wanted: async (t) => {
      const now = await untouched(api, t);
      if (!now || now.pinned) return false;
      const shared = await sharedGroupIdsOrUnknown(api);
      return shared !== undefined && !inSharedGroup(now, shared);
    },
  }).catch(() => undefined);

  // 5. Finished.
  const opened = items.filter((i) => i.openedAt !== undefined).length;
  await db.snoozes.update(row.id, { status: 'woken', wokenAt: deps.now(), reopened: opened });
  return {
    finished: true,
    opened,
    windows: windowId === undefined ? [] : [windowId],
  };
}

/** One notification when permitted, else a badge the palette shows once. */
async function announce(
  deps: SnoozeDeps,
  count: number,
  windowId: number | undefined,
  why: readonly string[]
): Promise<boolean> {
  const { api, db } = deps;
  const text = `${count} ${count === 1 ? 'tab is' : 'tabs are'} back`;
  let granted = false;
  try {
    granted = await api.permissions.contains({ permissions: ['notifications'] });
  } catch {
    granted = false;
  }
  if (granted) {
    try {
      await api.notifications.create(`${NOTIFICATION_PREFIX}${windowId ?? ''}|${deps.now()}`, {
        title: 'Tagged',
        message: text,
      });
      return true;
    } catch (e) {
      console.error('[tagged] snooze: notification failed', message(e));
    }
  }
  try {
    const prev = await db.meta.get(BACK_BADGE_KEY);
    const n = typeof prev?.value === 'number' ? prev.value : 0;
    await db.meta.put({ key: BACK_BADGE_KEY, value: n + count });
    if (why.length > 0) {
      const old = n > 0 ? (await db.meta.get(BACK_WHY_KEY))?.value : undefined;
      const value = [...(Array.isArray(old) ? old : []), ...why];
      await db.meta.put({ key: BACK_WHY_KEY, value });
    } else if (n === 0) await db.meta.delete(BACK_WHY_KEY);
  } catch {
    // The tabs are open; the badge is a courtesy.
  }
  return false;
}

/** The palette reads this once: how many tabs came back quietly since it was last opened, then clears it. */
export async function takeBackBadge(db: TaggedDb): Promise<number> {
  const row = await db.meta.get(BACK_BADGE_KEY);
  const n = typeof row?.value === 'number' ? row.value : 0;
  if (n > 0) await db.meta.bulkDelete([BACK_BADGE_KEY, BACK_WHY_KEY]);
  return n;
}

/** Clicking the notification focuses the window the tabs came back to. */
export function registerSnoozeNotifications(api: ChromeApi): () => void {
  return api.notifications.onClicked((id) => {
    if (!id.startsWith(NOTIFICATION_PREFIX)) return;
    const windowId = Number(id.slice(NOTIFICATION_PREFIX.length).split('|')[0]);
    void api.notifications.clear(id).catch(() => undefined);
    if (Number.isInteger(windowId))
      void api.windows.update(windowId, { focused: true }).catch(() => undefined);
  });
}

// ---- listing and cancelling ------------------------------------------------------------------

export async function listSnoozes(db: TaggedDb): Promise<Snooze[]> {
  const rows = await db.snoozes.where('status').anyOf('sleeping', 'waking', 'failed').toArray();
  return rows.sort((a, b) => a.wakeAt - b.wakeAt);
}

/** Cancels a sleeping snooze: it never wakes. The bookmark stays (the page is still saved). */
export async function cancelSnooze(
  deps: SnoozeDeps,
  id: string
): Promise<'cancelled' | 'not-found'> {
  return deps.locks.request(SNOOZE_LOCK, async () => {
    const row = await deps.db.snoozes.get(id);
    if (!row || !['sleeping', 'waking', 'failed'].includes(row.status)) return 'not-found';
    await deps.db.snoozes.update(id, { status: 'cancelled' });
    await syncSnoozeAlarm(deps);
    return 'cancelled';
  });
}

/** URL keys of pages that are asleep, for the `is:snoozed` palette scope. */
export async function sleepingKeys(db: TaggedDb): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const row of await listSnoozes(db)) {
    for (const item of row.items) out.set(normalisedKey(item.url), row.wakeAt);
  }
  return out;
}
