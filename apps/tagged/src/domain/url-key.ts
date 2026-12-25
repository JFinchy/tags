import {
  normalizeUrlForMatch,
  type RecogniseOptions,
  type UrlMatchStrategy,
  workObjectBaseUrls,
  workObjectMatchKey,
} from '@tag-manager/url';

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

/**
 * The page-record keys a URL can be filed under (§7.17 "one PR = one page"): always the strict
 * key pages are stored under, and — when `options` is given (the Developer collapse identity,
 * `workCollapseOptions`) — also the strict keys of every work-object base sharing its match
 * key, so a stashed PR base answers for an open `/pull/482/files` tab, and — like the engine —
 * `/issues/N` answers for `/pull/N` and vice versa (shared number space, review R2).
 * `undefined` options mean strict keys only (the toggles are off); the provider switches ride
 * along in `options` (§7.9). Records stashed under a sub-page only are covered by the
 * archive-reopen intersection; keying every record by its match key is the documented
 * follow-up.
 */
export function pageIdentityKeys(url: string, options: RecogniseOptions | undefined): string[] {
  const strict = normalisedKey(url);
  if (options === undefined) return [strict];
  const keys = [strict];
  for (const base of workObjectBaseUrls(url, options)) {
    const key = normalisedKey(base);
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

/**
 * Finds an existing page record matching `url`: first by strict key, then (when `options` is
 * given) by `matchKey` index, and finally by `pageIdentityKeys` for rows without `matchKey`.
 */
export function matchKeyOf(url: string, options: RecogniseOptions | undefined): string | undefined {
  return options === undefined ? undefined : workObjectMatchKey(url, options);
}

/**
 * Joins two notes without losing either: if both have distinct non-empty text, combines them with
 * a blank line.
 */
export function combineNotes(
  first: string | undefined,
  second: string | undefined
): string | undefined {
  const a = first?.trim();
  const b = second?.trim();
  if (!a) return b || undefined;
  if (!b || a === b) return a;
  if (a.includes(b)) return a;
  if (b.includes(a)) return b;
  return `${a}\n\n${b}`;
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
  return webScheme(url) === true;
}

/**
 * Whether `url` is an http(s) address, whatever its length: `'unreadable'` when it says it is one
 * and `URL` cannot parse it. A privacy decision asks this, never `isHttpUrl`: a size limit there
 * would make a long private page public.
 */
export function webScheme(url: string): boolean | 'unreadable' {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol);
  } catch {
    // `URL` drops whitespace and control characters, so look past them too.
    return /^https?:/i.test(url.replace(/[^!-~]/g, '')) ? 'unreadable' : false;
  }
}
