import { fold, MAX_TAG_NAME_LENGTH, normaliseTagName } from '../tags/names';

/**
 * `#tags` in bookmark titles (reset proposal §5.2, §7.9; the optional `tags.titleTags` setting).
 *
 * Written form: `${cleanTitle} #tag1 #tag2`, tags ordered by case-folded name (then name), so the
 * same state always writes the same string. Chrome Sync carries the title to other devices, which
 * is how the tags travel without a server.
 *
 * Parse-back reads the **maximal trailing run** of whitespace-separated tokens that are each a
 * tag token. Decisions:
 *  - A tag token is `#` followed by a name that is already normalised (see `normaliseTagName`):
 *    exactly one leading `#` (so `##double` is text, not a tag), no whitespace, no invisible
 *    characters, not longer than a tag name may be.
 *  - A name made only of digits is NOT a tag (`Issue #482`), and neither is a bare `#`.
 *  - Because a digit-only tag could never be read back, such a tag is not *representable*:
 *    `formatTitleTags` leaves it out and parse-back must not delete it (callers keep the page's
 *    non-representable tags; see `isTitleTagName`).
 *  - A title made only of tag tokens keeps its FIRST token as the title (`#only` is a title with
 *    no tags; `#a #b` is the title `#a` with tag `b`), so a title never becomes empty. The brief
 *    suggested the last token; the first makes `format('#hashtag', ['x'])` round-trip.
 *  - `formatTitleTags` strips a trailing tag-like run from the clean title first, so that
 *    `parse(format(t, tags))` is `(clean(t), tags)` for every title and every representable tag
 *    set, with one exception: a title that is entirely tag-like and has more than one token
 *    (`#a #b`) is read back as title `#a`.
 */

const DIGITS_ONLY = /^\p{Nd}+$/u;

/** Whether a (normalised) tag name can be written in a title and read back. */
export function isTitleTagName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= MAX_TAG_NAME_LENGTH &&
    normaliseTagName(name) === name &&
    !DIGITS_ONLY.test(name)
  );
}

/** The tag name a token stands for, or undefined if the token is not a tag token. */
function tagOfToken(raw: string): string | undefined {
  const token = raw.normalize('NFC'); // a decomposed "e + accent" is the same tag as "é"
  if (!token.startsWith('#') || token.startsWith('##')) return undefined;
  const name = token.slice(1);
  return isTitleTagName(name) ? name : undefined;
}

/** The tag names of `text` when EVERY whitespace-separated token in it is a tag token; undefined otherwise (or when empty). */
export function parseAllTagTokens(text: string): string[] | undefined {
  const tokens = text.split(/\s+/u).filter((t) => t !== '');
  if (tokens.length === 0) return undefined;
  const names: string[] = [];
  for (const token of tokens) {
    const name = tagOfToken(token);
    if (name === undefined) return undefined;
    names.push(name);
  }
  return names;
}

export interface ParsedTitle {
  /** The title without its trailing tags, trimmed. Never empty unless the input is blank. */
  title: string;
  /** Tag names in the order written (no de-duplication; callers fold and dedupe). */
  tags: string[];
}

export function parseTitleTags(raw: string): ParsedTitle {
  const parts = raw.split(/(\s+)/u); // tokens and the whitespace between them, alternating
  let end = parts.length;
  while (end > 0 && (parts[end - 1] ?? '').trim() === '') end -= 1;
  const tags: string[] = [];
  let start = end; // index of the first token of the trailing run
  for (let i = end - 1; i >= 0; i -= 2) {
    const name = tagOfToken(parts[i] ?? '');
    if (name === undefined) break;
    tags.unshift(name);
    start = i;
  }
  const title = parts.slice(0, start).join('').trim();
  if (title === '' && tags.length > 0) {
    // Nothing but tags: the first token stays as the title.
    return { title: (parts[start] ?? '').trim(), tags: tags.slice(1) };
  }
  return { title, tags };
}

/** Tag names in the canonical written order, deduplicated by case-folded name, unrepresentable ones left out. */
export function canonicalTitleTags(names: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const name of names) {
    if (!isTitleTagName(name)) continue;
    const key = fold(name);
    if (!seen.has(key)) seen.set(key, name);
  }
  return [...seen.entries()]
    .sort(([ka, a], [kb, b]) => (ka < kb ? -1 : ka > kb ? 1 : a < b ? -1 : a > b ? 1 : 0))
    .map(([, name]) => name);
}

/** `${cleanTitle} #a #b`: the title with its own trailing tag-like run removed, then the tags. */
export function formatTitleTags(title: string, tagNames: readonly string[]): string {
  const clean = parseTitleTags(title).title;
  const tags = canonicalTitleTags(tagNames);
  if (tags.length === 0) return clean;
  return `${clean} ${tags.map((t) => `#${t}`).join(' ')}`;
}
