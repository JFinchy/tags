import type { ChromeApi, TabGroup } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import type { TaggedDb } from '../db';
import { readGroupSettings } from '../settings';
import { listWorkspaces, saveWorkspace } from './store';
import type { Workspace } from './types';

/**
 * Which tab group is which workspace (§7.11). A link is made only when Tagged creates the group or
 * the person chooses it, never because a title happens to match. Group ids die with the browser
 * session, so the id map lives in `storage.session`; `{title, colour}` per linked workspace is kept
 * in `storage.local` and, once per session, a workspace that was linked before is reconnected to the
 * one unshared group that matches both. Every read-modify-write takes `WORKSPACE_LOCK`.
 */
export const WORKSPACE_LOCK = 'tagged-workspaces';
export const LINKS_KEY = 'taggedWorkspaceLinks';
/** Renames made in Chrome, waiting for the person to choose "rename" or "unlink". */
export const RENAMES_KEY = 'taggedWorkspaceRenames';
/** Tabs an open created but could not group yet (see `open.ts`). */
export const UNGROUPED_KEY = 'taggedWorkspaceUngrouped';
/** Set once this browser session has reconnected groups after a restart. */
export const RELINKED_KEY = 'taggedWorkspaceRelinked';
/** `storage.local`: how each linked group looked, so a restart can find it again. */
export const RECORDS_KEY = 'taggedWorkspaceLinkRecords';

/**
 * Chrome may still be restoring groups when the first sync of a session runs, so one more relink
 * runs a while after browser start. A group event never triggers one: a title being typed must not
 * link.
 */
export const RELINK_ALARM = 'tagged-workspaces-relink';
export const RELINK_DELAY_MIN = 2;

export const scheduleRelink = (api: ChromeApi) =>
  api.alarms.create(RELINK_ALARM, { delayInMinutes: RELINK_DELAY_MIN });

/** A thread's group (`>open ENG-142`) links like a workspace's, with no stored workspace. */
export const THREAD_PREFIX = 'thread:';
export const isThreadId = (id: string): boolean => id.startsWith(THREAD_PREFIX);

export interface LinkDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
}

export type Links = Record<string, string>;
type Renames = Record<string, { workspaceId: string; title: string }>;

const read = async <T>(api: ChromeApi, key: string): Promise<T> =>
  ((await api.storage.session.get(key))[key] ?? {}) as T;
export const readLinks = (api: ChromeApi) => read<Links>(api, LINKS_KEY);
const readRenames = (api: ChromeApi) => read<Renames>(api, RENAMES_KEY);

/** The groups Tagged may link or touch: not shared, not in a private window. */
export async function ownGroups(api: ChromeApi): Promise<TabGroup[]> {
  const [groups, windows] = await Promise.all([api.tabGroups.query({}), api.windows.getAll()]);
  const hidden = new Set(windows.filter((w) => w.incognito === true).map((w) => w.id));
  return groups.filter((g) => g.shared !== true && !hidden.has(g.windowId));
}

const titleOf = (g: Pick<TabGroup, 'title'>) => (g.title ?? '').trim();

type Records = Record<string, { title: string; color: TabGroup['color'] }>;
const readRecords = async (api: ChromeApi): Promise<Records> =>
  ((await api.storage.local.get(RECORDS_KEY))[RECORDS_KEY] ?? {}) as Records;

async function record(
  api: ChromeApi,
  workspaceId: string,
  value: Records[string] | undefined
): Promise<void> {
  const records = await readRecords(api);
  if (value) records[workspaceId] = value;
  else delete records[workspaceId];
  await api.storage.local.set({ [RECORDS_KEY]: records });
}

export async function setLink(
  api: ChromeApi,
  group: Pick<TabGroup, 'id' | 'title' | 'color'>,
  workspaceId: string
): Promise<void> {
  const links = await readLinks(api);
  await api.storage.session.set({ [LINKS_KEY]: { ...links, [group.id]: workspaceId } });
  await record(api, workspaceId, { title: titleOf(group), color: group.color });
}

/** Unlinks a group for good: a restart will not reconnect it. */
async function drop(api: ChromeApi, groupId: number): Promise<void> {
  const [links, renames] = await Promise.all([readLinks(api), readRenames(api)]);
  const workspaceId = links[groupId];
  delete links[groupId];
  delete renames[groupId];
  await api.storage.session.set({ [LINKS_KEY]: links, [RENAMES_KEY]: renames });
  if (workspaceId && !Object.values(links).includes(workspaceId)) {
    await record(api, workspaceId, undefined);
  }
}

