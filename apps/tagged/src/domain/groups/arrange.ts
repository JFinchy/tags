import {
  type ChromeApi,
  TAB_GROUP_ID_NONE,
  type Tab,
  type TabGroup,
} from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import { TAG_COLORS, type Tag, type TagColor, type TaggedDb } from '../db';
import { workCollapseOptions } from '../settings';
import type { SiteLookup } from '../sites/registry';
import { cyrb53 } from '../snapshots/capture';
import { commonName, effectiveColors, rootKey, sameTag } from '../tags/match';
import { fold } from '../tags/names';
import { siteOf } from '../tags/site';
import { isHttpUrl, normalisedKey, pageIdentityKeys } from '../url-key';
import { setLink, syncLinks, WORKSPACE_LOCK } from '../workspaces/links';
import { matchWorkspace } from '../workspaces/match';
import { listWorkspaces } from '../workspaces/store';
import { outsideGroups } from './reopen';
import { inSharedGroup, isGrouped, sharedGroupIdsOrUnknown } from './shared';

/**
 * "Group tabs by tag / by site" (§7.11 "Group ungrouped tabs by tag, site or workspace").
 *
 * What it touches: only UNGROUPED, UNPINNED http(s) tabs of one window, never a private site's and
 * never a private window's. A tab already in a group stays in it, and a group the person made is
 * never rearranged, renamed or recoloured: this only adds tabs to a group or makes a new one.
 *
 *  - By tag: a tab goes to its FIRST tag in a stable order (alphabetical, case-folded, then the
 *    tag key). The group's title is the tag's name and its colour is the tag's colour. A tab with
 *    no tag stays where it is.
 *  - By site: the title is the name of the Site rule that matches the first such tab, else the
 *    site (registrable domain, or the host for an IP or localhost). Tabs are bucketed BY THAT
 *    TITLE, so two sites that share a rule name end up in one group. The colour is a stable hash
 *    of the first such site into Chrome's nine colours.
 *  - A NEW group needs at least 2 tabs. A group with the same exact title already in the window
 *    (and not shared) takes the tabs instead, however few.
 *  - Undo ungroups exactly the tabs this run grouped and puts them back at their old indexes.
 */

export const GROUP_UNDO_META_KEY = 'groupUndo';
export const GROUP_UNDO_MAX_AGE_MS = 60 * 60 * 1000;
export const MIN_NEW_GROUP_TABS = 2;

export type GroupBy = 'tag' | 'site' | 'workspace';

export interface ArrangeDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl' | 'resolve'>;
}

export interface GroupCandidate {
  tabId: number;
  index: number;
  /** Which bucket (a tag key, or a site). */
  key: string;
  title: string;
  color: TagColor;
}

export interface GroupPlanEntry {
  title: string;
  color: TagColor;
  tabIds: number[];
  /** A group already in the window with this title; the tabs join it. */
  existingGroupId?: number;
  /** Group-by-workspace only: the workspace this entry is for. */
  workspaceId?: string;
}

/** A stable colour for a site: the same site gets the same colour on every device. */
export function colorForSite(site: string): TagColor {
  const hash = cyrb53(fold(site));
  let n = 0;
  for (const ch of hash) n = (n * 31 + ch.charCodeAt(0)) % 9973;
  return TAG_COLORS[n % TAG_COLORS.length] as TagColor;
}

/**
 * Pure: which tabs go into which group. Buckets keep the order of their first tab. A bucket whose
 * title matches an existing non-shared group joins it; otherwise it needs two tabs to start one.
 */
export function planGrouping(
  candidates: readonly GroupCandidate[],
  groups: readonly Pick<TabGroup, 'id' | 'title' | 'shared'>[],
  /** Workspaces join only their linked group, whatever the titles say. */
  linkedGroupOf?: (key: string) => number | undefined
): GroupPlanEntry[] {
  const buckets = new Map<string, { entry: GroupPlanEntry; first: number }>();
  for (const c of [...candidates].sort((a, b) => a.index - b.index)) {
    let b = buckets.get(c.key);
    if (!b) {
      b = { entry: { title: c.title, color: c.color, tabIds: [] }, first: c.index };
      buckets.set(c.key, b);
    }
    b.entry.tabIds.push(c.tabId);
  }
  const plan: GroupPlanEntry[] = [];
  for (const [key, { entry }] of [...buckets].sort((a, b) => a[1].first - b[1].first)) {
    const existing = linkedGroupOf
      ? linkedGroupOf(key)
      : groups
          .filter((g) => g.shared !== true && (g.title ?? '') === entry.title)
          .sort((a, b) => a.id - b.id)[0]?.id;
    const planned = linkedGroupOf ? { ...entry, workspaceId: key } : entry;
    if (existing !== undefined) plan.push({ ...planned, existingGroupId: existing });
    else if (entry.tabIds.length >= MIN_NEW_GROUP_TABS) plan.push(planned);
  }
  return plan;
}

