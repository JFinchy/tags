import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { purgePrivateUndo } from '../bulk/purge';
import { purgePrivateMergeUndo } from '../context/duplicates';
import { readTagOffers, writeTagOffers } from '../context/group-watch';
import { purgePrivateLearned } from '../context/learned';
import type { TaggedDb } from '../db';
import type { MruTracker } from '../mru';
import { purgePrivateActivity } from '../shelf/activity';
import { purgePrivateSnapshots } from '../snapshots/purge';
import { MEMORY_CLAIMS_KEY } from './memory';
import type { SiteRegistry } from './registry';

/**
 * When a site becomes private, the URLs the MRU tracker and the Shelf activity ledger already
 * copied to `storage.local`, the stored snapshots and the bulk Undo record are cleaned (§7.16 rule 5). Runs at worker start (rules may have
 * changed while the worker slept) and on every rule change. Never throws.
 */
/** Drops keep-loaded claims (tab id + host) for a host that is private now. */
async function purgePrivateClaims(api: ChromeApi, isPrivate: (url: string) => boolean) {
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

export async function purgePrivateState(deps: {
  api: ChromeApi;
  sites: Pick<SiteRegistry, 'ready' | 'isPrivateUrl'>;
  mru: Pick<MruTracker, 'flush'>;
  db: TaggedDb;
  locks: LockManager;
}): Promise<void> {
  try {
    await deps.sites.ready();
    // The MRU copy is rebuilt from live tabs, without the private ones.
    await deps.mru.flush();
    await purgePrivateActivity(deps.api, (key) => deps.sites.isPrivateUrl(key));
    // Stored snapshot rows and the persisted bulk Undo record held public URLs: they lose them.
    // `shelfLog` and `pendingClose` rows are KEPT on purpose: they are data-safety records (§7.16)
    // tied to bookmarks that still exist, and a Shelf restore or repair needs the URL to find them.
    const isPrivate = (url: string) => deps.sites.isPrivateUrl(url);
    await purgePrivateSnapshots(deps, isPrivate);
    await purgePrivateUndo(deps, isPrivate);
    await purgePrivateLearned(deps.db, isPrivate);
    await purgePrivateMergeUndo(deps.db, isPrivate);
    const offers = await readTagOffers(deps.api);
    await writeTagOffers(
      deps.api,
      offers.filter((o) => !isPrivate(o.url))
    );
    await purgePrivateClaims(deps.api, (url) => deps.sites.isPrivateUrl(url));
  } catch (e) {
    console.error('[tagged] could not purge private state', e);
  }
}

export function registerPrivatePurge(deps: {
  api: ChromeApi;
  sites: Pick<SiteRegistry, 'ready' | 'isPrivateUrl' | 'onChange'>;
  mru: Pick<MruTracker, 'flush'>;
  db: TaggedDb;
  locks: LockManager;
}): () => void {
  void purgePrivateState(deps);
  return deps.sites.onChange(() => void purgePrivateState(deps));
}