/** "Link to workspace": the person's explicit choice. Never a shared or private group. */
export function linkGroup(deps: LinkDeps, workspaceId: string, groupId: number): Promise<boolean> {
  return deps.locks.request(WORKSPACE_LOCK, async () => {
    const group = (await ownGroups(deps.api)).find((g) => g.id === groupId);
    const links = await readLinks(deps.api);
    if (!group || links[groupId] || !(await deps.db.workspaces.get(workspaceId))) return false;
    await setLink(deps.api, group, workspaceId);
    return true;
  });
}

/**
 * Forgets the links and renames to groups that are gone or shared. The first call of a browser
 * session also reconnects workspaces that were linked before.
 */
export async function syncLinksUnlocked(deps: LinkDeps): Promise<Links> {
  const { api, db } = deps;
  const [groups, workspaces, links, renames, started] = await Promise.all([
    ownGroups(api),
    listWorkspaces(db),
    readLinks(api),
    readRenames(api),
    api.storage.session.get(RELINKED_KEY),
  ]);
  const byId = new Set(workspaces.map((w) => w.id));
  const live = new Set(groups.map((g) => String(g.id)));
  for (const [groupId, wsId] of Object.entries(links)) {
    if (!live.has(groupId) || !(byId.has(wsId) || isThreadId(wsId))) delete links[groupId];
  }
  if (!started[RELINKED_KEY] && (await readGroupSettings(api)).settings.linkByTitle) {
    const records = await readRecords(api);
    for (const id of [...byId, ...Object.keys(records).filter(isThreadId)]) {
      const was = records[id];
      if (!was || Object.values(links).includes(id)) continue;
      // Two records that look alike (`a/tags#1`, `b/tags#1`): which is which cannot be told.
      const alike = Object.entries(records).filter(
        ([, r]) => r.title === was.title && r.color === was.color
      );
      if (alike.length > 1) continue;
      const found = groups.filter(
        (g) => !links[g.id] && titleOf(g) === was.title && g.color === was.color
      );
      if (found.length === 1 && found[0]) links[found[0].id] = id;
    }
  }
  for (const groupId of Object.keys(renames)) if (!links[groupId]) delete renames[groupId];
  await api.storage.session.set({
    [LINKS_KEY]: links,
    [RENAMES_KEY]: renames,
    [RELINKED_KEY]: true,
  });
  return links;
}

export const syncLinks = (deps: LinkDeps) =>
  deps.locks.request(WORKSPACE_LOCK, () => syncLinksUnlocked(deps));

/** Runs the restart reconnection once more: groups can appear after a session's first sync. */
export const relink = (deps: LinkDeps) =>
  deps.locks.request(WORKSPACE_LOCK, async () => {
    await deps.api.storage.session.remove(RELINKED_KEY);
    await syncLinksUnlocked(deps);
  });

/** A rename made in Chrome becomes an offer. Our own title writes match the name and are ignored. */
export function handleGroupUpdated(deps: LinkDeps, group: TabGroup): Promise<void> {
  return deps.locks.request(WORKSPACE_LOCK, async () => {
    const { api, db } = deps;
    const links = await readLinks(api);
    const workspaceId = links[group.id];
    if (group.shared === true) {
      if (workspaceId) await drop(api, group.id);
      return;
    }
    // A live change never links: typing "workshop" passes through "work".
    if (!workspaceId) return;
    // A thread's group has no saved workspace to rename: the record follows the group, so that a
    // restart still finds it. An empty title is a rename in progress.
    if (isThreadId(workspaceId)) {
      if (titleOf(group)) {
        await record(api, workspaceId, { title: titleOf(group), color: group.color });
      }
      return;
    }
    const workspace = await db.workspaces.get(workspaceId);
    if (!workspace) {
      await drop(api, group.id);
      return;
    }
    const renames = await readRenames(api);
    const title = titleOf(group);
    const was = (await readRecords(api))[workspaceId];
    if (was && was.color !== group.color) {
      await record(api, workspaceId, { ...was, color: group.color });
    }
    if (title === workspace.name || title === was?.title || title === '') delete renames[group.id];
    else renames[group.id] = { workspaceId, title };
    await api.storage.session.set({ [RENAMES_KEY]: renames });
  });
}