export interface GroupUndoRecord {
  id: string;
  sessionId: string;
  at: number;
  windowId: number;
  /** The unpinned, ungrouped tabs of the window before the run, left to right. */
  order: number[];
  /** Every tab of the window before the run (pinned, grouped, shared too), left to right. */
  layout?: number[];
  tabs: Array<{ tabId: number; index: number; groupId: number }>;
  /** Other windows grouped by the same action, undone with it. */
  also?: GroupUndoRecord[];
}

/** The Undo of `>open`'s gathering, on record before a tab moves. */
export interface Gathering {
  /** The tabs are in `groupId`. Returns the undo id; if that cannot be saved they are taken out again. */
  done(groupId: number): Promise<string | undefined>;
  /** Nothing was gathered: the Undo that was there before comes back. */
  drop(): Promise<void>;
}

/**
 * Makes `>open`'s gathering undoable like a "Group tabs by": `before` is the window as it was,
 * `gathered` the open tabs that will go into a group. Throws, with nothing moved, when it cannot
 * be saved.
 */
export async function startGathering(
  deps: Pick<ArrangeDeps, 'api' | 'db' | 'now'>,
  before: readonly Tab[],
  gathered: readonly Tab[]
): Promise<Gathering> {
  const { api, db } = deps;
  const ordered = [...before].sort((a, b) => a.index - b.index);
  const ids = new Set(gathered.map((t) => t.id));
  const record: GroupUndoRecord = {
    id: `${deps.now()}-gather`,
    sessionId: await getOrCreateSessionId(api),
    at: deps.now(),
    windowId: gathered[0]?.windowId as number,
    order: ordered.filter((t) => !t.pinned && !isGrouped(t)).map((t) => t.id),
    layout: ordered.map((t) => t.id),
    tabs: [],
  };
  const previous = await db.meta.get(GROUP_UNDO_META_KEY).catch(() => undefined);
  await db.meta.put({ key: GROUP_UNDO_META_KEY, value: record });
  const drop = () => restorePrevious(db, previous);
  return {
    drop,
    async done(groupId) {
      const tabs = ordered
        .filter((t) => ids.has(t.id))
        .map((t) => ({ tabId: t.id, index: t.index, groupId }));
      try {
        await db.meta.put({ key: GROUP_UNDO_META_KEY, value: { ...record, tabs } });
        return record.id;
      } catch {
        // Nothing stays grouped that Undo does not know about.
        await undoWindow(api, { ...record, tabs }).catch(() => undefined);
        await drop();
        return undefined;
      }
    },
  };
}

export type GroupResult =
  | { status: 'nothing'; reason: 'no-window' | 'no-candidates' | 'private-window' }
  | { status: 'refused'; error: string }
  | {
      status: 'grouped';
      tabs: number;
      groupsCreated: number;
      groupsJoined: number;
      /** Tabs left alone for want of a tag, or because a new group would hold only one. */
      left: number;
      undoId: string;
      /** What Undo will read. */
      record?: GroupUndoRecord;
    }
  | {
      status: 'failed';
      error: string;
      /** Set when some tabs were grouped before it failed: they stay, with Undo. */
      tabs?: number;
      groupsCreated?: number;
      groupsJoined?: number;
      undoId?: string;
      record?: GroupUndoRecord;
    };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isCandidateTab = (t: Tab): boolean =>
  !t.pinned && !isGrouped(t) && t.incognito !== true && isHttpUrl(t.url || t.pendingUrl);

