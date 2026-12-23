import type { ChromeApi } from '../../platform/chrome-api';
import type { StashOptions } from '../stash/stash';
import { createDefaultTagsFor } from './auto-tags';
import type { SiteLookup } from './registry';

/**
 * The `StashOptions` a site registry contributes: private pages are left open (counted as
 * `leftPrivate`) and the default tags — a rule's static `defaultTags` plus the §7.17
 * auto-tags — are applied to what is stashed. One place, so every stash entry point (palette,
 * shortcut, popover, window, group) gets both. The title travels with the URL so a custom
 * ticket key in the tab title (`ENG-142: …`) can be tagged too.
 */
export function siteStashOptions(
  sites: SiteLookup,
  api: ChromeApi
): Pick<StashOptions, 'isPrivate' | 'defaultTagsFor'> {
  return {
    isPrivate: (url) => sites.isPrivateUrl(url),
    defaultTagsFor: createDefaultTagsFor({ api, sites }),
  };
}
