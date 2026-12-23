/**
 * Turns parsed links into what an import would save. Pure apart from the private-site guard the
 * caller passes in: a private address leaves this file only as a count.
 */
import { MAX_NEW_LEVELS, normaliseTagName, tagKey } from '../tags/names';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import type { ParsedLink } from './formats';

export const MAX_IMPORT_LINKS = 20_000;
export const MAX_TITLE = 1_000;
export const MAX_NOTE = 10_000;
const MAX_SEGMENT = 60;
const MAX_LABELS = 10;
const MAX_TAGS_PER_PAGE = 20;

export const SKIP_REASONS = [
  'browser',
  'file',
  'javascript',
  'data',
  'other',
  'invalid',
  'private',
  'tooLong',
  'overLimit',
  'repeated',
  /** Not a link: a whole collection, list or folder of the file (counted by the reader). */
  'unreadable',
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];
export type Skipped = Record<SkipReason, number>;

export const noSkipped = (): Skipped =>
  Object.fromEntries(SKIP_REASONS.map((r) => [r, 0])) as Skipped;

/** One page to import, as it is persisted while the import runs. */
export interface Planned {
  key: string;
  url: string;
  title: string;
  /** Tag names, already cleaned. */
  tags: string[];
  /** The tag that stands for the collection (what a workspace includes). */
  collection?: string;
  note?: string;
  createdAt?: number;
}

const BROWSER = new Set([
  'chrome:',
  'chrome-extension:',
  'chrome-search:',
  'chrome-untrusted:',
  'devtools:',
  'edge:',
  'brave:',
  'opera:',
  'vivaldi:',
  'about:',
  'moz-extension:',
  'extension:',
  'view-source:',
]);

function skipReason(url: string): SkipReason | undefined {
  if (url.length > 8192) return 'tooLong';
  let scheme: string;
  try {
    scheme = new URL(url).protocol;
  } catch {
    return 'invalid';
  }
  if (scheme === 'http:' || scheme === 'https:') return isHttpUrl(url) ? undefined : 'invalid';
  if (BROWSER.has(scheme)) return 'browser';
  if (scheme === 'file:') return 'file';
  if (scheme === 'javascript:') return 'javascript';
  if (scheme === 'data:') return 'data';
  return 'other';
}

/** Cut to length without leaving half a character (or a lone half from the file) behind. */
export const cut = (text: string, max: number): string =>
  text.slice(0, max).replace(/\p{Cs}/gu, '');

/**
 * `user:password@` in a percent-encoded address, as a query carries one. It ends where the host
 * would have: at a slash, a question mark, the next parameter or a quote, encoded or not.
 */
