import type { PageMeta, Quote, TaggedDb } from '../db';

/**
 * Sentences saved with a page (`tags-6hbg`). They are part of the page's record, as its note is, so
 * they are merged, exported, removed and brought back with it.
 */
export const MAX_QUOTE = 2_000;
export const MAX_QUOTES = 50;

/** Whether a page's record holds nothing the person did: no tag, note, name, quote or archiving. */
export const holdsNothing = (p: PageMeta): boolean =>
  p.tagIds.length === 0 && !p.note && !p.name && !p.quotes?.length && p.archivedAt === undefined;

/** Text as it is kept: one space between words, one line for each paragraph, a limited length. */
export function cleanQuote(raw: string): { text: string; cut: boolean } {
  const text = raw
    // Zero-width and direction marks do not show, and would keep the link from finding the text.
    .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/[^\S\n]+/gu, ' ')
    .replace(/ ?\n[ \n]*/g, '\n')
    .replace(/\p{Cc}/gu, (c) => (c === '\n' ? c : ''))
    .trim();
  if (text.length <= MAX_QUOTE) return { text, cut: false };
  const part = text.slice(0, MAX_QUOTE);
  // At the end of a word, when there are words.
  const end = Math.max(part.lastIndexOf(' '), part.lastIndexOf('\n'));
  const cut = end > MAX_QUOTE / 2 ? part.slice(0, end) : part.replace(/[\ud800-\udbff]$/, '');
  return { text: cut.trim(), cut: true };
}

/** Quotes from a file, or none. A bad one costs itself, not its page. */
export function readQuotes(raw: unknown): Quote[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const good = raw.slice(0, MAX_QUOTES).flatMap((q): Quote[] => {
    if (typeof q !== 'object' || q === null) return [];
    const { text, at } = q as Record<string, unknown>;
    if (typeof text !== 'string' || !Number.isSafeInteger(at) || (at as number) < 0) return [];
    const clean = cleanQuote(text.slice(0, MAX_QUOTE * 2)).text;
    return clean ? [{ text: clean, at: at as number }] : [];
  });
  return mergeQuotes(good, undefined);
}

/** Both sides' quotes, each text once and each `at` once, oldest first. */
export function mergeQuotes(
  a: readonly Quote[] | undefined,
  b: readonly Quote[] | undefined
): Quote[] | undefined {
  const texts = new Set<string>();
  const ats = new Set<number>();
  const out: Quote[] = [];
  for (const q of [...(a ?? []), ...(b ?? [])]) {
    if (texts.has(q.text) || out.length >= MAX_QUOTES) continue;
    let { at } = q;
    while (ats.has(at)) at += 1;
    texts.add(q.text);
    ats.add(at);
    out.push(at === q.at ? q : { ...q, at });
  }
  return out.length ? out.sort((x, y) => x.at - y.at) : undefined;
}

const enc = (s: string) => encodeURIComponent(s).replace(/-/g, '%2D');
const EXACT = 200;

/**
 * An address that opens at the quote. Chrome finds a short text whole; for one that is long or goes
 * over several paragraphs it needs how it starts and how it ends.
 */
export function quoteUrl(url: string, text: string): string {
  const lines = text.split('\n');
  let find = enc(text);
  if (lines.length > 1 || text.length > EXACT) {
    const words = (line: string) => line.split(' ').filter(Boolean);
    const start = words(lines[0] ?? '')
      .slice(0, 6)
      .join(' ')
      .slice(0, EXACT);
    const end = words(lines.at(-1) ?? '')
      .slice(-6)
      .join(' ')
      .slice(-EXACT);
    find = `${enc(start)},${enc(end)}`;
  }
  return `${url}${url.includes('#') ? '' : '#'}:~:text=${find}`;
}

export interface QuoteChange {
  op: 'add' | 'remove';
  key: string;
  url: string;
  title: string;
  quote: Quote;
  /** The page was not saved before. */
  made?: true;
  matchKey?: string;
}

/** Puts a quote on its page, or takes it off. `false`: there was nothing to do. */
export async function applyQuote(
  db: TaggedDb,
  change: QuoteChange,
  back: boolean,
  now: number
): Promise<boolean> {
  const { key, url, title, quote, made, matchKey } = change;
  const page = await db.pages.get(key);
  const has = page?.quotes?.some((q) => q.text === quote.text) ?? false;
  if ((change.op === 'add') === back) {
    if (!page || !has) return false;
    const { quotes, ...rest } = page;
    const left = quotes?.filter((q) => q.text !== quote.text);
    const next: PageMeta = { ...rest, ...(left?.length ? { quotes: left } : {}), updatedAt: now };
    if (made && holdsNothing(next) && next.bookmarkId === undefined && next.retrievals === 0) {
      await db.pages.delete(key);
    } else await db.pages.put(next);
    return true;
  }
  if (has || (page?.quotes?.length ?? 0) >= MAX_QUOTES) return false;
  const base: PageMeta = page ?? {
    key,
    url,
    title,
    tagIds: [],
    createdAt: now,
    updatedAt: now,
    retrievals: 0,
    ...(matchKey === undefined ? {} : { matchKey }),
  };
  await db.pages.put({ ...base, quotes: mergeQuotes(base.quotes, [quote]), updatedAt: now });
  return true;
}
