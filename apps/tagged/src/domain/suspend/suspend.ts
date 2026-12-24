import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { activeSplitPanes } from '../layouts/panes';
import type { SiteLookup } from '../sites/registry';
import { isStashableUrl } from '../stash/stash';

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
  | 'keep-loaded';

export interface SuspendedTab {
  tabId: number;
  /** The id after the discard (differs from `tabId` when Chrome swapped the tab). */
  newTabId: number;
}

export interface SuspendResult {
  suspended: SuspendedTab[];
  skipped: Array<{ tabId: number; reason: SuspendSkipReason }>;
}

export interface SuspendOptions {
  /** Discard audible tabs too (the sound stops). Default false. */
  forceAudible?: boolean;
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
    try {
      tab = await api.tabs.get(tabId);
    } catch {
      result.skipped.push({ tabId, reason: 'closed' });
      continue;
    }
    const reason =
      suspendSkipReason(tab, forceAudible) ??
      // Both panes of the split on screen are in use (§7.15).
      ((await activeSplitPanes(api, tab.windowId).catch((): number[] => [])).includes(tabId)
        ? 'split'
        : undefined) ??
      (options.hold?.(tab) ? 'keep-loaded' : undefined);
    if (reason) {
      result.skipped.push({ tabId, reason });
      continue;
    }
    try {
      const discarded = await api.tabs.discard(tabId);
      if (!discarded) {
        result.skipped.push({ tabId, reason: 'refused' });
        continue;
      }
      result.suspended.push({ tabId, newTabId: discarded.id });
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
};

/** One line for a toast: `Suspended 3 tabs · skipped 2 (1 playing audio, 1 the active tab)`. */
export function summariseSuspend(r: SuspendResult): string {
  const n = r.suspended.length;
  const head = n === 0 ? 'Suspended nothing' : `Suspended ${n} tab${n === 1 ? '' : 's'}`;
  if (r.skipped.length === 0) return head;
  const counts = new Map<SuspendSkipReason, number>();
  for (const s of r.skipped) counts.set(s.reason, (counts.get(s.reason) ?? 0) + 1);
  const parts = [...counts].map(([reason, c]) => `${c} ${SKIP_TEXT[reason]}`);
  return `${head} · skipped ${r.skipped.length} (${parts.join(', ')})`;
}
