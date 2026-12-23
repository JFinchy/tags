import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';

/** A pasted list of links: plain URLs or Markdown links, one or many per line. */
export interface PastedLink {
  url: string;
  title?: string;
}

export interface PastedList {
  links: PastedLink[];
  /** Lines and addresses that are not http or https. */
  notLinks: number;
  repeated: number;
}

export const MAX_PASTE_CHARS = 1_000_000;
/** The most one add takes. The rest is handed back, never dropped. */
export const MAX_PASTE_LINKS = 5000;

/** The longest address the queue takes: its messages refuse a longer key. */
const MAX_URL_CHARS = 8192;

// A Markdown link (its title may hold one level of brackets), or a bare address. Every part is
// bounded or cannot be split two ways: otherwise one long line takes minutes (quadratic).
const TOKEN =
  /\[((?:[^[\]]|\[[^\]]{0,200}\]){0,500})\]\(\s*<?([a-z][a-z0-9+.-]{0,30}:[^\s()>]{0,8192}(?:\([^\s()]{0,8192}\)[^\s()>]{0,8192}){0,100})>?\s*\)|\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s<>"'`]+/gi;

/** Punctuation that ends a sentence, not the address. A ")" stays when it closes one inside. */
function trimEnd(url: string): string {
  // Counted once and walked back once: a long run of punctuation costs no more than its length.
  let unopened = url.split(')').length - url.split('(').length;
  let end = url.length;
  for (; end > 0; end -= 1) {
    const last = url[end - 1] as string;
    if (last === ')' && unopened > 0) unopened -= 1;
    else if (!'.,;:!?]}>'.includes(last)) break;
  }
  return url.slice(0, end);
}

export function parseLinks(text: string): PastedList {
  const out: PastedList = { links: [], notLinks: 0, repeated: 0 };
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const found = [...line.matchAll(TOKEN)];
    if (found.length === 0) out.notLinks += 1;
    for (const m of found) {
      const found = m[2] ?? m[0];
      // Too long is told before any work is done on it.
      const raw = found.length > MAX_URL_CHARS ? '' : (m[2] ?? trimEnd(found));
      if (!isHttpUrl(raw)) {
        out.notLinks += 1;
        continue;
      }
      const url = stripCredentials(raw);
      const key = normalisedKey(url);
      if (key.length > MAX_URL_CHARS) {
        out.notLinks += 1;
        continue;
      }
      if (seen.has(key)) {
        out.repeated += 1;
        continue;
      }
      seen.add(key);
      const title = m[1]?.trim().slice(0, 500);
      out.links.push(title ? { url, title } : { url });
    }
  }
  return out;
}

/** Links written back as lines that `parseLinks` reads again. */
export const linkLines = (links: readonly PastedLink[]): string =>
  links.map((l) => (l.title ? `[${l.title}](${l.url})` : l.url)).join('\n');
