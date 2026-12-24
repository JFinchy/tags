import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { activeSplitPanes } from '../layouts/panes';
import type { SiteLookup } from '../sites/registry';
import { isStashableUrl } from '../stash/stash';
import { isLikelyCall, type Protection, type ProtectionCheck, readProtection } from './protect';

/**
 * Manual suspend (reset proposal §3.8 "Manual suspend button"): `tabs.discard`, which unloads a
 * tab's content from memory but leaves it in the tab strip (it reloads when activated).
 *
 * What real Chrome does (contract suite, Chrome 143): discarding a background tab returns a NEW
 * tab with a different id and fires `tabs.onReplaced`; an already-discarded tab rejects; and
 * Chrome (headless at least) will happily discard the ACTIVE tab, so this module refuses to ask.
 *
 * Skipped, each with a reason (a skipped tab is reported, never an error):
 *  - `active`: the visible tab of its window. Discarding it would blank the page the user is on.
 *  - `already-suspended`: nothing to do.
 *  - `unsupported-url`: not http(s) (new-tab page, chrome:// pages, extension pages, no URL).
 *  - `audible`: discarding kills the sound. Skipped unless `forceAudible` is set.
 *  - `closed`: gone before or during the call (a close mid-call is a normal race, not a failure).
 *  - `refused`: the tab exists but Chrome would not discard it.
 *  - `keep-loaded`: the caller's `hold` said so (a Sites rule). Only bulk suspends pass it: a tab
 *    the person picked is suspended whatever its site says.
 *  - with `automatic` (nobody picked the tab): `pinned`, `loading`, and the signs of a call or
 *    other activity in `protect.ts`. With `keepCalls` (asked for in bulk, so no warning can come
 *    first): only the signs of a call. By hand the rest are suspended, and counted in `atRisk`.
 *
 * The replacement id is reported (`newTabId`), so callers can follow the tab. MRU re-points its own
 * order from `onReplaced`; Shelf's first-seen map is re-keyed by the Shelf listener (and here, by
 * the caller's `onReplaced` hook, so it is done by the time the call returns).
 */

export type SuspendSkipReason =
  | 'active'
  | 'already-suspended'
  | 'unsupported-url'
  | 'audible'
  | 'closed'
  | 'refused'
  | 'split'
  | 'keep-loaded'
  | 'pinned'
  | 'loading'
  | Protection;

export interface SuspendedTab {
  tabId: number;
  /** The id after the discard (differs from `tabId` when Chrome swapped the tab). */
  newTabId: number;
}

export interface SuspendResult {
  suspended: SuspendedTab[];
  skipped: Array<{ tabId: number; reason: SuspendSkipReason }>;
  /** Suspended by hand although it showed signs of a call or unsent text. */
  atRisk?: number;
}

/** `automatic`: nobody picked these tabs, so leave anything that may be busy (needs the clock). */
export type SuspendOptions = BaseSuspendOptions &
  (
    | { automatic?: false; keepCalls?: false; now?: () => number }
    | { automatic?: boolean; keepCalls?: boolean; now: () => number }
  );

interface BaseSuspendOptions {
  /** Discard audible tabs too (the sound stops). Default false. */
  forceAudible?: boolean;
  /** Site rules, so "Suspend first" can win over the guesses in `protect.ts`. */
  sites?: Pick<SiteLookup, 'resolve'>;
  /** Leave this tab loaded. Asked just before the discard, so a new rule counts. */
  hold?: (tab: Tab) => boolean;
  /** Called for each tab whose id changed, before `suspendTabs` resolves. */
  onReplaced?: (oldId: number, newId: number) => Promise<void> | void;
}

/** Whether a Sites rule says to keep this tab loaded, where it is or where it is going. */
export function keptByRule(sites: Pick<SiteLookup, 'resolve'>, tab: Tab): boolean {
  return [tab.url, tab.pendingUrl].some(
    (url) => !!url && sites.resolve(url).fields.memory === 'keep-loaded'
  );
}

const isDiscarded = (tab: Tab): boolean => tab.discarded === true || tab.status === 'unloaded';

/** The reason a tab must not be discarded, or undefined when it may be. */
export function suspendSkipReason(tab: Tab, forceAudible: boolean): SuspendSkipReason | undefined {
  if (tab.active) return 'active';
  if (isDiscarded(tab)) return 'already-suspended';
  if (!isStashableUrl(tab.url || tab.pendingUrl)) return 'unsupported-url';
  if (tab.audible === true && !forceAudible) return 'audible';
  return undefined;
}

