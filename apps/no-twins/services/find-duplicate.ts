import { normalizeUrlForMatch, type UrlMatchStrategy } from '@tag-manager/url';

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
