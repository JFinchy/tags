import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { activeSplitPanes } from '../layouts/panes';

/**
 * Lazy loading for tabs a restore (or an Undo) has just created (§7.14): they are created, and
 * once each one's URL has committed it is discarded, so 100 tabs do not mean 100 page loads.
 *
 * Real Chrome: a tab discarded BEFORE its navigation commits loses its URL and comes back blank
 * when clicked. So every discard waits for the URL to commit; a tab whose URL never commits (a
 * download, a hung server) is left loading rather than discarded. The waits run concurrently, and
 * an overall deadline bounds the whole batch: tabs still waiting at the deadline stay loaded.
 */

const COMMIT_POLL_MS = 40;
let commitPolls = 50;
/** How many tabs wait for their commit at once. */
export const COMMIT_CONCURRENCY = 6;

/** Tests with a fake that never commits a load turn the wait off (0) so they do not sit out the deadline. */
export function setCommitPolls(n: number): void {
  commitPolls = n;
}

/** `gone`: the tab was closed meanwhile (not a failure of ours). */
export type SettleOutcome = 'discarded' | 'loading' | 'gone';

export interface Settled {
  outcome: SettleOutcome;
  /** The tab after the discard (real Chrome gives it a new id), or the tab as it was. */
  tab: Tab;
}

async function committed(
  api: ChromeApi,
  tabId: number,
  deadlineAt: number
): Promise<'committed' | 'timeout' | 'gone'> {
  if (commitPolls === 0) return 'committed';
  for (let i = 0; i < commitPolls; i += 1) {
    let now: Tab | undefined;
    try {
      now = await api.tabs.get(tabId);
    } catch {
      return 'gone';
    }
    if (!now) return 'gone';
    if (now.url) return 'committed';
    if (i === commitPolls - 1 || Date.now() + COMMIT_POLL_MS > deadlineAt) break;
    await new Promise((r) => setTimeout(r, COMMIT_POLL_MS));
  }
  return 'timeout';
}

async function settleOne(
  api: ChromeApi,
  tab: Tab,
  deadlineAt: number,
  wanted?: (tab: Tab) => Promise<boolean>
): Promise<Settled> {
  const wait = await committed(api, tab.id, deadlineAt);
  if (wait === 'gone') return { outcome: 'gone', tab };
  if (wait === 'timeout') return { outcome: 'loading', tab };
  if (wanted && !(await wanted(tab))) return { outcome: 'loading', tab };
  try {
    return { outcome: 'discarded', tab: (await api.tabs.discard(tab.id)) ?? tab };
  } catch {
    // Chrome refused (the tab may be gone, or still starting): leave it loading.
    const alive = await api.tabs.get(tab.id).then(
      () => true,
      () => false
    );
    return { outcome: alive ? 'loading' : 'gone', tab };
  }
}

async function onScreenSplits(api: ChromeApi, tabs: readonly Tab[]): Promise<Set<number>> {
  const out = new Set<number>();
  for (const windowId of new Set(tabs.map((t) => t.windowId))) {
    for (const id of await activeSplitPanes(api, windowId).catch(() => [])) out.add(id);
  }
  return out;
}

/**
 * Discards each tab once its URL has committed. Results are in the order of `tabs`. Never throws.
 * `deadlineAt` is a `Date.now()` instant after which tabs that have not committed stay loaded.
 */
export async function discardWhenCommitted(
  api: ChromeApi,
  tabs: readonly Tab[],
  options: {
    deadlineAt?: number;
    concurrency?: number;
    /** Asked once the address is in: `false` leaves the tab loaded. */
    wanted?: (tab: Tab) => Promise<boolean>;
  } = {}
): Promise<Settled[]> {
  const deadlineAt = options.deadlineAt ?? Date.now() + 30_000;
  // Never unload a pane of the split that is on screen (§7.15).
  const shown = await onScreenSplits(api, tabs);
  const out: Settled[] = new Array(tabs.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < tabs.length; i = next++) {
      const tab = tabs[i] as Tab;
      out[i] = shown.has(tab.id)
        ? { outcome: 'loading', tab }
        : await settleOne(api, tab, deadlineAt, options.wanted);
    }
  };
  const width = Math.max(1, Math.min(options.concurrency ?? COMMIT_CONCURRENCY, tabs.length));
  await Promise.all(Array.from({ length: width }, worker));
  return out;
}
