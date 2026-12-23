/**
 * Tags to offer for an article (§7.18), in this order of trust: the site's rules, what the person
 * accepted as a learned rule, and tags named in the title are CLEAR matches (they may be applied
 * automatically when the person turns that on). Tags named only in the page text, tags of the same
 * site and the local model's ideas are only ever suggestions. Existing tags come first.
 */
import { applyTagRules, learnedRuleFor } from '../context/learned';
import type { PageMeta, Tag, TaggedDb } from '../db';
import { sameTag } from '../tags/match';
import { fold } from '../tags/names';
import { suggestTagsForUrl } from '../tags/tags';
import type { Suggested } from './types';

export interface SuggestDeps {
  db: TaggedDb;
  isPrivate: (url: string) => boolean;
  /** The site rules' default tags and the automatic ones (§7.10, §7.17). */
  defaultTagsFor: (url: string, title?: string) => Promise<readonly string[]>;
}

export interface Suggestion {
  all: string[];
  clear: string[];
}

export const MAX_SUGGESTED = 6;
const MIN_WORD = 3;

/** `name` as a whole word (or phrase) of `text`. Both folded. */
function named(text: string, name: string): boolean {
  if (name.length < MIN_WORD) return false;
  const word = /[\p{L}\p{N}]/u;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const before = text[at - 1] ?? ' ';
    const after = text[at + name.length] ?? ' ';
    if (!word.test(before) && !word.test(after)) return true;
  }
  return false;
}

export async function suggestForArticle(
  deps: SuggestDeps,
  page: PageMeta,
  tags: readonly Tag[],
  options: { text?: string; sameSite?: boolean; model?: readonly string[] } = {}
): Promise<Suggestion> {
  if (deps.isPrivate(page.url)) return { all: [], clear: [] };
  // A pasted link has its address for a title: its words are not the article's.
  const title = page.title === page.url ? '' : fold(page.title);
  const rules = await learnedRuleFor(deps.db, page.url, deps.isPrivate);
  const site = await deps.defaultTagsFor(page.url, title ? page.title : undefined);
  const inTitle = tags.filter((t) => named(title, t.key)).map((t) => t.name);
  const clear = applyTagRules([...site, ...inTitle], rules);

  const others: string[] = [];
  const text = fold(options.text ?? '');
  for (const t of tags) {
    const leaf = t.key.slice(t.key.lastIndexOf('/') + 1);
    if (named(title, leaf) || named(text, t.key)) others.push(t.name);
  }
  if (options.sameSite) {
    const near = await suggestTagsForUrl(deps.db, page.url, page.tagIds, 3, deps.isPrivate);
    others.push(...near.map((s) => s.tag.name));
  }
  others.push(...(options.model ?? []));

  const have = tags.filter((t) => page.tagIds.includes(t.id)).map((t) => t.name);
  const unique = (names: readonly string[], not: readonly string[]) =>
    names.filter(
      (n, i) => !not.some((h) => sameTag(h, n)) && names.findIndex((o) => sameTag(o, n)) === i
    );
  const clearNew = unique(clear, have);
  const exists = (n: string) => tags.some((t) => sameTag(t.name, n));
  const rest = unique(
    others.filter((n) => !rules.dropTags.some((d) => sameTag(d, n))),
    [...have, ...clearNew]
  );
  const all = [...clearNew, ...rest].sort((a, b) => Number(exists(b)) - Number(exists(a)));
  return { all: all.slice(0, MAX_SUGGESTED), clear: clearNew };
}

/** Names as the row keeps them. */
export const asSuggested = (names: readonly string[], tags: readonly Tag[]): Suggested[] =>
  names.map((name) => {
    const id = tags.find((t) => sameTag(t.name, name))?.id;
    return id === undefined ? { name } : { name, id };
  });

/** What is on offer now: current names, nothing for a tag that is gone. */
export const suggestedNames = (
  suggested: readonly Suggested[] | undefined,
  nameOf: (id: string) => string | undefined
): string[] =>
  (suggested ?? []).flatMap((s) => (s.id === undefined ? s.name : (nameOf(s.id) ?? [])));
