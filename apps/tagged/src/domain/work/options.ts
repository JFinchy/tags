import type { RecogniseOptions } from '@tag-manager/url';
import type { ChromeApi } from '../../platform/chrome-api';
import { readDeveloperSettings } from '../settings/developer-settings';

/**
 * What the Tier 0 surface (§7.17: chips, threads, dev scopes, copy, review) recognises with.
 * `undefined` when the Developer master switch is off: every caller then does nothing.
 */
export async function workOptions(api: ChromeApi): Promise<RecogniseOptions | undefined> {
  const { settings } = await readDeveloperSettings(api);
  if (!settings.enabled) return undefined;
  return { prefixes: settings.prefixes, providers: settings.providers };
}
