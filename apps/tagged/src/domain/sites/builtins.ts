import type { SiteRule } from './types';

/**
 * The built-in Sites rule pack for developer auto-tags (§7.17: "A built-in Sites rule pack,
 * editable like any rule (§7.10)").
 *
 * Decision (one of the two the spec allows): the pack is **visible and editable but not
 * deletable**. It is ONE rule — `*.*`, every dotted host — carrying `autoTags: true`; the
 * recogniser in `@tag-manager/url` then decides the actual tags per URL (`#pr`,
 * `#repo/{owner}/{repo}`, `ENG-142`). A person edits it like any rule (the edit persists as a
 * normal `site:<id>` entry and, being the same id, replaces the code default on every device);
 * `SiteRegistry.remove` refuses its id, so the pack cannot disappear, and a wipe from elsewhere
 * re-injects the code default on the next load. Per-site opt-out is a normal rule with
 * `autoTags: false` — most specific wins, field by field (§7.10).
 */

export const AUTO_TAGS_RULE_ID = 'builtin-auto-tags';

/**
 * What the Sites UI calls the pack. The rule itself carries no `name`: a `*.*` rule with a name
 * would name every site in group titles and the "Which rule applies?" box (§7.10 resolves the
 * name field from the most specific rule that sets it), so the label lives here for M3-3 to
 * show, and a person who edits the rule and gives it a name opts into that themselves.
 */
export const AUTO_TAGS_RULE_NAME = 'Developer auto-tags';

/** `createdAt: 0` sorts it first, ahead of every rule a person has made. */
export const BUILTIN_SITE_RULE: SiteRule = {
  id: AUTO_TAGS_RULE_ID,
  pattern: '*.*',
  autoTags: true,
  createdAt: 0,
  updatedAt: 0,
};

export const BUILTIN_SITE_RULES: readonly SiteRule[] = [BUILTIN_SITE_RULE];

export function isBuiltinSiteRule(id: string): boolean {
  return id === AUTO_TAGS_RULE_ID;
}

/**
 * The rules to hold in memory: every built-in whose id is not already present (a stored edit
 * with the same id wins). Copies, so a caller can never mutate the code default.
 */
export function withBuiltinSiteRules(rules: readonly SiteRule[]): SiteRule[] {
  const out = [...rules];
  const have = new Set(out.map((r) => r.id));
  for (const builtin of BUILTIN_SITE_RULES) {
    if (!have.has(builtin.id)) out.push({ ...builtin });
  }
  return out.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
