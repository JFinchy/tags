import { DUPLICATE_MATCH_MODES, type DuplicateMatchMode } from '@tag-manager/url';
import { parseSitePattern, SitePatternError } from './pattern';

/**
 * A per-site rule (reset proposal §7.10). Stored in `storage.sync`, one item per rule
 * (`site:<id>`), validated field by field on every read. The long `description` lives in
 * IndexedDB (`siteNotes`), never here. Unknown keys are kept in `extra` and written back, so a
 * rule edited on a newer version keeps its newer fields.
 */

export const DUPLICATE_ACTIONS = ['allow', 'jump', 'close-old', 'flag'] as const;
export type DuplicateAction = (typeof DUPLICATE_ACTIONS)[number];
export { DUPLICATE_MATCH_MODES, type DuplicateMatchMode };

export const SHELF_OVERRIDES = ['default', 'fast', 'slow', 'never'] as const;
export type ShelfOverride = (typeof SHELF_OVERRIDES)[number];
/** `fast` shelves after 2 hours idle and `slow` after 3 days, whether the tab is tagged or not. */
export const SHELF_FAST_MS = 2 * 60 * 60 * 1000;
export const SHELF_SLOW_MS = 3 * 24 * 60 * 60 * 1000;

export const MEMORY_MODES = ['chrome', 'keep-loaded', 'suspend-first'] as const;
export type MemoryMode = (typeof MEMORY_MODES)[number];

export interface SiteRule {
  id: string;
  pattern: string;
  name?: string;
  defaultTags?: string[];
  duplicates?: { action?: DuplicateAction; match?: DuplicateMatchMode };
  shelf?: ShelfOverride;
  memory?: MemoryMode;
  private?: boolean;
  /**
   * Compute work-object auto-tags (`#pr`, `#repo/{owner}/{repo}`, ticket keys — §7.17) for
   * matching pages on top of `defaultTags`. The built-in rule pack ships this on; a rule that
   * sets it to false opts that site out, field by field like every other field.
   */
  autoTags?: boolean;
  /** "Open in: beside this tab" (§7.15): a link to a matching page opens in a split. */
  openBeside?: boolean;
  /**
   * "Open in" (§7.10, §7.11): where a NEW tab of a matching page goes. `anywhere` overrides a
   * broader rule; `window` is the site's own window; `group:<name>` the tab group of that name.
   */
  openIn?: OpenIn;
  /** "Home URL" (§7.10): a path on the site that "Back to home" returns a pinned tab to. */
  homeUrl?: string;
  createdAt: number;
  updatedAt: number;
  /** Keys this version does not know, preserved on write. */
  extra?: Record<string, unknown>;
}

export type OpenIn = 'anywhere' | 'window' | `group:${string}`;
export const MAX_HOME_URL = 2000;

export function isOpenIn(v: unknown): v is OpenIn {
  if (v === 'anywhere' || v === 'window') return true;
  if (typeof v !== 'string' || !v.startsWith('group:')) return false;
  const name = v.slice('group:'.length);
  return name.trim() === name && name.length > 0 && name.length <= MAX_NAME;
}

/** A path on the same site: `/x`, never `//other.host`, a scheme or a backslash trick. */
export function isHomePath(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    v.length <= MAX_HOME_URL &&
    v.startsWith('/') &&
    !v.startsWith('//') &&
    ![...v].some((c) => c === '\\' || c <= ' ')
  );
}

export const MAX_NAME = 100;
export const MAX_DEFAULT_TAGS = 20;
export const MAX_TAG_LENGTH = 100;
export const MAX_DESCRIPTION = 5000;
/** A synced item may not exceed 8 KB (key + JSON); keep a margin. */
export const MAX_RULE_BYTES = 7000;
export const SITE_KEY_PREFIX = 'site:';

const KNOWN_KEYS = new Set([
  'id',
  'pattern',
  'name',
  'defaultTags',
  'duplicates',
  'shelf',
  'memory',
  'private',
  'autoTags',
  'openBeside',
  'openIn',
  'homeUrl',
  'createdAt',
  'updatedAt',
]);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);
const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);

/**
 * Whether the pattern parses. A STORED pattern is read without the length/wildcard caps (it may
 * have come over sync from a build with other caps, and the matcher is linear anyway); a pattern a
 * person submits is checked against them, and the reason is returned.
 */
