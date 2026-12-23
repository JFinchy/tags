/** Turns meaning matches into palette rows, and wires Meaning search into the worker. */
import type { RankedResult } from '../domain/palette';
import type { Scored } from '../domain/search/text';

export const MEANING_LIMIT = 10;

/**
 * The rows for the meaning matches, best first. `eligible` is the palette's own result list without
 * the typed words, so tags, scopes, exclusions and the private guard all still hold; a match that
 * is not in it is not shown. An open page appears as its tab.
 */
export function meaningRows(
  eligible: readonly RankedResult[],
  matches: readonly Scored[]
): RankedResult[] {
  const byPage = new Map<string, RankedResult>();
  for (const r of eligible) {
    const key = r.kind === 'archive' ? r.page.key : r.kind === 'tab' ? r.page?.key : undefined;
    if (key !== undefined && !byPage.has(key)) byPage.set(key, r);
  }
  return matches
    .flatMap((m) => {
      const row = byPage.get(m.key);
      return row ? [row] : [];
    })
    .slice(0, MEANING_LIMIT);
}

const NOTE_FOR_MS = 10_000;

/**
 * A matching site rule's name and description, for the embedded text. Each rule's note is read
 * once per run, not once per page.
 */
export function createDescriber(
  sites: {
    resolve(url: string): { matched: ReadonlyArray<{ id: string; name?: string }> };
    getNote(id: string): Promise<string>;
  },
  now: () => number
): (url: string) => Promise<string> {
  const notes = new Map<string, { at: number; note: Promise<string> }>();
  return async (url) => {
    const rule = sites.resolve(url).matched[0];
    if (!rule) return '';
    let held = notes.get(rule.id);
    if (!held || now() - held.at >= NOTE_FOR_MS) {
      held = { at: now(), note: sites.getNote(rule.id) };
      notes.set(rule.id, held);
    }
    return `${rule.name ?? ''} ${await held.note}`.trim();
  };
}
