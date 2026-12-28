import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../../platform/locks';
import { getOrCreateSessionId } from '../../../platform/session';
import type { ClosedTab } from '../../bulk/close';
import { reopenTabs } from '../../bulk/undo';
import type { PageMeta, SnoozeItem, TaggedDb } from '../../db';
import { inSharedGroup, sharedGroupIdsOrUnknown } from '../../groups/shared';
import { holdsNothing } from '../../quotes/quotes';
import type { SiteRule } from '../../sites/types';
import { openCounts } from '../../snapshots/restore';
import { SNOOZE_LOCK, syncSnoozeAlarm } from '../../snooze/snooze';
import { seenNow } from '../../snooze/until';
import { getStoredTaggedFolderId } from '../../stash/folder';
import { removeTab } from '../../stash/remove';
import { loadFolderState, STASH_MODE, stashOne } from '../../stash/stash';
import { normalisedKey } from '../../url-key';
import { PICKUP_KEY } from '../../workspaces/left';
import { ACTIVE_WORKSPACE_KEY, type ActiveWorkspaceState } from '../../workspaces/switch';
import type { HistoryAdapter, PartOutcome } from '../store';
import type { HistoryPart } from '../types';

export interface HistoryAdapterDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  sites: {
    ready(): Promise<void>;
    isPrivateUrl(url: string): boolean;
    rules(): readonly SiteRule[];
    create(rule: unknown): Promise<{ rule: { id: string } } | undefined>;
    update(id: string, rule: unknown): Promise<{ rule: { id: string } } | undefined>;
    remove(id: string): Promise<boolean>;
    setNote(id: string, description: string): Promise<void>;
  };
  now: () => number;
  isPrivate: (url: string) => boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const safeKey = (url: string): string => {
  try {
    return normalisedKey(url);
  } catch {
    return url;
  }
};

type Closed = ClosedTab & { sessionId?: string };
const PRIVATE: PartOutcome = { status: 'skipped', note: 'Left alone: site is private.' };

/** Notes on tabs that just closed how many copies of each page are still open. */
export async function withCopiesLeft<T extends { url: string }>(
  api: ChromeApi,
  closed: readonly T[],
  /** Tabs still open only because their page is asking first: not copies. */
  asking: readonly string[] = []
): Promise<Array<T & { left?: number }>> {
  const open = await openCounts(api).catch(() => new Map<string, number>());
  return closed.map((t) => {
    const key = safeKey(t.url);
    const left = (open.get(key) ?? 0) - asking.filter((url) => safeKey(url) === key).length;
    return left > 0 ? { ...t, left } : t;
  });
}

/** Opens the tabs of one step again, together. One outcome for each, in the same order. */
export async function reopenAll(
  deps: HistoryAdapterDeps,
  tabs: readonly Closed[],
  isPrivate?: (url: string) => boolean
): Promise<PartOutcome[]> {
  const open = await openCounts(deps.api);
  const session = await getOrCreateSessionId(deps.api);
  const out: PartOutcome[] = tabs.map((t) =>
    isPrivate?.(t.url) || deps.isPrivate(t.url)
      ? PRIVATE
      : (open.get(safeKey(t.url)) ?? 0) > (t.left ?? 0)
        ? { status: 'skipped', note: 'Already open.' }
        : { status: 'ok' }
  );
  for (const same of [true, false]) {
    const wanted = tabs.filter(
      (t, i) => out[i]?.status === 'ok' && (t.sessionId === session) === same
    );
    if (wanted.length === 0) continue;
    const { failed } = await reopenTabs(deps.api, wanted, same);
    for (const t of failed) {
      out[tabs.indexOf(t as Closed)] = { status: 'failed', note: 'Could not reopen tab.' };
    }
  }
  return out;
}

