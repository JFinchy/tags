import type { SiteLookup } from '../domain/sites/registry';

/** A site lookup with no rules: nothing is private. For tests that are not about site rules. */
export const noSites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'> = {
  ready: async () => undefined,
  isPrivateUrl: () => false,
};
