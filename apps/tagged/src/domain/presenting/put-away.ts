import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import type { ClosedTab } from '../bulk/close';
import { reopenTabs } from '../bulk/undo';
import type { TaggedDb } from '../db';
import { outsideGroups } from '../groups/reopen';
import { isGrouped, sharedGroupIdsOrUnknown } from '../groups/shared';
import { beginHistoryStep, finishHistoryStep } from '../history/store';
import { discardWhenCommitted } from '../snapshots/lazy';
import { closeIfUnchanged } from '../stash/close';
import { removeTab } from '../stash/remove';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import { frontTabId, readPresentingState } from '../visibility/filter';

/**
 * Hidden tabs leave Chrome's own strip while presenting (`tags-70ck`), and come back after.
 *
 *  - An ordinary web page: written to `db.putAway`, read back, and only then closed. The row goes
 *    once the tab is open again, so whatever stops halfway leaves a row, never a lost tab. It is no
 *    bookmark: Chrome's address bar would suggest that to everybody who is watching.
 *  - A tab that may not be saved (private site, shared group, not a web page, still loading, a
 *    password in its address): never closed and never written down. It moves to a minimized window.
 *    Only ids and places are kept, in `storage.session`.
 *  - The page you are on, pinned tabs, tabs with sound and private windows are left alone.
 *
 * Everything runs under `PUT_AWAY_LOCK`, which is taken before `HISTORY_LOCK`.
 */
export const PUT_AWAY_LOCK = 'tagged:put-away';
export const PUT_ASIDE_KEY = 'tagged.putAside';
/** Tabs opened again when presenting stopped, for whoever asks if the person opened them. */
const BACK_KEY = 'tagged.putBack';
const SETTLE_MS = 10_000;

interface Place {
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  state?: 'normal' | 'minimized' | 'maximized' | 'fullscreen';
}

export interface PutAwayRow extends ClosedTab {
  id: string;
  at: number;
  /** Tab, window and group ids mean nothing in another one. */
  sessionId: string;
  tabId: number;
  /** `closing`: may still be open. `returning`: may be open again. */
  state: 'closing' | 'away' | 'returning';
  /** How many tabs showed this page when it began to return. */
  had?: number;
  place?: Place;
}

type Group = NonNullable<ClosedTab['group']>;
interface AsideTab {
  id: number;
  windowId: number;
  index: number;
  groupId?: number;
  group?: Group;
}
interface Aside {
  holder: number;
  tabs: AsideTab[];
  /** Shared groups, which only ever move whole. */
  shared: Array<{ tabIds: number[]; windowId: number; index: number }>;
}

export interface PutAwayDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  isPrivate: (url: string) => boolean;
}

export interface AwayPlan {
  close: Tab[];
  move: Tab[];
  shared: Tab[][];
  /** Hidden, but pinned, playing sound, or in a shared group that must stay. */
  stay: number;
}

const byIndex = (a: { index: number }, b: { index: number }) => a.index - b.index;
const pageOf = (tab: Pick<Tab, 'url' | 'pendingUrl'>) =>
  normalisedKey(tab.url || tab.pendingUrl || '');

function maySave(tab: Tab, isPrivate: (url: string) => boolean): boolean {
  const { url, pendingUrl } = tab;
  if (!url || !isHttpUrl(url) || stripCredentials(url) !== url) return false;
  if (pendingUrl && normalisedKey(pendingUrl) !== normalisedKey(url)) return false;
  try {
    return !isPrivate(url);
  } catch {
    return false;
  }
}