/** The signs that a discard may cost a call or unsent text (a PDF or another's flag do not). */
const MAY_HOLD_WORK: ReadonlySet<Protection> = new Set([
  'call-site',
  'chat',
  'recent-sound',
  'changed',
]);

/** Why a tab nobody picked is left loaded, beyond what a tab picked by hand is. */
function automaticSkipReason(
  tab: Tab,
  sign: Protection | undefined
): SuspendSkipReason | undefined {
  if (tab.pinned) return 'pinned';
  if (tab.status === 'loading') return 'loading';
  return sign;
}

/** Suspends each distinct id in `tabIds` (duplicates are ignored). Never rejects for a single tab. */
export async function suspendTabs(
  api: ChromeApi,
  tabIds: readonly number[],
  options: SuspendOptions = {}
): Promise<SuspendResult> {
  const result: SuspendResult = { suspended: [], skipped: [] };
  const forceAudible = options.forceAudible === true;
  for (const tabId of new Set(tabIds)) {
    let tab: Tab;
    let check: ProtectionCheck | undefined;
    let split: boolean;
    try {
      const { windowId } = await api.tabs.get(tabId);
      // Both panes of the split on screen are in use (§7.15).
      split = (await activeSplitPanes(api, windowId).catch((): number[] => [])).includes(tabId);
      // Read per tab, not once: a run of discards takes long enough for a call to start.
      check = options.now ? await readProtection(api, options.now, options.sites) : undefined;
      // The tab itself last: it may have been switched to while the rest was read.
      tab = await api.tabs.get(tabId);
    } catch {
      result.skipped.push({ tabId, reason: 'closed' });
      continue;
    }
    const sign = check?.(tab);
    const reason =
      suspendSkipReason(tab, forceAudible) ??
      (split ? 'split' : undefined) ??
      (options.hold?.(tab) ? 'keep-loaded' : undefined) ??
      (options.automatic ? automaticSkipReason(tab, sign) : undefined) ??
      (options.keepCalls && isLikelyCall(sign) ? sign : undefined);
    if (reason) {
      result.skipped.push({ tabId, reason });
      continue;
    }
    const risky = tab.audible === true || (sign !== undefined && MAY_HOLD_WORK.has(sign));
    try {
      const discarded = await api.tabs.discard(tabId);
      if (!discarded) {
        result.skipped.push({ tabId, reason: 'refused' });
        continue;
      }
      result.suspended.push({ tabId, newTabId: discarded.id });
      if (risky) result.atRisk = (result.atRisk ?? 0) + 1;
      if (discarded.id !== tabId) await options.onReplaced?.(tabId, discarded.id);
    } catch {
      // Closed between the check and the call, or Chrome refused. Tell them apart by asking.
      const stillThere = await api.tabs.get(tabId).then(
        () => true,
        () => false
      );
      result.skipped.push({ tabId, reason: stillThere ? 'refused' : 'closed' });
    }
  }
  return result;
}

const SKIP_TEXT: Record<SuspendSkipReason, string> = {
  active: 'the active tab',
  'already-suspended': 'already suspended',
  'unsupported-url': 'not a web page',
  audible: 'playing audio',
  closed: 'already closed',
  refused: 'Chrome declined',
  split: 'in the split view on screen',
  'keep-loaded': 'kept loaded by a Sites rule',
  pinned: 'pinned',
  loading: 'still loading',
  'call-site': 'on a meeting site',
  chat: 'on a chat or mail site, used lately',
  pdf: 'a PDF',
  'recent-sound': 'played sound lately',
  changed: 'changed lately',
  'other-extension': 'kept loaded by another extension',
};

/** One line for a toast: `Suspended 3 tabs · skipped 2 (1 playing audio, 1 the active tab)`. */
export function summariseSuspend(r: SuspendResult): string {
  const n = r.suspended.length;
  const done = n === 0 ? 'Suspended nothing' : `Suspended ${n} tab${n === 1 ? '' : 's'}`;
  const head = r.atRisk
    ? `${done} · ${r.atRisk} may have been in a call or held unsent text`
    : done;
  if (r.skipped.length === 0) return head;
  const counts = new Map<SuspendSkipReason, number>();
  for (const s of r.skipped) counts.set(s.reason, (counts.get(s.reason) ?? 0) + 1);
  const parts = [...counts].map(([reason, c]) => `${c} ${SKIP_TEXT[reason]}`);
  return `${head} · skipped ${r.skipped.length} (${parts.join(', ')})`;
}
