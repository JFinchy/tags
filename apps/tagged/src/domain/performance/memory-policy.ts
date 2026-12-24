import { type BrowserWindow, SPLIT_VIEW_ID_NONE, type Tab } from '../../platform/chrome-api';
import type { FreeThreshold, TabBudget } from '../settings';
import { isStashableUrl } from '../stash/stash';
import type { Protection } from '../suspend/protect';

/**
 * The pure half of the memory and tab-load policy (§7.12): when is there pressure, which tabs may
 * be touched, and in what order. No I/O, so every branch is table-tested.
 *
 * Pressure is one of two things:
 *  - free memory below the threshold (`availableCapacity / capacity < threshold`, strictly);
 *  - a normal window holding more LOADED tabs than its budget. Suspended (discarded) tabs cost
 *    almost nothing and do not count: otherwise "suspend" could never bring a window back to its
 *    budget and every check would suspend more.
 *
 * A candidate is any tab except the exemptions in `candidateExemption`. They are ordered "suspend
 * first" sites first, then the longest idle (the Shelf idle rule), then by id so the order is stable.
 */

/** Tabs acted on per memory check while the reading has not recovered. */
export const MEMORY_STEP = 5;

export interface MemoryInfo {
  capacity: number;
  availableCapacity: number;
}

/**
 * Available / capacity, or undefined when there is no reading. Exactly 0 free is one of those: a
 * running browser never has none, and acting on it would take tabs on a failed reading.
 */
export function freeFraction(info: MemoryInfo | undefined): number | undefined {
  if (!info || !(info.capacity > 0) || !(info.availableCapacity > 0)) return undefined;
  return Math.min(1, info.availableCapacity / info.capacity);
}

/** Free memory strictly below the threshold. `off` and an unreadable reading are never pressure. */
export function memoryPressure(info: MemoryInfo | undefined, threshold: FreeThreshold): boolean {
  if (threshold === 'off') return false;
  const free = freeFraction(info);
  return free !== undefined && free < threshold;
}

export type Exemption =
  | 'pinned'
  | 'audible'
  | 'active'
  | 'private'
  | 'keep-loaded'
  | 'discarded'
  | 'unsupported-url'
  | 'pending-close'
  | 'incognito'
  | 'loading'
  | 'split'
  | Protection;

export interface ExemptionContext {
  /** A site rule makes this page private (§7.16 rule 5). */
  private: boolean;
  /** The site's memory rule is `keep-loaded`. */
  keepLoaded: boolean;
  /** A close-journal row exists for this tab. */
  pendingClose: boolean;
  /** `splitViewId`s that have an active pane: both panes of those are left alone. */
  activeSplitIds: ReadonlySet<number>;
  /** A sign of a call or other activity (`suspend/protect.ts`). */
  protection?: Protection | undefined;
}

export const isDiscarded = (tab: Tab): boolean =>
  tab.discarded === true || tab.status === 'unloaded';

/** Whether the tab is a pane of a split view (Chrome 140+); false when the browser has none (rule 10). */
export function splitViewIdOf(tab: Tab): number | undefined {
  const id = tab.splitViewId;
  return typeof id === 'number' && id !== SPLIT_VIEW_ID_NONE ? id : undefined;
}

/** The `splitViewId`s that have an active pane, for `ExemptionContext`. */
export function activeSplitIds(tabs: readonly Tab[]): Set<number> {
  const out = new Set<number>();
  for (const t of tabs) {
    const id = splitViewIdOf(t);
    if (t.active && id !== undefined) out.add(id);
  }
  return out;
}

/**
 * The reason this tab must not be touched by a memory or low-power action, or undefined when it
 * may be. The brief's list (pinned, audible, active, private, keep-loaded, already discarded,
 * not http(s), a pending close) plus the same guards Shelf has: a private window, a tab still
 * loading, and both panes of an active split.
 */
