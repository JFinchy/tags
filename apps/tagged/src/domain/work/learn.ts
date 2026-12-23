import { recogniseWorkObject } from '@tag-manager/url';
import type { ChromeApi, Tab } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { learnTicketPrefix, readDeveloperSettings } from '../settings/developer-settings';
import type { SiteLookup } from '../sites/registry';

export interface LearnDeps {
  api: ChromeApi;
  locks: LockManager;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
}

/**
 * "Learned from tickets you open" (§7.9): the prefix of a ticket page, from its URL alone (a
 * title is never a source). Never from private windows or private sites.
 */
export async function learnFromTab(deps: LearnDeps, tab: Tab): Promise<void> {
  const url = tab.url ?? '';
  if (tab.incognito === true) return;
  await deps.sites.ready();
  if (deps.sites.isPrivateUrl(url)) return;
  const { settings } = await readDeveloperSettings(deps.api);
  if (!settings.enabled) return;
  const object = recogniseWorkObject(url, undefined, { providers: settings.providers });
  if (!object?.ticketKey) return;
  const key = object.ticketKey;
  await deps.locks.request('tagged-settings', () => learnTicketPrefix(deps.api, key));
}

/** Subscribes the learner. Call synchronously at the top level of the worker. */
export function registerTicketLearning(deps: LearnDeps): void {
  deps.api.tabs.onUpdated((_id, change, tab) => {
    if (change.url === undefined) return;
    learnFromTab(deps, tab).catch(() => console.error('[tagged] could not learn a ticket prefix'));
  });
}
