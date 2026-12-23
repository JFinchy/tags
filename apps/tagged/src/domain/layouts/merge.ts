/**
 * Merge windows (§7.15): every other normal window's tabs move into the current one. Groups move
 * whole (title, colour, collapsed), pinned tabs stay pinned, splits are put back. Nothing is closed:
 * a window goes only because Chrome closes one that has no tabs left. Private windows and tabs in
 * shared groups stay where they are. A failed step undoes the merge, and Undo does the same later.
 */

import {
  type ChromeApi,
  TAB_GROUP_ID_NONE,
  type Tab,
  type TabGroup,
} from '../../platform/chrome-api';
import { inSharedGroup, sharedGroupIdsOrUnknown } from '../groups/shared';
import { canSplit, partnerOf, splitIdOf } from './panes';
import { ownWindows, placeOfWindow, restorePlaces, type WindowPlace } from './tile';

interface MergedTab {
  id: number;
  pinned: boolean;
  active: boolean;
  groupId: number;
}

export interface MergedWindow {
  place: WindowPlace;
  tabs: MergedTab[];
  groups: Array<Pick<TabGroup, 'id' | 'title' | 'color' | 'collapsed'>>;
  /** Tab id pairs, left first. */
  splits: Array<[number, number]>;
}

export interface MergeRecord {
  targetId: number;
  windows: MergedWindow[];
  /** Every tab of the target, left to right, as the merge left it: tells a reorder by hand. */
  order: number[];
}

export interface MergeResult {
  status: 'done' | 'refused' | 'failed';
  summary: string;
  undo?: MergeRecord;
}

/** What one window would send over, or why it is left alone. */
async function plan(
  api: ChromeApi,
  place: WindowPlace
): Promise<{ moving: MergedWindow; held: boolean } | 'unknown' | 'split'> {
  const windowId = place.id;
  const shared = await sharedGroupIdsOrUnknown(api, windowId);
  if (!shared) return 'unknown';
  const all = (await api.tabs.query({ windowId })).sort((a, b) => a.index - b.index);
  const tabs = all.filter((t) => !shared.has(t.groupId ?? TAB_GROUP_ID_NONE));
  const splits: Array<[number, number]> = [];
  for (const t of tabs) {
    const p = partnerOf(tabs, t);
    if (p && p.index > t.index) splits.push([t.id, p.id]);
  }
  // Without `unsplit`, moving a pane could break a split that could not be made again.
  if (!canSplit(api) && tabs.some((t) => splitIdOf(t) !== undefined)) return 'split';
  const groups = (await api.tabGroups.query({ windowId }))
    .filter((g) => !shared.has(g.id))
    .map(({ id, title, color, collapsed }) => ({ id, title, color, collapsed }));
  return {
    held: tabs.length < all.length,
    moving: {
      place,
      groups,
      splits,
      tabs: tabs.map((t) => ({
        id: t.id,
        pinned: t.pinned,
        active: t.active,
        groupId: t.groupId ?? TAB_GROUP_ID_NONE,
      })),
    },
  };
}

async function pinnedCount(api: ChromeApi, windowId: number): Promise<number> {
  return (await api.tabs.query({ windowId })).filter((t) => t.pinned).length;
}

/** Moves `from`'s tabs to the end of `targetId` (pinned ones to the end of the pinned run). */
async function bring(api: ChromeApi, from: MergedWindow, targetId: number): Promise<void> {
  await unsplitAll(api, from.splits);
  const moved = new Set<number>();
  for (const tab of from.tabs) {
    if (moved.has(tab.groupId)) continue;
    if (tab.pinned) {
      await api.tabs.move(tab.id, { windowId: targetId, index: await pinnedCount(api, targetId) });
      await api.tabs.update(tab.id, { pinned: true });
    } else if (tab.groupId !== TAB_GROUP_ID_NONE) {
      await api.tabGroups.move(tab.groupId, { windowId: targetId, index: -1 });
      moved.add(tab.groupId);
    } else {
      await api.tabs.move(tab.id, { windowId: targetId, index: -1 });
    }
  }
  await splitAll(api, from.splits);
}

async function unsplitAll(api: ChromeApi, splits: MergedWindow['splits']): Promise<void> {
  for (const [left] of splits) {
    const id = splitIdOf(await api.tabs.get(left));
    if (id !== undefined) await api.tabs.unsplit?.(id);
  }
}

/** Best effort: a pair that cannot be split again is two ordinary tabs. */
async function splitAll(api: ChromeApi, splits: MergedWindow['splits']): Promise<void> {
  for (const pair of splits) {
    try {
      await api.tabs.createSplit?.(pair);
    } catch {}
  }
}

