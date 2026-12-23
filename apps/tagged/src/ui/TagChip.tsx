import { leafName, showTerm, termName } from '../domain/tags/match';

/** A chip shows the last segment; the full name is on hover (M4-4). */
export function chipProps(term: string): { title?: string; text: string } {
  const name = termName(term);
  const leaf = leafName(name);
  if (leaf === name) return { text: showTerm(term) };
  return { title: showTerm(term), text: showTerm(term.slice(0, term.length - name.length) + leaf) };
}