/** What would happen to every tab that is not in `seen`. Changes nothing. */
export async function planPutAway(
  { api, isPrivate }: Pick<PutAwayDeps, 'api' | 'isPrivate'>,
  seen: ReadonlySet<number>
): Promise<AwayPlan> {
  const [tabs, windows, shared, front] = await Promise.all([
    api.tabs.query({}),
    api.windows.getAll(),
    sharedGroupIdsOrUnknown(api),
    frontTabId(api),
  ]);
  const normal = new Set(
    windows
      .filter((w) => w.incognito !== true && (w.type ?? 'normal') === 'normal')
      .map((w) => w.id)
  );
  const plan: AwayPlan = { close: [], move: [], shared: [], stay: 0 };
  const groups = new Map<number, Tab[]>();
  const stays = (t: Tab) => t.pinned || t.audible === true || !normal.has(t.windowId);
  const isSeen = (t: Tab) => seen.has(t.id) || t.id === front;
  for (const tab of tabs) {
    if (tab.incognito === true) continue;
    if (isGrouped(tab) && (!shared || shared.has(tab.groupId as number))) {
      const id = tab.groupId as number;
      groups.set(id, [...(groups.get(id) ?? []), tab]);
    } else if (isSeen(tab)) continue;
    else if (stays(tab)) plan.stay += 1;
    else (maySave(tab, isPrivate) ? plan.close : plan.move).push(tab);
  }
  // Taking one tab out of a shared group takes it from everybody: all of it moves, or none.
  for (const members of groups.values()) {
    const hidden = members.filter((t) => !isSeen(t));
    if (shared && hidden.length === members.length && !members.some(stays)) {
      plan.shared.push([...members].sort(byIndex));
    } else plan.stay += hidden.length;
  }
  return plan;
}

export const awayCount = (p: AwayPlan) => p.close.length + asideCount(p);
export const asideCount = (p: AwayPlan) => p.move.length + p.shared.flat().length;

async function readAside(api: ChromeApi): Promise<Aside | undefined> {
  return (await api.storage.session.get(PUT_ASIDE_KEY))[PUT_ASIDE_KEY] as Aside | undefined;
}
const writeAside = (api: ChromeApi, aside: Aside) =>
  api.storage.session.set({ [PUT_ASIDE_KEY]: aside });

const alive = (api: ChromeApi, id: number) => api.tabs.get(id).catch(() => undefined);

/**
 * The minimized window, with a blank tab that keeps it open until something is in it. `undefined`
 * when Chrome does not minimize it: a window in view would show more than the strip does.
 */
async function openHolder(api: ChromeApi): Promise<{ id: number; blank?: number } | undefined> {
  const old = await readAside(api);
  if (old && (await api.windows.get(old.holder).catch(() => undefined))) return { id: old.holder };
  const made = await api.windows.create({ url: 'about:blank', focused: false });
  const [blank] = await api.tabs.query({ windowId: made.id });
  try {
    await api.windows.update(made.id, { state: 'minimized' });
    if ((await api.windows.get(made.id)).state === 'minimized') {
      return { id: made.id, ...(blank ? { blank: blank.id } : {}) };
    }
  } catch {
    // Not minimized: closed again below.
  }
  if (blank) await removeTab(api, blank.id).catch(() => undefined);
  return undefined;
}

const groupOf = async (api: ChromeApi, tab: Tab): Promise<Pick<AsideTab, 'groupId' | 'group'>> => {
  if (!isGrouped(tab)) return {};
  const g = await api.tabGroups.get(tab.groupId as number);
  return {
    groupId: g.id,
    group: { title: g.title ?? '', color: g.color, collapsed: g.collapsed },
  };
};

