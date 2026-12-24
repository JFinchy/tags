import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { isHttpUrl } from '../url-key';
import type { SiteLookup } from './registry';

/**
 * Per-site memory behaviour (reset proposal §7.10, §7.12). Only `keep-loaded` does anything now:
 * it sets `tabs.update({ autoDiscardable: false })` on matching tabs so Chrome's Memory Saver
 * leaves them loaded. `chrome` (the default) changes nothing, and `suspend-first` is stored for
 * M2b-3 to use.
 *
 * Tagged only ever undoes what Tagged did. The tab ids it set go in `storage.session` (tab ids are
 * only meaningful for the browser session, and so is that storage). When the rule goes away or no
 * longer says `keep-loaded`, exactly those tabs get `autoDiscardable: true` again. A tab that
 * already had `autoDiscardable: false` (the user, or another extension, set it) is never claimed
 * and so is never "restored".
 *
 * `reconcile` is idempotent: it computes what every tab should be and fixes the difference, so it
 * runs after every rule change (here, or from another device), a tab being created or navigated,
 * and at worker start.
 */

export const MEMORY_KEPT_KEY = 'tagged.memory.kept';

export interface MemoryKeeper {
  /** Brings every open tab in line with the rules. Never rejects. */
  reconcile(): Promise<void>;
  /** The same for one tab (a tab that was created or navigated). Never rejects. */
  reconcileTab(tab: Tab): Promise<void>;
  /** Forgets a closed tab. */
  forget(tabId: number): Promise<void>;
  /** A discard swapped a tab id: the claim moves with the tab. */
  moved(removedTabId: number, addedTabId: number): Promise<void>;
}

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

/**
 * `storage.local` copy of the claims. `storage.session` (tab ids) is cleared when the extension
 * is reloaded or updated, but the tabs keep `autoDiscardable: false`, so without this copy the
 * claim would be lost and the tabs could never be restored. A claim is the tab id plus the host it
 * was claimed on. After a browser restart tab ids mean something else and `autoDiscardable`
 * is back to `true` everywhere, so a persisted claim is only honoured for a tab that STILL has
 * `autoDiscardable: false` and is still on the same host (see `restoreClaims`).
 */
export const MEMORY_CLAIMS_KEY = 'tagged.memory.claims';

/** Tab id to the host it was claimed on. */
type Claims = Map<number, string>;

const hostOf = (url: string | undefined): string => {
  try {
    return url ? new URL(url).hostname : '';
  } catch {
    return '';
  }
};

async function readClaims(api: ChromeApi): Promise<Claims> {
  try {
    const got = await api.storage.local.get(MEMORY_CLAIMS_KEY);
    const raw = got[MEMORY_CLAIMS_KEY];
    const out: Claims = new Map();
    if (Array.isArray(raw)) {
      for (const c of raw as unknown[]) {
        if (Array.isArray(c) && isId(c[0]) && typeof c[1] === 'string') out.set(c[0], c[1]);
      }
    }
    return out;
  } catch {
    return new Map();
  }
}

/** The claims in force: the session set, with hosts from the local copy. Null: no session copy. */
async function readKept(api: ChromeApi): Promise<Claims | null> {
  try {
    const raw = (await api.storage.session.get(MEMORY_KEPT_KEY))[MEMORY_KEPT_KEY];
    if (!Array.isArray(raw)) return null;
    const hosts = await readClaims(api);
    return new Map(raw.filter(isId).map((id) => [id, hosts.get(id) ?? '']));
  } catch {
    return new Map();
  }
}

/**
 * The tabs whose `autoDiscardable: false` is Tagged's own doing. Anyone else who reads that flag
 * needs this to tell our "keep loaded" from another extension's request.
 */
export async function keptTabIds(api: ChromeApi): Promise<ReadonlySet<number>> {
  // No session copy (the extension was just reloaded): the local copy still names them.
  return new Set(((await readKept(api)) ?? (await readClaims(api))).keys());
}

async function writeKept(api: ChromeApi, kept: Claims): Promise<void> {
  try {
    if (kept.size === 0) {
      await api.storage.session.remove(MEMORY_KEPT_KEY);
      await api.storage.local.remove(MEMORY_CLAIMS_KEY);
    } else {
      await api.storage.session.set({ [MEMORY_KEPT_KEY]: [...kept.keys()] });
      await api.storage.local.set({ [MEMORY_CLAIMS_KEY]: [...kept] });
    }
  } catch {
    // Storage unavailable: the claim is lost, so a later change cannot restore. Rare.
  }
}

/**
 * After an extension reload or update the session copy is gone but the tabs stay as they were:
 * take the persisted claims back for tabs that still carry `autoDiscardable: false` on the host
 * they were claimed on. After a browser restart every tab has `autoDiscardable: true`, so nothing
 * is taken back (a new browser session ignores them).
 */
async function restoreClaims(api: ChromeApi, tabs: readonly Tab[]): Promise<Claims> {
  const saved = await readClaims(api);
  const out: Claims = new Map();
  for (const tab of tabs) {
    const host = saved.get(tab.id);
    if (
      host !== undefined &&
      tab.autoDiscardable === false &&
      hostOf(tab.url || tab.pendingUrl) === host
    ) {
      out.set(tab.id, host);
    }
  }
  return out;
}

