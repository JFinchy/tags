import { ONLY_PREFIX, showTerm, termName } from '../tags/match';
import { fold, tagKey } from '../tags/names';

/**
 * The palette query grammar (reset proposal §7.6; the behavioural reference is the mockup's
 * `parse` and `commitToken` in docs/reset/mockups/index.html). Pure: no clock, no storage.
 *
 * Grammar (tokens are separated by any whitespace, so a pasted multi-line block is one query):
 *
 *   mode      `>` commands, `@` workspaces, `!` dev. Only as the FIRST character of the input
 *             (a leading space defeats it: " >x" is the term ">x"). Everything after it is plain
 *             text for that mode: no tag, scope or exclusion syntax is read, and committed chips
 *             do not apply.
 *   #tag      include a tag.   -#tag  exclude a tag.   The name is folded like a tag key:
 *             `#Auth` is `auth`, `##auth` is `auth`, `#a:b` is the tag "a:b".
 *   =#tag     the tag alone (`#tag` also covers `tag/…`). `-=#tag` excludes it alone.
 *   -term     exclude pages whose title or URL contains `term`. Applies live while typing.
 *   is:<v>    scope. Known: pinned untagged suspended shelved snoozed open, plus the reserved pr issue
 *             ticket flagged dup (parsed now, filtered when their data exists). `-is:<v>` negates a
 *             known scope; `-is:foo` with an unknown value is a negated term. An unknown value (`is:foo`) is NOT a scope: it
 *             stays a plain term, so a typo narrows to nothing instead of silently filtering.
 *   repo:<v> key:<v>   key/value filters (developer integrations; matched in M3). `<v>` may
 *             contain `:` and `/`. An empty value is ignored.
 *   anything else   a plain term (lower-cased).
 *
 * Decisions beyond the proposal:
 *   - The token being typed (no whitespace after it) is the `partialToken`. A trailing `#au` is
 *     a tag PREFIX (not yet an include) unless it is exactly a tag in `knownTags`; a trailing
 *     `is:pi` that is a proper prefix of a known scope applies no filter. Complete (committed or
 *     followed by whitespace) tokens are never partial.
 *   - `-#`, `-`, `#`, `repo:` and `key:` alone add no filter.
 *   - A tag may be both included and excluded; the ranker lets exclude win.
 *   - Chips never create tags. Committing `#newtag` makes a filter chip only.
 */

export const SCOPES = [
  'pinned',
  'untagged',
  'suspended',
  'shelved',
  'snoozed',
  'open',
  'dup',
  'flagged',
] as const;
/** Parsed now, filtered when developer integrations land (§7.17, M3). */
export const RESERVED_SCOPES = ['pr', 'issue', 'ticket'] as const;
export const KNOWN_SCOPES: readonly string[] = [...SCOPES, ...RESERVED_SCOPES];
export const KV_KEYS = ['repo', 'key'] as const;

export type Mode = 'all' | 'commands' | 'workspaces' | 'dev';
const MODE_CHARS: Record<string, Mode> = { '>': 'commands', '@': 'workspaces', '!': 'dev' };
const MODE_PREFIX: Record<Mode, string> = { all: '', commands: '>', workspaces: '@', dev: '!' };

export type TokenKind = 'tag' | 'term' | 'scope' | 'kv';

export interface PartialToken {
  /** The token as typed. */
  raw: string;
  kind: TokenKind;
  negated: boolean;
  /** What follows the sigil (`#`, `-`, `is:`, `repo:`...), as typed. */
  value: string;
}

/** What Tab can complete for the token being typed. The caller supplies tag suggestions. */
export interface Completion {
  kind: 'tag' | 'scope';
  negated: boolean;
  /** Folded text typed after the sigil. */
  prefix: string;
  /** Scope completions are known here; tag completions come from `suggestTags(prefix)`. */
  candidates: string[];
}