/** Moves tabs to the minimized window. Answers how many did not go. */
async function moveAside(
  { api }: PutAwayDeps,
  plan: Pick<AwayPlan, 'move' | 'shared'>,
  goOn: (tabIds: number[]) => Promise<boolean>
): Promise<number> {
  const total = asideCount({ close: [], stay: 0, ...plan });
  if (total === 0) return 0;
  const holder = await openHolder(api).catch(() => undefined);
  if (!holder) return total;
  let moved = 0;
  try {
    const old = await readAside(api);
    const aside: Aside = {
      holder: holder.id,
      tabs: [
        ...(old?.tabs ?? []),
        ...(await Promise.all(
          plan.move.map(async (t) => ({
            id: t.id,
            windowId: t.windowId,
            index: t.index,
            ...(await groupOf(api, t)),
          }))
        )),
      ],
      shared: [
        ...(old?.shared ?? []),
        ...plan.shared.map((g) => ({
          tabIds: g.map((t) => t.id),
          windowId: (g[0] as Tab).windowId,
          index: (g[0] as Tab).index,
        })),
      ],
    };
    // Where they came from is known before the first one moves.
    await writeAside(api, aside);
    for (const tab of plan.move) {
      if (!(await goOn([tab.id]))) continue;
      try {
        await api.tabs.move(tab.id, { windowId: holder.id, index: -1 });
        moved += 1;
      } catch {
        // Chrome refused (a tab is being dragged): it stays where it is.
      }
    }
    for (const group of plan.shared) {
      if (!(await goOn(group.map((t) => t.id)))) continue;
      try {
        const id = (group[0] as Tab).groupId as number;
        // Somebody may have added a tab since: the group must still be what was looked at.
        const now = await api.tabs.query({ groupId: id });
        if (now.length !== group.length) continue;
        await api.tabGroups.move(id, { windowId: holder.id, index: -1 });
        moved += group.length;
      } catch {
        // The same.
      }
    }
  } finally {
    if (holder.blank !== undefined) await removeTab(api, holder.blank).catch(() => undefined);
  }
  return total - moved;
}

async function writeRows(deps: PutAwayDeps, tabs: Tab[]): Promise<PutAwayRow[]> {
  const { api, db } = deps;
  const [sessionId, windows] = await Promise.all([getOrCreateSessionId(api), api.windows.getAll()]);
  const at = deps.now();
  const rows = await Promise.all(
    tabs.map(async (t): Promise<PutAwayRow> => {
      const w = windows.find((x) => x.id === t.windowId);
      const place: Place = {
        ...(w?.left === undefined ? {} : { left: w.left }),
        ...(w?.top === undefined ? {} : { top: w.top }),
        ...(w?.width === undefined ? {} : { width: w.width }),
        ...(w?.height === undefined ? {} : { height: w.height }),
        ...(w?.state && w.state !== 'locked-fullscreen' ? { state: w.state } : {}),
      };
      return {
        id: crypto.randomUUID(),
        at,
        sessionId,
        tabId: t.id,
        state: 'closing',
        url: t.url as string,
        title: t.title?.trim() || (t.url as string),
        windowId: t.windowId,
        index: t.index,
        ...(await groupOf(api, t)),
        place,
      };
    })
  );
  try {
    await db.putAway.bulkPut(rows);
    const kept = await db.putAway.bulkGet(rows.map((r) => r.id));
    if (!kept.every((k, i) => k?.url === rows[i]?.url)) throw new Error('not written');
  } catch (e) {
    await db.putAway.bulkDelete(rows.map((r) => r.id)).catch(() => undefined);
    throw e;
  }
  return rows;
}

async function closeSaved(
  { api, db }: PutAwayDeps,
  rows: PutAwayRow[],
  goOn: (tabIds: number[]) => Promise<boolean>
): Promise<number> {
  let left = 0;
  for (const row of rows) {
    const go = await goOn([row.tabId]);
    const shared = go ? await sharedGroupIdsOrUnknown(api) : undefined;
    const tab = await alive(api, row.tabId);
    const safe = tab && go && (!isGrouped(tab) || (shared && !shared.has(tab.groupId as number)));
    const done = safe
      ? await closeIfUnchanged(api, row.tabId, normalisedKey(row.url), {
          allowPinned: false,
          requireSilent: true,
        })
      : 'changed';
    if (done === 'closed') {
      // If this fails the row still says `closing`, and the tab is gone: it comes back all the same.
      await db.putAway.update(row.id, { state: 'away' }).catch(() => undefined);
      continue;
    }
    // Somebody else closed it: not ours to bring back.
    if (tab && done !== 'gone') left += 1;
    // Asking "Leave site?", or an error with the tab gone after all: the row may still be needed.
    if (done === 'asking') continue;
    if (typeof done === 'object' && !(await alive(api, row.tabId))) continue;
    await db.putAway.delete(row.id).catch(() => undefined);
  }
  return left;
}

