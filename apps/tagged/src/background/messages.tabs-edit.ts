import { syncTitlesForPages } from '../domain/bookmarks';
import { hasSessions, listDeviceTabs, openDeviceTab } from '../domain/context/devices';
import { TAG_COLORS, type TagColor, type TaggedDb } from '../domain/db';
import { inSharedGroup, isGrouped, sharedGroupIdsOrUnknown } from '../domain/groups/shared';
import { bringBackOpened } from '../domain/old/old';
import { removeTab } from '../domain/stash/remove';
import { openSmallWindow } from '../domain/tabs/small-window';
import { effectiveColors, tagCovers } from '../domain/tags/match';
import { siteOf } from '../domain/tags/site';
import { tagPage, untagPage } from '../domain/tags/tags';
import { isHttpUrl, normalisedKey } from '../domain/url-key';
import { createVisibilityFilter, readPresentingState } from '../domain/visibility/filter';
import type { ChromeApi, Tab } from '../platform/chrome-api';
import { TAB_GROUP_ID_NONE } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';
import { getOrCreateSessionId } from '../platform/session';
import type { Place } from './access';
import { recordHistorySafe } from './history-wire';

export interface TabsEditMessages {
  'tabs.close': {
    args: { tabIds: number[]; confirm?: string; includePartner?: boolean };
    result: {
      summary: string;
      closed: number;
      skipped: number;
      confirm?: { token: string; count: number; message: string };
      historyId?: string;
    };
  };
  'tabs.group': {
    args: { tabIds: number[]; title: string; color?: TagColor };
    result: { summary: string; groupId?: number; grouped: number; skipped: number };
  };
  'tabs.moveToWindow': {
    args: { tabIds: number[]; windowId?: number; newWindow?: boolean };
    result: { summary: string; moved: number; windowId?: number };
  };
  'tabs.reorder': {
    args: { tabIds: number[]; windowId: number; index: number };
    result: { summary: string; moved: number };
  };
  'tabs.pin': {
    args: { tabId: number; pinned: boolean };
    result: { summary: string; pinned: boolean };
  };
  /** The page itself, in a small window beside this one. */
  'tabs.smallWindow': {
    args: { key: string; url: string };
    result: { summary: string };
  };
  'tabs.mute': {
    args: { tabId: number; muted: boolean };
    result: { summary: string; muted: boolean };
  };
  'tabs.updateMeta': {
    args: { key: string; url: string; title?: string; name?: string | null; note?: string | null };
    result: { summary: string; name?: string; note?: string };
  };
  'tabs.toggleTag': {
    args: { pages: Array<{ url: string; title?: string }>; tag: string; remove: boolean };
    result: { summary: string; changed: number };
  };
  'tabs.peek': {
    args: { key: string; url: string; tabId?: number };
    result: {
      title: string;
      url: string;
      site: string;
      private: boolean;
      note?: string;
      description?: string;
      tags: Array<{ name: string; color: TagColor; emoji?: string }>;
      related: Array<{ key: string; url: string; title: string; site: string; open: boolean }>;
      reading?: { status: string; words?: number; progress?: number };
    };
  };
  'tabs.devices': {
    args: Record<string, never>;
    result: {
      granted: boolean;
      devices: Array<{
        deviceName: string;
        tabs: Array<{ sessionId: string; title: string; url: string; lastModified: number }>;
      }>;
    };
  };
  'tabs.openDevice': {
    args: { sessionId: string };
    result: { summary: string };
  };
}

export interface TabsEditDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  isPrivate: (url: string) => boolean;
}

const MAX_EDIT_TABS = 5000;
const CONFIRM_CLOSE_THRESHOLD = 10;
const CONFIRM_TTL_MS = 60_000;
const pendingCloseConfirms = new Map<string, { tabIds: string; expiresAt: number }>();

const isTabId = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function safeKey(url: string): string {
  try {
    return normalisedKey(url);
  } catch {
    return url;
  }
}

function safeSite(url: string): string {
  try {
    return siteOf(url) ?? '';
  } catch {
    return '';
  }
}

/**
 * Ensures the last normal window never disappears when closing all of its tabs.
 * Returns the IDs of any placeholder new tabs created so callers can remove them if closing is
 * refused or aborted.
 */