/** The tab a redo may close: never a pinned, playing, private or shared one. */
export async function closable(
  deps: HistoryAdapterDeps,
  { url, left = 0 }: Pick<ClosedTab, 'url' | 'left'>
): Promise<Tab | undefined> {
  const [tabs, shared] = await Promise.all([
    deps.api.tabs.query({}),
    sharedGroupIdsOrUnknown(deps.api),
  ]);
  const key = safeKey(url);
  // The copies that were left open the first time stay, the one in use before any other.
  if (left > 0 && ((await openCounts(deps.api)).get(key) ?? 0) <= left) return undefined;
  const order = left > 0 ? [...tabs].sort((a, b) => Number(a.active) - Number(b.active)) : tabs;
  return order.find(
    (t) =>
      !t.pinned &&
      !t.audible &&
      !t.incognito &&
      (shared === undefined
        ? t.groupId === undefined || t.groupId === -1
        : !inSharedGroup(t, shared)) &&
      safeKey(t.url || t.pendingUrl || '') === key
  );
}

const isClosed = (payload: unknown): payload is Closed =>
  isObj(payload) && typeof payload.url === 'string';

/** Reopens the well-formed parts together; the others fail. */
async function reopenParts(
  deps: HistoryAdapterDeps,
  parts: readonly HistoryPart[],
  isPrivate?: (url: string) => boolean
): Promise<PartOutcome[]> {
  const good = parts.filter((p) => isClosed(p.payload));
  const outcomes = await reopenAll(
    deps,
    good.map((p) => p.payload as Closed),
    isPrivate
  );
  return parts.map(
    (p) => outcomes[good.indexOf(p)] ?? { status: 'failed', note: 'Malformed History entry.' }
  );
}

/** An adapter whose parts are closed tabs: one part alone is a step of one. */
const alone =
  (together: NonNullable<HistoryAdapter['undoTogether']>): HistoryAdapter['undoPart'] =>
  async (part, db, now, isPrivate) =>
    (await together([part], db, now, isPrivate))[0] as PartOutcome;

export interface BulkClosePartPayload extends ClosedTab {
  sessionId?: string;
}

export function createBulkCloseAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const undoTogether: HistoryAdapter['undoTogether'] = (parts, _db, _now, isPrivate) =>
    reopenParts(deps, parts, isPrivate);
  return {
    undoTogether,
    undoPart: alone(undoTogether),
    async redoPart(part: HistoryPart, _db, _now, isPrivate): Promise<PartOutcome> {
      if (!isClosed(part.payload)) {
        return { status: 'failed', note: 'Malformed bulk close entry.' };
      }
      const p = part.payload;
      if (isPrivate?.(p.url) || deps.isPrivate(p.url)) return PRIVATE;
      const match = await closable(deps, p);
      if (!match) return { status: 'skipped', note: 'Tab is not open.' };
      const outcome = await removeTab(deps.api, match.id);
      return outcome === 'closed'
        ? { status: 'ok' }
        : { status: 'skipped', note: 'Tab could not be closed yet.' };
    },
  };
}

export interface StashSavePartPayload extends ClosedTab {
  key: string;
  createdPage: boolean;
  beforePage?: PageMeta;
  bookmarkId?: string;
  sessionId?: string;
}

/** Only while it is what the save made: moved to a folder of the person's, or edited, it stays. */
async function removeOwnBookmark(
  api: ChromeApi,
  db: TaggedDb,
  { bookmarkId, key }: { bookmarkId: string; key: string }
): Promise<void> {
  const node = await api.bookmarks.get(bookmarkId).catch(() => undefined);
  const folder = await getStoredTaggedFolderId(db);
  if (!node?.url || folder === undefined || node.parentId !== folder || safeKey(node.url) !== key) {
    return;
  }
  await api.bookmarks.remove(bookmarkId).catch(() => undefined);
  const page = await db.pages.get(key);
  if (page?.bookmarkId === bookmarkId) await db.pages.update(key, { bookmarkId: undefined });
}