/**
 * Puts away every tab that is not in `seen`, as long as presenting that began at `since` is on.
 * `refused`: tabs that were to go and are still in the strip.
 */
export function putAway(
  deps: PutAwayDeps,
  seen: ReadonlySet<number>,
  since: number | undefined
): Promise<{ refused: number }> {
  const { api, db } = deps;
  return deps.locks.request(PUT_AWAY_LOCK, async () => {
    const on = async () => {
      const s = await readPresentingState(api);
      return s.on && s.since === since;
    };
    // Asked before every tab: it may have been stopped, or the person may have gone to that tab.
    const goOn = async (ids: number[]) => {
      if (!(await on())) return false;
      const front = await frontTabId(api);
      return front === undefined || !ids.includes(front);
    };
    if (!(await on())) return { refused: 0 };
    const plan = await planPutAway(deps, seen);
    if (awayCount(plan) === 0) return { refused: 0 };
    const step = crypto.randomUUID();
    await beginHistoryStep(db, {
      id: step,
      kind: 'presenting.start',
      label: 'Started presenting',
      place: 'dialog',
      parts: [{ id: 'away', payload: {} }],
      at: deps.now(),
    });
    let refused = 0;
    try {
      const going = new Set([...plan.close, ...plan.move, ...plan.shared.flat()].map((t) => t.id));
      const all = await api.tabs.query({});
      const [first] = all;
      // Without any tab left Chrome would quit: everybody is in a private window, or another app.
      if (first && all.every((t) => going.has(t.id))) {
        await api.tabs.create({ windowId: first.windowId, url: 'chrome://newtab/', active: true });
      }
      const rows = plan.close.length ? await writeRows(deps, plan.close) : [];
      refused += await moveAside(deps, plan, goOn);
      refused += await closeSaved(deps, rows, goOn);
    } finally {
      await finishHistoryStep(db, step, ['away']);
    }
    return { refused };
  });
}

/** Rows whose tab is not open: the others are dropped. The rest is marked before anything opens. */
async function toOpen({ api, db }: PutAwayDeps, session: string): Promise<PutAwayRow[]> {
  const rows = await db.putAway.toArray();
  if (rows.length === 0) return [];
  const open = new Map<string, number>();
  for (const t of await api.tabs.query({})) open.set(pageOf(t), (open.get(pageOf(t)) ?? 0) + 1);
  const there: string[] = [];
  const wanted: PutAwayRow[] = [];
  for (const row of rows) {
    const key = normalisedKey(row.url);
    const now = open.get(key) ?? 0;
    const isOpen =
      row.state === 'closing'
        ? row.sessionId === session
          ? (await alive(api, row.tabId)) !== undefined
          : now > 0
        : row.state === 'returning' && now > (row.had ?? 0);
    if (!isOpen) wanted.push(row);
    else {
      there.push(row.id);
      // One open tab stands for one row only.
      if (row.state === 'returning' || row.sessionId !== session) open.set(key, now - 1);
    }
  }
  const marked = wanted.map((r) => ({
    ...r,
    state: 'returning' as const,
    had: open.get(normalisedKey(r.url)) ?? 0,
  }));
  await db.transaction('rw', db.putAway, async () => {
    await db.putAway.bulkDelete(there);
    await db.putAway.bulkPut(marked);
  });
  return marked;
}

/** Old window and group ids to the ones that stand for them now. */
interface Now {
  windows: Map<number, number>;
  groups: Map<number, number>;
}

