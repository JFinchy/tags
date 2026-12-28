import { TAB_GROUP_ID_NONE, type TabGroup } from '../../../platform/chrome-api';
import { STASH_LOCK } from '../../../platform/locks';
import { getOrCreateSessionId } from '../../../platform/session';
import { type TidyMade, undoTidyMade } from '../../ai/tidy-undo';
import type { ClosedTab } from '../../bulk/close';
import type { TagColor } from '../../db';
import type { GroupUndoRecord } from '../../groups/arrange';
import { inSharedGroup, sharedGroupIdsOrUnknown } from '../../groups/shared';
import { type MergeRecord, unmerge } from '../../layouts/merge';
import { splitIdOf } from '../../layouts/panes';
import { restorePlaces, type WindowPlace } from '../../layouts/tile';
import { removeTab } from '../../stash/remove';
import { normalisedKey } from '../../url-key';
import type { HistoryAdapter, PartOutcome } from '../store';
import type { HistoryPart } from '../types';
import { type HistoryAdapterDeps, reopenAll } from './tabs-adapters';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export interface GroupsChangePayload {
  sessionId: string;
  windowId: number;
  tabs: Array<{
    tabId: number;
    index: number;
    groupId: number;
    url?: string;
    /** Where it was before; steps from before 2026-12-27 do not say. */
    was?: { windowId: number; index: number; groupId?: number };
  }>;
  /** The groups the tabs came from: one that gave all of its tabs is gone. */
  oldGroups?: Array<Pick<TabGroup, 'id' | 'title' | 'color' | 'collapsed'>>;
  order: number[];
  layout?: number[];
  title?: string;
  color?: TagColor;
}

/** Puts tabs just taken out of a group back in the windows and groups they came from. */
async function putBackWhere(
  deps: HistoryAdapterDeps,
  p: GroupsChangePayload,
  ids: readonly number[]
): Promise<string | undefined> {
  const tabs = p.tabs
    .flatMap(({ tabId, was }) => (was && ids.includes(tabId) ? [{ tabId, was }] : []))
    .sort((a, b) => a.was.windowId - b.was.windowId || a.was.index - b.was.index);
  let stayed = 0;
  for (const { tabId, was } of tabs) {
    const { windowId, index } = was;
    await deps.api.tabs.move(tabId, { windowId, index }).catch(() => {
      stayed += 1;
    });
  }
  const shared = await sharedGroupIdsOrUnknown(deps.api);
  for (const old of p.oldGroups ?? []) {
    const mine = tabs.filter((t) => t.was.groupId === old.id).map((t) => t.tabId);
    const [first] = mine;
    if (first === undefined || shared === undefined || shared.has(old.id)) continue;
    const live = await deps.api.tabGroups.get(old.id).catch(() => undefined);
    if (live) {
      await deps.api.tabs.group({ tabIds: mine, groupId: old.id });
      continue;
    }
    const { windowId } = await deps.api.tabs.get(first);
    const id = await deps.api.tabs.group({ tabIds: mine, createProperties: { windowId } });
    const { title, color, collapsed } = old;
    await deps.api.tabGroups.update(id, { title, color, collapsed }).catch(() => undefined);
  }
  return stayed > 0 ? 'Some tabs stayed in this window: theirs was closed.' : undefined;
}