export function candidateExemption(tab: Tab, ctx: ExemptionContext): Exemption | undefined {
  if (ctx.private) return 'private';
  if (ctx.keepLoaded) return 'keep-loaded';
  if (tab.pinned) return 'pinned';
  if (tab.audible === true) return 'audible';
  if (tab.active) return 'active';
  if (isDiscarded(tab)) return 'discarded';
  if (!isStashableUrl(tab.url)) return 'unsupported-url';
  if (ctx.pendingClose) return 'pending-close';
  if (tab.incognito === true) return 'incognito';
  if (tab.status === 'loading') return 'loading';
  const split = splitViewIdOf(tab);
  if (split !== undefined && ctx.activeSplitIds.has(split)) return 'split';
  return ctx.protection;
}

export interface Candidate {
  tab: Tab;
  /** How long the tab has sat unused (the Shelf idle rule), ms. */
  idleMs: number;
  /** The site's memory rule is `suspend-first`. */
  suspendFirst: boolean;
  /** The page carries a tag that still exists. */
  tagged: boolean;
  /** The site's Shelf rule is `never`: suspended or flagged like any other, never closed. */
  neverShelve?: boolean;
}

/** `suspend-first` sites first, then the longest idle, then the lowest id (a stable order). */
export function orderCandidates<T extends Candidate>(list: readonly T[]): T[] {
  return [...list].sort(
    (a, b) =>
      Number(b.suspendFirst) - Number(a.suspendFirst) || b.idleMs - a.idleMs || a.tab.id - b.tab.id
  );
}

export interface WindowLoad {
  windowId: number;
  /** Loaded (not suspended) tabs in the window. */
  loaded: number;
  budget: number;
  /** How many loaded tabs must go to get back to the budget. */
  excess: number;
}

/**
 * The normal windows over `budget`. Only `normal` windows count (a popup or devtools window has no
 * budget), and private-window tabs are not Tagged's to count.
 */
export function windowsOverBudget(
  tabs: readonly Tab[],
  windows: readonly BrowserWindow[],
  budget: TabBudget
): WindowLoad[] {
  if (budget === 'off') return [];
  const normal = new Set(
    windows.filter((w) => w.type === 'normal' && w.incognito !== true).map((w) => w.id)
  );
  const loaded = new Map<number, number>();
  for (const t of tabs) {
    if (!normal.has(t.windowId) || t.incognito === true || isDiscarded(t)) continue;
    loaded.set(t.windowId, (loaded.get(t.windowId) ?? 0) + 1);
  }
  return [...loaded]
    .filter(([, n]) => n > budget)
    .map(([windowId, n]) => ({ windowId, loaded: n, budget, excess: n - budget }))
    .sort((a, b) => a.windowId - b.windowId);
}

export type PickReason = 'memory' | 'budget';

export interface Pick {
  tab: Tab;
  reasons: PickReason[];
}

/**
 * Which candidates to act on this check.
 *  - Budget: per over-budget window, the first `excess` candidates of that window.
 *  - Memory: the first `step` candidates overall, while there is pressure. `step` is passed as 0
 *    for checks that must not take a memory step (a new tab, the CPU watch).
 * The two are independent and their union is returned; a tab chosen for both carries both
 * reasons. `candidates` must already be ordered.
 *
 * `counts` says which candidates count toward `excess` and `step` (default: all). The
 * shelve-untagged action passes "can be closed": a tagged tab in the walk is still returned (it is
 * flagged) but does not use up the step, or the same five tagged tabs would sit at the front of the
 * order every check and no untagged tab would ever be reached.
 */
export function pickCandidates(
  candidates: readonly Candidate[],
  over: readonly WindowLoad[],
  pressure: boolean,
  step: number,
  counts: (c: Candidate) => boolean = () => true
): Pick[] {
  const picked = new Map<number, Pick>();
  const add = (c: Candidate, reason: PickReason) => {
    const existing = picked.get(c.tab.id);
    if (existing) {
      if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
    } else picked.set(c.tab.id, { tab: c.tab, reasons: [reason] });
  };
  const walk = (list: readonly Candidate[], quota: number, reason: PickReason) => {
    let used = 0;
    for (const c of list) {
      if (used >= quota) break;
      add(c, reason);
      if (counts(c)) used += 1;
    }
  };
  for (const w of over) {
    walk(
      candidates.filter((c) => c.tab.windowId === w.windowId),
      w.excess,
      'budget'
    );
  }
  if (pressure && step > 0) walk(candidates, step, 'memory');
  return [...picked.values()];
}
