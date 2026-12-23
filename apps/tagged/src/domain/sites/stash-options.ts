import type { StashOptions } from '../stash/stash';
import type { SiteLookup } from './registry';

/**
 * The `StashOptions` a site registry contributes: private pages are left open (counted as
 * `leftPrivate`) and a rule's default tags are applied to what is stashed. One place, so every
 * stash entry point (palette, shortcut, popover, window, group) gets both.
 */
export function siteStashOptions(
  sites: SiteLookup
): Pick<StashOptions, 'isPrivate' | 'defaultTagsFor'> {
  return {
    isPrivate: (url) => sites.isPrivateUrl(url),
    defaultTagsFor: (url) => sites.resolve(url).fields.defaultTags,
  };
}