async function openSaved(
  deps: PutAwayDeps,
  rows: PutAwayRow[],
  session: string,
  aside: Aside | undefined,
  now: Now
): Promise<{ back: number; failed: number }> {
  const { api, db } = deps;
  const live = new Set((await api.windows.getAll()).map((w) => w.id));
  let back = 0;
  let failed = 0;
  for (const same of [true, false]) {
    const mine = rows.filter((r) => (r.sessionId === session) === same);
    if (mine.length === 0) continue;
    // What waits in the minimized window is put between them afterwards.
    const waiting = same
      ? [
          ...(aside?.tabs ?? []),
          ...(aside?.shared ?? []).flatMap((g) =>
            g.tabIds.map((id, i) => ({ id, windowId: g.windowId, index: g.index + i }))
          ),
        ]
      : [];
    const there = new Set(
      aside
        ? (await api.tabs.query({ windowId: aside.holder }).catch(() => [])).map((t) => t.id)
        : []
    );
    const result = await reopenTabs(
      api,
      mine.map((r) => ({
        ...r,
        index:
          r.index -
          waiting.filter((w) => w.windowId === r.windowId && w.index < r.index && there.has(w.id))
            .length,
      })),
      same
    );
    failed += result.failed.length;
    back += result.created.length;
    for (const { closed, tab, windowId } of result.created) {
      const row = closed as PutAwayRow;
      if (same) {
        now.windows.set(row.windowId, windowId);
        const group = row.groupId === undefined ? undefined : (await alive(api, tab.id))?.groupId;
        if (group !== undefined && group !== TAB_GROUP_ID_NONE) {
          now.groups.set(row.groupId as number, group);
        }
      }
      if (live.has(windowId)) continue;
      live.add(windowId);
      const { state, ...box } = row.place ?? {};
      const props = state && state !== 'normal' ? { state } : box;
      if (Object.keys(props).length)
        await api.windows.update(windowId, props).catch(() => undefined);
    }
    await noteBack(
      deps,
      result.created.map((c) => c.tab.id)
    );
    // A row goes when its page has really arrived: an address that is not in yet can still be lost.
    const settled = await discardWhenCommitted(
      api,
      result.created.filter((c) => c.tab.active !== true).map((c) => c.tab),
      { deadlineAt: Date.now() + SETTLE_MS }
    );
    // Chrome gives an unloaded tab another id. Before the rows go: they say it until then.
    await noteBack(
      deps,
      settled.flatMap((s) => s?.tab?.id ?? [])
    );
    await db.putAway.bulkDelete(result.created.map((c) => (c.closed as PutAwayRow).id));
    await db.putAway.bulkPut(
      result.failed.map((f) => {
        const { had: _, ...row } = mine.find((r) => r.id === (f as PutAwayRow).id) as PutAwayRow;
        return { ...row, state: 'away' as const };
      })
    );
  }
  return { back, failed };
}

/** `[tab id, when it came back]`, for as long as nobody else can have noticed that tab. */
type Back = [id: number, at: number];
const BACK_FOR_MS = 60_000;

async function backNow({ api, now }: Pick<PutAwayDeps, 'api' | 'now'>): Promise<Back[]> {
  const old = (await api.storage.session.get(BACK_KEY))[BACK_KEY];
  return (Array.isArray(old) ? (old as Back[]) : []).filter(
    ([, at]) => Math.abs(now() - at) < BACK_FOR_MS
  );
}

async function noteBack(deps: Pick<PutAwayDeps, 'api' | 'now'>, ids: number[]): Promise<void> {
  const at = deps.now();
  const all = new Map([...(await backNow(deps)), ...ids.map((id): Back => [id, at])]);
  await deps.api.storage.session.set({ [BACK_KEY]: [...all] });
}

/**
 * Which of these tabs Tagged itself opened again just now, or is opening right now. Only for a
 * moment: a tab that goes to another website later does so because the person went there.
 */