function patternProblem(pattern: unknown, enforceCaps: boolean): string | undefined {
  if (typeof pattern !== 'string') return 'The pattern is not valid.';
  try {
    parseSitePattern(pattern, enforceCaps);
    return undefined;
  } catch (e) {
    if (e instanceof SitePatternError) return e.message;
    throw e;
  }
}
const patternOk = (pattern: unknown): pattern is string =>
  patternProblem(pattern, false) === undefined;

/**
 * Reads a stored value into a rule, field by field: an invalid optional field is dropped on its
 * own and never takes the others with it. `undefined` when the id or the pattern is unusable.
 */
export function parseSiteRule(raw: unknown, idHint?: string): SiteRule | undefined {
  if (!isRecord(raw)) return undefined;
  const id = isId(raw.id) ? raw.id : idHint !== undefined && isId(idHint) ? idHint : undefined;
  if (!patternOk(raw.pattern)) return undefined;
  if (id === undefined) {
    // An unusable id must never un-private a site: a rule that says `private: true` and has a
    // usable pattern is kept as a private-only rule under a repaired id.
    if (raw.private !== true) return undefined;
    const repaired = (idHint ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 56);
    const now =
      typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : 0;
    return {
      id: `bad-${repaired || 'rule'}`,
      pattern: raw.pattern,
      private: true,
      createdAt: now,
      updatedAt: now,
    };
  }
  const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const rule: SiteRule = {
    id,
    pattern: raw.pattern,
    createdAt: finite(raw.createdAt),
    updatedAt: finite(raw.updatedAt),
  };
  if (typeof raw.name === 'string' && raw.name.trim() !== '' && raw.name.length <= MAX_NAME) {
    rule.name = raw.name.trim();
  }
  if (Array.isArray(raw.defaultTags)) {
    const tags = raw.defaultTags
      .filter(
        (t): t is string => typeof t === 'string' && t.trim() !== '' && t.length <= MAX_TAG_LENGTH
      )
      .map((t) => t.trim())
      .slice(0, MAX_DEFAULT_TAGS);
    if (tags.length > 0) rule.defaultTags = [...new Set(tags)];
  }
  if (isRecord(raw.duplicates)) {
    const d: NonNullable<SiteRule['duplicates']> = {};
    if (oneOf(DUPLICATE_ACTIONS, raw.duplicates.action)) d.action = raw.duplicates.action;
    if (oneOf(DUPLICATE_MATCH_MODES, raw.duplicates.match)) d.match = raw.duplicates.match;
    if (d.action !== undefined || d.match !== undefined) rule.duplicates = d;
  }
  if (oneOf(SHELF_OVERRIDES, raw.shelf)) rule.shelf = raw.shelf;
  if (oneOf(MEMORY_MODES, raw.memory)) rule.memory = raw.memory;
  if (typeof raw.private === 'boolean') rule.private = raw.private;
  if (typeof raw.autoTags === 'boolean') rule.autoTags = raw.autoTags;
  if (typeof raw.openBeside === 'boolean') rule.openBeside = raw.openBeside;
  if (isOpenIn(raw.openIn)) rule.openIn = raw.openIn;
  if (isHomePath(raw.homeUrl)) rule.homeUrl = raw.homeUrl;
  const extra = Object.fromEntries(Object.entries(raw).filter(([k]) => !KNOWN_KEYS.has(k)));
  if (Object.keys(extra).length > 0) rule.extra = extra;
  return rule;
}

/** What is written to `storage.sync`: unknown keys first, so a known field always wins. */
export function serialiseSiteRule(rule: SiteRule): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(rule.extra ?? {}) };
  out.id = rule.id;
  out.pattern = rule.pattern;
  if (rule.name !== undefined) out.name = rule.name;
  if (rule.defaultTags !== undefined) out.defaultTags = rule.defaultTags;
  if (rule.duplicates !== undefined) out.duplicates = rule.duplicates;
  if (rule.shelf !== undefined) out.shelf = rule.shelf;
  if (rule.memory !== undefined) out.memory = rule.memory;
  if (rule.private !== undefined) out.private = rule.private;
  if (rule.autoTags !== undefined) out.autoTags = rule.autoTags;
  if (rule.openBeside !== undefined) out.openBeside = rule.openBeside;
  if (rule.openIn !== undefined) out.openIn = rule.openIn;
  if (rule.homeUrl !== undefined) out.homeUrl = rule.homeUrl;
  out.createdAt = rule.createdAt;
  out.updatedAt = rule.updatedAt;
  return out;
}

/** The size `storage.sync` counts for the item: key plus JSON value, in UTF-8 bytes. */
export function ruleItemBytes(rule: SiteRule): number {
  return new TextEncoder().encode(
    `${SITE_KEY_PREFIX}${rule.id}${JSON.stringify(serialiseSiteRule(rule))}`
  ).length;
}

