import type { ChromeApi, Tab } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import type { Snapshot, SnapshotGroup, SnapshotTab, SnapshotWindow } from '../db';
import { canSplit } from '../layouts/panes';
import { normalisedKey } from '../url-key';
import { discardWhenCommitted } from './lazy';

// Tests turn the commit wait off through here.
export { setCommitPolls } from './lazy';

/**
 * Restoring from a snapshot (M2-3). Each restored window opens as a NEW window; a single tab opens
 * in the window the caller names. Rules:
 *  - a URL that is already open (same strict normalised key as everywhere else) is not opened again;
 *  - only http(s) pages and `about:blank` are opened: `chrome://`, `edge://`, other `about:`,
 *    `file://`, `javascript:`, `data:` and extension pages are skipped and counted by reason;
 *  - pinned state, order and groups (title, colour, collapsed) are recreated;
 *  - lazy restore (§7.14): only the first tab of a window loads, the rest are created and then
 *    discarded, so 100 tabs do not mean 100 page loads;
 *  - a restore opens at most 300 tabs, and asks for confirmation above 50.
 */

export const RESTORE_TAB_CAP = 300;
export const RESTORE_CONFIRM_ABOVE = 50;
/** Restores run one at a time: a second one waits, and its open-tab check then sees the first one's tabs. */
export const RESTORE_LOCK = 'tagged-restore';
/** Tabs still waiting for their URL to commit after this long stay loaded (not discarded). */
export const RESTORE_DEADLINE_MS = 30_000;

export type UrlVerdict = 'ok' | 'internal' | 'file' | 'script' | 'extension' | 'other';

const INTERNAL = new Set([
  'chrome:',
  'edge:',
  'brave:',
  'vivaldi:',
  'opera:',
  'devtools:',
  'view-source:',
  'chrome-untrusted:',
  'chrome-search:',
  'about:',
]);
const SCRIPTY = new Set(['javascript:', 'data:', 'blob:', 'filesystem:']);
const EXTENSION = new Set(['chrome-extension:', 'moz-extension:', 'extension:']);

/** Whether a snapshot URL may be opened by a restore, and if not, why. */
export function urlVerdict(url: string): UrlVerdict {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'other';
  }
  const p = parsed.protocol;
  if (p === 'http:' || p === 'https:') return 'ok';
  if (p === 'about:') return url.trim().toLowerCase() === 'about:blank' ? 'ok' : 'internal';
  if (INTERNAL.has(p)) return 'internal';
  if (p === 'file:') return 'file';
  if (SCRIPTY.has(p)) return 'script';
  if (EXTENSION.has(p)) return 'extension';
  return 'other';
}

export interface RestoreCounts {
  windows: number;
  /** Tabs opened. */
  tabs: number;
  /** Skipped: the page is open already. */
  alreadyOpen: number;
  /** Skipped: not a page a restore may open, by kind. */
  skipped: Record<Exclude<UrlVerdict, 'ok'>, number>;
  /** Skipped: past the 300-tab cap. */
  overCap: number;
  /** Tabs created and then unloaded. */
  discarded: number;
  /** Tabs that could not be unloaded (or whose load never committed) and so loaded normally. */
  loadedEager: number;
  /** Tabs closed by the user before the restore finished. */
  vanished: number;
  /** Tabs Chrome refused to create. */
  failed: number;
}

const emptyCounts = (): RestoreCounts => ({
  windows: 0,
  tabs: 0,
  alreadyOpen: 0,
  skipped: { internal: 0, file: 0, script: 0, extension: 0, other: 0 },
  overCap: 0,
  discarded: 0,
  loadedEager: 0,
  vanished: 0,
  failed: 0,
});

/** The strict keys of every page open in a normal (non-private) window right now. */
export async function openKeys(api: ChromeApi): Promise<Set<string>> {
  return new Set((await openCounts(api)).keys());
}