export async function broughtBack(
  deps: Pick<PutAwayDeps, 'api' | 'db' | 'now'>,
  tabs: readonly Tab[]
): Promise<number[]> {
  // The rows first: when one is gone, its tab has been noted.
  const rows = await deps.db.putAway.filter((r) => r.state === 'returning').toArray();
  const noted = await backNow(deps);
  const pages = new Set(rows.map((r) => normalisedKey(r.url)));
  return [...noted.map(([id]) => id), ...tabs.filter((t) => pages.has(pageOf(t))).map((t) => t.id)];
}

/** What waits in the minimized window goes back. What cannot stays there, and the window opens. */
async function moveBack({ api }: PutAwayDeps, aside: Aside, now: Now): Promise<number> {
  const inHolder = async (id: number) => {
    const tab = await alive(api, id);
    // Moved by hand meanwhile: it is where the person wants it.
    return tab?.windowId === aside.holder ? tab : undefined;
  };
  const windows = new Set((await api.windows.getAll()).map((w) => w.id));
  /** `undefined`: its window is gone. What was in it stays together, in the window that opens below. */
  const target = (old: number) => (windows.has(old) ? old : now.windows.get(old));
  let back = 0;
  const one = async (was: AsideTab) => {
    const windowId = target(was.windowId);
    if (windowId === undefined || !(await inHolder(was.id))) return;
    const others = (await api.tabs.query({ windowId })).sort(byIndex);
    await api.tabs.move(was.id, { windowId, index: outsideGroups(others, was.index) });
    back += 1;
    if (was.groupId === undefined || !was.group) return;
    const id = now.groups.get(was.groupId) ?? was.groupId;
    const live = await api.tabGroups.get(id).catch(() => undefined);
    if (live?.shared === true) return;
    if (live?.windowId === windowId) {
      await api.tabs.group({ tabIds: was.id, groupId: id });
      // A group takes a new tab at its end: back to its own place in it.
      await api.tabs.move(was.id, { index: Math.min(was.index, others.length) });
      return;
    }
    const made = await api.tabs.group({ tabIds: was.id, createProperties: { windowId } });
    now.groups.set(was.groupId, made);
    await api.tabGroups.update(made, was.group);
  };
  const group = async (was: Aside['shared'][number]) => {
    const tabs = await Promise.all(was.tabIds.map(inHolder));
    const id = tabs.find((t) => t && isGrouped(t))?.groupId;
    const windowId = target(was.windowId);
    if (id === undefined || windowId === undefined) return;
    await api.tabGroups.move(id, { windowId, index: was.index });
    back += tabs.filter(Boolean).length;
  };
  const jobs = [
    ...aside.tabs.map((tab) => ({ index: tab.index, run: () => one(tab) })),
    ...aside.shared.map((g) => ({ index: g.index, run: () => group(g) })),
  ].sort(byIndex);
  for (const job of jobs) {
    await job.run().catch((e) => console.error('[tagged] a tab did not go back', e));
  }
  const rest = await api.tabs.query({ windowId: aside.holder }).catch(() => []);
  if (rest.length > 0) {
    back += rest.length;
    await api.windows.update(aside.holder, { state: 'normal' }).catch(() => undefined);
  }
  await api.storage.session.remove(PUT_ASIDE_KEY);
  return back;
}

/** `bringBack` for a caller that holds `PUT_AWAY_LOCK`. Does nothing while presenting. */
export async function bringBackLocked(
  deps: PutAwayDeps
): Promise<{ back: number; failed: number }> {
  const { api } = deps;
  if ((await readPresentingState(api)).on) return { back: 0, failed: 0 };
  const session = await getOrCreateSessionId(api);
  const [rows, aside] = await Promise.all([toOpen(deps, session), readAside(api)]);
  const now: Now = { windows: new Map(), groups: new Map() };
  const saved = rows.length
    ? await openSaved(deps, rows, session, aside, now)
    : { back: 0, failed: 0 };
  const moved = aside ? await moveBack(deps, aside, now) : 0;
  return { back: saved.back + moved, failed: saved.failed };
}

