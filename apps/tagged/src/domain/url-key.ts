import { normalizeUrlForMatch, type UrlMatchStrategy } from '@tag-manager/url';

/**
 * Journal and metadata keys compare URLs strictly: path, query and hash all count. A stash
 * must never conflate two different pages (hash-routed apps, query-significant pages; §7.16 rule 7).
 * (`@tag-manager/url` exports the strategy type but no constants, so Tagged owns this one.)
 */
export const STRICT_URL_MATCH: UrlMatchStrategy = {
  ignorePath: false,
  ignoreQueryString: false,
  ignoreHash: false,
};

export function normalisedKey(url: string): string {
  return normalizeUrlForMatch(url, STRICT_URL_MATCH);
}
