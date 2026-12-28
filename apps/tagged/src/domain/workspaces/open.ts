import { TAB_GROUP_ID_NONE, type Tab, type TabGroup } from '../../platform/chrome-api';
import { confirmTokenValid, issueConfirmToken } from '../confirm-token';
import { type Gathering, startGathering } from '../groups/arrange';
import { resplit } from '../layouts/pairs';
import { focusTab } from '../mru';
import { readGroupSettings, workCollapseOptions } from '../settings';
import type { SiteLookup } from '../sites/registry';
import { discardWhenCommitted } from '../snapshots/lazy';
import { isHttpUrl, pageIdentityKeys } from '../url-key';
import {
  type LinkDeps,
  ownGroups,
  readLinks,
  setLink,
  syncLinksUnlocked,
  UNGROUPED_KEY,
  WORKSPACE_LOCK,
} from './links';
import { matchWorkspace } from './match';
import { collectPages, type WorkspacePage } from './pages';
import { LARGE_WORKSPACE, type Workspace } from './types';

export interface OpenWorkspaceDeps extends LinkDeps {
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
}

export interface Elsewhere {
  tabId: number;
  title: string;
  /** The group or window it is in ("open in A"). */
  place: string;
}

export type OpenWorkspaceResult =
  | { status: 'not-found'; summary: string }
  | { status: 'confirm'; summary: string; token: string }
  /** `more`: matches that are not open anywhere; `add: true` opens them into the group. */
  | { status: 'jumped'; summary: string; elsewhere: Elsewhere[]; more: number }
  | { status: 'nothing'; summary: string; elsewhere: Elsewhere[] }
  | {
      status: 'opened';
      summary: string;
      opened: number;
      elsewhere: Elsewhere[];
      /** A thread that gathered already-open tabs: ungroups them again. */
      undoId?: string;
    }
  /** Tabs were opened but not all of them got into the group; opening again finishes. */
  | { status: 'partial'; summary: string; opened: number; elsewhere: Elsewhere[] };

export interface OpenWorkspaceOptions {
  /** The window the request came from. */
  windowId?: number;
  where?: 'group' | 'window';
  confirm?: string;
  /** "Add them": open the matches that are not open anywhere into the existing group. */
  add?: boolean;
  /** The tabs this made, once they are unloaded: unloading gives a tab a new id. */
  onOpened?: (tabs: OpenedPage[]) => void;
}

export interface OpenedPage {
  tabId: number;
  url: string;
  title: string;
}

/** The linked group of `workspace`, if it still exists (never a shared or private one). */
export async function groupOfWorkspace(
  deps: LinkDeps,
  workspace: Workspace
): Promise<TabGroup | undefined> {
  const [groups, links] = await Promise.all([ownGroups(deps.api), readLinks(deps.api)]);
  return groups.filter((g) => links[g.id] === workspace.id).sort((a, b) => a.id - b.id)[0];
}

export async function placeOf(
  deps: LinkDeps,
  pages: readonly WorkspacePage[],
  windowId: number | undefined
): Promise<Elsewhere[]> {
  const groups = new Map((await deps.api.tabGroups.query({})).map((g) => [g.id, g]));
  return pages.flatMap(({ tab, title }) => {
    if (!tab) return [];
    const group = tab.groupId === undefined ? undefined : groups.get(tab.groupId);
    const place =
      group?.title?.trim() || (tab.windowId === windowId ? 'this window' : 'another window');
    return [{ tabId: tab.id, title, place }];
  });
}

async function collapseOthers(deps: LinkDeps, keep: number): Promise<void> {
  if (!(await readGroupSettings(deps.api)).settings.collapseOthers) return;
  const links = await readLinks(deps.api);
  for (const g of await ownGroups(deps.api)) {
    if (g.id !== keep && links[g.id] && !g.collapsed) {
      await deps.api.tabGroups.update(g.id, { collapsed: true }).catch(() => undefined);
    }
  }
}

async function jumpTo(deps: LinkDeps, group: TabGroup): Promise<boolean> {
  const tabs = await deps.api.tabs.query({ windowId: group.windowId, groupId: group.id });
  const landing = tabs.find((t) => t.active) ?? tabs.sort((a, b) => a.index - b.index)[0];
  if (!landing) return false;
  if (group.collapsed) await deps.api.tabGroups.update(group.id, { collapsed: false });
  await focusTab(deps.api, landing.id);
  await collapseOthers(deps, group.id);
  return true;
}