export interface ParsedQuery {
  mode: Mode;
  /** The input without its mode character. */
  text: string;
  include: string[];
  exclude: string[];
  terms: string[];
  negTerms: string[];
  scopes: string[];
  /** `-is:<scope>`: pages that do NOT have the scope. */
  negScopes: string[];
  kv: Array<[key: string, value: string]>;
  /** `-repo:x`, `-key:y`. */
  negKv: Array<[key: string, value: string]>;
  partialToken: PartialToken | null;
  completion: Completion | null;
}

export interface ParseOptions {
  /** Raw tokens of committed chips, e.g. `#auth`, `-#old`, `-draft`, `is:pinned`, `repo:tags`. */
  committedChips?: readonly string[];
  /** Tag keys that exist. Lets a trailing `#auth` count as an include rather than a prefix. */
  knownTags?: ReadonlySet<string>;
}

const WS = /\s+/u;

export function splitTokens(text: string): string[] {
  return text.split(WS).filter(Boolean);
}

interface Classified {
  kind: TokenKind;
  negated: boolean;
  /** The value after the sigil, folded. Empty for an incomplete token. */
  value: string;
  /** For kind 'kv': the key. For 'scope': 'is'. */
  key?: string;
  /** A known `is:` scope, or a non-empty kv. False for a plain term (which includes unknown `is:x`). */
  valid: boolean;
}

/** Reads one whitespace-free token. */
function classify(token: string): Classified {
  const negated = token.startsWith('-');
  const body = negated ? token.slice(1) : token;
  // `=#work`: the tag alone, not what is under it.
  if (body.startsWith(ONLY_PREFIX)) {
    const name = tagKey(body.slice(ONLY_PREFIX.length));
    return { kind: 'tag', negated, value: name && `${ONLY_PREFIX}${name}`, valid: name !== '' };
  }
  if (body.startsWith('#')) {
    const value = tagKey(body);
    return { kind: 'tag', negated, value, valid: value.length > 0 };
  }
  const colon = body.indexOf(':');
  const head = colon > 0 ? fold(body.slice(0, colon)) : '';
  const rest = colon > 0 ? fold(body.slice(colon + 1)) : '';
  if (head === 'is') {
    return { kind: 'scope', negated, key: 'is', value: rest, valid: KNOWN_SCOPES.includes(rest) };
  }
  if ((KV_KEYS as readonly string[]).includes(head)) {
    return { kind: 'kv', negated, key: head, value: rest, valid: rest.length > 0 };
  }
  const value = fold(body);
  return { kind: 'term', negated, value, valid: negated ? value.length > 0 : true };
}

/** Appends `item` to `list` unless `seen` already holds its `id` (O(1), so 10k characters stay fast). */
function pushUnique<T>(list: T[], seen: Set<string>, id: string, item: T) {
  if (seen.has(id)) return;
  seen.add(id);
  list.push(item);
}

