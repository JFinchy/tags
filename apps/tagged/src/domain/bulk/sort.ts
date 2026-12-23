import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { sharedGroupIdsOrUnknown } from '../groups/shared';
import { groupOf, siteKey, tabUrl } from './plan';

/**
 * "Sort tabs by site" (§3.8). Within one window, by site and then title; stable (equal tabs keep
 * their order). Pinned tabs stay first, untouched. A tab group moves as a BLOCK, its members in
 * their own order, and is placed by its FIRST tab's site and title (the group is a unit, so
 * there is no meaningful "site of a group"; this keeps `github` tabs next to a group that starts
 * with one). The result has no gaps and no tab leaves the window.
 *
 * Fewest moves: the units (an ungrouped tab, or a whole group) that already sit in sorted
 * relative order (a longest increasing subsequence) are not touched; every other unit costs one
 * `tabs.move` (or `tabGroups.move` for a group).
 */

export interface SortUnit {
  /** The group id, or undefined for a single ungrouped tab. */
  groupId?: number;
  tabIds: number[];
  site: string;
  title: string;
  /** Position among the units, for stability. */
  order: number;
}

export interface SortMove {
  /** A tab id, or a group id when `group` is set. */
  id: number;
  group: boolean;
  /** The index the unit's first tab ends at (indexes count the tabs outside the unit). */
  index: number;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function sortUnits(tabs: readonly Tab[]): { pinned: number; units: SortUnit[] } {
  const ordered = [...tabs].sort((a, b) => a.index - b.index);
  const pinned = ordered.filter((t) => t.pinned).length;
  const units: SortUnit[] = [];
  for (const tab of ordered.slice(pinned)) {
    const gid = groupOf(tab);
    const last = units.at(-1);
    if (gid !== undefined && last?.groupId === gid) {
      last.tabIds.push(tab.id);
      continue;
    }
    units.push({
      ...(gid === undefined ? {} : { groupId: gid }),
      tabIds: [tab.id],
      site: siteKey(tabUrl(tab)),
      title: tab.title ?? '',
      order: units.length,
    });
  }
  return { pinned, units };
}

export const compareUnits = (a: SortUnit, b: SortUnit): number =>
  collator.compare(a.site, b.site) || collator.compare(a.title, b.title) || a.order - b.order;

/** Indexes (into `ranks`) of a longest strictly increasing subsequence. */
export function longestIncreasing(ranks: readonly number[]): Set<number> {
  const tails: number[] = []; // index into ranks of the smallest tail of each length
  const prev: number[] = new Array(ranks.length).fill(-1);
  for (let i = 0; i < ranks.length; i += 1) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((ranks[tails[mid] as number] as number) < (ranks[i] as number)) lo = mid + 1;
      else hi = mid;
    }
    prev[i] = lo > 0 ? (tails[lo - 1] as number) : -1;
    tails[lo] = i;
  }
  const out = new Set<number>();
  for (
    let at = tails.length > 0 ? (tails.at(-1) as number) : -1;
    at >= 0;
    at = prev[at] as number
  ) {
    out.add(at);
  }
  return out;
}

/**
 * The moves that turn the current order into the sorted one, in the order to perform them.
 * A SHARED group (`shared`) is a barrier: it never moves and nothing moves across it. The
 * unpinned tabs on each side of it are sorted as separate runs, so every other tab keeps its side.
 */
export function planSort(
  tabs: readonly Tab[],
  shared: ReadonlySet<number> = new Set()
): SortMove[] {
  const { pinned, units } = sortUnits(tabs);
  const moves: SortMove[] = [];
  let offset = pinned;
  let run: SortUnit[] = [];
  const flush = () => {
    moves.push(...planRun(run, offset));
    offset += run.reduce((n, u) => n + u.tabIds.length, 0);
    run = [];
  };
  for (const unit of units) {
    if (unit.groupId !== undefined && shared.has(unit.groupId)) {
      flush();
      offset += unit.tabIds.length;
    } else {
      run.push(unit);
    }
  }
  flush();
  return moves;
}

