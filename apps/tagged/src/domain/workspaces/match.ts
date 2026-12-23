import { keyCovers, sameTag, tagCovers, termWithin } from '../tags/match';
import { tagKey } from '../tags/names';

/**
 * Pure workspace matching (§3.8). A page belongs when it has ANY include tag and NO exclude tag.
 * A tag name covers its subtree (`work` covers `work/client-a`), `=#work` covers `work` alone.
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
  /** The tags that bumped it: the page's own (real child) names, spelt as the workspace does when they are the same tag. */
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
  const include = def.include.map(tagKey);
  const exclude = def.exclude.map((term) => ({ term, key: tagKey(term) }));
  const out: MatchResult<T> = { matched: [], bumped: [] };
  for (const item of items) {
    const keys = item.tagNames.map((name) => ({ name, key: tagKey(name) }));
    if (!include.some((t) => keys.some((k) => keyCovers(t, k.key)))) continue;
    const because = new Set<string>();
    for (const e of exclude) {
      for (const k of keys) {
        if (keyCovers(e.key, k.key)) because.add(sameTag(e.term, k.name) ? e.term : k.name);
      }
    }
    if (because.size > 0) out.bumped.push({ item, because: [...because] });
    else out.matched.push(item);
  }
  return out;
}

/** Includes that an exclude swallows whole: every page with one is bumped. */
export function conflictingTags(def: Definition): string[] {
  return def.include.filter((n) => def.exclude.some((e) => termWithin(n, e)));
}

/** Whether the workspace's include list asks for this tag name. */
export const includesTag = (def: Definition, name: string): boolean =>
  def.include.some((term) => tagCovers(term, name));
