import type { ChromeApi, Tab } from '../../../platform/chrome-api';
import type { LockManager } from '../../../platform/locks';
import { getOrCreateSessionId } from '../../../platform/session';
import type { ClosedTab } from '../../bulk/close';
import { reopenTabs } from '../../bulk/undo';
import type { PageMeta, SnoozeItem, TaggedDb } from '../../db';
import { inSharedGroup, sharedGroupIdsOrUnknown } from '../../groups/shared';
import type { SiteRule } from '../../sites/types';
import { openKeys } from '../../snapshots/restore';
import { SNOOZE_LOCK, syncSnoozeAlarm } from '../../snooze/snooze';
import { removeTab } from '../../stash/remove';
import { normalisedKey } from '../../url-key';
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

/** Opens the tabs of one step again, together. One outcome for each, in the same order. */
export async function reopenAll(
  deps: HistoryAdapterDeps,
  tabs: readonly Closed[],
  isPrivate?: (url: string) => boolean
): Promise<PartOutcome[]> {
  const open = await openKeys(deps.api);
  const session = await getOrCreateSessionId(deps.api);
  const out: PartOutcome[] = tabs.map((t) =>
    isPrivate?.(t.url) || deps.isPrivate(t.url)
      ? PRIVATE
      : open.has(safeKey(t.url))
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
async function closable(deps: HistoryAdapterDeps, url: string): Promise<Tab | undefined> {
  const [tabs, shared] = await Promise.all([
    deps.api.tabs.query({}),
    sharedGroupIdsOrUnknown(deps.api),
  ]);
  const key = safeKey(url);
  return tabs.find(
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
      const match = await closable(deps, p.url);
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

export function createStashSaveAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const undoTogether: HistoryAdapter['undoTogether'] = async (parts, db, _now, isPrivate) => {
    const outcomes = await reopenParts(deps, parts, isPrivate);
    for (const [i, part] of parts.entries()) {
      if (outcomes[i] === PRIVATE || outcomes[i]?.status === 'failed') continue;
      const p = part.payload as StashSavePartPayload;
      if (p.createdPage) {
        const page = await db.pages.get(p.key);
        if (page && page.tagIds.length === 0 && !page.note && !page.name) {
          await db.pages.delete(p.key);
        }
      } else if (p.beforePage) {
        await db.pages.put(p.beforePage);
      }
      if (p.bookmarkId) {
        await deps.api.bookmarks.remove(p.bookmarkId).catch(() => undefined);
      }
      outcomes[i] = { status: 'ok' };
    }
    return outcomes;
  };
  return {
    undoTogether,
    undoPart: alone(undoTogether),
    async redoPart(part: HistoryPart, db, _now, isPrivate): Promise<PartOutcome> {
      if (!isObj(part.payload) || typeof part.payload.url !== 'string') {
        return { status: 'failed', note: 'Malformed save-and-close entry.' };
      }
      const p = part.payload as unknown as StashSavePartPayload;
      if (isPrivate?.(p.url) || deps.isPrivate(p.url)) {
        return { status: 'skipped', note: 'Left alone: site is private.' };
      }
      const match = await closable(deps, p.url);
      if (!match) return { status: 'skipped', note: 'Tab is not open.' };
      // Avoid STASH_LOCK inside HISTORY_LOCK (lock order: STASH -> DATA -> HISTORY).
      const existingPage = await db.pages.get(p.key);
      if (!existingPage) {
        const at = deps.now();
        await db.pages.put({
          key: p.key,
          url: p.url,
          title: match.title ?? p.title,
          tagIds: [],
          createdAt: at,
          updatedAt: at,
          retrievals: 0,
        });
      }
      const outcome = await removeTab(deps.api, match.id);
      return outcome === 'closed'
        ? { status: 'ok' }
        : { status: 'skipped', note: 'Tab could not be closed yet.' };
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
      const match = await closable(deps, p.url);
      if (!match) return { status: 'skipped', note: 'Tab is not open.' };
      const shared = await sharedGroupIdsOrUnknown(deps.api);
      if (shared === undefined || inSharedGroup(match, shared)) {
        return { status: 'skipped', note: 'Left alone: tab is in a shared group.' };
      }
      // Avoid STASH_LOCK inside HISTORY_LOCK (lock order: STASH -> DATA -> HISTORY).
      const row = await deps.db.snoozes.get(p.snoozeId);
      if (!row) return { status: 'skipped', note: 'Snooze record no longer exists.' };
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
