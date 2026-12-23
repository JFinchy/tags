import { TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import type { ShelfSettings } from '../settings';
import { SHELF_FAST_MS, SHELF_SLOW_MS, type ShelfOverride } from '../sites/types';
import { isStashableUrl } from '../stash/stash';

/**
 * The Shelf decision for one tab: a pure function of the tab, what Tagged knows about it, the
 * settings and the clock (reset proposal §3.8, §7.16 rules 2 and 3). No I/O, so every branch is
 * table-tested.
 *
 * Rules:
 *  - Exempt (always `keep`): pinned, audible, the active tab of any window, a tab in a tab group
 *    (grouped tabs shelve as a unit in M2b, so M2 never shelves them), a non-http(s) URL, a tab
 *    still loading, a tab with a pending close-journal row, a tab in an incognito window.
 *  - Idle = `now - max(lastAccessed, ourLastActivated, ourFirstSeen)`. A tab we have never seen
 *    has no `firstSeen`, so the baseline is `now` and it can't shelve on first sight.
 *    Non-finite and non-positive timestamps count as missing.
 *  - A tagged page (at least one surviving tag) uses `taggedIdleMs` (`null` = never); an
 *    untagged one uses `untaggedIdleMs`.
 *  - `shelve` when `now >= shelvesAt`; `warn` when it is within `warnLeadMs`. A clock that went
 *    backwards (`now` before the baseline) pushes `shelvesAt` out, so it can only keep or warn.
 */

export type ShelfAction = 'keep' | 'warn' | 'shelve';

export type ShelfReason =
  | 'pinned'
  | 'audible'
  | 'active'
  | 'grouped'
  | 'unsupported-url'
  | 'loading'
  | 'pending-close'
  | 'incognito'
  | 'private'
  | 'never'
  | 'not-idle'
  | 'warning'
  | 'idle';

export interface ShelfContext {
  /** The page has at least one surviving tag. */
  tagged: boolean;
  /** A close-journal row already exists for this tab. */
  hasPendingClose: boolean;
  /** When Tagged last saw this tab activated (ms), if it ever did. */
  lastActivated?: number;
  /** When Tagged first saw this tab (ms). */
  firstSeen?: number;
  /** A site rule makes this page private (§7.16 rule 5): never shelved. */
  private?: boolean;
  /** A site rule's Shelf setting: `fast` (2 h), `slow` (3 d) or `never` replace the idle thresholds. */
  shelfOverride?: ShelfOverride;
}

export interface ShelfDecision {
  action: ShelfAction;
  /** When the tab shelves (idle baseline + threshold). Absent for exempt and never-shelve tabs. */
  shelvesAt?: number;
  reason: ShelfReason;
}

const usable = (ms: number | undefined): ms is number =>
  typeof ms === 'number' && Number.isFinite(ms) && ms > 0;

/** The latest moment the tab is known to have been in use. `now` when nothing is known. */
export function idleBaseline(tab: Tab, ctx: ShelfContext, now: number): number {
  let latest = Number.NEGATIVE_INFINITY;
  for (const t of [tab.lastAccessed, ctx.lastActivated, ctx.firstSeen]) {
    if (usable(t) && t > latest) latest = t;
  }
  return Number.isFinite(latest) ? latest : now;
}

function exemption(tab: Tab, ctx: ShelfContext): ShelfReason | undefined {
  if (ctx.private === true) return 'private';
  if (tab.pinned) return 'pinned';
  if (tab.audible === true) return 'audible';
  if (tab.active) return 'active';
  if (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE) return 'grouped';
  if (!isStashableUrl(tab.url)) return 'unsupported-url';
  if (tab.status === 'loading') return 'loading';
  if (ctx.hasPendingClose) return 'pending-close';
  if (tab.incognito === true) return 'incognito';
  return undefined;
}

/**
 * The idle time after which this tab shelves; `null` = never. A site rule's `fast` / `slow` / `never`
 * wins over the settings (and over the tagged / untagged split); `default` and no rule use them.
 */
export function idleThreshold(ctx: ShelfContext, settings: ShelfSettings): number | null {
  switch (ctx.shelfOverride) {
    case 'never':
      return null;
    case 'fast':
      return SHELF_FAST_MS;
    case 'slow':
      return SHELF_SLOW_MS;
    default:
      return ctx.tagged ? settings.taggedIdleMs : settings.untaggedIdleMs;
  }
}

export function shelfDecision(
  tab: Tab,
  ctx: ShelfContext,
  settings: ShelfSettings,
  now: number
): ShelfDecision {
  const exempt = exemption(tab, ctx);
  if (exempt) return { action: 'keep', reason: exempt };

  const threshold = idleThreshold(ctx, settings);
  if (threshold === null) return { action: 'keep', reason: 'never' };

  const shelvesAt = idleBaseline(tab, ctx, now) + threshold;
  if (now >= shelvesAt) return { action: 'shelve', shelvesAt, reason: 'idle' };
  if (shelvesAt - now <= settings.warnLeadMs) {
    return { action: 'warn', shelvesAt, reason: 'warning' };
  }
  return { action: 'keep', shelvesAt, reason: 'not-idle' };
}