/** Each tab's live tags, in a stable order. */
async function liveTags(deps: ArrangeDeps, tabs: readonly Tab[]): Promise<Tag[][]> {
  // Identity keys through the shared resolver (§7.17, review R2), one settings read for the
  // whole run: a sub-page tab groups by the tags its base record carries, and the union of a
  // page's identity records' live tags is its own tag set.
  const collapse = await workCollapseOptions(deps.api);
  const keysOf = tabs.map((t) => pageIdentityKeys((t.url || t.pendingUrl) as string, collapse));
  const [allTags, pages] = await Promise.all([
    deps.db.tags.toArray(),
    deps.db.pages.bulkGet([...new Set(keysOf.flat())]),
  ]);
  const byId = new Map(allTags.map((t) => [t.id, t]));
  const byKey = new Map(pages.flatMap((p) => (p ? [[p.key, p] as const] : [])));
  return tabs.map((_, i) =>
    [...new Set(keysOf[i].flatMap((k) => byKey.get(k)?.tagIds ?? []))]
      .flatMap((id) => {
        const t = byId.get(id);
        return t ? [t] : [];
      })
      .sort(
        (a, b) =>
          (fold(a.name) < fold(b.name) ? -1 : fold(a.name) > fold(b.name) ? 1 : 0) ||
          (a.key < b.key ? -1 : 1)
      )
  );
}

async function tagCandidates(
  deps: ArrangeDeps,
  tabs: readonly Tab[]
): Promise<{ candidates: GroupCandidate[]; untagged: number }> {
  const [tags, all] = await Promise.all([liveTags(deps, tabs), deps.db.tags.toArray()]);
  const colors = effectiveColors(all);
  // One group per subtree (M4-4): `#work`'s group holds work and everything under it. It is named
  // for the deepest tag that covers its tabs, so tabs of one tag keep that tag's full name.
  const names = new Map<string, string[]>();
  for (const list of tags) {
    const first = list[0];
    if (!first) continue;
    const root = rootKey(first.key);
    names.set(root, [...(names.get(root) ?? []), first.name]);
  }
  const candidates: GroupCandidate[] = [];
  let untagged = 0;
  tabs.forEach((tab, i) => {
    const first = tags[i]?.[0];
    if (!first) {
      untagged += 1;
      return;
    }
    const key = rootKey(first.key);
    const title = commonName(names.get(key) as string[]);
    const named = all.find((t) => sameTag(t.name, title)) ?? first;
    candidates.push({
      tabId: tab.id,
      index: tab.index,
      key,
      title,
      color: colors[named.name] ?? named.color,
    });
  });
  return { candidates, untagged };
}

/** A tab goes to the first workspace (by name) that matches it; a bumped tab stays where it is. */
async function workspaceCandidates(
  deps: ArrangeDeps,
  tabs: readonly Tab[]
): Promise<GroupCandidate[]> {
  const tags = await liveTags(deps, tabs);
  const workspaces = await listWorkspaces(deps.db);
  return tabs.flatMap((tab, i) => {
    const item = { tagNames: (tags[i] ?? []).map((t) => t.name) };
    const w = workspaces.find((x) => matchWorkspace(x, [item]).matched.length > 0);
    return w ? [{ tabId: tab.id, index: tab.index, key: w.id, title: w.name, color: w.color }] : [];
  });
}

function siteCandidates(deps: ArrangeDeps, tabs: readonly Tab[]): GroupCandidate[] {
  const names = new Map<string, string>();
  const out: GroupCandidate[] = [];
  for (const tab of [...tabs].sort((a, b) => a.index - b.index)) {
    const url = (tab.url || tab.pendingUrl) as string;
    const site = siteOf(url);
    if (site === undefined) continue;
    if (!names.has(site)) {
      const named = deps.sites.resolve(url).matched.find((r) => r.name?.trim());
      names.set(site, named?.name?.trim() || site);
    }
    const title = names.get(site) as string;
    out.push({
      tabId: tab.id,
      index: tab.index,
      // Bucket by the title, not the site: two sites that share a rule name share a group.
      key: title,
      title,
      color: colorForSite(site),
    });
  }
  return out;
}

export function groupUngroupedTabs(
  deps: ArrangeDeps,
  windowId: number,
  by: GroupBy
): Promise<GroupResult> {
  const { locks } = deps;
  const group = (held: ArrangeDeps) =>
    locks.request(STASH_LOCK, () => groupLocked(held, windowId, by));
  // Links to workspaces are written on the way. Their lock comes first, as in a switch of workspace
  // and End of day: the other way around, the two would wait for each other for ever.
  const free: LockManager = {
    request: (name, fn) => (name === WORKSPACE_LOCK ? fn() : locks.request(name, fn)),
  };
  return (
    by === 'workspace'
      ? locks.request(WORKSPACE_LOCK, () => group({ ...deps, locks: free }))
      : group(deps)
  ).catch((e): GroupResult => ({ status: 'failed', error: message(e) }));
}

