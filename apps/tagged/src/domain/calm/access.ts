/**
 * The all-sites grant is shared by page lightening (§7.14) and "index the text of every stashed
 * page" (M4). It is given back as soon as neither is switched on, and lightening is undone first:
 * without the grant the pages could not be reached.
 */

import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { readMeaningSettings } from '../search/settings';
import { readPerformanceSettings } from '../settings';
import { CALM_LOCK } from './lock';
import { ALL_SITES, restorePages } from './pages';

export async function allSitesInUse(api: ChromeApi): Promise<boolean> {
  const { lowPower } = (await readPerformanceSettings(api)).settings;
  if (lowPower.lightenPages) return true;
  const meaning = await readMeaningSettings(api);
  return meaning.enabled && meaning.indexAll;
}

/**
 * Only removes what is held: Chrome revokes every host inside the pattern (localhost profile
 * access too), even if `<all_urls>` itself was never granted. Resolves whether it was removed.
 */
export function releaseAllSites(deps: { api: ChromeApi; locks: LockManager }): Promise<boolean> {
  const { api, locks } = deps;
  return locks.request(CALM_LOCK, async () => {
    if (await allSitesInUse(api)) return false;
    if (!(await api.permissions.contains(ALL_SITES))) return false;
    await restorePages(api);
    return api.permissions.remove(ALL_SITES);
  });
}