export function createStashSaveAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const undoTogether: HistoryAdapter['undoTogether'] = async (parts, db, _now, isPrivate) => {
    const outcomes = await reopenParts(deps, parts, isPrivate);
    for (const [i, part] of parts.entries()) {
      if (outcomes[i] === PRIVATE || outcomes[i]?.status === 'failed') continue;
      const p = part.payload as StashSavePartPayload;
      if (p.createdPage) {
        const page = await db.pages.get(p.key);
        if (page && holdsNothing(page)) {
          await db.pages.delete(p.key);
        }
      } else if (p.beforePage) {
        await db.pages.put(p.beforePage);
      }
      if (p.bookmarkId) await removeOwnBookmark(deps.api, db, { ...p, bookmarkId: p.bookmarkId });
      outcomes[i] = { status: 'ok' };
    }
    return outcomes;
  };
  return {
    // It saves and closes as a stash does, under the same lock.
    locks: [STASH_LOCK],
    undoTogether,
    undoPart: alone(undoTogether),
    async redoPart(part: HistoryPart, db, now, isPrivate): Promise<PartOutcome> {
      if (!isObj(part.payload) || typeof part.payload.url !== 'string') {
        return { status: 'failed', note: 'Malformed save-and-close entry.' };
      }
      const p = part.payload as unknown as StashSavePartPayload;
      if (isPrivate?.(p.url) || deps.isPrivate(p.url)) {
        return { status: 'skipped', note: 'Left alone: site is private.' };
      }
      const match = await closable(deps, p);
      if (!match) return { status: 'skipped', note: 'Tab is not open.' };
      // Undo removed the bookmark, so the page is saved again before its tab closes.
      const out = await stashOne(
        deps.api,
        db,
        match,
        match.url || p.url,
        () => now,
        () => getOrCreateSessionId(deps.api),
        () => loadFolderState(deps.api, db),
        { ...STASH_MODE, guards: (tab) => ({ ...STASH_MODE.guards(tab), allowLoading: true }) }
      );
      if (out.kind === 'stashed') {
        const { bookmarkId: _old, ...rest } = p;
        const bookmarkId = out.reused ? undefined : out.page.bookmarkId;
        return { status: 'ok', payload: { ...rest, ...(bookmarkId ? { bookmarkId } : {}) } };
      }
      if (out.kind === 'alreadyClosed') return { status: 'skipped', note: 'Tab is not open.' };
      return { status: 'skipped', note: 'Tab could not be closed yet.' };
    },
  };
}

export interface SnoozePartPayload extends ClosedTab {
  snoozeId: string;
  wakeAt: number;
  sessionId?: string;
}

/** Awake items: opened by no wake yet, so that the next one opens them. */
const asleep = ({ openedAt: _a, openedTabId: _t, openedSessionId: _s, ...item }: SnoozeItem) =>
  item;

export function createSnoozeAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const undoTogether: HistoryAdapter['undoTogether'] = async (parts, db, _now, isPrivate) => {
    const outcomes = await reopenParts(deps, parts, isPrivate);
    // Only once every tab is back: until then it still has to wake.
    if (!outcomes.some((o) => o.status === 'failed')) {
      const ids = new Set(parts.map((p) => (p.payload as SnoozePartPayload).snoozeId));
      for (const id of ids) if (id) await db.snoozes.update(id, { status: 'cancelled' });
      await syncSnoozeAlarm(deps);
    }
    return outcomes.map((o) => (o === PRIVATE || o.status === 'failed' ? o : { status: 'ok' }));
  };
  return {
    locks: [SNOOZE_LOCK],
    undoTogether,
    undoPart: alone(undoTogether),
    async redoPart(part: HistoryPart, _db, now, isPrivate): Promise<PartOutcome> {
      if (
        !isObj(part.payload) ||
        typeof part.payload.url !== 'string' ||
        typeof part.payload.wakeAt !== 'number'
      ) {
        return { status: 'failed', note: 'Malformed snooze entry.' };
      }
      const p = part.payload as unknown as SnoozePartPayload;
      if (isPrivate?.(p.url) || deps.isPrivate(p.url)) {
        return { status: 'skipped', note: 'Left alone: site is private.' };
      }
      if (p.wakeAt <= now) return { status: 'skipped', note: 'Wake time has already passed.' };
      const match = await closable(deps, p);
      if (!match) return { status: 'skipped', note: 'Tab is not open.' };
      const shared = await sharedGroupIdsOrUnknown(deps.api);
      if (shared === undefined || inSharedGroup(match, shared)) {
        return { status: 'skipped', note: 'Left alone: tab is in a shared group.' };
      }
      // Avoid STASH_LOCK inside HISTORY_LOCK (lock order: STASH -> DATA -> HISTORY).
      const row = await deps.db.snoozes.get(p.snoozeId);
      if (!row) return { status: 'skipped', note: 'Snooze record no longer exists.' };
      // It waits anew: what happened before does not count again.
      const seen = await seenNow(deps.api, row.until);
      const outcome = await removeTab(deps.api, match.id);
      if (outcome !== 'closed') {
        return { status: 'skipped', note: 'Tab could not be closed yet.' };
      }
      await deps.db.snoozes.update(p.snoozeId, {
        status: 'sleeping',
        items: row.items.map(asleep),
        attempts: undefined,
        nextAttemptAt: undefined,
        wokenAt: undefined,
        wakeAt: p.wakeAt,
        happened: undefined,
        back: undefined,
        seen,
      });
      await syncSnoozeAlarm({ api: deps.api, db: deps.db, now: () => now }).catch(() => undefined);
      return { status: 'ok' };
    },
  };
}

