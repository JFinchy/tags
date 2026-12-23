/**
 * "Clear site data" for a dev environment (§7.14): `browsingData.remove` limited to the
 * environment's exact origin, and only the types Chrome limits to exactly that origin. Never
 * cookies: Chrome clears those for the whole registrable domain.
 */

import type { ChromeApi, SiteDataType } from '../../platform/chrome-api';
import { normaliseOrigin } from './environments';

export const BROWSING_DATA = { permissions: ['browsingData'] };

export const SITE_STORAGE: readonly SiteDataType[] = [
  'cacheStorage',
  'cache',
  'fileSystems',
  'indexedDB',
  'localStorage',
  'serviceWorkers',
];

export async function clearSiteData(api: ChromeApi, origin: string): Promise<'cleared' | 'denied'> {
  if (!(await api.permissions.contains(BROWSING_DATA))) return 'denied';
  // Throws for anything that is not a bare http(s) origin: nothing wider is ever passed on.
  const exact = normaliseOrigin(origin);
  await api.browsingData.remove(
    { origins: [exact] },
    Object.fromEntries(SITE_STORAGE.map((t) => [t, true]))
  );
  return 'cleared';
}
