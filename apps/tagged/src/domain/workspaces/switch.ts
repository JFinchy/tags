import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import type { TagColor, TaggedDb } from '../db';
import { inSharedGroup, sharedGroupIdsOrUnknown } from '../groups/shared';
import { beginHistoryStep, finishHistoryStep } from '../history/store';
import { focusTab } from '../mru';
import type { SiteLookup } from '../sites/registry';
import { takeSnapshot } from '../snapshots/store';
import { removeTab } from '../stash/remove';
import { stashTabs } from '../stash/stash';
import { isHttpUrl, normalisedKey } from '../url-key';
import { pageLeft, readPickup, rememberLeft, writePickup } from './left';
import { WORKSPACE_LOCK } from './links';
import { matchWorkspace } from './match';
import { collectPages } from './pages';

export const ACTIVE_WORKSPACE_KEY = 'tagged.activeWorkspace';
export const SWITCH_WARNED_KEY = 'workspace.switchWarned';

export interface ActiveWorkspaceState {
  id: string;
  name: string;
  color: TagColor;
  emoji?: string;
  windowId?: number;
}

export interface SwitchWorkspaceDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  isPrivate: (url: string) => boolean;
  extensionOrigin?: string;
}

export interface SwitchWorkspaceOptions {
  windowId?: number;
  acknowledge?: boolean;
  place?: 'dialog' | 'popup' | 'page';
}

export type SwitchWorkspaceResult =
  | { status: 'not-found'; summary: string }
  | { status: 'warn'; summary: string }
  | {
      status: 'switched';
      summary: string;
      active: ActiveWorkspaceState;
      moved: number;
      opened: number;
      stashed: number;
      kept: number;
      historyId?: string;
      snapshotId?: string;
    };

