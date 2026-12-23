import { fold, naturalCompare, tagKey } from './names';

/**
 * THE tag matching function (M4-4, nested tags). A nested tag is a tag whose name has slashes:
 * `work/client-a`. A query `work` covers `work` and everything under `work/`, on whole segments
 * only (`work` never covers `workshop`). A query `=#work` covers `work` alone.
 *
 * Every place that asks "does this tag match that name" goes through here; `match.source.test.ts`
 * fails when a new direct comparison appears elsewhere.
 */
export const ONLY_PREFIX = '=#';

export interface TagTerm {
  /** Case-folded name. */
  key: string;
  /** `=#name`: the tag itself, not what is under it. */
  only: boolean;
}

export function parseTerm(term: string): TagTerm {
  const only = term.startsWith(ONLY_PREFIX);
  return { key: tagKey(only ? term.slice(ONLY_PREFIX.length) : term), only };
}

/** `name` of a term as written, without the "only" marker. */
export const termName = (term: string): string =>
  term.startsWith(ONLY_PREFIX) ? term.slice(ONLY_PREFIX.length) : term;

/** `#work`, or `=#work` for "only this tag". */
export const showTerm = (term: string): string =>
  term.startsWith(ONLY_PREFIX) ? term : `#${term}`;

const under = (key: string, parent: string): boolean =>
  key.length > parent.length && key[parent.length] === '/' && key.startsWith(parent);

/**
 * The same test on keys that are ALREADY folded (hot loops): does the folded query term
 * (`work` or `=#work`) cover the folded tag key?
 */
export function keyCovers(termKey: string, key: string): boolean {
  if (termKey.startsWith(ONLY_PREFIX)) return key === termKey.slice(ONLY_PREFIX.length);
  return termKey !== '' && (key === termKey || under(key, termKey));
}

/** Does the query term cover the tag name? Both as written. */
export function tagCovers(term: string, name: string): boolean {
  const t = parseTerm(term);
  return t.key !== '' && keyCovers(t.only ? `${ONLY_PREFIX}${t.key}` : t.key, tagKey(name));
}

/** The same tag (identity, not coverage). */
export const sameTag = (a: string, b: string): boolean => tagKey(a) === tagKey(b);

/** Is every tag that `inner` covers also covered by `outer`? */
export function termWithin(inner: string, outer: string): boolean {
  const i = parseTerm(inner);
  const o = parseTerm(outer);
  if (i.key === '' || o.key === '') return false;
  if (o.only) return i.only && i.key === o.key;
  return i.key === o.key || under(i.key, o.key);
}

/** Autocomplete: does any segment of the folded key start with the folded prefix? */
export function segmentPrefix(key: string, prefix: string): boolean {
  return prefix === '' || key.startsWith(prefix) || key.includes(`/${prefix}`);
}

/**
 * The names above `name`, nearest last: `a/b/c` gives `a`, `a/b`. Empty segments (only old or
 * imported names have them) make no parent of their own.
 */
export function ancestorNames(name: string): string[] {
  const parts = name.split('/');
  const out: string[] = [];
  for (let i = 1; i < parts.length; i += 1) {
    const prefix = parts.slice(0, i).join('/');
    if (parts[i - 1] !== '' && parts.slice(i).some((p) => p !== '')) out.push(prefix);
  }
  return out;
}

/**
 * The deepest name that covers every one of `names` (which share a first segment): the name
 * itself when they are all the same tag, else their common parent.
 */
export function commonName(names: readonly string[]): string {
  const split = names.map((n) => n.split('/'));
  const first = split[0] ?? [];
  let depth = 0;
  while (
    depth < first.length &&
    split.every((s) => s[depth] !== undefined && fold(s[depth] as string) === fold(first[depth]!))
  ) {
    depth += 1;
  }
  return first.slice(0, depth).join('/') || (names[0] ?? '');
}

/** The first segment of a folded key: the subtree a tag sits in. */
export const rootKey = (key: string): string => key.split('/')[0] || key;

/** The last segment, for a chip; the whole name when there is nothing to show. */
export function leafName(name: string): string {
  return name.split('/').filter(Boolean).pop() ?? name;
}

/**
 * The name `name` gets when `from` (and its subtree) becomes `to`; undefined when `from` does not
 * cover it. Segments are replaced, so the child keeps its own spelling. A `=#` term keeps its mark.
 */
export function movedName(name: string, from: string, to: string): string | undefined {
  const only = name.startsWith(ONLY_PREFIX);
  const bare = termName(name);
  if (!tagCovers(from, bare)) return undefined;
  const depth = from.split('/').length;
  const moved = [to, ...bare.split('/').slice(depth)].join('/');
  return only ? `${ONLY_PREFIX}${moved}` : moved;
}

export interface TreeNode<T> {
  /** The full name. */
  name: string;
  /** Folded full name. */
  key: string;
  depth: number;
  /** Absent for a parent that only exists through its children. */
  item?: T;
  children: TreeNode<T>[];
}

/** The tags as a tree; a missing parent gets a node of its own without an item. */
export function tagTree<T extends { name: string }>(items: readonly T[]): TreeNode<T>[] {
  const roots: TreeNode<T>[] = [];
  const byKey = new Map<string, TreeNode<T>>();
  const node = (name: string): TreeNode<T> => {
    const key = fold(name);
    const found = byKey.get(key);
    if (found) return found;
    const above = ancestorNames(name);
    const parent = above.length > 0 ? node(above[above.length - 1] as string) : undefined;
    const made: TreeNode<T> = { name, key, depth: parent ? parent.depth + 1 : 0, children: [] };
    (parent?.children ?? roots).push(made);
    byKey.set(key, made);
    return made;
  };
  // Shallow names first, so a parent that is a tag keeps its own spelling.
  for (const item of [...items].sort((a, b) => a.name.length - b.name.length)) {
    const n = node(item.name);
    n.item = item;
    n.name = item.name;
  }
  const sort = (list: TreeNode<T>[]) => {
    list.sort((a, b) => naturalCompare(a.key, b.key));
    for (const n of list) sort(n.children);
  };
  sort(roots);
  return roots;
}

/**
 * Display colour (M4-4): a chosen colour wins; else a tag made since nesting takes the nearest
 * ancestor tag's colour; else the tag's own stored one. Nothing is written.
 */
export function effectiveColors<C extends string>(
  tags: readonly { name: string; color: C; colorSet?: boolean; inherits?: boolean }[]
): Record<string, C> {
  const byKey = new Map(tags.map((t) => [fold(t.name), t]));
  const memo = new Map<string, C>();
  const colorOf = (tag: (typeof tags)[number]): C => {
    const key = fold(tag.name);
    const known = memo.get(key);
    if (known !== undefined) return known;
    const parent = ancestorNames(key)
      .reverse()
      .map((k) => byKey.get(k))
      .find((t) => t !== undefined);
    const color = tag.colorSet || !tag.inherits || !parent ? tag.color : colorOf(parent);
    memo.set(key, color);
    return color;
  };
  return Object.fromEntries(tags.map((t) => [t.name, colorOf(t)]));
}