export function parse(input: string, options: ParseOptions = {}): ParsedQuery {
  const first = input.charAt(0);
  const mode: Mode = MODE_CHARS[first] ?? 'all';
  const text = mode === 'all' ? input : input.slice(1);
  const result: ParsedQuery = {
    mode,
    text,
    include: [],
    exclude: [],
    terms: [],
    negTerms: [],
    scopes: [],
    negScopes: [],
    kv: [],
    negKv: [],
    partialToken: null,
    completion: null,
  };

  if (mode !== 'all') {
    // Other modes read the rest as plain words; chips and syntax do not apply.
    result.terms = splitTokens(text).map(fold);
    return result;
  }

  const seen = {
    include: new Set<string>(),
    exclude: new Set<string>(),
    terms: new Set<string>(),
    negTerms: new Set<string>(),
    scopes: new Set<string>(),
    negScopes: new Set<string>(),
    kv: new Set<string>(),
    negKv: new Set<string>(),
  };
  const apply = (token: string, partial: boolean) => {
    const c = classify(token);
    if (c.kind === 'tag') {
      if (!c.valid) return;
      const exactKnown = options.knownTags?.has(termName(c.value)) ?? false;
      if (c.negated) pushUnique(result.exclude, seen.exclude, c.value, c.value);
      else if (!partial || exactKnown) pushUnique(result.include, seen.include, c.value, c.value);
    } else if (c.kind === 'scope') {
      if (c.valid) {
        if (c.negated) pushUnique(result.negScopes, seen.negScopes, c.value, c.value);
        else pushUnique(result.scopes, seen.scopes, c.value, c.value);
      } else if (!(partial && KNOWN_SCOPES.some((s) => s.startsWith(c.value)))) {
        const term = fold(c.negated ? token.slice(1) : token);
        if (c.negated) pushUnique(result.negTerms, seen.negTerms, term, term);
        else pushUnique(result.terms, seen.terms, term, term);
      }
    } else if (c.kind === 'kv') {
      if (c.valid) {
        const [list, known] = c.negated ? [result.negKv, seen.negKv] : [result.kv, seen.kv];
        pushUnique(list, known, `${c.key}\u0000${c.value}`, [c.key as string, c.value]);
      }
    } else if (c.valid) {
      if (c.negated) pushUnique(result.negTerms, seen.negTerms, c.value, c.value);
      else pushUnique(result.terms, seen.terms, c.value, c.value);
    }
  };

  for (const chip of options.committedChips ?? []) {
    for (const token of splitTokens(chip)) apply(token, false);
  }
  const tokens = splitTokens(text);
  const endsInSpace = text.length > 0 && WS.test(text.slice(-1));
  const lastIndex = tokens.length - 1;
  tokens.forEach((token, i) => {
    apply(token, i === lastIndex && !endsInSpace);
  });

  const typing = !endsInSpace && lastIndex >= 0 ? tokens[lastIndex] : undefined;
  if (typing !== undefined) {
    const c = classify(typing);
    const sigil = c.kind === 'scope' ? 'is:' : c.kind === 'kv' ? `${c.key}:` : '';
    const raw = typing;
    const afterSigil =
      c.kind === 'tag'
        ? raw.slice(raw.indexOf('#') + 1)
        : raw.slice(sigil.length + (c.negated ? 1 : 0));
    result.partialToken = {
      raw,
      kind: c.kind,
      negated: c.negated,
      value: c.kind === 'term' ? raw.slice(c.negated ? 1 : 0) : afterSigil,
    };
    if (c.kind === 'tag') {
      result.completion = { kind: 'tag', negated: c.negated, prefix: c.value, candidates: [] };
    } else if (c.kind === 'scope') {
      result.completion = {
        kind: 'scope',
        negated: c.negated,
        prefix: c.value,
        candidates: KNOWN_SCOPES.filter((s) => s.startsWith(c.value)),
      };
    }
  }
  return result;
}

/**
 * A query string that parses back to the same filters. Complete tokens come in a fixed order,
 * then the token being typed, so `parse(serialize(parse(x)))` has the same filters and the same
 * partial token as `parse(x)`.
 */
export function serialize(q: ParsedQuery): string {
  if (q.mode !== 'all') return MODE_PREFIX[q.mode] + q.terms.join(' ');
  const parts = [
    ...q.include.map(showTerm),
    ...q.exclude.map((t) => `-${showTerm(t)}`),
    ...q.scopes.map((s) => `is:${s}`),
    ...q.negScopes.map((s) => `-is:${s}`),
    ...q.kv.map(([k, v]) => `${k}:${v}`),
    ...q.terms,
    ...q.negTerms.map((t) => `-${t}`),
  ];
  const partial = q.partialToken?.raw;
  // The partial token may also be among the parts (an exact tag, a live exclusion); that is
  // harmless, tokens dedupe. With no partial token, a trailing space marks the last one complete.
  const out = parts.join(' ');
  const full = partial !== undefined ? `${out}${out ? ' ' : ''}${partial}` : out && `${out} `;
  // A leading mode character would turn the whole query into a mode.
  return full.length > 0 && full.charAt(0) in MODE_CHARS ? ` ${full}` : full;
}