export function createMemoryKeeper(deps: { api: ChromeApi; sites: SiteLookup }): MemoryKeeper {
  const { api, sites } = deps;
  let chain: Promise<unknown> = Promise.resolve();
  // One at a time: two reconciles interleaving could each read the same `kept` set and lose a claim.
  const serial = <T>(fn: () => Promise<T>): Promise<T | undefined> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run.catch((e) => {
      console.error('[tagged] memory reconcile failed', e);
      return undefined;
    });
  };

  const wantsKeepLoaded = (tab: Tab): boolean => {
    const url = tab.url || tab.pendingUrl;
    // A private page is never claimed: a claim writes its host to `storage.local` (§7.16 rule 5).
    // A tab that is (now) private and was claimed is released by `settle`.
    return (
      isHttpUrl(url) &&
      tab.incognito !== true &&
      !sites.isPrivateUrl(url) &&
      sites.resolve(url).fields.memory === 'keep-loaded'
    );
  };

  /** Applies the rule to one tab; returns whether `kept` changed. */
  async function settle(tab: Tab, kept: Claims): Promise<boolean> {
    const claimed = kept.has(tab.id);
    if (wantsKeepLoaded(tab)) {
      if (claimed || tab.autoDiscardable === false) return false; // already as wanted (or not ours)
      try {
        await api.tabs.update(tab.id, { autoDiscardable: false });
        kept.set(tab.id, hostOf(tab.url || tab.pendingUrl));
        return true;
      } catch {
        return false; // the tab closed meanwhile
      }
    }
    if (!claimed) return false;
    try {
      await api.tabs.update(tab.id, { autoDiscardable: true });
    } catch {
      // closed meanwhile
    }
    kept.delete(tab.id);
    return true;
  }

  return {
    reconcile: () =>
      serial(async () => {
        await sites.ready();
        const tabs = await api.tabs.query({});
        let kept = await readKept(api);
        let changed = false;
        if (kept === null) {
          // No session copy: the extension was reloaded or updated, or this is a new session.
          kept = await restoreClaims(api, tabs);
          changed = (await readClaims(api)).size > 0 || kept.size > 0;
        }
        const live = new Set(tabs.map((t) => t.id));
        for (const id of [...kept.keys()]) {
          if (!live.has(id)) {
            kept.delete(id);
            changed = true;
          }
        }
        for (const tab of tabs) changed = (await settle(tab, kept)) || changed;
        if (changed) await writeKept(api, kept);
      }).then(() => undefined),
    reconcileTab: (tab) =>
      serial(async () => {
        await sites.ready();
        const kept = (await readKept(api)) ?? (await restoreClaims(api, await api.tabs.query({})));
        // An event's tab can be stale by the time the chain gets to it (its `autoDiscardable` may
        // have changed since): decide from a fresh read, or Tagged could claim a tab it did not set.
        const fresh = await api.tabs.get(tab.id).catch(() => undefined);
        if (fresh && (await settle(fresh, kept))) await writeKept(api, kept);
      }).then(() => undefined),
    forget: (tabId) =>
      serial(async () => {
        const kept = (await readKept(api)) ?? new Map();
        if (kept.delete(tabId)) await writeKept(api, kept);
      }).then(() => undefined),
    moved: (removedTabId, addedTabId) =>
      serial(async () => {
        const kept = (await readKept(api)) ?? new Map();
        const host = kept.get(removedTabId);
        if (kept.delete(removedTabId)) {
          kept.set(addedTabId, host ?? '');
          await writeKept(api, kept);
        }
      }).then(() => undefined),
  };
}

/**
 * Subscribes the memory keeper. Call it synchronously at the top level of the worker: listeners
 * for tabs and for rule changes exist before the first await.
 */
export function registerMemory(deps: {
  api: ChromeApi;
  sites: SiteLookup & { onChange(listener: (ids: string[]) => void): () => void };
}): { keeper: MemoryKeeper; stop(): void; ready: Promise<void> } {
  const keeper = createMemoryKeeper(deps);
  const offs = [
    deps.api.tabs.onCreated((tab) => void keeper.reconcileTab(tab)),
    deps.api.tabs.onUpdated((_id, change, tab) => {
      if (change.url !== undefined) void keeper.reconcileTab(tab);
    }),
    deps.api.tabs.onRemoved((id) => void keeper.forget(id)),
    deps.api.tabs.onReplaced((added, removed) => void keeper.moved(removed, added)),
    deps.sites.onChange(() => void keeper.reconcile()),
  ];
  return {
    keeper,
    stop: () => {
      for (const off of offs) off();
    },
    ready: keeper.reconcile(),
  };
}

/** Drops keep-loaded claims (tab id and host) for a host that is private now. */
export async function purgePrivateClaims(api: ChromeApi, isPrivate: (url: string) => boolean) {
  const raw = (await api.storage.local.get(MEMORY_CLAIMS_KEY))[MEMORY_CLAIMS_KEY];
  if (!Array.isArray(raw)) return;
  const kept = raw.filter(
    (c) =>
      !(Array.isArray(c) && typeof c[1] === 'string') ||
      !(isPrivate(`https://${c[1]}/`) || isPrivate(`http://${c[1]}/`))
  );
  if (kept.length === raw.length) return;
  if (kept.length === 0) await api.storage.local.remove(MEMORY_CLAIMS_KEY);
  else await api.storage.local.set({ [MEMORY_CLAIMS_KEY]: kept });
}