export function createGroupsChangeAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  return {
    async undoPart(part: HistoryPart): Promise<PartOutcome> {
      if (!isObj(part.payload) || !Array.isArray(part.payload.tabs)) {
        return { status: 'failed', note: 'Malformed group history entry.' };
      }
      const p = part.payload as unknown as GroupsChangePayload;
      const currentSession = await getOrCreateSessionId(deps.api);
      if (p.sessionId !== currentSession) {
        return { status: 'skipped', note: 'Browser restarted; tab groups cannot be undone.' };
      }
      const shared = (await sharedGroupIdsOrUnknown(deps.api, p.windowId)) ?? new Set<number>();
      const toUngroup: number[] = [];
      for (const t of p.tabs) {
        const live = await deps.api.tabs.get(t.tabId).catch(() => undefined);
        if (
          live &&
          live.groupId === t.groupId &&
          live.windowId === p.windowId &&
          !inSharedGroup(live, shared)
        ) {
          toUngroup.push(live.id);
        }
      }
      if (toUngroup.length === 0) {
        return { status: 'skipped', note: 'Tabs are no longer in that group.' };
      }
      await deps.api.tabs.ungroup(toUngroup);
      const note = await putBackWhere(deps, p, toUngroup);
      return note ? { status: 'skipped', note } : { status: 'ok' };
    },
    async redoPart(part: HistoryPart): Promise<PartOutcome> {
      if (!isObj(part.payload) || !Array.isArray(part.payload.tabs)) {
        return { status: 'failed', note: 'Malformed group history entry.' };
      }
      const p = part.payload as unknown as GroupsChangePayload;
      const currentSession = await getOrCreateSessionId(deps.api);
      if (p.sessionId !== currentSession) {
        return { status: 'skipped', note: 'Browser restarted; tab groups cannot be redone.' };
      }
      const liveIds: number[] = [];
      const shared = await sharedGroupIdsOrUnknown(deps.api);
      for (const t of p.tabs) {
        const live = await deps.api.tabs.get(t.tabId).catch(() => undefined);
        if (
          live &&
          !live.pinned &&
          // One that came from a group or another window is back there.
          (t.was
            ? shared !== undefined && !inSharedGroup(live, shared)
            : live.windowId === p.windowId &&
              (live.groupId === undefined || live.groupId === TAB_GROUP_ID_NONE))
        ) {
          liveIds.push(live.id);
        }
      }
      if (liveIds.length === 0)
        return { status: 'skipped', note: 'No matching ungrouped tabs open.' };
      const gid = await deps.api.tabs.group({
        tabIds: liveIds,
        createProperties: { windowId: p.windowId },
      });
      if (p.title !== undefined || p.color !== undefined) {
        await deps.api.tabGroups
          .update(gid, {
            ...(p.title === undefined ? {} : { title: p.title }),
            ...(p.color === undefined ? {} : { color: p.color }),
          })
          .catch(() => undefined);
      }
      // The next Undo looks for this group.
      const tabs = p.tabs.map((t) => (liveIds.includes(t.tabId) ? { ...t, groupId: gid } : t));
      return { status: 'ok', payload: { ...p, tabs } };
    },
  };
}

export interface LayoutsChangePayload {
  sessionId: string;
  kind: 'tile' | 'merge' | 'split' | 'opened';
  places?: WindowPlace[];
  merge?: MergeRecord;
  splitViewId?: number;
  /** A saved page opened for this: Undo closes that tab, if it still shows the page. */
  opened?: { tabId: number; url: string };
  /** The tab that was put beside another, and where it was. Undo never closes it. */
  moved?: { tabId: number; windowId: number; index: number; grouped: boolean };
}

