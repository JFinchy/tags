import type { OmniboxSuggestResult } from '../../platform/chrome-api';
import { parse, type RankedResult } from '../palette';

/**
 * Omnibox suggestions for the keyword `t` (reset proposal §7.1, §7.8): a PURE function from the
 * ranked palette results to Chrome's suggestion rows. The ranking is the palette's (open tabs
 * first, in MRU order, then the archive); nothing here re-ranks.
 *
 * Two things matter more than looks:
 *
 *  1. **Escaping.** `description` is XML. Page titles, URLs and tag names are written by the pages
 *     and by the user; a title like `<script>` or one with a lone `&` must neither break the
 *     dropdown nor inject markup. Every piece of page text goes through `escapeXml` (`& < > " '`)
 *     after `sanitiseText` (control characters, lone surrogates and XML non-characters removed),
 *     and only OUR tags (`<match>`, `<dim>`, `<url>`) are emitted unescaped.
 *  2. **Opaque content.** A row's `content` is a token (`tab:<id>` or `page:<key>`), never a URL. The
 *     worker resolves it against live state on Enter, so nothing that comes back from the address
 *     bar can make the worker open an arbitrary URL.
 *
 * Text is truncated by code point, so a surrogate pair is never cut in half.
 */

/** Chrome shows about eight rows; more are wasted work. */
export const OMNIBOX_LIMIT = 8;
const MAX_TITLE = 100;
const MAX_URL = 80;
const MAX_TAG = 24;
const MAX_TAGS = 4;
/** A token longer than this is not offered (Chrome does not promise to round-trip huge `content`). */
const MAX_TOKEN = 2048;

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ENTITIES[c] as string);
}

/** The inverse of `escapeXml`, for tests and for reading our own descriptions back. */
export function unescapeXml(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|apos);/g, (_m, name: string) => {
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name] as string;
  });
}

// Control characters (incl. newlines and tabs), line/paragraph separators, and the XML
// non-characters U+FFFE/U+FFFF become one space; a lone surrogate becomes U+FFFD.
const CONTROLS = /[\p{Cc}\u2028\u2029\uFFFE\uFFFF]+/gu;
// Format characters (\p{Cf}): bidi overrides and isolates (U+202A-202E, U+2066-2069, U+200E/F), zero-width
// space/joiners, the BOM, soft hyphen. They are invisible, and a right-to-left override in a title
// could make it read as a different URL line. They are REMOVED (not spaced) so words stay whole; a
// ZWJ emoji sequence therefore shows as its separate emoji.
const FORMAT_CHARS = /\p{Cf}/gu;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Page text made safe to show: no control characters, no lone surrogates, collapsed whitespace. */
export function sanitiseText(text: string): string {
  return text
    .replace(LONE_SURROGATE, '�')
    .replace(FORMAT_CHARS, '')
    .replace(CONTROLS, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** At most `max` code points, ending in an ellipsis when cut. Never splits a surrogate pair. */
export function truncate(text: string, max: number): string {
  const points = Array.from(text);
  if (points.length <= max) return text;
  return `${points.slice(0, Math.max(0, max - 1)).join('')}…`;
}

const clean = (text: string, max: number) => truncate(sanitiseText(text), max);

/** `text` with each occurrence of a query term wrapped in `<match>`; everything is escaped. */
function highlight(text: string, terms: readonly string[]): string {
  const points = Array.from(text);
  const lower = points.map((p) => p.toLowerCase());
  // Case mapping that changes the length would misalign ranges: skip highlighting then.
  if (lower.some((l, i) => Array.from(l).length !== 1 || points[i] === undefined)) {
    return escapeXml(text);
  }
  const marked = new Array<boolean>(points.length).fill(false);
  const haystack = lower.join('');
  const index = new Map<number, number>(); // code unit offset -> point index
  let offset = 0;
  lower.forEach((l, i) => {
    index.set(offset, i);
    offset += l.length;
  });
  for (const term of terms) {
    const needle = term.toLowerCase();
    if (!needle) continue;
    for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
      const start = index.get(at);
      if (start === undefined) continue;
      const length = Array.from(needle).length;
      for (let i = start; i < Math.min(points.length, start + length); i += 1) marked[i] = true;
    }
  }
  let out = '';
  let run = '';
  let runMarked = false;
  const flush = () => {
    if (run) out += runMarked ? `<match>${escapeXml(run)}</match>` : escapeXml(run);
    run = '';
  };
  points.forEach((p, i) => {
    if (marked[i] !== runMarked) {
      flush();
      runMarked = marked[i] as boolean;
    }
    run += p;
  });
  flush();
  return out;
}

export const tabToken = (tabId: number): string => `tab:${tabId}`;
export const pageToken = (key: string): string => `page:${key}`;

export type OmniboxToken = { kind: 'tab'; tabId: number } | { kind: 'page'; key: string };

/**
 * Reads a `content` string back into a token, or `undefined` for anything else (which the worker
 * then treats as plain text the user typed). A token is only a claim: the caller must check it
 * against live state.
 */
export function parseToken(content: string): OmniboxToken | undefined {
  const tab = /^tab:([1-9]\d{0,14})$/.exec(content);
  if (tab) {
    const tabId = Number(tab[1]);
    return Number.isSafeInteger(tabId) ? { kind: 'tab', tabId } : undefined;
  }
  if (content.startsWith('page:') && content.length > 5 && content.length <= MAX_TOKEN) {
    return { kind: 'page', key: content.slice(5) };
  }
  return undefined;
}

function displayUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = `${u.pathname}${u.search}`.replace(/^\/$/, '');
    return `${u.host.replace(/^www\./, '')}${path}`;
  } catch {
    return url;
  }
}