export async function readActiveWorkspace(
  api: ChromeApi
): Promise<ActiveWorkspaceState | undefined> {
  try {
    const raw = (await api.storage.session.get(ACTIVE_WORKSPACE_KEY))[ACTIVE_WORKSPACE_KEY];
    if (
      raw &&
      typeof raw === 'object' &&
      typeof (raw as ActiveWorkspaceState).id === 'string' &&
      typeof (raw as ActiveWorkspaceState).name === 'string'
    ) {
      return raw as ActiveWorkspaceState;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export async function clearActiveWorkspace(api: ChromeApi): Promise<void> {
  await api.storage.session.remove(ACTIVE_WORKSPACE_KEY).catch(() => undefined);
}

const isOwnExtPage = (url: string, origin: string | undefined): boolean =>
  origin !== undefined && (url === origin || url.startsWith(`${origin}/`));

const safeKey = (url: string): string => {
  try {
    return normalisedKey(url);
  } catch {
    return url;
  }
};

/**
 * Switches the current window to `workspaceId` (`tags-yft3`):
 * 1. First time only: warns that Tagged cannot see half-written text in forms.
 * 2. Takes a snapshot first as the second safety net.
 * 3. Writes a pending `workspaces.switch` History entry before moving/opening/closing anything.
 * 4. Moves matching open tabs from other normal windows into the target window and opens
 *    unmatched saved pages.
 * 5. Safely saves and closes non-workspace tabs in the target window through `stashTabs`
 *    (bookmark verified first, then `removeTab`). Pinned, audible, private, shared, and own
 *    extension tabs stay untouched.
 * 6. Records all moved/opened/stashed parts into History and marks the workspace active.
 */
export function switchWorkspace(
  deps: SwitchWorkspaceDeps,
  workspaceId: string,
  options: SwitchWorkspaceOptions = {}
): Promise<SwitchWorkspaceResult> {
  return deps.locks.request(WORKSPACE_LOCK, async (): Promise<SwitchWorkspaceResult> => {
    await deps.sites.ready();
    const workspace = await deps.db.workspaces.get(workspaceId);
    if (!workspace) {
      return { status: 'not-found', summary: 'That workspace no longer exists.' };
    }

    const warned = Boolean(
      (await deps.api.storage.local.get(SWITCH_WARNED_KEY))[SWITCH_WARNED_KEY]
    );
    if (!warned && !options.acknowledge) {
      return {
        status: 'warn',
        summary:
          'Tagged cannot see half-written text in forms. Save any unsaved work before switching.',
      };
    }
    if (!warned && options.acknowledge) {
      await deps.api.storage.local.set({ [SWITCH_WARNED_KEY]: true });
    }

    const allWins = await deps.api.windows.getAll().catch(() => []);
    const normalWins = allWins.filter(
      (w) => w.incognito !== true && (w.type ?? 'normal') === 'normal'
    );
    let targetWinId =
      options.windowId !== undefined && normalWins.some((w) => w.id === options.windowId)
        ? options.windowId
        : (normalWins.find((w) => w.focused)?.id ?? normalWins[0]?.id);
    if (targetWinId === undefined) {
      const created = await deps.api.windows.create({ focused: true });
      targetWinId = created.id;
    }

    const prevActive = await readActiveWorkspace(deps.api);
    const sessionId = await getOrCreateSessionId(deps.api);

    // Second safety net: snapshot before moving or closing tabs.
    const snap = await takeSnapshot(
      {
        api: deps.api,
        db: deps.db,
        locks: deps.locks,
        now: deps.now,
        isPrivate: deps.isPrivate,
        extensionOrigin: deps.extensionOrigin,
      },
      'manual'
    ).catch(() => undefined);
    const snapshotId =
      snap && (snap.status === 'stored' || snap.status === 'unchanged')
        ? snap.snapshot.id
        : undefined;

    const allPages = await collectPages(deps.api, deps.db, deps.sites);
    const matched = matchWorkspace(workspace, allPages).matched;
    const matchedKeys = new Set(matched.map((p) => p.key));

    // Where you are now and where you were last time. Neither may ever hold up the switch.
    const from = prevActive && prevActive.id !== workspace.id ? prevActive : undefined;
    const left =
      prevActive?.id === workspace.id
        ? undefined
        : await deps.db.workspaceLeft.get(workspace.id).catch(() => undefined);
    const lastPage = await pageLeft(left, matched, deps.api).catch(() => undefined);
    if (from) {
      await rememberLeft(deps, from.id, from.windowId ?? targetWinId, allPages).catch(
        () => undefined
      );
    }

    const winTabs = (await deps.api.tabs.query({ windowId: targetWinId })).sort(
      (a, b) => a.index - b.index
    );
    const shared = await sharedGroupIdsOrUnknown(deps.api);

    const movedTabs: Array<{
      tabId: number;
      url: string;
      fromWindowId: number;
      fromIndex: number;
    }> = [];
    const openedTabs: Array<{ tabId: number; url: string }> = [];
    const toStash: Tab[] = [];
    let kept = 0;

    for (const t of winTabs) {
      const u = t.url || t.pendingUrl || '';
      const key = u ? safeKey(u) : '';
      if (key && matchedKeys.has(key)) continue;
      if (
        t.pinned ||
        t.audible ||
        t.incognito ||
        !isHttpUrl(u) ||
        deps.isPrivate(u) ||
        isOwnExtPage(u, deps.extensionOrigin) ||
        (shared === undefined
          ? t.groupId !== undefined && t.groupId !== TAB_GROUP_ID_NONE
          : inSharedGroup(t, shared))
      ) {
        kept += 1;
        continue;
      }
      toStash.push(t);
    }

    const crossWindowTabs = matched.flatMap((p) => {
      const t = p.tab;
      if (!t || t.incognito || t.pinned || t.audible || t.windowId === targetWinId) return [];
      if (
        shared === undefined
          ? t.groupId !== undefined && t.groupId !== TAB_GROUP_ID_NONE
          : inSharedGroup(t, shared)
      ) {
        return [];
      }
      const u = t.url || t.pendingUrl || '';
      if (!u || deps.isPrivate(u)) return [];
      return [t];
    });
    const toOpen = matched.filter((p) => !p.tab && isHttpUrl(p.url) && !deps.isPrivate(p.url));

    const historyId = crypto.randomUUID();
    const plannedParts: Array<{ id: string; payload: Record<string, unknown> }> = [
      ...crossWindowTabs.map((t, i) => ({
        id: `mv-${i}`,
        payload: {
          action: 'move',
          tabId: t.id,
          url: t.url || t.pendingUrl || '',
          fromWindowId: t.windowId,
          fromIndex: t.index,
          toWindowId: targetWinId,
          sessionId,
        },
      })),
      ...toOpen.map((p, i) => ({
        id: `op-${i}`,
        payload: {
          action: 'open',
          url: p.url,
          title: p.title,
          windowId: targetWinId,
          sessionId,
        },
      })),
      ...toStash.map((t, i) => ({
        id: `st-${i}`,
        payload: {
          action: 'stash',
          url: t.url || t.pendingUrl || '',
          title: t.title || t.url || '',
          windowId: t.windowId,
          index: t.index,
          key: safeKey(t.url || t.pendingUrl || ''),
          sessionId,
        },
      })),
      {
        id: 'ws-state',
        payload: {
          action: 'state',
          ...(prevActive ? { before: prevActive } : {}),
          after: {
            id: workspace.id,
            name: workspace.name,
            color: workspace.color,
            ...(workspace.emoji ? { emoji: workspace.emoji } : {}),
            windowId: targetWinId,
          },
        },
      },
    ];

    const touchUrls = [
      ...crossWindowTabs.map((t) => t.url || t.pendingUrl || '').filter(Boolean),
      ...toOpen.map((p) => p.url),
      ...toStash.map((t) => t.url || t.pendingUrl || '').filter(Boolean),
    ];

    // Write-ahead entry written before any tab moves, opens, or closes.
    const started = await beginHistoryStep(deps.db, {
      id: historyId,
      kind: 'workspaces.switch',
      label: `Switched to workspace “${workspace.name}”`,
      place: options.place ?? 'dialog',
      at: deps.now(),
      urls: touchUrls,
      isPrivate: deps.isPrivate,
      parts: plannedParts,
    });

    const completedIds: string[] = [];
    const payloadPatches: Record<string, Record<string, unknown>> = {};
    let firstWsTabId: number | undefined;

    for (let i = 0; i < crossWindowTabs.length; i += 1) {
      const t = crossWindowTabs[i]!;
      try {
        await deps.api.tabs.move(t.id, { windowId: targetWinId, index: -1 });
        movedTabs.push({
          tabId: t.id,
          url: t.url || t.pendingUrl || '',
          fromWindowId: t.windowId,
          fromIndex: t.index,
        });
        completedIds.push(`mv-${i}`);
        if (firstWsTabId === undefined) firstWsTabId = t.id;
      } catch {
        // Tab closed or could not move; continue with the rest.
      }
    }

    for (let i = 0; i < toOpen.length; i += 1) {
      const p = toOpen[i]!;
      try {
        const created = await deps.api.tabs.create({
          windowId: targetWinId,
          url: p.url,
          active: false,
        });
        openedTabs.push({ tabId: created.id, url: p.url });
        completedIds.push(`op-${i}`);
        payloadPatches[`op-${i}`] = { tabId: created.id };
        if (firstWsTabId === undefined) firstWsTabId = created.id;
      } catch {
        // Keep going if one URL could not be opened.
      }
    }

    if (firstWsTabId === undefined) {
      const existingMatch = winTabs.find((t) => {
        const u = t.url || t.pendingUrl || '';
        return u !== '' && matchedKeys.has(safeKey(u));
      });
      if (existingMatch) firstWsTabId = existingMatch.id;
    }

    let fallbackIds: number[] = [];
    if (toStash.length > 0 && movedTabs.length === 0 && openedTabs.length === 0) {
      const closingIds = new Set(toStash.map((t) => t.id));
      if (winTabs.length > 0 && winTabs.every((t) => closingIds.has(t.id))) {
        const fb = await deps.api.tabs.create({
          windowId: targetWinId,
          url: 'chrome://newtab/',
          active: true,
        });
        fallbackIds = [fb.id];
      }
    }

    // Re-check shared groups fail-closed right before stashing.
    const liveShared = await sharedGroupIdsOrUnknown(deps.api);
    const safeToStash =
      liveShared === undefined
        ? toStash.filter((t) => t.groupId === undefined || t.groupId === TAB_GROUP_ID_NONE)
        : toStash.filter((t) => !inSharedGroup(t, liveShared));

    // Save and close non-workspace tabs through the safe bookmark-first path.
    const stashResult =
      safeToStash.length > 0
        ? await stashTabs(deps.api, deps.db, safeToStash, {
            now: deps.now,
            locks: deps.locks,
            isPrivate: deps.isPrivate,
            skipPinned: true,
            ...(liveShared !== undefined ? { skipGroupIds: liveShared } : {}),
          })
        : { stashed: 0, stashedPages: [] };

    if (stashResult.stashed === 0 && fallbackIds.length > 0) {
      for (const fid of fallbackIds) await removeTab(deps.api, fid).catch(() => undefined);
    }

    const stashedKeys = [...(stashResult.stashedPages ?? []).map((p) => p.key)];
    for (let i = 0; i < toStash.length; i += 1) {
      const u = toStash[i]?.url || toStash[i]?.pendingUrl || '';
      const key = safeKey(u);
      const idx = stashedKeys.indexOf(key);
      if (idx >= 0) {
        stashedKeys.splice(idx, 1);
        completedIds.push(`st-${i}`);
      }
    }

    // The page you were on, if it is here now: in this window all along, moved, or opened.
    const lastTab = lastPage?.tab;
    const lastTabId = lastTab
      ? lastTab.windowId === targetWinId || movedTabs.some((t) => t.tabId === lastTab.id)
        ? lastTab.id
        : undefined
      : openedTabs.find((t) => t.url === lastPage?.url)?.tabId;
    const focusId = lastTabId ?? firstWsTabId;
    if (focusId !== undefined) {
      await focusTab(deps.api, focusId).catch(() => undefined);
    }

    const active: ActiveWorkspaceState = {
      id: workspace.id,
      name: workspace.name,
      color: workspace.color,
      ...(workspace.emoji ? { emoji: workspace.emoji } : {}),
      windowId: targetWinId,
    };
    await deps.api.storage.session.set({ [ACTIVE_WORKSPACE_KEY]: active });
    completedIds.push('ws-state');
    if (prevActive?.id !== workspace.id) {
      const until = deps.now();
      const back = left ? { back: { id: workspace.id, since: left.at, until } } : {};
      const ask = from
        ? { ask: { id: from.id } }
        : // Left without a switch, and not answered yet.
          await readPickup(deps.api).then(({ ask }) =>
            ask && ask.id !== workspace.id ? { ask } : {}
          );
      await writePickup(deps.api, { ...back, ...ask }).catch(() => undefined);
    }

    if (started) {
      await finishHistoryStep(
        deps.db,
        historyId,
        completedIds,
        undefined,
        deps.locks,
        payloadPatches
      );
    }

    const parts: string[] = [];
    if (movedTabs.length > 0) parts.push(`moved ${movedTabs.length}`);
    if (openedTabs.length > 0) parts.push(`opened ${openedTabs.length}`);
    if (stashResult.stashed > 0) parts.push(`saved and closed ${stashResult.stashed}`);
    if (kept > 0) parts.push(`kept ${kept}`);
    const detail = parts.length > 0 ? ` (${parts.join(', ')})` : '';
    return {
      status: 'switched',
      summary: `Switched to ${workspace.name}${detail}.`,
      active,
      moved: movedTabs.length,
      opened: openedTabs.length,
      stashed: stashResult.stashed,
      kept,
      ...(started ? { historyId } : {}),
      ...(snapshotId ? { snapshotId } : {}),
    };
  });
}
