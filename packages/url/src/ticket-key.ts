/**
 * Ticket-key extraction (reset proposal §7.17): a key is `PREFIX-digits` where PREFIX is on an
 * allowlist the user learned (`ENG` from tickets they open) or typed by hand. Nothing else
 * counts, which is why `UTF-8`, `ISO-9001`, `COVID-19` and `RFC-2616` never become tickets.
 *
 * Case rule: keys are upper-case by convention. Prefix matching is case-insensitive and the
 * extracted key is returned with the prefix upper-cased and the number verbatim (`eng-142` and
 * `Eng-142` both yield `ENG-142`; `ENG-007` keeps its zeros).
 *
 * Boundary rule: a key must not be glued to a longer word. The character before the prefix may
 * not be alphanumeric (`myENG-142` is not a key), and after the number may come the end of the
 * string or any non-alphanumeric character — except a hyphen followed by another digit
 * (`ENG-123-4` is not a key, `ENG-142-fix` is `ENG-142`).
 */

/** Longest prefix accepted (Jira-style project keys are well under this). */
export const MAX_TICKET_PREFIX = 16;

/**
 * Canonical form of a prefix: trimmed, upper-cased, letters then digits, 1–16 characters.
 * `undefined` when the input cannot be a prefix.
 */
export function normaliseTicketPrefix(raw: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{0,15}$/.test(trimmed)) return undefined;
  return trimmed;
}

/**
 * Every allowlisted key in `text`, in order of first appearance, de-duplicated. An invalid entry
 * in `prefixes` is skipped, so a junk prefix can never widen the match.
 */
export function extractTicketKeys(text: string, prefixes: readonly string[]): string[] {
  if (typeof text !== 'string' || text.length === 0 || prefixes.length === 0) return [];
  const list = [
    ...new Set(prefixes.map(normaliseTicketPrefix).filter((p): p is string => p !== undefined)),
  ];
  if (list.length === 0) return [];
  const hits: { at: number; key: string }[] = [];
  for (const prefix of list) {
    const re = new RegExp(`(?<![A-Za-z0-9])${prefix}-\\d+(?![A-Za-z0-9]|-\\d)`, 'gi');
    for (const m of text.matchAll(re)) hits.push({ at: m.index, key: m[0].toUpperCase() });
  }
  hits.sort((a, b) => a.at - b.at);
  const out: string[] = [];
  for (const hit of hits) if (!out.includes(hit.key)) out.push(hit.key);
  return out;
}

/**
 * The prefix to learn from a recognised ticket key (`ENG-142` → `ENG`), for the "learned from
 * tickets you open" store (§7.19 / §7.9). `undefined` when the whole input is not one key:
 * learning never scans free text, it only reads a key Tagged already recognised.
 */
export function learnPrefixFromKey(key: string): string | undefined {
  if (typeof key !== 'string') return undefined;
  const m = /^([A-Za-z][A-Za-z0-9]{0,15})-\d+$/.exec(key.trim());
  if (!m?.[1]) return undefined;
  return normaliseTicketPrefix(m[1]);
}
