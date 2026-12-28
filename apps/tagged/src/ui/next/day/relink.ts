/**
 * The text of the day with its links put in, or taken out again. Only lines that are still as
 * Tagged wrote them change: what the person typed stays. `from` and `to` hold the same lines, in
 * the same order.
 */
export function relink(text: string, from: string, to: string): string {
  const next = new Map<string, string[]>();
  const after = to.split('\n');
  for (const [i, line] of from.split('\n').entries()) {
    next.set(line, [...(next.get(line) ?? []), after[i] ?? line]);
  }
  return text
    .split('\n')
    .map((line) => next.get(line)?.shift() ?? line)
    .join('\n');
}