async function groupLocked(deps: ArrangeDeps, windowId: number, by: GroupBy): Promise<GroupResult> {
  const planned = await planWindowGrouping(deps, windowId, by);
  if (!('plan' in planned)) return { status: 'nothing', reason: planned.reason };
  return applyGroupPlan(deps, windowId, planned.tabs, planned.plan, planned.eligible);
}

/** What "Group tabs by" would do in this window now. Moves nothing. */
export async function planWindowGrouping(
  deps: ArrangeDeps,
  windowId: number,
  by: GroupBy
): Promise<
  | { reason: 'no-window' | 'no-candidates' | 'private-window' }
  | { tabs: Tab[]; plan: GroupPlanEntry[]; eligible: number }
> {
  const { api } = deps;
  await deps.sites.ready();
  const win = await api.windows.get(windowId).catch(() => undefined);
  if (!win) return { reason: 'no-window' };
  if (win.incognito === true) return { reason: 'private-window' };
  const [tabs, groups] = await Promise.all([
    api.tabs.query({ windowId }),
    api.tabGroups.query({ windowId }),
  ]);
  const eligible = tabs.filter(
    (t) => isCandidateTab(t) && !deps.sites.isPrivateUrl(t.url || t.pendingUrl)
  );
  if (eligible.length === 0) return { reason: 'no-candidates' };

  let candidates: GroupCandidate[];
  if (by === 'tag') candidates = (await tagCandidates(deps, eligible)).candidates;
  else if (by === 'workspace') candidates = await workspaceCandidates(deps, eligible);
  else candidates = siteCandidates(deps, eligible);
  let linked: ((key: string) => number | undefined) | undefined;
  if (by === 'workspace') {
    const links = await syncLinks(deps);
    linked = (key) =>
      groups.filter((g) => g.shared !== true && links[g.id] === key).sort((a, b) => a.id - b.id)[0]
        ?.id;
  }
  const plan = planGrouping(candidates, groups, linked);
  if (plan.length === 0) return { reason: 'no-candidates' };

  return { tabs, plan, eligible: eligible.length };
}

/**
 * Groups what `plan` says, with Undo recorded first. Call under `STASH_LOCK`; `tabs` is every tab
 * of the window now.
 */