export async function ensureLastWindowTab(
  api: ChromeApi,
  closingIds: ReadonlySet<number>
): Promise<number[]> {
  if (closingIds.size === 0) return [];
  const allTabs = await api.tabs.query({}).catch(() => [] as Tab[]);
  const normalTabs = allTabs.filter((t) => t.incognito !== true);
  if (normalTabs.length === 0) return [];
  const remaining = normalTabs.filter((t) => !closingIds.has(t.id));
  if (remaining.length > 0) return [];
  const targetWindow = normalTabs[0]?.windowId;
  const created = await api.tabs.create({
    ...(targetWindow !== undefined ? { windowId: targetWindow } : {}),
    url: 'chrome://newtab/',
    active: true,
  });
  return [created.id];
}

export function createTabsEditHandlers<Ctx>(guards: {
  bad: () => Error;
  requirePage: (ctx: Ctx | undefined) => void;
}) {
  const { bad, requirePage } = guards;

  const isObj = (raw: unknown): Record<string, unknown> => {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw bad();
    return raw as Record<string, unknown>;
  };

  return {
    async 'tabs.close'(raw: unknown, deps: TabsEditDeps, ctx?: Ctx & { place?: Place }) {
      requirePage(ctx);
      const obj = isObj(raw);
      if (
        !Array.isArray(obj.tabIds) ||
        obj.tabIds.length === 0 ||
        obj.tabIds.length > MAX_EDIT_TABS ||
        !obj.tabIds.every(isTabId)
      ) {
        throw bad();
      }
      const uniqueIds = [...new Set(obj.tabIds as number[])];
      const settled = await Promise.allSettled(uniqueIds.map((id) => deps.api.tabs.get(id)));
      const shared = await sharedGroupIdsOrUnknown(deps.api);
      const candidates: Tab[] = [];
      let skipped = 0;
      for (const s of settled) {
        if (s.status !== 'fulfilled') {
          skipped += 1;
          continue;
        }
        const t = s.value;
        if (
          t.pinned ||
          t.audible ||
          t.incognito ||
          (shared === undefined
            ? t.groupId !== undefined && t.groupId !== TAB_GROUP_ID_NONE
            : inSharedGroup(t, shared))
        ) {
          skipped += 1;
          continue;
        }
        candidates.push(t);
      }
      if (candidates.length === 0) {
        return {
          summary:
            skipped > 0
              ? `${skipped} pinned, playing, or already closed; left alone.`
              : 'Nothing to close.',
          closed: 0,
          skipped,
        };
      }
      const sortedKey = candidates
        .map((t) => t.id)
        .sort((a, b) => a - b)
        .join(',');
      if (candidates.length > CONFIRM_CLOSE_THRESHOLD) {
        const token = typeof obj.confirm === 'string' ? obj.confirm : undefined;
        const entry = token ? pendingCloseConfirms.get(token) : undefined;
        if (!token || !entry || entry.tabIds !== sortedKey || entry.expiresAt < deps.now()) {
          const fresh = crypto.randomUUID();
          pendingCloseConfirms.set(fresh, {
            tabIds: sortedKey,
            expiresAt: deps.now() + CONFIRM_TTL_MS,
          });
          return {
            summary: `Confirm closing ${candidates.length} tabs.`,
            closed: 0,
            skipped,
            confirm: {
              token: fresh,
              count: candidates.length,
              message: `Close ${candidates.length} tabs without saving?`,
            },
          };
        }
        pendingCloseConfirms.delete(token);
      }

      const sessionId = await getOrCreateSessionId(deps.api);
      const closedTabs: Tab[] = [];
      for (const t of candidates) {
        const winTabs = await deps.api.tabs
          .query({ windowId: t.windowId })
          .catch(() => [] as Tab[]);
        const normalInWin = winTabs.filter((w) => w.incognito !== true);
        let fallbackId: number | undefined;
        if (normalInWin.length <= 1) {
          const created = await ensureLastWindowTab(deps.api, new Set([t.id]));
          fallbackId = created[0];
        }
        const outcome = await removeTab(deps.api, t.id);
        if (outcome === 'closed') closedTabs.push(t);
        else {
          if (fallbackId !== undefined)
            await removeTab(deps.api, fallbackId).catch(() => undefined);
          skipped += 1;
        }
      }

      let historyId: string | undefined;
      if (closedTabs.length > 0) {
        historyId = crypto.randomUUID();
        await recordHistorySafe(deps.db, {
          id: historyId,
          kind: 'bulk.close',
          label: `Closed ${closedTabs.length} ${closedTabs.length === 1 ? 'tab' : 'tabs'}`,
          place: ctx?.place ?? 'dialog',
          at: deps.now(),
          urls: closedTabs.flatMap((t) => (t.url ? [t.url] : [])),
          isPrivate: deps.isPrivate,
          parts: closedTabs
            .filter((t) => t.url && !deps.isPrivate(t.url))
            .map((t, i) => ({
              id: `bc-${i}`,
              payload: {
                url: t.url as string,
                title: t.title ?? (t.url as string),
                windowId: t.windowId,
                index: t.index,
                ...(t.groupId !== undefined && t.groupId !== TAB_GROUP_ID_NONE
                  ? { groupId: t.groupId }
                  : {}),
                sessionId,
              },
            })),
        });
      }
      const skipText = skipped > 0 ? `; ${skipped} left alone` : '';
      return {
        summary: `Closed ${closedTabs.length} ${closedTabs.length === 1 ? 'tab' : 'tabs'}${skipText}`,
        closed: closedTabs.length,
        skipped,
        ...(historyId ? { historyId } : {}),
      };
    },

    async 'tabs.group'(raw: unknown, deps: TabsEditDeps, ctx?: Ctx & { place?: Place }) {
      requirePage(ctx);
      const obj = isObj(raw);
      if (
        !Array.isArray(obj.tabIds) ||
        obj.tabIds.length === 0 ||
        obj.tabIds.length > MAX_EDIT_TABS ||
        !obj.tabIds.every(isTabId) ||
        typeof obj.title !== 'string' ||
        obj.title.trim().length === 0 ||
        obj.title.length > 200
      ) {
        throw bad();
      }
      if (obj.color !== undefined && !(TAG_COLORS as readonly unknown[]).includes(obj.color)) {
        throw bad();
      }
      const title = obj.title.trim();
      const settled = await Promise.allSettled(
        [...new Set(obj.tabIds as number[])].map((id) => deps.api.tabs.get(id))
      );
      const open: Tab[] = [];
      const shared = await sharedGroupIdsOrUnknown(deps.api);
      let skipped = 0;
      let others = 0;
      for (const s of settled) {
        if (s.status !== 'fulfilled' || s.value.pinned || s.value.incognito) {
          skipped += 1;
          continue;
        }
        if (shared === undefined ? isGrouped(s.value) : inSharedGroup(s.value, shared)) {
          skipped += 1;
          others += 1;
          continue;
        }
        open.push(s.value);
      }
      if (open.length === 0) {
        return {
          summary: `No tabs could be grouped (pinned ${others > 0 ? 'and shared ' : ''}tabs stay where they are).`,
          grouped: 0,
          skipped,
        };
      }
      const targetWin = open[0]!.windowId;
      const oldGroups = (await deps.api.tabGroups.query({}).catch(() => []))
        .filter((g) => open.some((t) => t.groupId === g.id))
        .map(({ id, title, color, collapsed }) => ({ id, title, color, collapsed }));
      const groupId = await deps.api.tabs.group({
        tabIds: open.map((t) => t.id),
        createProperties: { windowId: targetWin },
      });
      await deps.api.tabGroups.update(groupId, {
        title,
        ...(obj.color ? { color: obj.color as TagColor } : {}),
      });
      const sessionId = await getOrCreateSessionId(deps.api);
      const groupUrls = open.flatMap((t) => (t.url ? [t.url] : []));
      const safeGroupTabs = open.filter((t) => {
        const u = t.url || t.pendingUrl || '';
        return u !== '' && !deps.isPrivate(u);
      });
      if (safeGroupTabs.length > 0 && !groupUrls.some((u) => deps.isPrivate(u))) {
        await recordHistorySafe(deps.db, {
          kind: 'groups.change',
          label: `Grouped ${open.length} ${open.length === 1 ? 'tab' : 'tabs'} as “${title}”`,
          place: ctx?.place ?? 'dialog',
          at: deps.now(),
          urls: groupUrls,
          isPrivate: deps.isPrivate,
          parts: [
            {
              id: 'gr-0',
              payload: {
                sessionId,
                windowId: targetWin,
                tabs: safeGroupTabs.map((t) => ({
                  tabId: t.id,
                  index: t.index,
                  groupId,
                  url: t.url,
                  was: {
                    windowId: t.windowId,
                    index: t.index,
                    ...(isGrouped(t) ? { groupId: t.groupId } : {}),
                  },
                })),
                oldGroups,
                order: safeGroupTabs.map((t) => t.id),
                title,
                ...(obj.color ? { color: obj.color as TagColor } : {}),
              },
            },
          ],
        });
      }
      return {
        summary: `Grouped ${open.length} ${open.length === 1 ? 'tab' : 'tabs'} as “${title}”.${skipped > 0 ? ` ${skipped} pinned${others > 0 ? ' or shared' : ''} left alone.` : ''}`,
        groupId,
        grouped: open.length,
        skipped,
      };
    },

    async 'tabs.moveToWindow'(raw: unknown, deps: TabsEditDeps, ctx?: Ctx & { place?: Place }) {
      requirePage(ctx);
      const obj = isObj(raw);
      if (
        !Array.isArray(obj.tabIds) ||
        obj.tabIds.length === 0 ||
        obj.tabIds.length > MAX_EDIT_TABS ||
        !obj.tabIds.every(isTabId)
      ) {
        throw bad();
      }
      if (obj.newWindow !== undefined && typeof obj.newWindow !== 'boolean') throw bad();
      if (obj.windowId !== undefined && !isTabId(obj.windowId)) throw bad();

      const ids = [...new Set(obj.tabIds as number[])];
      const tabs = (
        await Promise.all(ids.map((id) => deps.api.tabs.get(id).catch(() => undefined)))
      ).filter((t): t is Tab => t !== undefined && !t.incognito);
      if (tabs.length === 0) return { summary: 'No open tabs to move.', moved: 0 };

      const before = tabs.map((t) => ({
        tabId: t.id,
        url: t.url || t.pendingUrl || '',
        fromWindowId: t.windowId,
        fromIndex: t.index,
      }));
      const afterIndexes = new Map<number, number>();
      let targetWindowId = obj.windowId as number | undefined;
      if (obj.newWindow || targetWindowId === undefined) {
        const first = tabs[0]!;
        const win = await deps.api.windows.create({ tabId: first.id, focused: true });
        targetWindowId = win.id;
        afterIndexes.set(first.id, 0);
        for (const t of tabs.slice(1)) {
          const moved = await deps.api.tabs.move(t.id, { windowId: targetWindowId, index: -1 });
          afterIndexes.set(t.id, moved.index);
        }
      } else {
        for (const t of tabs) {
          const moved = await deps.api.tabs.move(t.id, { windowId: targetWindowId, index: -1 });
          afterIndexes.set(t.id, moved.index);
        }
      }

      const sessionId = await getOrCreateSessionId(deps.api);
      const moveUrls = before.map((b) => b.url).filter(Boolean);
      const safeMoves = before.filter((b) => b.url && !deps.isPrivate(b.url));
      if (safeMoves.length > 0 && !moveUrls.some((u) => deps.isPrivate(u))) {
        await recordHistorySafe(deps.db, {
          kind: 'tabs.arrange',
          label: `Moved ${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'} to another window`,
          place: ctx?.place ?? 'dialog',
          at: deps.now(),
          urls: moveUrls,
          isPrivate: deps.isPrivate,
          parts: [
            {
              id: 'mv-0',
              payload: {
                op: 'move-site',
                sessionId,
                windowId: targetWindowId,
                moves: safeMoves.map((b, i) => ({
                  ...b,
                  toWindowId: targetWindowId!,
                  toIndex: afterIndexes.get(b.tabId) ?? i,
                })),
              },
            },
          ],
        });
      }
      return {
        summary: `Moved ${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}.`,
        moved: tabs.length,
        windowId: targetWindowId,
      };
    },

    async 'tabs.reorder'(raw: unknown, deps: TabsEditDeps, ctx?: Ctx & { place?: Place }) {
      requirePage(ctx);
      const obj = isObj(raw);
      if (
        !Array.isArray(obj.tabIds) ||
        obj.tabIds.length === 0 ||
        obj.tabIds.length > MAX_EDIT_TABS ||
        !obj.tabIds.every(isTabId) ||
        !isTabId(obj.windowId) ||
        typeof obj.index !== 'number' ||
        !Number.isInteger(obj.index) ||
        obj.index < 0
      ) {
        throw bad();
      }
      const windowId = obj.windowId as number;
      const winTabs = (await deps.api.tabs.query({ windowId })).sort((a, b) => a.index - b.index);
      const pinnedCount = winTabs.filter((t) => t.pinned).length;
      const moving = (
        await Promise.all(
          [...new Set(obj.tabIds as number[])].map((id) =>
            deps.api.tabs.get(id).catch(() => undefined)
          )
        )
      ).filter((t): t is Tab => t !== undefined && !t.incognito);
      if (moving.length === 0) return { summary: 'Those tabs are no longer open.', moved: 0 };

      const before = moving.map((t) => ({
        tabId: t.id,
        url: t.url || t.pendingUrl || '',
        fromWindowId: t.windowId,
        fromIndex: t.index,
      }));
      const pins = moving.filter((t) => t.pinned);
      const loose = moving.filter((t) => !t.pinned);
      const requested = obj.index as number;
      if (pins.length > 0) {
        let pinIdx = Math.min(requested, Math.max(0, pinnedCount - 1));
        for (const t of pins) {
          await deps.api.tabs.move(t.id, { windowId, index: pinIdx });
          pinIdx += 1;
        }
      }
      if (loose.length > 0) {
        let looseIdx = Math.max(requested, pinnedCount);
        for (const t of loose) {
          await deps.api.tabs.move(t.id, { windowId, index: looseIdx });
          looseIdx += 1;
        }
      }
      const sessionId = await getOrCreateSessionId(deps.api);
      const reorderUrls = before.map((b) => b.url).filter(Boolean);
      const safeReorder = before.filter((b) => b.url && !deps.isPrivate(b.url));
      if (safeReorder.length > 0 && !reorderUrls.some((u) => deps.isPrivate(u))) {
        await recordHistorySafe(deps.db, {
          kind: 'tabs.arrange',
          label: `Reordered ${moving.length} ${moving.length === 1 ? 'tab' : 'tabs'}`,
          place: ctx?.place ?? 'dialog',
          at: deps.now(),
          urls: reorderUrls,
          isPrivate: deps.isPrivate,
          parts: [
            {
              id: 'ro-0',
              payload: {
                op: 'sort',
                sessionId,
                windowId,
                moves: safeReorder.map((b, i) => ({
                  ...b,
                  toWindowId: windowId,
                  toIndex: requested + i,
                })),
              },
            },
          ],
        });
      }
      return {
        summary: `Moved ${moving.length} ${moving.length === 1 ? 'tab' : 'tabs'}.`,
        moved: moving.length,
      };
    },

    async 'tabs.pin'(raw: unknown, deps: TabsEditDeps, ctx?: Ctx) {
      requirePage(ctx);
      const obj = isObj(raw);
      if (!isTabId(obj.tabId) || typeof obj.pinned !== 'boolean') throw bad();
      const tab = await deps.api.tabs.update(obj.tabId, { pinned: obj.pinned });
      return {
        summary: obj.pinned
          ? `Pinned “${tab.title ?? 'tab'}”.`
          : `Unpinned “${tab.title ?? 'tab'}”.`,
        pinned: Boolean(tab.pinned),
      };
    },

    async 'tabs.smallWindow'(raw: unknown, deps: TabsEditDeps, ctx?: Ctx) {
      requirePage(ctx);
      const { key, url } = isObj(raw);
      if (typeof key !== 'string' || typeof url !== 'string') throw bad();
      if (url.length > 8192 || !isHttpUrl(url) || key !== safeKey(url)) throw bad();
      // Only a page that is open or saved here: a surface cannot send people anywhere it likes.
      const tabs = await deps.api.tabs.query({});
      const known = tabs.some((t) => t.url === url) || (await deps.db.pages.get(key)) !== undefined;
      if (!known) throw bad();
      await openSmallWindow(deps.api, url);
      await bringBackOpened(deps, key);
      return { summary: 'Opened in a small window.' };
    },

    async 'tabs.mute'(raw: unknown, deps: TabsEditDeps, ctx?: Ctx) {
      requirePage(ctx);
      const obj = isObj(raw);
      if (!isTabId(obj.tabId) || typeof obj.muted !== 'boolean') throw bad();
      const tab = await deps.api.tabs.update(obj.tabId, { muted: obj.muted });
      return {
        summary: obj.muted ? `Muted “${tab.title ?? 'tab'}”.` : `Unmuted “${tab.title ?? 'tab'}”.`,
        muted: Boolean(tab.muted ?? obj.muted),
      };
    },

    async 'tabs.updateMeta'(raw: unknown, deps: TabsEditDeps, ctx?: Ctx & { place?: Place }) {
      requirePage(ctx);
      const obj = isObj(raw);
      if (
        typeof obj.key !== 'string' ||
        obj.key.length === 0 ||
        obj.key.length > 8192 ||
        typeof obj.url !== 'string' ||
        !isHttpUrl(obj.url)
      ) {
        throw bad();
      }
      if (deps.isPrivate(obj.url)) {
        return { summary: 'Private site: nothing was saved.' };
      }
      if (
        obj.name !== undefined &&
        obj.name !== null &&
        (typeof obj.name !== 'string' || obj.name.length > 500)
      ) {
        throw bad();
      }
      if (
        obj.note !== undefined &&
        obj.note !== null &&
        (typeof obj.note !== 'string' || obj.note.length > 10_000)
      ) {
        throw bad();
      }
      const key = obj.key;
      if (key !== safeKey(obj.url)) {
        throw bad();
      }
      const now = deps.now();
      const existing = await deps.db.pages.get(key);
      if (existing && deps.isPrivate(existing.url)) {
        return { summary: 'Private site: nothing was saved.' };
      }
      const nextName =
        obj.name === undefined
          ? existing?.name
          : obj.name === null || obj.name.trim() === ''
            ? undefined
            : obj.name.trim();
      const nextNote =
        obj.note === undefined
          ? existing?.note
          : obj.note === null || obj.note.trim() === ''
            ? undefined
            : obj.note.trim();

      const updated = {
        key,
        url: existing?.url ?? obj.url,
        title: existing?.title ?? (typeof obj.title === 'string' ? obj.title : obj.url),
        tagIds: existing?.tagIds ?? [],
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        retrievals: existing?.retrievals ?? 0,
        ...(existing?.bookmarkId ? { bookmarkId: existing.bookmarkId } : {}),
        ...(existing?.source ? { source: existing.source } : {}),
        ...(existing?.titleBase ? { titleBase: existing.titleBase } : {}),
        ...(existing?.matchKey ? { matchKey: existing.matchKey } : {}),
        ...(existing?.quotes ? { quotes: existing.quotes } : {}),
        ...(nextName !== undefined ? { name: nextName } : {}),
        ...(nextNote !== undefined ? { note: nextNote } : {}),
      };
      await deps.db.pages.put(updated);
      if (existing?.name !== nextName || existing?.note !== nextNote) {
        await recordHistorySafe(deps.db, {
          kind: 'tabs.meta',
          label: `Updated details for “${updated.name ?? updated.title}”`,
          place: ctx?.place ?? 'dialog',
          at: now,
          urls: [updated.url],
          isPrivate: deps.isPrivate,
          parts: [
            {
              id: 'tm-0',
              payload: {
                key,
                url: updated.url,
                ...(existing?.name !== undefined ? { beforeName: existing.name } : {}),
                ...(existing?.note !== undefined ? { beforeNote: existing.note } : {}),
                ...(nextName !== undefined ? { afterName: nextName } : {}),
                ...(nextNote !== undefined ? { afterNote: nextNote } : {}),
              },
            },
          ],
        });
      }
      return {
        summary: 'Saved.',
        ...(nextName !== undefined ? { name: nextName } : {}),
        ...(nextNote !== undefined ? { note: nextNote } : {}),
      };
    },

    async 'tabs.toggleTag'(raw: unknown, deps: TabsEditDeps, ctx?: Ctx & { place?: Place }) {
      requirePage(ctx);
      const obj = isObj(raw);
      if (
        !Array.isArray(obj.pages) ||
        obj.pages.length === 0 ||
        obj.pages.length > MAX_EDIT_TABS ||
        typeof obj.tag !== 'string' ||
        obj.tag.trim().length === 0 ||
        obj.tag.length > 200 ||
        typeof obj.remove !== 'boolean'
      ) {
        throw bad();
      }
      const tagName = obj.tag.trim();
      const remove = obj.remove;
      const validPages: Array<{ url: string; title?: string }> = [];
      for (const p of obj.pages) {
        if (typeof p !== 'object' || p === null) throw bad();
        const rec = p as Record<string, unknown>;
        if (typeof rec.url !== 'string' || !isHttpUrl(rec.url)) throw bad();
        if (deps.isPrivate(rec.url)) continue;
        validPages.push({
          url: rec.url,
          ...(typeof rec.title === 'string' ? { title: rec.title.slice(0, 2000) } : {}),
        });
      }
      if (validPages.length === 0) {
        return { summary: 'Private pages are never tagged.', changed: 0 };
      }
      const now = deps.now();
      const changedParts: Array<{
        id: string;
        payload: {
          pageKey: string;
          url: string;
          tagId: string;
          tagName: string;
          action: 'add' | 'remove';
        };
      }> = [];
      const changedKeys: string[] = [];
      for (const p of validPages) {
        if (remove) {
          const ok = await untagPage(deps.db, p.url, tagName, { now: () => now });
          if (ok) {
            const key = safeKey(p.url);
            changedKeys.push(key);
            const tag = await deps.db.tags.where('key').equals(tagName.toLowerCase()).first();
            if (tag) {
              changedParts.push({
                id: `tg-${changedParts.length}`,
                payload: {
                  pageKey: key,
                  url: p.url,
                  tagId: tag.id,
                  tagName: tag.name,
                  action: 'remove',
                },
              });
            }
          }
        } else {
          let had: readonly string[] = [];
          const page = await tagPage(deps.db, { url: p.url, title: p.title }, [tagName], {
            now: () => now,
            typed: true,
            onExisting: (was) => {
              had = was.tagIds;
            },
          });
          changedKeys.push(page.key);
          const tag = await deps.db.tags.where('key').equals(tagName.toLowerCase()).first();
          // A page that had it already keeps it when this is undone.
          if (tag && !had.includes(tag.id)) {
            changedParts.push({
              id: `tg-${changedParts.length}`,
              payload: {
                pageKey: page.key,
                url: page.url,
                tagId: tag.id,
                tagName: tag.name,
                action: 'add',
              },
            });
          }
        }
      }
      if (changedKeys.length > 0) {
        await syncTitlesForPages(deps, changedKeys).catch(() => undefined);
      }
      if (changedParts.length > 0) {
        await recordHistorySafe(deps.db, {
          kind: 'tags.change',
          label: `${remove ? 'Took' : 'Put'} #${tagName} ${remove ? 'off' : 'on'} ${changedKeys.length === 1 ? '1 page' : `${changedKeys.length} pages`}`,
          place: ctx?.place ?? 'dialog',
          at: now,
          urls: validPages.map((p) => p.url),
          isPrivate: deps.isPrivate,
          parts: changedParts,
        });
      }
      return {
        summary: `${remove ? 'Took' : 'Put'} #${tagName} ${remove ? 'off' : 'on'} ${changedKeys.length === 1 ? '1 page' : `${changedKeys.length} pages`}.`,
        changed: changedKeys.length,
      };
    },

    async 'tabs.peek'(raw: unknown, deps: TabsEditDeps, ctx?: Ctx) {
      requirePage(ctx);
      const obj = isObj(raw);
      if (
        typeof obj.key !== 'string' ||
        typeof obj.url !== 'string' ||
        obj.key.length > 8192 ||
        obj.url.length > 8192 ||
        obj.key !== safeKey(obj.url)
      ) {
        throw bad();
      }
      const presenting = await readPresentingState(deps.api);
      const workspaces = await deps.db.workspaces.toArray();
      const visibility = createVisibilityFilter({
        isPrivate: deps.isPrivate,
        presenting,
        workspaces,
      });
      const isPriv = deps.isPrivate(obj.url);
      if (isPriv) {
        return {
          title: 'Private page',
          url: obj.url,
          site: safeSite(obj.url),
          private: true,
          tags: [],
          related: [],
        };
      }
      const [page, excerpt, reading, allTags, allPages, openTabs] = await Promise.all([
        deps.db.pages.get(obj.key),
        deps.db.excerpts.get(obj.key),
        deps.db.reading.get(obj.key),
        deps.db.tags.toArray(),
        deps.db.pages.toArray(),
        deps.api.tabs.query({}).catch(() => [] as Tab[]),
      ]);
      if (page && deps.isPrivate(page.url)) {
        return {
          title: 'Private page',
          url: obj.url,
          site: safeSite(obj.url),
          private: true,
          tags: [],
          related: [],
        };
      }
      const tagById = new Map(allTags.map((t) => [t.id, t]));
      const colors = effectiveColors(allTags);
      const tagItems = (page?.tagIds ?? [])
        .map((id) => tagById.get(id))
        .filter((t): t is NonNullable<typeof t> => Boolean(t))
        .map((t) => ({
          name: t.name,
          color: colors[t.name] ?? t.color,
          ...(t.emoji ? { emoji: t.emoji } : {}),
        }));
      const myTagNames = tagItems.map((t) => t.name);
      const openByKey = new Map<string, Tab>();
      for (const t of openTabs) {
        if (t.incognito) continue;
        const u = t.url || t.pendingUrl;
        if (u) openByKey.set(safeKey(u), t);
      }
      const related: Array<{
        key: string;
        url: string;
        title: string;
        site: string;
        open: boolean;
      }> = [];
      const seenRel = new Set<string>([obj.key]);
      const mySite = safeSite(obj.url);
      for (const other of allPages) {
        if (seenRel.has(other.key) || deps.isPrivate(other.url)) continue;
        const otherTags = other.tagIds
          .map((id) => tagById.get(id)?.name)
          .filter(Boolean) as string[];
        const shareTag = myTagNames.some((n) => otherTags.some((o) => tagCovers(n, o)));
        const sameSite = mySite !== '' && safeSite(other.url) === mySite;
        if (!shareTag && !sameSite) continue;
        if (!visibility.isPageVisible({ url: other.url, tagNames: otherTags })) continue;
        seenRel.add(other.key);
        related.push({
          key: other.key,
          url: other.url,
          title: other.name?.trim() || other.title || other.url,
          site: safeSite(other.url),
          open: openByKey.has(other.key),
        });
        if (related.length >= 6) break;
      }
      const candidateLiveTab =
        typeof obj.tabId === 'number'
          ? await deps.api.tabs.get(obj.tabId).catch(() => undefined)
          : openByKey.get(obj.key);
      const liveUrl = candidateLiveTab ? candidateLiveTab.url || candidateLiveTab.pendingUrl : '';
      const liveTab =
        candidateLiveTab &&
        !candidateLiveTab.incognito &&
        liveUrl &&
        !deps.isPrivate(liveUrl) &&
        safeKey(liveUrl) === obj.key
          ? candidateLiveTab
          : undefined;
      const note = visibility.visibleNote(page?.note);
      return {
        title: page?.name?.trim() || liveTab?.title || page?.title || obj.url,
        url: obj.url,
        site: mySite,
        private: false,
        ...(note !== undefined ? { note } : {}),
        ...(!visibility.isPresenting && excerpt?.text
          ? { description: excerpt.text.slice(0, 420) }
          : {}),
        tags: tagItems,
        related,
        ...(reading
          ? {
              reading: {
                status: reading.status,
                ...(reading.words !== undefined ? { words: reading.words } : {}),
                ...(reading.progress !== undefined ? { progress: reading.progress } : {}),
              },
            }
          : {}),
      };
    },

    async 'tabs.devices'(_raw: unknown, deps: TabsEditDeps, ctx?: Ctx) {
      requirePage(ctx);
      if (!(await hasSessions(deps.api))) {
        return { granted: false, devices: [] };
      }
      const rows = await listDeviceTabs(deps.api, deps.isPrivate).catch(() => []);
      const byDevice = new Map<
        string,
        Array<{ sessionId: string; title: string; url: string; lastModified: number }>
      >();
      for (const r of rows) {
        const list = byDevice.get(r.device) ?? [];
        list.push({
          sessionId: r.sessionId,
          title: r.title || r.url,
          url: r.url,
          lastModified: r.lastModified,
        });
        byDevice.set(r.device, list);
      }
      return {
        granted: true,
        devices: [...byDevice.entries()].map(([deviceName, tabs]) => ({ deviceName, tabs })),
      };
    },

    async 'tabs.openDevice'(raw: unknown, deps: TabsEditDeps, ctx?: Ctx) {
      requirePage(ctx);
      const obj = isObj(raw);
      if (
        typeof obj.sessionId !== 'string' ||
        obj.sessionId.length === 0 ||
        obj.sessionId.length > 500
      ) {
        throw bad();
      }
      const res = await openDeviceTab(deps.api, deps.isPrivate, obj.sessionId, undefined);
      return { summary: res.summary };
    },
  };
}