/** The same, with how many tabs each page is open in. */
export async function openCounts(api: ChromeApi): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const tab of await api.tabs.query({})) {
    if (tab.incognito === true) continue;
    const urls = [tab.url, tab.pendingUrl].flatMap((u) => (u ? [normalisedKey(u)] : []));
    for (const key of new Set(urls)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** How many tabs of the snapshot (or the chosen windows) a restore would open right now. */
export function notOpenCount(
  snapshot: Pick<Snapshot, 'windows'>,
  open: ReadonlySet<string>,
  windowIds?: readonly number[]
): number {
  let n = 0;
  for (const w of snapshot.windows) {
    if (windowIds && !windowIds.includes(w.windowId)) continue;
    for (const t of w.tabs)
      if (urlVerdict(t.url) === 'ok' && !open.has(normalisedKey(t.url))) n += 1;
  }
  return n;
}

export interface PlannedWindow {
  source: SnapshotWindow;
  tabs: SnapshotTab[];
}

/** Decides what a restore would open, without touching the browser. */
export function planRestore(
  snapshot: Pick<Snapshot, 'windows'>,
  open: ReadonlySet<string>,
  windowIds?: readonly number[]
): { windows: PlannedWindow[]; counts: RestoreCounts } {
  const counts = emptyCounts();
  const windows: PlannedWindow[] = [];
  let budget = RESTORE_TAB_CAP;
  for (const w of snapshot.windows) {
    if (windowIds && !windowIds.includes(w.windowId)) continue;
    const tabs: SnapshotTab[] = [];
    for (const t of w.tabs) {
      const verdict = urlVerdict(t.url);
      if (verdict !== 'ok') counts.skipped[verdict] += 1;
      else if (open.has(normalisedKey(t.url))) counts.alreadyOpen += 1;
      else if (budget <= 0) counts.overCap += 1;
      else {
        tabs.push(t);
        budget -= 1;
      }
    }
    if (tabs.length > 0) windows.push({ source: w, tabs });
  }
  return { windows, counts };
}

export type RestoreResult =
  | { status: 'not-found' }
  /** More than 50 tabs would open and the caller has not confirmed. Nothing was opened. */
  | { status: 'confirm'; wouldOpen: number }
  | { status: 'restored'; counts: RestoreCounts };

export interface RestoreOptions {
  /** Restores serialise on `RESTORE_LOCK`. */
  locks: LockManager;
  /** Snapshot-local window ids; omit for every window. */
  windowIds?: number[];
  /** Skip the confirmation above 50 tabs. */
  confirmed?: boolean;
  /** Unload every tab but the first of each window. Default true. */
  lazy?: boolean;
  /** Called after each window opens, so a caller can report progress or focus it. */
  onWindow?: (windowId: number) => void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function restoreWindow(
  api: ChromeApi,
  planned: PlannedWindow,
  options: { lazy: boolean; first: boolean; deadlineAt: number },
  counts: RestoreCounts
): Promise<number | undefined> {
  const [head, ...rest] = planned.tabs as [SnapshotTab, ...SnapshotTab[]];
  let win: { id: number };
  try {
    win = await api.windows.create({ url: head.url, focused: options.first });
  } catch (e) {
    counts.failed += planned.tabs.length;
    console.error('[tagged] restore: could not open a window', message(e));
    return undefined;
  }
  const created: Array<{ snap: SnapshotTab; tab: Tab }> = [];
  const [firstTab] = await api.tabs.query({ windowId: win.id });
  if (firstTab) {
    const tab = head.pinned ? await api.tabs.update(firstTab.id, { pinned: true }) : firstTab;
    created.push({ snap: head, tab });
  } else {
    counts.failed += 1;
  }
  for (const snap of rest) {
    try {
      const tab = await api.tabs.create({
        windowId: win.id,
        url: snap.url,
        active: false,
        pinned: snap.pinned,
      });
      created.push({ snap, tab });
    } catch (e) {
      counts.failed += 1;
      console.error('[tagged] restore: could not open a tab', message(e));
    }
  }
  counts.windows += 1;
  counts.tabs += created.length;
  const liveGroups = await regroup(api, win.id, created, planned.source.groups);
  await splitAgain(api, created);
  if (options.lazy) {
    const settled = await discardWhenCommitted(
      api,
      created.slice(1).map((c) => c.tab),
      { deadlineAt: options.deadlineAt }
    );
    for (const { outcome } of settled) {
      if (outcome === 'discarded') counts.discarded += 1;
      else if (outcome === 'gone') {
        counts.tabs -= 1;
        counts.vanished += 1;
      } else counts.loadedEager += 1;
    }
  }
  await collapseGroups(api, win.id, planned.source.groups, liveGroups);
  return win.id;
}

/**
 * Splits the pairs that were split, where both pages were opened and the browser can. Otherwise, or
 * if Chrome refuses, they stay two ordinary tabs (§7.15).
 */
async function splitAgain(
  api: ChromeApi,
  created: ReadonlyArray<{ snap: SnapshotTab; tab: Tab }>
): Promise<void> {
  if (!canSplit(api)) return;
  for (const [i, left] of created.entries()) {
    const right = created[i + 1];
    if (left.snap.split === undefined || right?.snap.split !== left.snap.split) continue;
    if (left.snap.pinned || right.snap.pinned) continue;
    try {
      await api.tabs.createSplit?.([left.tab.id, right.tab.id]);
    } catch (e) {
      console.error('[tagged] restore: could not split two tabs again', message(e));
    }
  }
}

/**
 * Recreates the groups the restored tabs belonged to (title and colour; collapsing comes last).
 * Returns the live group id each snapshot group got, so the collapse step uses the ids this
 * restore created rather than guessing by title and colour.
 */
async function regroup(
  api: ChromeApi,
  windowId: number,
  created: ReadonlyArray<{ snap: SnapshotTab; tab: Tab }>,
  groups: readonly SnapshotGroup[]
): Promise<Map<number, number>> {
  const live = new Map<number, number>();
  for (const group of groups) {
    const members = created.filter((c) => c.snap.groupId === group.id && !c.snap.pinned);
    if (members.length === 0) continue;
    try {
      const id = await api.tabs.group({
        tabIds: members.map((m) => m.tab.id),
        createProperties: { windowId },
      });
      await api.tabGroups.update(id, { title: group.title, color: group.color });
      live.set(group.id, id);
    } catch (e) {
      console.error('[tagged] restore: could not recreate a group', message(e));
    }
  }
  return live;
}

async function collapseGroups(
  api: ChromeApi,
  windowId: number,
  groups: readonly SnapshotGroup[],
  liveIds: ReadonlyMap<number, number>
): Promise<void> {
  const wanted = groups.filter((g) => g.collapsed && liveIds.has(g.id));
  if (wanted.length === 0) return;
  try {
    // Chrome cannot collapse the group that holds the window's active tab (the call fails), and
    // the first restored tab is the active one: such a group is left expanded on purpose.
    const activeGroup = (await api.tabs.query({ windowId })).find((t) => t.active)?.groupId;
    for (const group of wanted) {
      const id = liveIds.get(group.id) as number;
      if (id === activeGroup) continue;
      await api.tabGroups.update(id, { collapsed: true });
    }
  } catch (e) {
    console.error('[tagged] restore: could not collapse a group', message(e));
  }
}

export function restoreSnapshotRow(
  api: ChromeApi,
  snapshot: Snapshot,
  options: RestoreOptions
): Promise<RestoreResult> {
  return options.locks.request(RESTORE_LOCK, () => restoreLocked(api, snapshot, options));
}

async function restoreLocked(
  api: ChromeApi,
  snapshot: Snapshot,
  options: RestoreOptions
): Promise<RestoreResult> {
  const open = await openKeys(api);
  const { windows, counts } = planRestore(snapshot, open, options.windowIds);
  const wouldOpen = windows.reduce((n, w) => n + w.tabs.length, 0);
  if (wouldOpen > RESTORE_CONFIRM_ABOVE && options.confirmed !== true) {
    return { status: 'confirm', wouldOpen };
  }
  const deadlineAt = Date.now() + RESTORE_DEADLINE_MS;
  let first = true;
  for (const planned of windows) {
    const id = await restoreWindow(
      api,
      planned,
      { lazy: options.lazy ?? true, first, deadlineAt },
      counts
    );
    first = false;
    if (id !== undefined) options.onWindow?.(id);
  }
  return { status: 'restored', counts };
}

export type RestoreTabResult =
  | { status: 'opened'; tabId: number }
  | { status: 'already-open' }
  | { status: 'blocked'; reason: Exclude<UrlVerdict, 'ok'> }
  | { status: 'not-found' };

/** Opens one tab of a snapshot in `windowId` (or the last-focused window), as the active tab. */
export async function restoreSnapshotTab(
  api: ChromeApi,
  snapshot: Snapshot,
  where: { windowId: number; tabIndex: number },
  targetWindowId?: number
): Promise<RestoreTabResult> {
  const tab = snapshot.windows.find((w) => w.windowId === where.windowId)?.tabs[where.tabIndex];
  if (!tab) return { status: 'not-found' };
  const verdict = urlVerdict(tab.url);
  if (verdict !== 'ok') return { status: 'blocked', reason: verdict };
  if ((await openKeys(api)).has(normalisedKey(tab.url))) return { status: 'already-open' };
  const opened = await api.tabs.create({
    url: tab.url,
    active: true,
    pinned: tab.pinned,
    ...(targetWindowId === undefined ? {} : { windowId: targetWindowId }),
  });
  return { status: 'opened', tabId: opened.id };
}

export function summariseRestore(c: RestoreCounts): string {
  const parts = [`Restored ${c.tabs} ${c.tabs === 1 ? 'tab' : 'tabs'}`];
  if (c.windows > 1) parts.push(`in ${c.windows} windows`);
  if (c.alreadyOpen) parts.push(`${c.alreadyOpen} already open`);
  const blocked = Object.values(c.skipped).reduce((a, b) => a + b, 0);
  if (blocked) parts.push(`${blocked} not restorable (browser, file or extension pages)`);
  if (c.overCap) parts.push(`${c.overCap} over the ${RESTORE_TAB_CAP}-tab limit`);
  if (c.vanished) parts.push(`${c.vanished} closed before they finished opening`);
  if (c.failed) parts.push(`${c.failed} failed`);
  return parts.join(' · ');
}
