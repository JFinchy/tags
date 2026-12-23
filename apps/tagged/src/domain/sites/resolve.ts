import { compileSitePattern, type SitePatternMatcher } from './pattern';
import type {
  DuplicateAction,
  DuplicateMatchMode,
  MemoryMode,
  ShelfOverride,
  SiteRule,
} from './types';

/**
 * Which rule decides what for a URL (reset proposal §7.10). Pure.
 *
 *  - A rule applies when its pattern matches the URL. An invalid pattern never matches.
 *  - Most specific wins: the longest literal prefix (text before the first `*`), then the fewest
 *    wildcards, then the older rule, then the id (so the order is total and stable).
 *  - Precedence is resolved FIELD BY FIELD: each field comes from the most specific matching rule
 *    that sets that field, else from Settings. A broader rule's `private` survives a narrower
 *    rule that only sets a name.
 */

export interface SiteSettings {
  duplicates: { action: DuplicateAction; match: DuplicateMatchMode };
}

export interface ResolvedFields {
  defaultTags: string[];
  duplicateAction: DuplicateAction;
  duplicateMatch: DuplicateMatchMode;
  shelf: ShelfOverride;
  memory: MemoryMode;
  private: boolean;
  /**
   * Whether work-object auto-tags (§7.17) may apply to this URL. Defaults to ON (§7.9
   * "Auto-tags for PRs and tickets: On"): a rule sets `autoTags: false` to opt its site out,
   * field by field, and the Developer settings toggle is the master switch the consumer also
   * consults. With no rules the answer is on, so a first-run stash tags its PRs.
   */
  autoTags: boolean;
}

export type FieldName = keyof ResolvedFields;
export const FIELD_NAMES: readonly FieldName[] = [
  'defaultTags',
  'duplicateAction',
  'duplicateMatch',
  'shelf',
  'memory',
  'private',
  'autoTags',
];

/** The rule id that supplied each field, or `null` when Settings (or the built-in default) did. */
export type FieldSources = Record<FieldName, string | null>;

export interface SiteResolution {
  fields: ResolvedFields;
  sources: FieldSources;
  /** Every rule that matched, most specific first (for the "Which rule applies?" box). */
  matched: SiteRule[];
}

const compiled = new WeakMap<
  SiteRule,
  { pattern: string; private: boolean; matcher: SitePatternMatcher | null }
>();

/** The matcher for a rule, cached per rule object (`null` for a pattern that does not compile). */
export function matcherFor(rule: SiteRule): SitePatternMatcher | null {
  const isPrivate = rule.private === true;
  const cached = compiled.get(rule);
  if (cached && cached.pattern === rule.pattern && cached.private === isPrivate) {
    return cached.matcher;
  }
  let matcher: SitePatternMatcher | null = null;
  try {
    // Stored rules (they may arrive over sync) are matched even past the caps: the matcher is linear.
    const strict = compileSitePattern(rule.pattern, { enforceCaps: false });
    matcher = strict;
    if (isPrivate) {
      // A private rule also covers the other spellings of its path.
      const loose = compileSitePattern(rule.pattern, { enforceCaps: false, loosePaths: true });
      matcher = { ...strict, test: (url) => strict.test(url) || loose.test(url) };
    }
  } catch {
    matcher = null;
  }
  compiled.set(rule, { pattern: rule.pattern, private: isPrivate, matcher });
  return matcher;
}

/** Most specific first. */
export function compareSpecificity(
  a: { rule: SiteRule; matcher: SitePatternMatcher },
  b: { rule: SiteRule; matcher: SitePatternMatcher }
): number {
  return (
    b.matcher.literalPrefix - a.matcher.literalPrefix ||
    a.matcher.wildcards - b.matcher.wildcards ||
    a.rule.createdAt - b.rule.createdAt ||
    (a.rule.id < b.rule.id ? -1 : a.rule.id > b.rule.id ? 1 : 0)
  );
}

export function matchingRules(url: string, rules: readonly SiteRule[]): SiteRule[] {
  const hits: Array<{ rule: SiteRule; matcher: SitePatternMatcher }> = [];
  for (const rule of rules) {
    const matcher = matcherFor(rule);
    if (matcher?.test(url)) hits.push({ rule, matcher });
  }
  return hits.sort(compareSpecificity).map((h) => h.rule);
}

export function resolveSiteRules(
  url: string,
  rules: readonly SiteRule[],
  settings: SiteSettings
): SiteResolution {
  const matched = matchingRules(url, rules);
  const fields: ResolvedFields = {
    defaultTags: [],
    duplicateAction: settings.duplicates.action,
    duplicateMatch: settings.duplicates.match,
    shelf: 'default',
    memory: 'chrome',
    private: false,
    autoTags: true,
  };
  const sources: FieldSources = {
    defaultTags: null,
    duplicateAction: null,
    duplicateMatch: null,
    shelf: null,
    memory: null,
    private: null,
    autoTags: null,
  };
  const pick = <K extends FieldName>(
    name: K,
    read: (r: SiteRule) => ResolvedFields[K] | undefined
  ) => {
    for (const rule of matched) {
      const value = read(rule);
      if (value !== undefined) {
        fields[name] = value;
        sources[name] = rule.id;
        return;
      }
    }
  };
  pick('defaultTags', (r) =>
    r.defaultTags && r.defaultTags.length > 0 ? r.defaultTags : undefined
  );
  pick('duplicateAction', (r) => r.duplicates?.action);
  pick('duplicateMatch', (r) => r.duplicates?.match);
  pick('shelf', (r) => r.shelf);
  pick('memory', (r) => r.memory);
  pick('private', (r) => r.private);
  // `autoTags` resolves like the other optionals; pick() keeps an explicit `false` (it only
  // skips `undefined`), so a rule that opts a site out beats a broader rule that turns it on.
  pick('autoTags', (r) => r.autoTags);
  return { fields, sources, matched };
}
