import type { TagColor } from '../../../domain/db';

/** A tag that can be offered. */
export interface TagOption {
  name: string;
  color: TagColor;
  count: number;
  /** Pages of the same site that carry it, and that site. */
  near?: { count: number; site: string };
  /** The workspace the person is in, when this tag is not one of its own. Only for a typed name. */
  outside?: string;
}

export interface Suggestion {
  name: string;
  /** Not one of your tags yet. */
  make?: true;
  color?: TagColor;
  count?: number;
  why?: string;
  rank: number;
}

/** Words that mean much the same, as the prototype pairs them. `research` finds `science`. */
const WORDS =
  'work job client office|auth login security password|design art figma color|reading read book article|research science paper sources|recipes recipe food cook|travel flight trip fly|holiday vacation beach lisbon|learning learn ideas study|site build project|launch ship release startup|shop shopping checkout cart buy|money finance budget bank|growth sales metrics q1 q2 q3 q4|bug bugs issue|test testing lab experiment|code dev coding computer|admin tools settings config|notes writing blog docs|docs reference library|school course university|music song audio|video film movie youtube|games game gaming play|photo photos camera|tv shows watch|podcast podcasts|home house rent|furniture decor|garden plants green|dog pets pet|cat|baby kids family|love favorite favorites health|fitness run running gym|calm yoga wellness|doctor medical|coffee cafe morning|pizza dinner restaurant|wine drinks|party event events|gift gifts birthday|calendar meeting meetings plan planning|mail email inbox|chat social messages|team people hiring|deals partner|legal law|tax taxes invoice receipts|car driving|bike cycling|train|map maps places|hiking mountain outdoors|world news europe|news paper|ai robot bots|puzzle extension plugin|urgent hot important|star best top|later soon deadline|pinned keep|archive files|links|idea inspiration|craft sewing|diy fix repair|goals goal focus|win sport sports|football soccer|night personal|day summer|fun|magic|secret private|github octopus|weekend|packing luggage'
    .split('|')
    .map((group) => group.split(' '));

/** The same word, give or take one slip: a missing, extra, wrong or swapped letter. */
export function slip(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i);
  const y = b.slice(i);
  return (
    x.slice(1) === y.slice(1) ||
    x.slice(1) === y ||
    x === y.slice(1) ||
    (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2))
  );
}

function rankOf(name: string, q: string): number {
  if (!q) return 3;
  if (name === q) return 0;
  if (name.startsWith(q)) return 1;
  const parts = name.split(/[-/]/);
  if (parts.some((p) => p.startsWith(q))) return 2;
  if (name.includes(q)) return 3;
  if (q.length > 3 && parts.some((p) => slip(q, p))) return 4;
  if (
    q.length > 2 &&
    WORDS.some((g) => parts.some((p) => g.includes(p)) && g.some((w) => w.startsWith(q)))
  )
    return 5;
  return 9;
}

export const MOST_OFFERED = 6;

/** Your tags that fit `q` (already folded), best first, leaving out `used`. */
export function rankTags(
  tags: readonly TagOption[],
  q: string,
  used: ReadonlySet<string>
): Suggestion[] {
  return tags
    .flatMap((t) => {
      const key = t.name.toLowerCase();
      const rank = used.has(key) || (t.outside && !q) ? 9 : rankOf(key, q);
      if (rank === 9) return [];
      const why = t.outside
        ? `not in ${t.outside}`
        : rank === 5
          ? `matches “${q}”`
          : t.near
            ? `also on ${t.near.site}`
            : '';
      return [
        {
          name: t.name,
          color: t.color,
          count: t.count,
          why,
          rank,
          near: t.near?.count ?? 0,
          outside: t.outside ? 1 : 0,
        },
      ];
    })
    .sort(
      (a, b) => a.outside - b.outside || a.rank - b.rank || b.near - a.near || b.count - a.count
    )
    .slice(0, MOST_OFFERED)
    .map(({ near: _near, outside: _outside, ...s }) => s);
}
