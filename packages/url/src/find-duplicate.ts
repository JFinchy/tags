import { normalizeUrlForMatch, type UrlMatchStrategy } from './url-matching.js';

export function isHttpUrl(url: string | undefined): url is string {
  return !!url && (url.startsWith('http://') || url.startsWith('https://'));
}

interface TabLike {
  id?: number;
  url?: string;
}

/**
 * Finds an already-open tab that duplicates `tab`.
 *
 * `strategy` is the one resolved for the NEW tab's URL, and BOTH sides are
 * normalised with it; a candidate's own per-site rule is never consulted.
 * That is safe because the host (and port) is always part of the key: a
 * candidate on another site can never equal the new tab's key, whatever the
 * strategy, so the new tab's rule only ever decides between tabs on its own
 * site.
 */
export function findDuplicateTab<T extends TabLike>(
  tab: { id?: number; url: string },
  candidates: readonly T[],
  strategy: UrlMatchStrategy
): T | undefined {
  const key = normalizeUrlForMatch(tab.url, strategy);
  return candidates.find(
    (candidate) =>
      candidate.id !== tab.id &&
      isHttpUrl(candidate.url) &&
      normalizeUrlForMatch(candidate.url, strategy) === key
  );
}

/**
 * Tagged's duplicate match modes (§7.10), expressed as the strategy both extensions share. Hostname
 * and port are always compared.
 */
export type DuplicateMatchMode = 'exact' | 'ignore-hash' | 'ignore-query' | 'same-path';

export const DUPLICATE_MATCH_MODES: readonly DuplicateMatchMode[] = [
  'exact',
  'ignore-hash',
  'ignore-query',
  'same-path',
];

/**
 * `exact`: the whole URL. `ignore-hash`: everything but `#fragment`. `ignore-query`: the page
 * without `?query` and `#fragment`. `same-path`: the same host and path, whatever the query or
 * fragment (the path is the one thing compared beyond the host, so it equals `ignore-query` in
 * effect; it is kept as its own name so the setting reads the way people think about it).
 */
export function strategyForMatchMode(mode: DuplicateMatchMode): UrlMatchStrategy {
  switch (mode) {
    case 'exact':
      return { ignorePath: false, ignoreQueryString: false, ignoreHash: false };
    case 'ignore-hash':
      return { ignorePath: false, ignoreQueryString: false, ignoreHash: true };
    case 'ignore-query':
    case 'same-path':
      return { ignorePath: false, ignoreQueryString: true, ignoreHash: true };
  }
}