export async function applyGroupPlan(
  deps: ArrangeDeps,
  windowId: number,
  tabs: readonly Tab[],
  plan: readonly GroupPlanEntry[],
  eligibleCount: number,
  /** The record so far of an action over several windows: this run is added to its Undo. */
  join?: GroupUndoRecord
): Promise<GroupResult> {
  const { api, db } = deps;
  // The state the undo has to restore, written BEFORE anything moves.
  const originals = new Map(tabs.map((t) => [t.id, t.index]));
  const sessionId = await getOrCreateSessionId(api);
  const undo: GroupUndoRecord = {
    id: join?.id ?? `${deps.now()}-${plan.length}`,
    sessionId,
    at: deps.now(),
    windowId,
    order: [...tabs]
      .filter((t) => !t.pinned && !isGrouped(t))
      .sort((a, b) => a.index - b.index)
      .map((t) => t.id),
    layout: [...tabs].sort((a, b) => a.index - b.index).map((t) => t.id),
    tabs: [],
  };
  if (join) {
    const { also = [], ...first } = join;
    undo.also = [first, ...also];
  }
  const previous = await db.meta.get(GROUP_UNDO_META_KEY).catch(() => undefined);
  try {
    await db.meta.put({ key: GROUP_UNDO_META_KEY, value: undo });
  } catch (e) {
    return { status: 'refused', error: `Nothing was grouped: could not save Undo (${message(e)})` };
  }

  let created = 0;
  let joined = 0;
  let grouped = 0;
  try {
    for (const entry of plan) {
      // Re-read right before acting: a tab may have been grouped, pinned or closed since.
      const live: Tab[] = [];
      for (const id of entry.tabIds) {
        const t = await api.tabs.get(id).catch(() => undefined);
        if (t && isCandidateTab(t) && t.windowId === windowId) live.push(t);
      }
      const sharedNow = await sharedGroupIdsOrUnknown(api, windowId);
      if (sharedNow === undefined) throw new Error('could not read the tab groups');
      const usable = live.filter((t) => !inSharedGroup(t, sharedNow));
      if (usable.length === 0) continue;
      let target = entry.existingGroupId;
      if (target !== undefined) {
        // The group may have been renamed, shared or closed since the plan.
        const g = await api.tabGroups.get(target).catch(() => undefined);
        const renamed = entry.workspaceId === undefined && (g?.title ?? '') !== entry.title;
        if (!g || g.shared === true || renamed) target = undefined;
      }
      if (target === undefined && usable.length < MIN_NEW_GROUP_TABS) continue;
      const ids = usable.map((t) => t.id);
      const groupId = await api.tabs.group(
        target !== undefined
          ? { tabIds: ids, groupId: target }
          : { tabIds: ids, createProperties: { windowId } }
      );
      // Recorded at once: naming the group can still fail, and these tabs must be undoable.
      const rows = usable.map((t) => ({
        tabId: t.id,
        index: originals.get(t.id) ?? t.index,
        groupId,
      }));
      undo.tabs.push(...rows);
      try {
        await db.meta.put({ key: GROUP_UNDO_META_KEY, value: undo });
      } catch (e) {
        // Nothing stays grouped that Undo does not know about.
        undo.tabs.splice(-rows.length);
        await undoWindow(api, { ...undo, tabs: rows }).catch(() => undefined);
        throw new Error(`could not save Undo (${message(e)})`);
      }
      grouped += ids.length;
      if (target !== undefined) joined += 1;
      else {
        // It exists from here on, named or not.
        created += 1;
        await api.tabGroups.update(groupId, { title: entry.title, color: entry.color });
        const { workspaceId } = entry;
        if (workspaceId !== undefined) {
          await deps.locks.request(WORKSPACE_LOCK, () =>
            setLink(api, { id: groupId, title: entry.title, color: entry.color }, workspaceId)
          );
        }
      }
    }
  } catch (e) {
    // What was grouped stays grouped, and Undo (already recorded) can still take it back.
    if (grouped === 0) {
      await restorePrevious(db, previous);
      return { status: 'failed', error: message(e) };
    }
    return {
      status: 'failed',
      error: message(e),
      tabs: grouped,
      groupsCreated: created,
      groupsJoined: joined,
      undoId: undo.id,
      record: undo,
    };
  }
  if (grouped === 0) {
    await restorePrevious(db, previous);
    return { status: 'nothing', reason: 'no-candidates' };
  }
  return {
    status: 'grouped',
    tabs: grouped,
    groupsCreated: created,
    groupsJoined: joined,
    left: eligibleCount - grouped,
    undoId: undo.id,
    record: undo,
  };
}

async function restorePrevious(
  db: TaggedDb,
  previous: { key: string; value: unknown } | undefined
) {
  try {
    if (previous) await db.meta.put(previous);
    else await db.meta.delete(GROUP_UNDO_META_KEY);
  } catch {
    // The slot keeps an empty record, which Undo reports as nothing to undo.
  }
}

export type GroupUndoResult =
  | { status: 'expired' }
  | { status: 'undone'; ungrouped: number; moved: number; skipped: number };

/**
 * Undo "Group tabs by ...": ungroups the tabs THIS run grouped that are still in the group it put
 * them in (one the person moved elsewhere, or closed, is left alone), then puts each back at its
 * old index. Valid for one hour and the browser session that made it (tab ids mean nothing after
 * a restart).
 */
export function undoGrouping(deps: ArrangeDeps, id: string): Promise<GroupUndoResult> {
  return deps.locks.request(STASH_LOCK, async (): Promise<GroupUndoResult> => {
    const { api, db } = deps;
    const row = await db.meta.get(GROUP_UNDO_META_KEY);
    const record = row?.value as GroupUndoRecord | undefined;
    const windows = record ? [record, ...(record.also ?? [])] : [];
    if (
      !record ||
      record.id !== id ||
      windows.every((w) => w.tabs.length === 0) ||
      deps.now() - record.at > GROUP_UNDO_MAX_AGE_MS ||
      record.sessionId !== (await getOrCreateSessionId(api))
    ) {
      return { status: 'expired' };
    }
    const total = { ungrouped: 0, moved: 0, skipped: 0 };
    for (const w of windows) {
      const done = await undoWindow(api, w);
      total.ungrouped += done.ungrouped;
      total.moved += done.moved;
      total.skipped += done.skipped;
    }
    await db.meta.delete(GROUP_UNDO_META_KEY).catch(() => undefined);
    return { status: 'undone', ...total };
  });
}