function planRun(units: readonly SortUnit[], base: number): SortMove[] {
  const target = [...units].sort(compareUnits);
  const rank = new Map(target.map((u, i) => [u, i]));
  const keep = longestIncreasing(units.map((u) => rank.get(u) as number));
  const keepUnits = new Set([...keep].map((i) => units[i] as SortUnit));
  const current = [...units];
  const moves: SortMove[] = [];
  for (const [p, unit] of target.entries()) {
    if (keepUnits.has(unit)) continue;
    const without = current.filter((u) => u !== unit);
    // Just after the unit that precedes it in the sorted order (it is placed already), or first.
    const before = p === 0 ? -1 : without.indexOf(target[p - 1] as SortUnit);
    const at = before + 1;
    const index = base + without.slice(0, at).reduce((n, u) => n + u.tabIds.length, 0);
    without.splice(at, 0, unit);
    current.splice(0, current.length, ...without);
    moves.push(
      unit.groupId === undefined
        ? { id: unit.tabIds[0] as number, group: false, index }
        : { id: unit.groupId, group: true, index }
    );
  }
  return moves;
}

export type SortResult =
  | { status: 'sorted'; tabs: number; moves: number }
  | { status: 'already-sorted'; tabs: number }
  /** The window kept changing under the sort (a tab opened, closed or was dragged); it stopped. */
  | { status: 'interrupted'; moves: number }
  | { status: 'failed'; error: string };

/** One tab as the sort sees it: enough to notice that something else moved or regrouped it. */
interface Slot {
  id: number;
  group: number | undefined;
  pinned: boolean;
}

const slotsOf = (tabs: readonly Tab[]): Slot[] =>
  [...tabs]
    .sort((a, b) => a.index - b.index)
    .map((t) => ({ id: t.id, group: groupOf(t), pinned: t.pinned }));

const sameSlots = (a: readonly Slot[], b: readonly Slot[]): boolean =>
  a.length === b.length &&
  a.every((s, i) => s.id === b[i]?.id && s.group === b[i]?.group && s.pinned === b[i]?.pinned);

/** The window after `move`, as the browser will have it (a group moves with all its tabs). */
function afterMove(slots: readonly Slot[], move: SortMove): Slot[] {
  const moving = slots.filter((s) => (move.group ? s.group === move.id : s.id === move.id));
  const rest = slots.filter((s) => !moving.includes(s));
  rest.splice(move.index, 0, ...moving);
  return rest;
}

/**
 * Sorts one window. Before EVERY move the window is read again and compared with what the plan
 * expects at that point; a tab that opened, closed or was dragged meanwhile makes the planned
 * index wrong (and a stale index can land inside a group, which would pull the tab into it). On
 * a mismatch the sort re-plans once from the live window; a second mismatch stops it.
 */
export async function sortWindowBySite(api: ChromeApi, windowId: number): Promise<SortResult> {
  try {
    // Shared groups stay where they are; if they cannot be listed, nothing is sorted.
    let shared = await sharedGroupIdsOrUnknown(api, windowId);
    if (shared === undefined) return { status: 'failed', error: 'Could not read the tab groups' };
    let tabs = await api.tabs.query({ windowId });
    let moves = planSort(tabs, shared);
    if (moves.length === 0) return { status: 'already-sorted', tabs: tabs.length };
    let expected = slotsOf(tabs);
    let replanned = false;
    let done = 0;
    for (let i = 0; i < moves.length; ) {
      const live = await api.tabs.query({ windowId });
      if (!sameSlots(slotsOf(live), expected)) {
        if (replanned) return { status: 'interrupted', moves: done };
        replanned = true;
        tabs = live;
        shared = await sharedGroupIdsOrUnknown(api, windowId);
        if (shared === undefined) return { status: 'interrupted', moves: done };
        moves = planSort(live, shared);
        expected = slotsOf(live);
        i = 0;
        continue;
      }
      tabs = live;
      const m = moves[i] as SortMove;
      if (m.group) await api.tabGroups.move(m.id, { index: m.index });
      else await api.tabs.move(m.id, { index: m.index });
      expected = afterMove(expected, m);
      done += 1;
      i += 1;
    }
    return { status: 'sorted', tabs: tabs.length, moves: done };
  } catch (e) {
    return { status: 'failed', error: e instanceof Error ? e.message : String(e) };
  }
}
