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
 *  - Exempt (always `keep`): pinned, audible, busy (the signs of a call or of activity that
 *    automatic suspending also respects: closing is worse than unloading), the active tab of any window, a tab in a tab group
 *    (unless `groupPolicy` says grouped tabs are fair game: the `tab` mode and `groupDecision`), a
 *    tab in a SHARED group (never, in any mode), a non-http(s) URL, a tab still loading, a tab with
 *    a pending close-journal row, a tab in an incognito window.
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
  | 'busy'
  | 'active'
  | 'grouped'
  | 'shared'
  | 'unsupported-url'
  | 'loading'
  | 'pending-close'
  | 'incognito'
  | 'private'
  | 'never'
  | 'kept'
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
  /** The person said "Keep open". */
  kept?: boolean;
  /** It may be in a call, or is doing something (`suspend/protect.ts`). */
  busy?: boolean;
  /** The tab sits in a shared Chrome tab group: never shelved (§7.11). */
  sharedGroup?: boolean;
  /**
   * `tab`: a grouped tab counts like any other (the `shelf.groups: 'tab'` mode, and the per-member
   * checks of a group decision). Absent: a grouped tab is exempt (`never` mode, M2's behaviour).
   */
  groupPolicy?: 'tab';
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
  if (ctx.kept === true) return 'kept';
  if (tab.audible === true) return 'audible';
  if (ctx.busy === true) return 'busy';
  if (tab.active) return 'active';
  if (ctx.sharedGroup === true) return 'shared';
  if (ctx.groupPolicy !== 'tab' && tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE) {
    return 'grouped';
  }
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

/** One tab of a group, with what Tagged knows about it (its own context, minus the group's tag state). */
export interface GroupMember {
  tab: Tab;
  ctx: ShelfContext;
}

export interface GroupVerdict {
  decision: ShelfDecision;
  /** When the group was last in use (its newest member), or `now` when nothing is known. For display. */
  baseline: number;
}

/**
 * The Shelf decision for a whole tab group (§7.11, `shelf.groups: 'unit'`). Pure.
 *
 *  - ANY exempt member keeps the whole group: pinned, audible, active, loading, a pending close,
 *    private (site rule or window), a page that is not http(s), or a shared group.
 *  - Idle time is measured from the group's most recently used tab: the newest
 *    `max(lastAccessed, ourLastActivated, firstSeen)` across the members. A member Tagged knows
 *    nothing about counts as used `now`, so a group is never shelved on first sight.
 *  - A group counts as TAGGED when any member's page is tagged, so the tagged threshold applies to
 *    the members that have no site override.
 *  - Site overrides: the most conservative one wins, the LONGEST idle time, and `never` beats all.
 */
export function groupDecision(
  members: readonly GroupMember[],
  settings: ShelfSettings,
  now: number
): GroupVerdict {
  if (members.length === 0)
    return { decision: { action: 'keep', reason: 'not-idle' }, baseline: now };
  const tagged = members.some((m) => m.ctx.tagged);
  const ctxs = members.map((m): ShelfContext => ({ ...m.ctx, tagged, groupPolicy: 'tab' }));
  const baseline = Math.max(
    ...members.map((m, i) => idleBaseline(m.tab, ctxs[i] as ShelfContext, now))
  );
  for (const [i, m] of members.entries()) {
    const exempt = exemption(m.tab, ctxs[i] as ShelfContext);
    if (exempt) return { decision: { action: 'keep', reason: exempt }, baseline };
  }
  let threshold = 0;
  for (const ctx of ctxs) {
    const t = idleThreshold(ctx, settings);
    if (t === null) return { decision: { action: 'keep', reason: 'never' }, baseline };
    threshold = Math.max(threshold, t);
  }
  const shelvesAt = baseline + threshold;
  if (now >= shelvesAt)
    return { decision: { action: 'shelve', shelvesAt, reason: 'idle' }, baseline };
  if (shelvesAt - now <= settings.warnLeadMs) {
    return { decision: { action: 'warn', shelvesAt, reason: 'warning' }, baseline };
  }
  return { decision: { action: 'keep', shelvesAt, reason: 'not-idle' }, baseline };
}