export interface Chip {
  /** Canonical raw token, e.g. `#auth`, `-#old`, `-draft`, `is:pinned`, `repo:tags`. */
  raw: string;
  kind: TokenKind;
  negated: boolean;
}

export type CommitResult =
  | { committed: false }
  | { committed: true; chip: Chip; input: string; cursor: number };

export interface CommitOptions {
  /** On Tab: the suggestion to complete a `#tag` token to (a tag name, without `#`). */
  completeTag?: string;
  /** On Tab: the suggestion to complete an `is:` scope token to (a known scope name, without `is:`). */
  completeScope?: string;
}

/**
 * Space or Tab pressed with the caret at `cursor`. If the token ending at the caret is a complete
 * chip, returns it plus the input with that token removed (never on Enter: Enter always jumps).
 * Chips are: `#tag`, `-#tag`, `-term`, `is:<known>`, `repo:<v>`, `key:<v>`. A plain term stays text.
 * Not in a prefix mode, and not when the caret is inside a token.
 */
export function commit(input: string, cursor: number, options: CommitOptions = {}): CommitResult {
  const no: CommitResult = { committed: false };
  if (MODE_CHARS[input.charAt(0)] !== undefined) return no;
  const at = Math.max(0, Math.min(cursor, input.length));
  const before = input.slice(0, at);
  const after = input.slice(at);
  if (after.length > 0 && !WS.test(after.charAt(0))) return no; // caret inside a token
  const start = before.search(/\S+$/u);
  if (start < 0) return no; // caret after whitespace: no token to commit
  let token = before.slice(start);
  const c0 = classify(token);
  // `#auth,` pasted from prose: trailing sentence punctuation is not part of the tag.
  if (c0.kind === 'tag') token = token.replace(/[,.;:!?]+$/u, '');
  if (c0.kind === 'tag' && options.completeTag !== undefined) {
    const name = tagKey(options.completeTag);
    const only = c0.value.startsWith(ONLY_PREFIX);
    if (name) token = `${c0.negated ? '-' : ''}${only ? '=' : ''}#${name}`;
  } else if (c0.kind === 'scope' && options.completeScope !== undefined) {
    const scope = fold(options.completeScope);
    if (KNOWN_SCOPES.includes(scope)) token = `${c0.negated ? '-' : ''}is:${scope}`;
  }
  const c = classify(token);
  const isChip = c.kind !== 'term' ? c.valid : c.negated && c.valid;
  if (!isChip) return no;
  let raw: string;
  if (c.kind === 'tag') raw = `${c.negated ? '-' : ''}${showTerm(c.value)}`;
  else if (c.kind === 'term') raw = `-${c.value}`;
  else if (c.kind === 'scope') raw = `${c.negated ? '-' : ''}is:${c.value}`;
  else raw = `${c.key}:${c.value}`;
  const head = before.slice(0, start);
  const tail = after.replace(/^\s+/u, '');
  return {
    committed: true,
    chip: { raw, kind: c.kind, negated: c.negated },
    input: head + tail,
    cursor: head.length,
  };
}

/** Keys that may commit a chip (`KeyboardEvent.key`). Enter is deliberately absent: Enter always jumps or opens. */
export const COMMIT_KEYS: readonly string[] = [' ', 'Tab'];

/** `commit` for a key press: only Space and Tab commit; Enter and every other key never do. */
export function commitOnKey(
  key: string,
  input: string,
  cursor: number,
  options: CommitOptions = {}
): CommitResult {
  if (!COMMIT_KEYS.includes(key)) return { committed: false };
  return commit(input, cursor, options);
}

export type BackspaceTarget = { remove: 'chip'; index: number; raw: string } | null;

/**
 * What Backspace removes. Only on a truly empty input does it remove the last chip; with any text
 * (even a space) Backspace edits the text, as usual.
 */
export function backspaceTarget(input: string, committedChips: readonly string[]): BackspaceTarget {
  if (input !== '' || committedChips.length === 0) return null;
  const index = committedChips.length - 1;
  return { remove: 'chip', index, raw: committedChips[index] as string };
}