export interface TabsArrangePayload {
  op: 'sort' | 'move-site';
  sessionId: string;
  windowId: number;
  moves: Array<{
    tabId: number;
    url: string;
    fromWindowId: number;
    fromIndex: number;
    toWindowId: number;
    toIndex: number;
  }>;
}

export function createTabsArrangeAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const applyMoves = async (
    payload: TabsArrangePayload,
    dir: 'undo' | 'redo',
    isPrivate?: (url: string) => boolean
  ): Promise<PartOutcome> => {
    const currentSession = await getOrCreateSessionId(deps.api);
    if (payload.sessionId !== currentSession) {
      return { status: 'skipped', note: 'Browser restarted; tab order cannot be restored.' };
    }
    const moves = [...payload.moves].sort((a, b) =>
      dir === 'undo' ? a.fromIndex - b.fromIndex : a.toIndex - b.toIndex
    );
    let moved = 0;
    for (const m of moves) {
      if (isPrivate?.(m.url) || deps.isPrivate(m.url)) continue;
      const live = await deps.api.tabs.get(m.tabId).catch(() => undefined);
      if (!live) continue;
      const windowId = dir === 'undo' ? m.fromWindowId : m.toWindowId;
      const index = dir === 'undo' ? m.fromIndex : m.toIndex;
      await deps.api.tabs.move(m.tabId, { windowId, index }).catch(() => undefined);
      moved += 1;
    }
    return moved > 0
      ? { status: 'ok' }
      : { status: 'skipped', note: 'Those tabs are no longer open.' };
  };

  return {
    async undoPart(part, _db, _now, isPrivate) {
      if (!isObj(part.payload) || !Array.isArray(part.payload.moves)) {
        return { status: 'failed', note: 'Malformed arrange entry.' };
      }
      return applyMoves(part.payload as unknown as TabsArrangePayload, 'undo', isPrivate);
    },
    async redoPart(part, _db, _now, isPrivate) {
      if (!isObj(part.payload) || !Array.isArray(part.payload.moves)) {
        return { status: 'failed', note: 'Malformed arrange entry.' };
      }
      return applyMoves(part.payload as unknown as TabsArrangePayload, 'redo', isPrivate);
    },
  };
}

export interface TabsMetaPayload {
  key: string;
  url: string;
  beforeName?: string;
  beforeNote?: string;
  afterName?: string;
  afterNote?: string;
}