/** The window to build the group in, or undefined for "make a new one". */
async function targetWindow(
  deps: LinkDeps,
  windowId: number | undefined,
  where: 'group' | 'window'
): Promise<number | undefined> {
  if (where === 'window' || windowId === undefined) return undefined;
  const w = await deps.api.windows.get(windowId).catch(() => undefined);
  // Never into a private or non-browser window.
  if (!w || w.incognito === true || (w.type ?? 'normal') !== 'normal') return undefined;
  return windowId;
}

async function createTabs(
  deps: LinkDeps,
  pages: readonly WorkspacePage[],
  wanted: number | undefined
): Promise<{ tabs: Tab[]; opened: OpenedPage[]; windowId: number | undefined }> {
  let windowId = wanted;
  const tabs: Tab[] = [];
  const opened: OpenedPage[] = [];
  const add = (tab: Tab, { url, title }: WorkspacePage) => {
    tabs.push(tab);
    opened.push({ tabId: tab.id, url, title });
  };
  for (const page of pages) {
    try {
      if (windowId === undefined) {
        const created = await deps.api.windows.create({ url: page.url, focused: true });
        windowId = created.id;
        const inWindow = { windowId };
        // One retry: a tab we made but could not read would be left out of the group.
        const [first] = await deps.api.tabs
          .query(inWindow)
          .catch(() => deps.api.tabs.query(inWindow));
        if (first) add(first, page);
      } else {
        add(await deps.api.tabs.create({ url: page.url, windowId, active: false }), page);
      }
    } catch (e) {
      console.error('[tagged] workspace: could not open a page', e instanceof Error ? e.name : e);
    }
  }
  return { tabs, opened, windowId };
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

interface Pending {
  /** Each with the page it showed, so a tab the person has navigated since is left alone. */
  tabs: { id: number; url: string }[];
  /** Set when the group was made but could not be titled. */
  groupId?: number;
}

async function readPending(api: LinkDeps['api']): Promise<Record<string, Pending>> {
  return ((await api.storage.session.get(UNGROUPED_KEY))[UNGROUPED_KEY] ?? {}) as Record<
    string,
    Pending
  >;
}

async function setPending(api: LinkDeps['api'], id: string, value: Pending | undefined) {
  const all = await readPending(api);
  if (value) all[id] = value;
  else delete all[id];
  await api.storage.session.set({ [UNGROUPED_KEY]: all });
}

/** The tabs an earlier open created that can still go into the group: ungrouped, unpinned. */
async function leftovers(
  deps: OpenWorkspaceDeps,
  pending: Pending | undefined,
  group: TabGroup | undefined
): Promise<Tab[]> {
  const out: Tab[] = [];
  const collapse = await workCollapseOptions(deps.api);
  const keys = (url: string) => pageIdentityKeys(url, collapse);
  for (const { id, url: was } of pending?.tabs ?? []) {
    const t = await deps.api.tabs.get(id).catch(() => undefined);
    const url = t && (t.url || t.pendingUrl);
    if (!t || t.pinned || t.incognito === true) continue;
    if ((t.groupId ?? TAB_GROUP_ID_NONE) !== TAB_GROUP_ID_NONE) continue;
    if (!isHttpUrl(url) || deps.sites.isPrivateUrl(url)) continue;
    if (!keys(url).some((k) => keys(was).includes(k))) continue;
    // A tab the person dragged to another window stays where they put it.
    if (group && t.windowId !== group.windowId) continue;
    if (out[0] && t.windowId !== out[0].windowId) continue;
    out.push(t);
  }
  return out;
}

/**
 * Puts `tabs` into the workspace's group (made and linked if there is none) and titles a group that
 * needs it. Each step may fail ("Tabs cannot be edited right now"); what is left over is remembered
 * so the next open finishes the job.
 */
async function gather(
  deps: LinkDeps,
  workspace: Workspace,
  tabs: readonly Tab[],
  existing: TabGroup | undefined,
  windowId: number,
  untitled: boolean
): Promise<{ groupId: number | undefined; done: boolean }> {
  const open: Pending['tabs'] = [];
  for (const t of tabs) {
    const now = await deps.api.tabs.get(t.id).catch(() => undefined);
    if (now) open.push({ id: t.id, url: now.url || now.pendingUrl || '' });
  }
  const live = open.map((t) => t.id);
  let groupId = existing?.id;
  let title = untitled || !existing;
  try {
    if (live.length > 0) {
      groupId = await deps.api.tabs.group(
        groupId === undefined
          ? { tabIds: live, createProperties: { windowId } }
          : { tabIds: live, groupId }
      );
    }
    if (groupId === undefined) return { groupId, done: true };
    const look = { id: groupId, title: workspace.name, color: workspace.color };
    if (!existing) await setLink(deps.api, look, workspace.id);
    if (title) {
      await deps.api.tabGroups.update(groupId, { title: look.title, color: look.color });
      title = false;
    }
    await setPending(deps.api, workspace.id, undefined);
    return { groupId, done: true };
  } catch (e) {
    console.error('[tagged] workspace: grouping failed', e instanceof Error ? e.name : e);
    await setPending(deps.api, workspace.id, {
      tabs: open,
      ...(title && groupId !== undefined ? { groupId } : {}),
    });
    return { groupId, done: false };
  }
}

/**
 * Opens a workspace as a tab group, or jumps to its group. A page already open anywhere is never
 * opened again and never moved; only tabs Tagged created are grouped. All but the landing tab are
 * unloaded once their URL has committed.
 */
export async function openWorkspace(
  deps: OpenWorkspaceDeps,
  id: string,
  options: OpenWorkspaceOptions = {},
  /** A thread (`>open ENG-142`): a group that is not a saved workspace, with its own matching. */
  thread?: { workspace: Workspace; matches(page: WorkspacePage): boolean }
): Promise<OpenWorkspaceResult> {
  // Unloaded after the lock is released: waiting for URLs to commit can take a while.
  let unload: Tab[] = [];
  let remembered: string | undefined;
  let opened: OpenedPage[] = [];
  const result = await deps.locks.request(
    WORKSPACE_LOCK,
    async (): Promise<OpenWorkspaceResult> => {
      const workspace = thread?.workspace ?? (await deps.db.workspaces.get(id));
      if (!workspace) return { status: 'not-found', summary: 'That workspace no longer exists.' };
      const name = `@${workspace.name}`;
      await syncLinksUnlocked(deps);
      const pages = await collectPages(deps.api, deps.db, deps.sites);
      const matched = thread
        ? pages.filter((p) => thread.matches(p))
        : matchWorkspace(workspace, pages).matched;
      const existing = await groupOfWorkspace(deps, workspace);
      const pending = (await readPending(deps.api))[workspace.id];
      const untitled = pending?.groupId !== undefined && pending.groupId === existing?.id;
      const kept = await leftovers(deps, pending, existing);
      const toOpen = matched.filter((p) => !p.tab);
      // A thread also takes the matching pages already open here and free to move. A workspace
      // never moves a tab it did not create.
      const here = existing?.windowId ?? (await targetWindow(deps, options.windowId, 'group'));
      const free = thread
        ? matched.flatMap(({ tab }) =>
            tab &&
            tab.windowId === here &&
            !tab.pinned &&
            (tab.groupId ?? TAB_GROUP_ID_NONE) === TAB_GROUP_ID_NONE &&
            !kept.some((t) => t.id === tab.id)
              ? [tab]
              : []
          )
        : [];
      const isFree = (p: WorkspacePage) => free.some((t) => t.id === p.tab?.id);
      const adding = existing !== undefined && options.add === true;

      if (existing && !adding) {
        if (kept.length > 0 || untitled) {
          await gather(deps, workspace, kept, existing, existing.windowId, untitled);
        }
        if (await jumpTo(deps, existing)) {
          const outside = matched.filter(
            (p) => p.tab && p.tab.groupId !== existing.id && !isFree(p)
          );
          const elsewhere = await placeOf(deps, outside, options.windowId);
          const more = toOpen.length + free.length;
          const also = more ? ` · ${count(more, 'more page')} match${more === 1 ? 'es' : ''}` : '';
          const away = elsewhere.length ? ` · ${elsewhere.length} open elsewhere` : '';
          return {
            status: 'jumped',
            summary: `Jumped to the ${name} group${also}${away}`,
            elsewhere,
            more,
          };
        }
      }
      // The group's own pages are not "open elsewhere" ("Add them").
      const elsewhere = await placeOf(
        deps,
        matched.filter(
          (p) =>
            !kept.some((t) => t.id === p.tab?.id) &&
            !isFree(p) &&
            !(existing && p.tab?.groupId === existing.id)
        ),
        options.windowId
      );
      if (toOpen.length === 0 && kept.length === 0 && free.length === 0) {
        const summary =
          matched.length === 0
            ? `No pages match ${name}.`
            : `Every page in ${name} is already open; nothing was duplicated.`;
        return { status: 'nothing', summary, elsewhere };
      }
      const base = `workspace:${workspace.id}:${toOpen.length}`;
      if (
        toOpen.length > LARGE_WORKSPACE &&
        !confirmTokenValid(options.confirm, base, deps.now())
      ) {
        return {
          status: 'confirm',
          summary: `Open ${toOpen.length} tabs for ${name}?`,
          token: issueConfirmToken(base, deps.now()),
        };
      }
      const { settings } = await readGroupSettings(deps.api);
      const wanted =
        (adding ? existing.windowId : (free[0]?.windowId ?? kept[0]?.windowId)) ??
        (await targetWindow(deps, options.windowId, options.where ?? settings.workspaceOpen));
      const before = free.length > 0 ? await deps.api.tabs.query({ windowId: here }) : [];
      // On record before anything opens or moves: without an Undo nothing is grouped.
      let gathering: Gathering | undefined;
      try {
        if (free.length > 0) gathering = await startGathering(deps, before, free);
      } catch (e) {
        console.error('[tagged] workspace: no Undo', e instanceof Error ? e.name : e);
        return {
          status: 'nothing',
          summary: 'Nothing was opened or grouped: Tagged could not save the Undo first.',
          elsewhere,
        };
      }
      const made = await createTabs(deps, toOpen, wanted);
      opened = made.opened;
      const tabs = [...free, ...kept, ...made.tabs];
      const [landing] = tabs;
      // Only tabs Tagged created are unloaded.
      const rest = [...kept, ...made.tabs].filter((t) => t.id !== landing?.id);
      if (!landing || made.windowId === undefined) {
        await gathering?.drop();
        return { status: 'nothing', summary: `Could not open ${name}.`, elsewhere };
      }
      const { groupId, done } = await gather(
        deps,
        workspace,
        tabs,
        adding ? existing : undefined,
        made.windowId,
        untitled
      );
      await resplit(
        deps.api,
        deps.db,
        made.tabs.map((t) => t.id)
      );
      await focusTab(deps.api, landing.id).catch(() => undefined);
      if (groupId !== undefined) await collapseOthers(deps, groupId);
      // The landing tab stays loaded even when it is one kept from an earlier try.
      unload = rest;
      if (!done) {
        await gathering?.drop();
        remembered = workspace.id;
        return {
          status: 'partial',
          summary: `Opened ${count(tabs.length, 'tab')} for ${name} but could not group them. Open it again to finish.`,
          opened: made.tabs.length,
          elsewhere,
        };
      }
      const undoId = groupId === undefined ? undefined : await gathering?.done(groupId);
      const ungrouped =
        gathering && undoId === undefined
          ? ` · ${count(free.length, 'tab')} left ungrouped: no Undo could be saved`
          : '';
      const already = elsewhere.length ? ` · ${count(elsewhere.length, 'page')} already open` : '';
      return {
        status: 'opened',
        summary: `Opened ${name}: ${count(tabs.length, 'tab')}${already}${ungrouped}`,
        opened: made.tabs.length,
        elsewhere,
        ...(undoId === undefined ? {} : { undoId }),
      };
    }
  );
  const settled = await discardWhenCommitted(deps.api, unload);
  // Discarding gives a tab a new id: the tabs still to be grouped must be found again.
  const renamed = new Map(unload.map((t, i) => [t.id, settled[i]?.tab.id ?? t.id]));
  if (opened.length > 0) {
    options.onOpened?.(opened.map((t) => ({ ...t, tabId: renamed.get(t.tabId) ?? t.tabId })));
  }
  if (remembered !== undefined) {
    const key = remembered;
    await deps.locks.request(WORKSPACE_LOCK, async () => {
      const pending = (await readPending(deps.api))[key];
      if (!pending) return;
      const tabs = pending.tabs.map((t) => ({ ...t, id: renamed.get(t.id) ?? t.id }));
      await setPending(deps.api, key, { ...pending, tabs });
    });
  }
  return result;
}