export interface RenameOffer {
  groupId: number;
  workspaceId: string;
  name: string;
  title: string;
}

export async function pendingRenames(deps: LinkDeps): Promise<RenameOffer[]> {
  await syncLinks(deps);
  const renames = await readRenames(deps.api);
  const out: RenameOffer[] = [];
  for (const [groupId, r] of Object.entries(renames)) {
    const w = await deps.db.workspaces.get(r.workspaceId);
    if (w) out.push({ groupId: Number(groupId), name: w.name, ...r });
  }
  return out;
}

export function resolveRename(
  deps: LinkDeps,
  groupId: number,
  action: 'rename' | 'unlink'
): Promise<Workspace | undefined> {
  return deps.locks.request(WORKSPACE_LOCK, async () => {
    const offer = (await readRenames(deps.api))[groupId];
    if (!offer) return undefined;
    if (action === 'unlink') {
      await drop(deps.api, groupId);
      return undefined;
    }
    const w = await deps.db.workspaces.get(offer.workspaceId);
    if (!w) return undefined;
    const saved = await saveWorkspace(deps.db, { ...w, name: offer.title }, deps.now(), w.id);
    const was = (await readRecords(deps.api))[w.id];
    if (was) await record(deps.api, w.id, { ...was, title: offer.title });
    const renames = await readRenames(deps.api);
    delete renames[groupId];
    await deps.api.storage.session.set({ [RENAMES_KEY]: renames });
    return saved;
  });
}

/**
 * After an edit in Tagged: linked groups take the name and colour, each only if the edit changed
 * it. A group with a pending Chrome rename keeps its title until the person answers the offer.
 * The store is written first.
 */
export function pushToGroups(deps: LinkDeps, before: Workspace, w: Workspace): Promise<void> {
  return deps.locks.request(WORKSPACE_LOCK, async () => {
    const links = await readLinks(deps.api);
    const renames = await readRenames(deps.api);
    for (const g of await ownGroups(deps.api)) {
      if (links[g.id] !== w.id) continue;
      // The workspace now has the name the group was given: there is nothing left to offer.
      if (renames[g.id]?.title === w.name) {
        delete renames[g.id];
        await deps.api.storage.session.set({ [RENAMES_KEY]: renames });
        const was = (await readRecords(deps.api))[w.id];
        if (was) await record(deps.api, w.id, { ...was, title: w.name });
      }
      const change = {
        ...(before.name !== w.name && !renames[g.id] ? { title: w.name } : {}),
        ...(before.color !== w.color ? { color: w.color } : {}),
      };
      if (Object.keys(change).length === 0) continue;
      try {
        await deps.api.tabGroups.update(g.id, change);
        const was = (await readRecords(deps.api))[w.id];
        if (was) await record(deps.api, w.id, { ...was, ...change });
      } catch {
        // The group went away or is being dragged; the workspace is saved either way.
      }
    }
  });
}

/**
 * Deleting a workspace leaves its groups and tabs exactly as they are. `groupIds` are the groups it
 * was linked to, so that Undo can ask for them again with `linkGroup`.
 */
export async function deleteWorkspace(
  deps: LinkDeps,
  id: string
): Promise<{ deleted: boolean; groupIds: number[] }> {
  return deps.locks.request(WORKSPACE_LOCK, async () => {
    const found = await deps.db.workspaces.get(id);
    const groupIds = Object.entries(await readLinks(deps.api))
      .filter(([, wsId]) => wsId === id)
      .map(([groupId]) => Number(groupId));
    await deps.db.workspaces.delete(id);
    await record(deps.api, id, undefined);
    await syncLinksUnlocked(deps);
    return { deleted: found !== undefined, groupIds };
  });
}

export function registerWorkspaceGroups(deps: LinkDeps): void {
  const report = (e: unknown) => console.error('[tagged] workspace group link failed', e);
  deps.api.tabGroups.onUpdated((group) => {
    handleGroupUpdated(deps, group).catch(report);
  });
  deps.api.alarms.onAlarm((alarm) => {
    if (alarm.name !== RELINK_ALARM) return;
    relink(deps).catch(report);
  });
  syncLinks(deps).catch(report);
}
