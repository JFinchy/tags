/**
 * Keyword and meaning results, merged (pure; used by the palette).
 *
 * Tiers, not one blended list: the user's exact matches must never sit under a fuzzy one.
 *  1. Open tabs matched by keyword keep their MRU order, above everything.
 *  2. Saved pages with every typed word in the title, URL or tags, in any order: keyword order,
 *     untouched.
 *  3. Everything else (looser keyword matches and meaning-only hits, open ones included), by
 *     reciprocal rank fusion, which needs no calibration between keyword scores and cosines.
 * Rows up to the selected one never move; meaning results only join below it.
 */
import type { RankedResult } from '../palette';
import { fold } from '../tags/names';

export const RRF_K = 60;

const identity = (r: RankedResult): string =>
  r.kind === 'archive' ? r.page.key : r.kind === 'tab' ? (r.page?.key ?? r.key) : r.key;

/** Every typed word is in the title, the URL or a tag, in any order. */
function isKeywordMatch(r: RankedResult, terms: readonly string[]): boolean {
  if (r.kind !== 'archive') return false;
  const fields = [r.page.title, r.page.url, ...r.tagNames].map(fold);
  return terms.every((term) => fields.some((field) => field.includes(fold(term))));
}

export function mergeMeaning(
  keyword: readonly RankedResult[],
  meaning: readonly RankedResult[],
  terms: readonly string[],
  /** Index of the selected row in `keyword`; -1 when nothing is selected. */
  selected: number
): RankedResult[] {
  if (meaning.length === 0 || terms.length === 0) return [...keyword];
  const at = Math.min(selected, keyword.length - 1);
  // A selected workspace sits under the section that would grow: leave the list alone.
  if (keyword[at]?.kind === 'workspace') return [...keyword];

  const tabs = keyword.filter((r) => r.kind === 'tab');
  const archive = keyword.filter((r) => r.kind === 'archive');
  const workspaces = keyword.filter((r) => r.kind === 'workspace');
  const matched = archive.filter((r) => isKeywordMatch(r, terms));
  const scores = new Map<string, { row: RankedResult; score: number }>();
  archive.forEach((row, i) => {
    if (!isKeywordMatch(row, terms)) scores.set(identity(row), { row, score: 1 / (RRF_K + i + 1) });
  });
  const shown = new Set([...tabs, ...matched].map(identity));
  meaning.forEach((row, i) => {
    const id = identity(row);
    if (shown.has(id)) return;
    const share = 1 / (RRF_K + i + 1);
    const known = scores.get(id);
    if (known) known.score += share;
    else {
      const joined = row.kind === 'tab' ? { ...row, viaMeaning: true } : row;
      scores.set(id, { row: joined, score: share });
    }
  });
  // Stable sort: on a tie the keyword row, added first, stays ahead.
  const rest = [...scores.values()].sort((a, b) => b.score - a.score).map((s) => s.row);

  const frozen = keyword.slice(0, at + 1);
  const held = new Set(frozen.map((r) => r.key));
  return [
    ...frozen,
    ...[...tabs, ...matched, ...rest, ...workspaces].filter((r) => !held.has(r.key)),
  ];
}