export async function mergeWindows(api: ChromeApi, targetId: number): Promise<MergeResult> {
  const all = await ownWindows(api);
  if (!all.some((w) => w.id === targetId)) {
    return { status: 'refused', summary: 'Private and popup windows are not merged.' };
  }
  const sources: MergedWindow[] = [];
  let held = 0;
  let splitHeld = 0;
  for (const w of all.filter((x) => x.id !== targetId)) {
    const p = await plan(api, placeOfWindow(w));
    if (p === 'split') splitHeld += 1;
    else if (p === 'unknown') held += 1;
    else {
      if (p.held) held += 1;
      if (p.moving.tabs.length > 0) sources.push(p.moving);
    }
  }
  const left = [
    held ? 'shared groups stayed where they are' : '',
    splitHeld ? `left ${splitHeld} with a split view as it was` : '',
  ].filter(Boolean);
  if (sources.length === 0) {
    return { status: 'refused', summary: `${['Nothing to merge', ...left].join('; ')}.` };
  }
  const [active] = await api.tabs.query({ windowId: targetId, active: true });
  const done: MergedWindow[] = [];
  let order: number[];
  try {
    for (const source of sources) {
      done.push(source);
      await bring(api, source, targetId);
    }
    if (active) await api.tabs.update(active.id, { active: true });
    await api.windows.update(targetId, { focused: true });
    order = await orderOf(api, targetId);
  } catch {
    const back = await unmerge(api, { targetId, windows: done, order: [] }, { rollback: true });
    return {
      status: 'failed',
      summary: back.complete
        ? 'Could not merge the windows, so the tabs were put back.'
        : 'Could not merge the windows. Some tabs stayed in this one; none were closed.',
    };
  }
  const n = sources.reduce((sum, s) => sum + s.tabs.length, 0);
  return {
    status: 'done',
    summary: `${[`Merged ${n} ${n === 1 ? 'tab' : 'tabs'} into this window`, ...left].join('; ')}.`,
    undo: { targetId, windows: done, order },
  };
}

async function orderOf(api: ChromeApi, windowId: number): Promise<number[]> {
  return (await api.tabs.query({ windowId })).sort((a, b) => a.index - b.index).map((t) => t.id);
}

/**
 * The tabs whose place among the others has changed since `before`: those outside the longest run
 * still in the old order. Where two runs are as long (neighbours swapped) either tab could be the
 * one that was dragged, so both count. Tabs opened or closed since do not.
 */
function reordered(before: readonly number[], now: readonly number[]): Set<number> {
  const rank = new Map(before.map((id, i) => [id, i]));
  const ids = now.filter((id) => rank.has(id));
  const ranks = ids.map((id) => rank.get(id) as number);
  /** For each position, the longest rising run that ends there (or, `back`, starts there). */
  const runs = (back: boolean) => {
    const out = ranks.map(() => 1);
    const at = ranks.map((_r, i) => (back ? ranks.length - 1 - i : i));
    for (const [n, i] of at.entries()) {
      for (const j of at.slice(0, n)) {
        const rises = back ? ranks[j]! > ranks[i]! : ranks[j]! < ranks[i]!;
        if (rises) out[i] = Math.max(out[i]!, out[j]! + 1);
      }
    }
    return out;
  };
  const up = runs(false);
  const down = runs(true);
  const longest = Math.max(0, ...up);
  const inARun = (i: number) => up[i]! + down[i]! - 1 === longest;
  const atStep = new Map<number, number>();
  for (const i of ranks.keys()) if (inARun(i)) atStep.set(up[i]!, (atStep.get(up[i]!) ?? 0) + 1);
  return new Set(ids.filter((_id, i) => !inARun(i) || atStep.get(up[i]!)! > 1));
}

/**
 * The tabs of one merged window that are still ours to move, and how many that are still open must
 * stay: now in a shared group (or the groups cannot be read), private, or moved or reordered by
 * hand since. `rollback` is the merge undoing its own half-done steps: a tab may then still be at home, and
 * may not be grouped or pinned as recorded yet, so only the other two apply.
 */
async function movable(
  api: ChromeApi,
  from: MergedWindow,
  targetId: number,
  rollback: boolean,
  moved: ReadonlySet<number>
): Promise<{ tabs: MergedTab[]; left: number; gone: number }> {
  const windows = rollback ? [targetId, from.place.id] : [targetId];
  const shared = new Map<number, Set<number> | undefined>();
  for (const id of windows) shared.set(id, await sharedGroupIdsOrUnknown(api, id));
  const open: Array<{ tab: MergedTab; now: Tab }> = [];
  for (const tab of from.tabs) {
    const now = await api.tabs.get(tab.id).catch(() => undefined);
    if (now) open.push({ tab, now });
  }
  const ours = open.filter(({ tab, now }) => {
    const here = shared.get(now.windowId);
    if (!here || now.incognito === true || inSharedGroup(now, here)) return false;
    if (rollback) return true;
    if (moved.has(tab.id)) return false;
    return (now.groupId ?? TAB_GROUP_ID_NONE) === tab.groupId && now.pinned === tab.pinned;
  });
  // A split the person has since made with a tab that stays is theirs: moving one pane ends it.
  const ids = new Set(ours.map((o) => o.tab.id));
  const all = await api.tabs.query({});
  const tabs = ours.filter((o) => {
    const partner = partnerOf(all, o.now);
    return !partner || ids.has(partner.id);
  });
  return {
    tabs: tabs.map((o) => o.tab),
    left: open.length - tabs.length,
    gone: from.tabs.length - open.length,
  };
}

