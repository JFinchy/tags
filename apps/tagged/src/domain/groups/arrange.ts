import {
  type ChromeApi,
  TAB_GROUP_ID_NONE,
  type Tab,
  type TabGroup,
} from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import { TAG_COLORS, type TagColor, type TaggedDb } from '../db';
import type { SiteLookup } from '../sites/registry';
import { cyrb53 } from '../snapshots/capture';
import { fold } from '../tags/names';
import { siteOf } from '../tags/site';
import { isHttpUrl, normalisedKey } from '../url-key';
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

export type GroupBy = 'tag' | 'site';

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
  groups: readonly Pick<TabGroup, 'id' | 'title' | 'shared'>[]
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
  for (const { entry } of [...buckets.values()].sort((a, b) => a.first - b.first)) {
    const existing = groups
      .filter((g) => g.shared !== true && (g.title ?? '') === entry.title)
      .sort((a, b) => a.id - b.id)[0];
    if (existing) plan.push({ ...entry, existingGroupId: existing.id });
    else if (entry.tabIds.length >= MIN_NEW_GROUP_TABS) plan.push(entry);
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
    }
  | { status: 'failed'; error: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isCandidateTab = (t: Tab): boolean =>
  !t.pinned && !isGrouped(t) && t.incognito !== true && isHttpUrl(t.url || t.pendingUrl);

async function tagCandidates(
  deps: ArrangeDeps,
  tabs: readonly Tab[]
): Promise<{ candidates: GroupCandidate[]; untagged: number }> {
  const [allTags, pages] = await Promise.all([
    deps.db.tags.toArray(),
    deps.db.pages.bulkGet(tabs.map((t) => normalisedKey((t.url || t.pendingUrl) as string))),
  ]);
  const byId = new Map(allTags.map((t) => [t.id, t]));
  const candidates: GroupCandidate[] = [];
  let untagged = 0;
  tabs.forEach((tab, i) => {
    const live = (pages[i]?.tagIds ?? [])
      .flatMap((id) => {
        const t = byId.get(id);
        return t ? [t] : [];
      })
      .sort(
        (a, b) =>
          (fold(a.name) < fold(b.name) ? -1 : fold(a.name) > fold(b.name) ? 1 : 0) ||
          (a.key < b.key ? -1 : 1)
      );
    const first = live[0];
    if (!first) {
      untagged += 1;
      return;
    }
    candidates.push({
      tabId: tab.id,
      index: tab.index,
      key: first.key,
      title: first.name,
      color: first.color,
    });
  });
  return { candidates, untagged };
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
  return deps.locks
    .request(STASH_LOCK, () => groupLocked(deps, windowId, by))
    .catch((e): GroupResult => ({ status: 'failed', error: message(e) }));
}

async function groupLocked(deps: ArrangeDeps, windowId: number, by: GroupBy): Promise<GroupResult> {
  const { api, db } = deps;
  await deps.sites.ready();
  const win = await api.windows.get(windowId).catch(() => undefined);
  if (!win) return { status: 'nothing', reason: 'no-window' };
  if (win.incognito === true) return { status: 'nothing', reason: 'private-window' };
  const [tabs, groups] = await Promise.all([
    api.tabs.query({ windowId }),
    api.tabGroups.query({ windowId }),
  ]);
  const eligible = tabs.filter(
    (t) => isCandidateTab(t) && !deps.sites.isPrivateUrl(t.url || t.pendingUrl)
  );
  if (eligible.length === 0) return { status: 'nothing', reason: 'no-candidates' };

  let candidates: GroupCandidate[];
  if (by === 'tag') candidates = (await tagCandidates(deps, eligible)).candidates;
  else candidates = siteCandidates(deps, eligible);
  const plan = planGrouping(candidates, groups);
  if (plan.length === 0) return { status: 'nothing', reason: 'no-candidates' };

  // The state the undo has to restore, written BEFORE anything moves.
  const originals = new Map(tabs.map((t) => [t.id, t.index]));
  const sessionId = await getOrCreateSessionId(api);
  const undo: GroupUndoRecord = {
    id: `${deps.now()}-${plan.length}`,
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
        if (!g || g.shared === true || (g.title ?? '') !== entry.title) target = undefined;
      }
      if (target === undefined && usable.length < MIN_NEW_GROUP_TABS) continue;
      const ids = usable.map((t) => t.id);
      let groupId: number;
      if (target !== undefined) {
        groupId = await api.tabs.group({ tabIds: ids, groupId: target });
        joined += 1;
      } else {
        groupId = await api.tabs.group({ tabIds: ids, createProperties: { windowId } });
        await api.tabGroups.update(groupId, { title: entry.title, color: entry.color });
        created += 1;
      }
      grouped += ids.length;
      for (const t of usable) {
        undo.tabs.push({ tabId: t.id, index: originals.get(t.id) ?? t.index, groupId });
      }
      await db.meta.put({ key: GROUP_UNDO_META_KEY, value: undo }).catch(() => undefined);
    }
  } catch (e) {
    // What was grouped stays grouped, and Undo (already recorded) can still take it back.
    if (grouped === 0) await restorePrevious(db, previous);
    return { status: 'failed', error: message(e) };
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
    left: eligible.length - grouped,
    undoId: undo.id,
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
    if (
      !record ||
      record.id !== id ||
      record.tabs.length === 0 ||
      deps.now() - record.at > GROUP_UNDO_MAX_AGE_MS ||
      record.sessionId !== (await getOrCreateSessionId(api))
    ) {
      return { status: 'expired' };
    }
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
    await db.meta.delete(GROUP_UNDO_META_KEY).catch(() => undefined);
    return { status: 'undone', ungrouped: undoable.length, moved, skipped };
  });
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

export function summariseGrouping(r: GroupResult, by: GroupBy): string {
  switch (r.status) {
    case 'nothing':
      return r.reason === 'private-window'
        ? 'Grouping is not available in private windows.'
        : r.reason === 'no-window'
          ? 'No window to group.'
          : by === 'tag'
            ? 'No ungrouped tabs with a tag to group (a new group needs two tabs).'
            : 'No ungrouped tabs to group by site (a new group needs two tabs from one site).';
    case 'refused':
    case 'failed':
      return r.status === 'refused' ? r.error : `Could not group: ${r.error}`;
    case 'grouped': {
      const parts = [`Grouped ${r.tabs} ${r.tabs === 1 ? 'tab' : 'tabs'}`];
      const where: string[] = [];
      if (r.groupsCreated) where.push(`${r.groupsCreated} new`);
      if (r.groupsJoined) where.push(`${r.groupsJoined} existing`);
      parts.push(
        `into ${where.join(' + ')} ${r.groupsCreated + r.groupsJoined === 1 ? 'group' : 'groups'}`
      );
      const head = parts.join(' ');
      return r.left > 0 ? `${head} · left ${r.left} alone` : head;
    }
  }
}