export function createTabsMetaAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const apply = async (
    part: HistoryPart,
    db: TaggedDb,
    dir: 'undo' | 'redo',
    isPrivate?: (url: string) => boolean
  ): Promise<PartOutcome> => {
    if (
      !isObj(part.payload) ||
      typeof part.payload.key !== 'string' ||
      typeof part.payload.url !== 'string'
    ) {
      return { status: 'failed', note: 'Malformed page details entry.' };
    }
    const p = part.payload as unknown as TabsMetaPayload;
    if (isPrivate?.(p.url) || deps.isPrivate(p.url)) {
      return { status: 'skipped', note: 'Left alone: site is private.' };
    }
    const page = await db.pages.get(p.key);
    if (!page) return { status: 'skipped', note: 'Saved page no longer exists.' };
    const { name: _n, note: _t, ...rest } = page;
    const nextName = dir === 'undo' ? p.beforeName : p.afterName;
    const nextNote = dir === 'undo' ? p.beforeNote : p.afterNote;
    await db.pages.put({
      ...rest,
      updatedAt: deps.now(),
      ...(nextName !== undefined ? { name: nextName } : {}),
      ...(nextNote !== undefined ? { note: nextNote } : {}),
    });
    return { status: 'ok' };
  };
  return {
    undoPart: (part, db, _now, isPrivate) => apply(part, db, 'undo', isPrivate),
    redoPart: (part, db, _now, isPrivate) => apply(part, db, 'redo', isPrivate),
  };
}

const isActiveWorkspaceState = (v: unknown): v is ActiveWorkspaceState =>
  isObj(v) && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.color === 'string';

const isProtectedTab = (t: Tab, shared: ReadonlySet<number> | undefined): boolean =>
  Boolean(t.pinned) ||
  Boolean(t.audible) ||
  Boolean(t.incognito) ||
  (shared === undefined
    ? t.groupId !== undefined && t.groupId !== TAB_GROUP_ID_NONE
    : inSharedGroup(t, shared));

