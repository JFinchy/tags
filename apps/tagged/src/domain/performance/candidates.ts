import type { BrowserWindow, ChromeApi, Tab } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import type { TaggedDb } from '../db';
import type { MruTracker } from '../mru';
import { workCollapseOptions } from '../settings';
import type { ShelfDeps } from '../shelf';
import { idleBaseline } from '../shelf/decide';
import { isTaggedUrl } from '../shelf/evaluate';
import type { SiteLookup } from '../sites/registry';
import { keptByRule, type ProtectionCheck, readActivity, readProtection } from '../suspend';
import {
  activeSplitIds,
  type Candidate,
  candidateExemption,
  type Exemption,
  type ExemptionContext,
  orderCandidates,
} from './memory-policy';

/** What the performance code needs from the worker. Everything is injected, so tests use the fakes. */
export interface PerformanceDeps {
  /** Told of each tab it closes, for History. */
  onShelved?: ShelfDeps['onShelved'];
  api: ChromeApi;
  db: TaggedDb;
  mru: Pick<MruTracker, 'activations' | 'flush'> & Partial<Pick<MruTracker, 'kept'>>;
  locks: LockManager;
  now: () => number;
  sites: SiteLookup;
  /** `chrome-extension://<id>`: Tagged's own pages are left out of the safety snapshot. */
  extensionOrigin?: string;
  /** Follow a tab id swapped by a discard (Shelf's first-seen map). Called before the suspend returns. */
  onReplaced?: (oldId: number, newId: number) => Promise<void> | void;
}

export interface Gathered {
  tabs: Tab[];
  windows: BrowserWindow[];
  sessionId: string;
  /** The tabs that may be touched, in the order they should be touched. */
  candidates: Candidate[];
  /** Why each other tab may not be. */
  exemptions: Map<number, Exemption>;
  /** How long each tab (exempt or not) has been idle, ms. */
  idle: Map<number, number>;
  /** The close-journal keys, and the active split ids, for re-checking a tab later. */
  pending: ReadonlySet<string>;
  split: ReadonlySet<number>;
}

/**
 * Reads the world once and says which tabs a memory or low-power action may touch, and in what
 * order. Read-only. `withTagged` looks up tags (only the shelve-untagged action needs it).
 *
 * Idle time is the Shelf idle rule (`idleBaseline`: the latest of Chrome's `lastAccessed` and our
 * own activation time) WITHOUT Shelf's first-seen floor: that map only exists once Shelf has swept,
 * and a floor of "first seen now" would make every tab look brand new. A tab with no usable
 * timestamp at all reads as used just now (idle 0): unknown means the last to be touched.
 */
export async function gatherCandidates(
  deps: PerformanceDeps,
  options: { withTagged?: boolean } = {}
): Promise<Gathered> {
  const { api, db, now } = deps;
  await deps.sites.ready();
  const [tabs, windows, sessionId] = await Promise.all([
    api.tabs.query({}),
    api.windows.getAll().catch(() => [] as BrowserWindow[]),
    getOrCreateSessionId(api),
  ]);
  const at = now();
  const [journal, activations] = await Promise.all([
    db.pendingClose.toArray(),
    deps.mru.activations(),
  ]);
  const pending = new Set(journal.map((r) => r.key));
  const kept = await deps.mru.kept?.();
  const split = activeSplitIds(tabs);
  // "Suspend first" may win over a guess where the tab would be unloaded, never where closed.
  const protect = await readProtection(api, now, options.withTagged ? undefined : deps.sites);
  const activity = await readActivity(api);
  // One settings read for the whole sweep of tabs, not one per tab (review R2).
  const collapse = options.withTagged ? await workCollapseOptions(api) : undefined;
  const candidates: Candidate[] = [];
  const exemptions = new Map<number, Exemption>();
  const idle = new Map<number, number>();
  for (const tab of tabs) {
    const baseline = idleBaseline(
      tab,
      { tagged: false, hasPendingClose: false, lastActivated: activations.get(tab.id) },
      at
    );
    // Just switched away is not idle, however long ago it was switched to.
    const idleMs = Math.max(0, at - Math.max(baseline, activity[String(tab.id)]?.left ?? 0));
    idle.set(tab.id, idleMs);
    const exempt = candidateExemption(
      tab,
      exemptionContext(deps, tab, pending, sessionId, split, protect)
    );
    if (exempt) {
      exemptions.set(tab.id, exempt);
      continue;
    }
    candidates.push({
      tab,
      idleMs,
      suspendFirst: deps.sites.resolve(tab.url ?? '').fields.memory === 'suspend-first',
      tagged: options.withTagged ? await isTaggedUrl(db, tab.url, collapse) : false,
      neverShelve: neverShelve(deps, tab) || kept?.has(tab.id) === true,
    });
  }
  return {
    tabs,
    windows,
    sessionId,
    candidates: orderCandidates(candidates),
    exemptions,
    idle,
    pending,
    split,
  };
}

/** Whether a site rule says this tab's page is never shelved. */
export const neverShelve = (deps: Pick<PerformanceDeps, 'sites'>, tab: Tab): boolean =>
  deps.sites.resolve(tab.url ?? '').fields.shelf === 'never';

/** The per-tab facts `candidateExemption` needs, from the site rules and the close journal. */
export function exemptionContext(
  deps: Pick<PerformanceDeps, 'sites'>,
  tab: Tab,
  pending: ReadonlySet<string>,
  sessionId: string,
  split: ReadonlySet<number>,
  protect: ProtectionCheck
): ExemptionContext {
  const url = tab.url || tab.pendingUrl || '';
  return {
    private: url !== '' && deps.sites.isPrivateUrl(url),
    keepLoaded: keptByRule(deps.sites, tab),
    pendingClose: pending.has(`${sessionId}|${tab.id}`),
    activeSplitIds: split,
    protection: protect(tab),
  };
}

/** The site's own rules say not to unload it: asked again right before each automatic suspend. */
export function siteHolds(deps: Pick<PerformanceDeps, 'sites'>, tab: Tab): boolean {
  return (
    keptByRule(deps.sites, tab) ||
    [tab.url, tab.pendingUrl].some((url) => !!url && deps.sites.isPrivateUrl(url))
  );
}