/** Puts one merged window's tabs back. Closed tabs are skipped; see `movable` for the others. */
async function putBack(
  api: ChromeApi,
  from: MergedWindow,
  targetId: number,
  rollback: boolean,
  reorderedByHand: ReadonlySet<number>
): Promise<{ tabs: number; left: number; gone: number }> {
  const { tabs, left, gone } = await movable(api, from, targetId, rollback, reorderedByHand);
  if (tabs.length === 0) return { tabs: 0, left, gone };
  const splits = from.splits.filter((p) => p.every((id) => tabs.some((t) => t.id === id)));
  await unsplitAll(api, splits);
  let windowId = from.place.id;
  const alive = await api.windows.get(windowId).then(
    () => true,
    () => false
  );
  let seed: MergedTab | undefined;
  if (!alive) {
    seed = tabs.find((t) => !t.pinned && t.groupId === TAB_GROUP_ID_NONE) ?? (tabs[0] as MergedTab);
    windowId = (await api.windows.create({ tabId: seed.id, focused: false })).id;
  }
  const moved = new Set<number>();
  let pins = 0;
  for (const tab of tabs) {
    if (moved.has(tab.groupId)) continue;
    if (tab.pinned) {
      await api.tabs.move(tab.id, { windowId, index: pins++ });
      await api.tabs.update(tab.id, { pinned: true });
    } else if (tab.groupId !== TAB_GROUP_ID_NONE) {
      await regroup(api, from, tabs, tab.groupId, windowId);
      moved.add(tab.groupId);
    } else if (tab.id !== seed?.id) {
      await api.tabs.move(tab.id, { windowId, index: -1 });
    }
  }
  if (seed && !seed.pinned && seed.groupId === TAB_GROUP_ID_NONE) {
    await api.tabs.move(seed.id, { index: tabs.indexOf(seed) });
  }
  await splitAll(api, splits);
  const active = tabs.find((t) => t.active);
  if (active) await api.tabs.update(active.id, { active: true });
  await restorePlaces(api, [{ ...from.place, id: windowId }]);
  return { tabs: tabs.length, left, gone };
}

/** Sends a group back whole; rebuilds it (same title and colour) if it no longer exists as it was. */
async function regroup(
  api: ChromeApi,
  from: MergedWindow,
  tabs: readonly MergedTab[],
  groupId: number,
  windowId: number
): Promise<void> {
  const members = tabs.filter((t) => t.groupId === groupId).map((t) => t.id);
  const was = from.groups.find((g) => g.id === groupId);
  const exists = await api.tabGroups.get(groupId).then(
    () => true,
    () => false
  );
  let id = groupId;
  // A tab the person has added to the group since stays put, so the group cannot go as a whole.
  const whole = exists && (await api.tabs.query({ groupId })).every((t) => members.includes(t.id));
  if (whole) {
    await api.tabGroups.move(groupId, { windowId, index: -1 });
    // A member that became the new window's first tab left the group on the way.
    const out: number[] = [];
    for (const tab of members) if ((await api.tabs.get(tab)).groupId !== groupId) out.push(tab);
    if (out.length > 0) await api.tabs.group({ tabIds: out, groupId });
  } else {
    for (const tab of members) await api.tabs.move(tab, { windowId, index: -1 });
    id = await api.tabs.group({ tabIds: members, createProperties: { windowId } });
  }
  if (was) {
    await api.tabGroups
      .update(id, { title: was.title ?? '', color: was.color, collapsed: was.collapsed })
      .catch(() => undefined);
  }
}

/**
 * `left`: tabs that are still open and were deliberately not moved. `failed`: tabs of a window that
 * could not be put back which are still in the target. `gone`: closed, so there is nothing to move.
 */
export async function unmerge(
  api: ChromeApi,
  record: MergeRecord,
  { rollback = false }: { rollback?: boolean } = {}
): Promise<{ tabs: number; left: number; gone: number; failed: number; complete: boolean }> {
  let tabs = 0;
  let left = 0;
  let gone = 0;
  let failed = 0;
  let threw = false;
  // Read once, before anything moves.
  const moved = rollback
    ? new Set<number>()
    : reordered(record.order, await orderOf(api, record.targetId));
  for (const source of record.windows) {
    try {
      const r = await putBack(api, source, record.targetId, rollback, moved);
      tabs += r.tabs;
      left += r.left;
      gone += r.gone;
    } catch {
      threw = true;
      for (const tab of source.tabs) {
        const now = await api.tabs.get(tab.id).catch(() => undefined);
        if (now?.windowId === record.targetId) failed += 1;
      }
    }
  }
  return { tabs, left, gone, failed, complete: !threw && left === 0 };
}
