import type { UrlMatchStrategy } from '../types/index.js';

/**
 * Reduces a URL to the string used to compare it against other open tabs,
 * per the given match strategy. Two tabs are "duplicates" when their
 * normalized keys are equal.
 */
export function normalizeUrlForMatch(url: string, strategy: UrlMatchStrategy): string {
  try {
    const u = new URL(url);
    let result = `${u.protocol}//${u.hostname}`;

    if (!strategy.ignorePath) {
      result += u.pathname.replace(/\/$/, '');
    }
    if (!strategy.ignoreQueryString && u.search) result += u.search;
    if (!strategy.ignoreHash && u.hash) result += u.hash;

    return result;
  } catch {
    return url;
  }
}

/**
 * Matches a URL against a rule pattern, which is either a bare hostname
 * (e.g. "mail.google.com", also matching its subdomains) or a
 * hostname+path prefix (e.g. "docs.google.com/document").
 */
export function matchesRulePattern(url: string, pattern: string): boolean {
  try {
    const u = new URL(url);
    const normalizedPattern = pattern.trim().replace(/\/$/, '');

    if (normalizedPattern.includes('/')) {
      const hostAndPath = `${u.hostname}${u.pathname}`.replace(/\/$/, '');
      return hostAndPath === normalizedPattern || hostAndPath.startsWith(`${normalizedPattern}/`);
    }

    return u.hostname === normalizedPattern || u.hostname.endsWith(`.${normalizedPattern}`);
  } catch {
    return false;
  }
}
