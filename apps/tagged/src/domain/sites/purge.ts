import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import type { TaggedDb } from '../db';
import type { MruTracker } from '../mru';
import { PRIVATE_STORES, type PurgeContext } from './private-stores';
import type { SiteRegistry } from './registry';

/**
 * When a site becomes private, what Tagged copied about it is cleaned (§7.16 rule 5): every store
 * registered in `private-stores.ts`. Runs at worker start (rules may have changed while the worker
 * slept) and on every rule change. Never throws, and one failing store does not stop the rest.
 */
export async function purgePrivateState(deps: {
  api: ChromeApi;
  sites: Pick<SiteRegistry, 'ready' | 'isPrivateUrl'>;
  mru: Pick<MruTracker, 'flush'>;
  db: TaggedDb;
  locks: LockManager;
}): Promise<void> {
  const failed = (e: unknown) => console.error('[tagged] could not purge private state', e);
  try {
    await deps.sites.ready();
  } catch (e) {
    return failed(e);
  }
  const context: PurgeContext = {
    ...deps,
    isPrivate: (url) => deps.sites.isPrivateUrl(url),
  };
  const purges = new Set(
    Object.values(PRIVATE_STORES).flatMap((s) => ('purge' in s ? [s.purge] : []))
  );
  for (const purge of purges) {
    try {
      await purge(context);
    } catch (e) {
      failed(e);
    }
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
