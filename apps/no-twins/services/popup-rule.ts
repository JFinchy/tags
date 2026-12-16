import type { DedupeRule } from '@tag-manager/core';
import { findRuleForUrl } from '@tag-manager/url';

/**
 * The pattern the popup writes for a new per-site rule: the URL's host with
 * a non-default port ("localhost:3000", "[::1]:8080"); default ports are
 * dropped ("example.com").
 */
export function rulePatternForUrl(url: string): string | null {
  try {
    const { host } = new URL(url);
    return host || null;
  } catch {
    return null;
  }
}

/** The rule that actually applies to `url`, resolved exactly as the background does. */
export function ruleForUrl(
  rules: readonly DedupeRule[],
  url: string | null
): DedupeRule | undefined {
  return url ? findRuleForUrl(rules, url) : undefined;
}

/** Strips a pasted http(s):// so stored patterns are canonical. */
export function cleanRulePattern(input: string): string {
  return input.trim().replace(/^https?:\/\//i, '');
}
