import type { SiteSettings } from './resolve';

/** What a rule falls back to when Settings are not at hand (tests, the private guard). */
export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  duplicates: { action: 'flag', match: 'ignore-hash' },
};
