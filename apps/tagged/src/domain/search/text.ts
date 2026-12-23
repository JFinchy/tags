/** What a page is embedded as, and the vector maths. Pure. */

/** Stored excerpt cap, and the cap of the whole text handed to the model (it reads ~256 tokens). */
export const EXCERPT_MAX = 2000;
export const EMBED_TEXT_MAX = 1500;

export interface EmbedSource {
  title: string;
  url: string;
  tagNames: readonly string[];
  note?: string;
  /** Name and description of the site rule that matches. */
  site?: string;
  excerpt?: string;
}

export const cleanExcerpt = (raw: string): string =>
  raw.replace(/\s+/g, ' ').trim().slice(0, EXCERPT_MAX);

/** Host and path as words; never the query string or hash (they carry tokens and ids). */
function urlWords(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, '')} ${u.pathname.replace(/[^\p{L}\p{N}]+/gu, ' ')}`.trim();
  } catch {
    return '';
  }
}

export function embedText(s: EmbedSource): string {
  return [
    s.title,
    s.tagNames.join(' '),
    s.note ?? '',
    s.site ?? '',
    urlWords(s.url),
    s.excerpt ?? '',
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, EMBED_TEXT_MAX);
}

/** Cosine of two unit vectors. */
export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += (a[i] as number) * (b[i] as number);
  return sum;
}

export interface Scored {
  key: string;
  score: number;
}

/** Brute-force cosine (§7.1), best first; only scores of at least `min`. */
export function nearest(
  query: ArrayLike<number>,
  rows: Iterable<{ key: string; vector: Float32Array }>,
  min: number
): Scored[] {
  const out: Scored[] = [];
  for (const row of rows) {
    if (row.vector.length !== query.length) continue;
    const score = dot(query, row.vector);
    if (score >= min) out.push({ key: row.key, score });
  }
  return out.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));
}
