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

/** The URL to store: no username or password (they would end up in exports and sync). */
export function stripCredentials(url: string): string {
  try {
    const u = new URL(url);
    if (!u.username && !u.password) return url;
    u.username = '';
    u.password = '';
    return u.href;
  } catch {
    return url;
  }
}

/** Whether a bookmark or page URL is something Tagged indexes: http or https only. */
export function isHttpUrl(url: string | undefined): url is string {
  if (url === undefined || url.length > 8192) return false;
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}
