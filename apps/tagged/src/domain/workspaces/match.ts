import { tagKey } from '../tags/names';

/**
 * Pure workspace matching (§3.8). A page belongs when it has ANY include tag and NO exclude tag.
 * Exclude always wins, and the result says which tags bumped it. An empty include list matches
 * nothing (never "everything"), so a half-built workspace cannot open the whole archive.
 */
export interface Matchable {
  tagNames: readonly string[];
}

export interface Definition {
  include: readonly string[];
  exclude: readonly string[];
}

export interface Bumped<T> {
  item: T;
  /** The exclude tags the page carries, as the workspace spells them. */
  because: string[];
}

export interface MatchResult<T> {
  matched: T[];
  bumped: Array<Bumped<T>>;
}

export function matchWorkspace<T extends Matchable>(
  def: Definition,
  items: readonly T[]
): MatchResult<T> {
  const include = new Set(def.include.map(tagKey));
  const out: MatchResult<T> = { matched: [], bumped: [] };
  for (const item of items) {
    const keys = new Set(item.tagNames.map(tagKey));
    if (![...include].some((k) => keys.has(k))) continue;
    const because = def.exclude.filter((n) => keys.has(tagKey(n)));
    if (because.length > 0) out.bumped.push({ item, because });
    else out.matched.push(item);
  }
  return out;
}

/** Tags in both lists: every page with one is bumped. */
export function conflictingTags(def: Definition): string[] {
  const exclude = new Set(def.exclude.map(tagKey));
  return def.include.filter((n) => exclude.has(tagKey(n)));
}