/** Undo/Redo adapter for `workspaces.switch` (`tags-yft3`). */
export function createWorkspaceSwitchAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const undoOne = async (
    part: HistoryPart,
    isPrivate?: (url: string) => boolean
  ): Promise<PartOutcome> => {
    const p = isObj(part.payload) ? part.payload : undefined;
    if (!p || typeof p.action !== 'string') {
      return { status: 'failed', note: 'Malformed workspace switch entry.' };
    }
    if (p.action === 'state') {
      // What it asked and told was about the switch.
      await deps.api.storage.session.remove(PICKUP_KEY).catch(() => undefined);
      if (p.before === undefined || p.before === null) {
        await deps.api.storage.session.remove(ACTIVE_WORKSPACE_KEY);
        return { status: 'ok' };
      }
      if (!isActiveWorkspaceState(p.before)) {
        return { status: 'failed', note: 'Malformed workspace state.' };
      }
      await deps.api.storage.session.set({
        [ACTIVE_WORKSPACE_KEY]: p.before,
      });
      return { status: 'ok' };
    }
    const url = typeof p.url === 'string' ? p.url : '';
    if (!url || isPrivate?.(url) || deps.isPrivate(url)) return PRIVATE;
    const currentSession = await getOrCreateSessionId(deps.api);
    const sameSession = p.sessionId === currentSession;
    if (p.action === 'stash') {
      const [out] = await reopenAll(
        deps,
        [
          {
            url,
            title: typeof p.title === 'string' ? p.title : url,
            windowId: typeof p.windowId === 'number' ? p.windowId : 0,
            index: typeof p.index === 'number' ? p.index : 0,
            pinned: false,
            sessionId: typeof p.sessionId === 'string' ? p.sessionId : undefined,
          },
        ],
        isPrivate
      );
      return out ?? { status: 'failed', note: 'Could not reopen tab.' };
    }
    if (p.action === 'move' && sameSession && typeof p.tabId === 'number') {
      const winId = typeof p.fromWindowId === 'number' ? p.fromWindowId : undefined;
      const idx = typeof p.fromIndex === 'number' ? p.fromIndex : -1;
      if (winId === undefined) return { status: 'skipped', note: 'Original window missing.' };
      const shared = await sharedGroupIdsOrUnknown(deps.api);
      const live = await deps.api.tabs.get(p.tabId).catch(() => undefined);
      if (!live) return { status: 'skipped', note: 'Tab is no longer open.' };
      const liveUrl = live.url || live.pendingUrl || '';
      if (liveUrl && (isPrivate?.(liveUrl) || deps.isPrivate(liveUrl))) return PRIVATE;
      if (isProtectedTab(live, shared)) {
        return { status: 'skipped', note: 'Left alone: tab is protected.' };
      }
      try {
        await deps.api.tabs.move(p.tabId, { windowId: winId, index: idx });
        return { status: 'ok' };
      } catch {
        return { status: 'skipped', note: 'Tab could not be moved back.' };
      }
    }
    if (p.action === 'open' && sameSession) {
      const tabs = await deps.api.tabs.query({}).catch(() => [] as Tab[]);
      const shared = await sharedGroupIdsOrUnknown(deps.api);
      const match =
        typeof p.tabId === 'number'
          ? tabs.find((t) => t.id === p.tabId)
          : tabs.find(
              (t) =>
                (typeof p.windowId !== 'number' || t.windowId === p.windowId) &&
                safeKey(t.url || t.pendingUrl || '') === safeKey(url)
            );
      if (!match) return { status: 'skipped', note: 'Tab is no longer open.' };
      const liveUrl = match.url || match.pendingUrl || '';
      if (liveUrl && (isPrivate?.(liveUrl) || deps.isPrivate(liveUrl))) return PRIVATE;
      if (safeKey(liveUrl) !== safeKey(url)) {
        return { status: 'skipped', note: 'Left open: it shows another page now.' };
      }
      if (isProtectedTab(match, shared)) {
        return { status: 'skipped', note: 'Left alone: tab is protected.' };
      }
      const out = await removeTab(deps.api, match.id);
      return out === 'closed'
        ? { status: 'ok' }
        : { status: 'skipped', note: 'Tab could not be closed yet.' };
    }
    return { status: 'skipped', note: 'Browser session changed.' };
  };

  return {
    undoPart: (part, _db, _now, isPrivate) => undoOne(part, isPrivate),
    async redoPart(part, _db, _now, isPrivate): Promise<PartOutcome> {
      const p = isObj(part.payload) ? part.payload : undefined;
      if (!p || typeof p.action !== 'string') {
        return { status: 'failed', note: 'Malformed workspace switch entry.' };
      }
      if (p.action === 'state') {
        if (!isActiveWorkspaceState(p.after)) {
          return { status: 'failed', note: 'Malformed workspace state.' };
        }
        await deps.api.storage.session.set({
          [ACTIVE_WORKSPACE_KEY]: p.after,
        });
        return { status: 'ok' };
      }
      const url = typeof p.url === 'string' ? p.url : '';
      if (!url || isPrivate?.(url) || deps.isPrivate(url)) return PRIVATE;
      const currentSession = await getOrCreateSessionId(deps.api);
      const sameSession = p.sessionId === currentSession;
      if (
        p.action === 'move' &&
        sameSession &&
        typeof p.tabId === 'number' &&
        typeof p.toWindowId === 'number'
      ) {
        const shared = await sharedGroupIdsOrUnknown(deps.api);
        const live = await deps.api.tabs.get(p.tabId).catch(() => undefined);
        if (!live) return { status: 'skipped', note: 'Tab is no longer open.' };
        const liveUrl = live.url || live.pendingUrl || '';
        if (liveUrl && (isPrivate?.(liveUrl) || deps.isPrivate(liveUrl))) return PRIVATE;
        if (isProtectedTab(live, shared)) {
          return { status: 'skipped', note: 'Left alone: tab is protected.' };
        }
        try {
          await deps.api.tabs.move(p.tabId, {
            windowId: p.toWindowId,
            index: -1,
          });
          return { status: 'ok' };
        } catch {
          return { status: 'skipped', note: 'Tab could not be moved.' };
        }
      }
      return { status: 'skipped', note: 'Switch again from Workspaces to reapply.' };
    },
  };
}