async function undoWindow(api: ChromeApi, record: GroupUndoRecord) {
  const mine: Array<{ tabId: number; index: number }> = [];
  let skipped = 0;
  for (const t of record.tabs) {
    const live = await api.tabs.get(t.tabId).catch(() => undefined);
    if (!live || live.groupId !== t.groupId || live.windowId !== record.windowId) skipped += 1;
    else mine.push({ tabId: t.tabId, index: t.index });
  }
  // A shared group is never touched, even by an Undo of ours.
  const shared = (await sharedGroupIdsOrUnknown(api, record.windowId)) ?? new Set<number>();
  const undoable: typeof mine = [];
  for (const m of mine) {
    const live = await api.tabs.get(m.tabId).catch(() => undefined);
    if (live && !inSharedGroup(live, shared)) undoable.push(m);
    else skipped += 1;
  }
  if (undoable.length > 0) await api.tabs.ungroup(undoable.map((m) => m.tabId));
  const moved = await restoreLayout(api, record, new Set(undoable.map((m) => m.tabId)));
  return { ungrouped: undoable.length, moved, skipped };
}

/**
 * Puts each tab THIS run grouped back right after the tab that preceded it before the run (the
 * nearest one that is still open), in their old left-to-right order, so `a1, [shared s1 s2], a2`
 * comes back as exactly that. Only our own tabs ever move: shared groups, other groups, pinned
 * tabs and tabs that are new since stay where they are, and a tab is never put strictly inside a
 * group (it goes to the group's nearer edge instead), nor left in one.
 */
async function restoreLayout(
  api: ChromeApi,
  record: GroupUndoRecord,
  ours: ReadonlySet<number>
): Promise<number> {
  const layout = record.layout ?? record.order;
  let moved = 0;
  for (const [i, id] of layout.entries()) {
    if (!ours.has(id)) continue;
    try {
      const live = (await api.tabs.query({ windowId: record.windowId })).sort(
        (a, b) => a.index - b.index
      );
      const me = live.find((t) => t.id === id);
      if (!me) continue;
      const others = live.filter((t) => t.id !== id);
      const liveIds = new Set(others.map((t) => t.id));
      const predecessor = layout
        .slice(0, i)
        .reverse()
        .find((p) => liveIds.has(p));
      const pinned = others.filter((t) => t.pinned).length;
      const after =
        predecessor === undefined ? 0 : others.findIndex((t) => t.id === predecessor) + 1;
      const target = outsideGroups(others, Math.max(after, pinned));
      if (me.index === target && !isGrouped(me)) continue;
      await api.tabs.move(id, { index: target });
      moved += 1;
      const now = await api.tabs.get(id);
      if (isGrouped(now)) await api.tabs.ungroup(id);
    } catch {
      return moved;
    }
  }
  return moved;
}

/** "Grouped 4 tabs into 2 new groups". */
function grouped(tabs: number, created: number, joined: number): string {
  const where: string[] = [];
  if (created) where.push(`${created} new`);
  if (joined) where.push(`${joined} existing`);
  const groups = created + joined === 1 ? 'group' : 'groups';
  return `Grouped ${tabs} ${tabs === 1 ? 'tab' : 'tabs'} into ${where.join(' + ')} ${groups}`;
}

export function summariseGrouping(r: GroupResult, by: GroupBy): string {
  switch (r.status) {
    case 'nothing':
      return r.reason === 'private-window'
        ? 'Grouping is not available in private windows.'
        : r.reason === 'no-window'
          ? 'No window to group.'
          : by === 'workspace'
            ? 'No ungrouped tabs match a workspace (a new group needs two tabs).'
            : by === 'tag'
              ? 'No ungrouped tabs with a tag to group (a new group needs two tabs).'
              : 'No ungrouped tabs to group by site (a new group needs two tabs from one site).';
    case 'refused':
      return r.error;
    case 'failed':
      return r.undoId
        ? `${grouped(r.tabs ?? 0, r.groupsCreated ?? 0, r.groupsJoined ?? 0)}, then stopped: ${r.error}`
        : `Could not group: ${r.error}`;
    case 'grouped': {
      const head = grouped(r.tabs, r.groupsCreated, r.groupsJoined);
      return r.left > 0 ? `${head} · left ${r.left} alone` : head;
    }
  }
}