export function createLayoutsChangeAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  return {
    async undoPart(part: HistoryPart): Promise<PartOutcome> {
      if (!isObj(part.payload) || typeof part.payload.kind !== 'string') {
        return { status: 'failed', note: 'Malformed layout history entry.' };
      }
      const p = part.payload as unknown as LayoutsChangePayload;
      const currentSession = await getOrCreateSessionId(deps.api);
      if (p.sessionId !== currentSession) {
        return { status: 'skipped', note: 'Browser restarted; layout cannot be restored.' };
      }
      if (p.kind === 'tile' && p.places) {
        await restorePlaces(deps.api, p.places);
        return { status: 'ok' };
      }
      if (p.kind === 'merge' && p.merge) {
        await unmerge(deps.api, p.merge);
        return { status: 'ok' };
      }
      if (p.kind === 'opened' && p.opened) {
        const { tabId, url } = p.opened;
        const tab = await deps.api.tabs.get(tabId).catch(() => undefined);
        if (!tab) return { status: 'skipped', note: 'That tab was closed since.' };
        if (normalisedKey(tab.url || tab.pendingUrl || '') !== normalisedKey(url)) {
          return { status: 'skipped', note: 'Left open: it shows another page now.' };
        }
        return (await removeTab(deps.api, tabId)) === 'closed'
          ? { status: 'ok' }
          : { status: 'failed', note: 'Tab could not be closed yet.' };
      }
      if (p.kind === 'split' && p.moved) {
        const { tabId, windowId, index, grouped } = p.moved;
        const tab = await deps.api.tabs.get(tabId).catch(() => undefined);
        if (!tab) return { status: 'skipped', note: 'That tab was closed since.' };
        if (p.splitViewId !== undefined && splitIdOf(tab) === p.splitViewId) {
          await deps.api.tabs.unsplit?.(p.splitViewId);
        }
        // Its old window may be gone: then it stays where it is, open.
        await deps.api.tabs.move(tabId, { windowId, index }).catch(() => undefined);
        const back = await deps.api.tabs.get(tabId);
        if (!grouped && (back.groupId ?? TAB_GROUP_ID_NONE) !== TAB_GROUP_ID_NONE) {
          await deps.api.tabs.ungroup(tabId);
        }
        return { status: 'ok' };
      }
      return { status: 'skipped', note: 'Nothing left to restore.' };
    },
    async redoPart(): Promise<PartOutcome> {
      return { status: 'skipped', note: 'Layout change cannot be replayed automatically.' };
    },
  };
}

export interface TidyApplyPayload {
  mode: 'group' | 'stash';
  sessionId: string;
  groupUndo?: GroupUndoRecord;
  closedTabs?: ClosedTab[];
  tidyMade?: TidyMade;
}

export function createTidyApplyAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const groups = createGroupsChangeAdapter(deps);
  return {
    locks: [STASH_LOCK],
    async undoPart(part: HistoryPart, db, now, isPrivate): Promise<PartOutcome> {
      if (
        !isObj(part.payload) ||
        (part.payload.mode !== 'group' && part.payload.mode !== 'stash')
      ) {
        return { status: 'failed', note: 'Malformed Tidy history entry.' };
      }
      const p = part.payload as unknown as TidyApplyPayload;
      if (p.mode === 'group' && p.groupUndo) {
        return groups.undoPart({ ...part, payload: p.groupUndo }, db, now, isPrivate);
      }
      if (p.mode === 'stash') {
        const tabs = p.closedTabs ?? [];
        if (tabs.length === 0 && !p.tidyMade) {
          return { status: 'skipped', note: 'Nothing left to undo for Tidy.' };
        }
        const reopened = await reopenAll(
          deps,
          tabs.map((t) => ({ ...t, sessionId: p.sessionId })),
          isPrivate
        );
        const problems = reopened.flatMap((r) => (r.status === 'failed' ? [r.note] : []));
        // Even when a tab is missing: only what belongs to a tab that is open again goes.
        const secret = (url: string) => isPrivate?.(url) || deps.isPrivate(url);
        const said = p.tidyMade
          ? (
              await undoTidyMade(deps, {
                ...p.tidyMade,
                pages: p.tidyMade.pages.filter((made) => !secret(made.after.url)),
              })
            ).said
          : '';
        if (problems.length > 0) return { status: 'failed', note: problems[0] as string };
        if (said.includes('so kept')) return { status: 'skipped', note: said };
        return { status: 'ok' };
      }
      return { status: 'skipped', note: 'Nothing left to undo for Tidy.' };
    },
    async redoPart(): Promise<PartOutcome> {
      return { status: 'skipped', note: 'Run Tidy again to reapply.' };
    },
  };
}