function row(
  token: string,
  kind: string,
  title: string,
  url: string,
  tagNames: readonly string[],
  terms: readonly string[],
  extra?: string
): OmniboxSuggestResult {
  const shownTitle = clean(title, MAX_TITLE) || clean(url, MAX_TITLE) || 'Untitled';
  const tags = tagNames
    .slice(0, MAX_TAGS)
    .map((t) => `#${clean(t, MAX_TAG)}`)
    .join(' ');
  const parts = [
    `<dim>${escapeXml(kind)}${extra ? ` · ${escapeXml(extra)}` : ''}</dim>`,
    highlight(shownTitle, terms),
    `<url>${escapeXml(clean(displayUrl(url), MAX_URL))}</url>`,
  ];
  if (tags) parts.push(`<dim>${escapeXml(tags)}</dim>`);
  return { content: token, description: parts.join(' ') };
}

/**
 * Rows for `ranked`, in the order given, at most `limit`. Workspaces are skipped (they cannot be
 * opened yet). `text` is the raw input; it supplies the terms to highlight.
 */
export function omniboxSuggestions(
  text: string,
  ranked: readonly RankedResult[],
  limit = OMNIBOX_LIMIT
): OmniboxSuggestResult[] {
  const terms = parse(text).terms.filter((t) => t.length > 0);
  const out: OmniboxSuggestResult[] = [];
  for (const r of ranked) {
    if (out.length >= Math.max(0, limit)) break;
    if (r.kind === 'tab') {
      out.push(
        row(
          tabToken(r.tab.id),
          'Open tab',
          r.tab.title,
          r.tab.url,
          r.tagNames,
          terms,
          r.tab.suspended ? 'suspended' : undefined
        )
      );
    } else if (r.kind === 'archive') {
      const token = pageToken(r.page.key);
      if (token.length > MAX_TOKEN) continue;
      out.push(
        row(
          token,
          'Saved',
          r.page.title,
          r.page.url,
          r.tagNames,
          terms,
          r.shelved ? 'shelved' : undefined
        )
      );
    }
  }
  return out;
}

/** The row Chrome shows while the user types after the keyword. `%s` is the typed text. */
export const DEFAULT_SUGGESTION_DESCRIPTION =
  'Search open tabs and saved pages for <match>%s</match>';