const IN_ENCODED = /((?:%2F|%5C){2})(?:(?!%(?:2F|3F|23|26|22|20|5C))[^\s/\\?#&"<>])+(?:@|%40)/gi;
/** The same in a query, where the address may also be written out. */
const IN_QUERY =
  /((?:[/\\]|%2F|%5C){2})(?:(?!%(?:2F|3F|23|26|22|20|5C))[^\s/\\?#&"<>])+(?:@|%40)/gi;

/**
 * Takes `user:password@` off every address inside free text: after `://`, after a single slash for
 * web and file-transfer schemes, and after a bare `//` when there is a password. Done before any
 * cut, which could otherwise drop the `@` and leave the password. Each pattern is anchored on its
 * slashes, so it stays linear.
 *
 * `user:password@host` with nothing before it stays: `To:bob@host.test` reads the same.
 */
const scrub = (text: string): string =>
  text
    .replace(/(:[/\\]{2})[^\s/\\?#]*@/g, '$1')
    .replace(/((?:https?|ftp|wss?):[/\\])[^\s/\\?#]*@/gi, '$1')
    .replace(/([/\\]{2})[^\s/\\?#:@]*:[^\s/\\?#]*@/g, '$1')
    .replace(IN_ENCODED, '$1');

/** An address without credentials of its own, or of an address inside its query or fragment. */
function withoutCredentials(href: string): string {
  const url = stripCredentials(href);
  const at = url.search(/[?#]/);
  return at < 0 ? url : url.slice(0, at) + url.slice(at).replace(IN_QUERY, '$1');
}

/** One line of plain text: no control or bidi-override characters, no runs of white space. */
export const cleanTitle = (raw: string): string =>
  cut(
    cut(scrub(raw), MAX_TITLE * 2)
      .replace(/\s+/gu, ' ')
      .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '')
      .trim(),
    MAX_TITLE
  ).trim();

/**
 * A folder or collection name as ONE level of a tag name, or '' when nothing is left. Cleaning one
 * thing can uncover another (`# #`, `-#`), so it repeats until the name no longer changes.
 */
function segment(raw: string): string {
  let name = cut(scrub(raw), MAX_SEGMENT * 3);
  for (;;) {
    const next = cut(normaliseTagName(name).replace(/\/+/g, '-'), MAX_SEGMENT).replace(
      /^-+|-+$/g,
      ''
    );
    if (next === name) return name;
    name = next;
  }
}

/** `parent/child`, at most 3 levels: anything deeper rolls up into the third. */
export function pathTag(path: readonly string[]): string {
  // A name the import made up (`onetab/group-2`) already carries its levels.
  const parts = path.flatMap((p) => (p.startsWith('session-buddy/') ? p.split('/') : [p]));
  return parts.map(segment).filter(Boolean).slice(0, MAX_NEW_LEVELS).join('/');
}

const validDate = (at: number | undefined, now: number): number | undefined =>
  at !== undefined && at >= Date.UTC(2000, 0, 1) && at <= now + 86_400_000 ? at : undefined;

export interface Plan {
  pages: Planned[];
  skipped: Skipped;
}

export function planLinks(
  links: readonly ParsedLink[],
  deps: { isPrivate: (url: string) => boolean; now: number }
): Plan {
  const skipped = noSkipped();
  const byKey = new Map<string, Planned>();
  for (const link of links) {
    // Incognito first: its address is not looked at, let alone kept.
    if (link.incognito) {
      skipped.private += 1;
      continue;
    }
    const reason = skipReason(link.url);
    if (reason) {
      skipped[reason] += 1;
      continue;
    }
    const url = withoutCredentials(new URL(link.url).href);
    if (deps.isPrivate(url) || deps.isPrivate(link.url)) {
      skipped.private += 1;
      continue;
    }
    if (url.length > 8192) {
      skipped.tooLong += 1;
      continue;
    }
    const collection = pathTag(link.path);
    const names = [
      collection,
      ...(link.labels ?? []).slice(0, MAX_LABELS).map((l) => pathTag([l])),
    ].filter(Boolean);
    const key = normalisedKey(url);
    const seen = byKey.get(key);
    if (seen) {
      skipped.repeated += 1;
      const have = new Set(seen.tags.map(tagKey));
      for (const name of names) {
        if (seen.tags.length >= MAX_TAGS_PER_PAGE) break;
        if (!have.has(tagKey(name))) seen.tags.push(name);
      }
      continue;
    }
    if (byKey.size >= MAX_IMPORT_LINKS) {
      skipped.overLimit += 1;
      continue;
    }
    const createdAt = validDate(link.createdAt, deps.now);
    const note = link.note === undefined ? '' : cut(scrub(link.note.trim()), MAX_NOTE);
    byKey.set(key, {
      key,
      url,
      // A title that is just the address is the address, without its credentials.
      title: (link.title.trim() === link.url ? '' : cleanTitle(link.title)) || url,
      tags: [...new Map(names.map((n) => [tagKey(n), n])).values()],
      ...(collection ? { collection } : {}),
      ...(note ? { note } : {}),
      ...(createdAt === undefined ? {} : { createdAt }),
    });
  }
  return { pages: [...byKey.values()], skipped };
}