export class InvalidSiteRuleError extends Error {}

/**
 * Validates a rule the UI sends, strictly (unlike a read, a bad request is an error). Returns the
 * rule without its identity (`id`, timestamps), which the store assigns.
 */
export function validateSiteRuleInput(
  raw: unknown
): Omit<SiteRule, 'id' | 'createdAt' | 'updatedAt' | 'extra'> {
  if (!isRecord(raw)) throw new InvalidSiteRuleError('The rule must be an object.');
  const problem = patternProblem(raw.pattern, true);
  if (problem !== undefined || typeof raw.pattern !== 'string') {
    throw new InvalidSiteRuleError(problem ?? 'The pattern is not valid.');
  }
  const out: Omit<SiteRule, 'id' | 'createdAt' | 'updatedAt' | 'extra'> = {
    // Store the canonical form (lower-cased, no scheme, no trailing dot or slash): the UI shows
    // exactly what will match, and markHostPrivate's exact-string lookup finds the rule instead
    // of forking a duplicate for a dotted or mixed-case spelling of the same site.
    pattern: parseSitePattern(raw.pattern, true).canonical,
  };
  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string' || raw.name.length > MAX_NAME) {
      throw new InvalidSiteRuleError('The name is too long.');
    }
    if (raw.name.trim() !== '') out.name = raw.name.trim();
  }
  if (raw.defaultTags !== undefined) {
    if (
      !Array.isArray(raw.defaultTags) ||
      raw.defaultTags.length > MAX_DEFAULT_TAGS ||
      !raw.defaultTags.every((t) => typeof t === 'string' && t.length <= MAX_TAG_LENGTH)
    ) {
      throw new InvalidSiteRuleError('The default tags are not valid.');
    }
    const tags = [...new Set((raw.defaultTags as string[]).map((t) => t.trim()).filter(Boolean))];
    if (tags.length > 0) out.defaultTags = tags;
  }
  if (raw.duplicates !== undefined) {
    if (!isRecord(raw.duplicates))
      throw new InvalidSiteRuleError('The duplicates setting is not valid.');
    const d: NonNullable<SiteRule['duplicates']> = {};
    if (raw.duplicates.action !== undefined) {
      if (!oneOf(DUPLICATE_ACTIONS, raw.duplicates.action)) {
        throw new InvalidSiteRuleError('The duplicate action is not valid.');
      }
      d.action = raw.duplicates.action;
    }
    if (raw.duplicates.match !== undefined) {
      if (!oneOf(DUPLICATE_MATCH_MODES, raw.duplicates.match)) {
        throw new InvalidSiteRuleError('The duplicate match mode is not valid.');
      }
      d.match = raw.duplicates.match;
    }
    if (d.action !== undefined || d.match !== undefined) out.duplicates = d;
  }
  if (raw.shelf !== undefined) {
    if (!oneOf(SHELF_OVERRIDES, raw.shelf))
      throw new InvalidSiteRuleError('The shelf setting is not valid.');
    out.shelf = raw.shelf;
  }
  if (raw.memory !== undefined) {
    if (!oneOf(MEMORY_MODES, raw.memory))
      throw new InvalidSiteRuleError('The memory setting is not valid.');
    out.memory = raw.memory;
  }
  if (raw.private !== undefined) {
    if (typeof raw.private !== 'boolean')
      throw new InvalidSiteRuleError('Private must be true or false.');
    out.private = raw.private;
  }
  if (raw.autoTags !== undefined) {
    if (typeof raw.autoTags !== 'boolean')
      throw new InvalidSiteRuleError('Auto-tags must be true or false.');
    out.autoTags = raw.autoTags;
  }
  if (raw.openBeside !== undefined) {
    if (typeof raw.openBeside !== 'boolean')
      throw new InvalidSiteRuleError('Open beside must be true or false.');
    out.openBeside = raw.openBeside;
  }
  if (raw.openIn !== undefined) {
    if (!isOpenIn(raw.openIn)) {
      throw new InvalidSiteRuleError('Open in needs a group name, its own window or anywhere.');
    }
    out.openIn = raw.openIn;
  }
  if (raw.homeUrl !== undefined) {
    if (!isHomePath(raw.homeUrl)) {
      throw new InvalidSiteRuleError(
        'The home address must be a path on the site, such as /inbox.'
      );
    }
    out.homeUrl = raw.homeUrl;
  }
  return out;
}