/**
 * Everything that was put away comes back, once presenting is off. Safe to ask twice, and after
 * any interruption: also run at every start of the worker.
 */
export function bringBack(deps: PutAwayDeps): Promise<{ back: number; failed: number }> {
  return deps.locks.request(PUT_AWAY_LOCK, async () => {
    const result = await bringBackLocked(deps);
    if (!(await readPresentingState(deps.api)).on) {
      // Nothing is left for its Undo to do.
      await deps.db.history
        .filter((r) => r.kind === 'presenting.start' && r.status !== 'undone')
        .delete();
    }
    return result;
  });
}

/**
 * A site turned private while its tab is away: its address may not stay stored, and the tab may not
 * be lost. It opens in the minimized window, or, if that cannot be, where it was.
 */
export async function releasePrivate(deps: Omit<PutAwayDeps, 'now'>): Promise<void> {
  const { api, db, isPrivate } = deps;
  if ((await db.putAway.count()) === 0) return;
  await deps.locks.request(PUT_AWAY_LOCK, async () => {
    const session = await getOrCreateSessionId(api);
    const rows = (await db.putAway.toArray()).filter((r) => isPrivate(r.url));
    if (rows.length === 0) return;
    const holder = await openHolder(api).catch(() => undefined);
    const old = await readAside(api);
    const aside: Aside = old ?? { holder: holder?.id ?? -1, tabs: [], shared: [] };
    for (const row of rows) {
      if (row.state === 'closing' && row.sessionId === session && (await alive(api, row.tabId))) {
        await db.putAway.delete(row.id);
        continue;
      }
      if (!holder) {
        const { failed } = await reopenTabs(api, [row], row.sessionId === session);
        if (failed.length === 0) await db.putAway.delete(row.id);
        continue;
      }
      const tab = await api.tabs.create({ windowId: holder.id, url: row.url, active: false });
      if (row.sessionId === session) {
        aside.tabs.push({
          id: tab.id,
          windowId: row.windowId,
          index: row.index,
          ...(row.groupId === undefined || !row.group
            ? {}
            : { groupId: row.groupId, group: row.group }),
        });
        await writeAside(api, aside);
      }
      await db.putAway.delete(row.id);
    }
    if (holder?.blank !== undefined) await removeTab(api, holder.blank).catch(() => undefined);
  });
}

/** A tab that was unloaded has another id. */
async function follow(deps: PutAwayDeps, added: number, removed: number): Promise<void> {
  const { api, db } = deps;
  if (!(await readPresentingState(api)).on) return;
  await deps.locks.request(PUT_AWAY_LOCK, async () => {
    const aside = await readAside(api);
    if (aside) {
      const now = (id: number) => (id === removed ? added : id);
      await writeAside(api, {
        ...aside,
        tabs: aside.tabs.map((t) => ({ ...t, id: now(t.id) })),
        shared: aside.shared.map((g) => ({ ...g, tabIds: g.tabIds.map(now) })),
      });
    }
    await db.putAway
      .filter((r) => r.tabId === removed && r.state === 'closing')
      .modify({
        tabId: added,
      });
  });
}

/**
 * Call it synchronously at the top level. At every start of the worker a stop that was cut off is
 * finished.
 */
export function registerPutAway(deps: PutAwayDeps & { sites: { ready(): Promise<void> } }): {
  ready: Promise<void>;
  stop(): void;
} {
  const failed = (e: unknown) => console.error('[tagged] tabs that were put away', e);
  const stop = deps.api.tabs.onReplaced(
    (added, removed) => void follow(deps, added, removed).catch(failed)
  );
  const ready = deps.sites
    .ready()
    .then(() => bringBack(deps))
    .then(() => undefined, failed);
  return { ready, stop };
}
