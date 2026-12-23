import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import type { TaggedDb } from '../db';
import { GROUP_UNDO_META_KEY, type GroupUndoRecord } from '../groups/arrange';
import { isGrouped, sharedGroupIds } from '../groups/shared';
import { descendantsOf } from './lineage';

export interface GroupTreeDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
}

/**
 * "Group this tab with the tabs it opened". Only the person's command does this. Never a pinned,
 * private or incognito tab, never into or out of a shared group, never across windows, and a tab
 * already in another group stays there. Its Undo is the one "Group tabs by ..." uses.
 */
export function groupWithChildren(
  deps: GroupTreeDeps,
  root: Tab,
  isPrivate: (url: string) => boolean,
  title: string
): Promise<{ summary: string; grouped: number; undoId?: string }> {
  return deps.locks.request(STASH_LOCK, () => group(deps, root, isPrivate, title));
}

async function group(
  deps: GroupTreeDeps,
  root: Tab,
  isPrivate: (url: string) => boolean,
  title: string
) {
  const { api, db } = deps;
  const none = (summary: string) => ({ summary, grouped: 0 });
  const tabs = await api.tabs.query({ windowId: root.windowId });
  const shared = await sharedGroupIds(api, root.windowId);
  const live = tabs.find((t) => t.id === root.id);
  if (!live || live.pinned || (isGrouped(live) && shared.has(live.groupId as number))) {
    return none('This tab cannot be grouped.');
  }
  const own = isGrouped(live) ? (live.groupId as number) : TAB_GROUP_ID_NONE;
  const children = descendantsOf(tabs, live.id, isPrivate).filter(
    (t) => !t.pinned && !isGrouped(t)
  );
  if (children.length === 0) return none('No tabs to add to the group.');
  const joining = own !== TAB_GROUP_ID_NONE ? children : [live, ...children];
  const layout = [...tabs].sort((a, b) => a.index - b.index);
  const undo: GroupUndoRecord = {
    id: `${deps.now()}-tree`,
    sessionId: await getOrCreateSessionId(api),
    at: deps.now(),
    windowId: live.windowId,
    order: layout.filter((t) => !t.pinned && !isGrouped(t)).map((t) => t.id),
    layout: layout.map((t) => t.id),
    tabs: [],
  };
  const tabIds = joining.map((t) => t.id);
  const groupId = await api.tabs.group(
    own !== TAB_GROUP_ID_NONE
      ? { tabIds, groupId: own }
      : { tabIds, createProperties: { windowId: live.windowId } }
  );
  undo.tabs = joining.map((t) => ({ tabId: t.id, index: t.index, groupId }));
  await db.meta.put({ key: GROUP_UNDO_META_KEY, value: undo });
  if (own === TAB_GROUP_ID_NONE) await api.tabGroups.update(groupId, { title });
  const n = children.length;
  return {
    summary: `Grouped ${n} opened ${n === 1 ? 'tab' : 'tabs'}`,
    grouped: n,
    undoId: undo.id,
  };
}
