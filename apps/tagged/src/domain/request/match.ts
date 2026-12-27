/**
 * What the new screen understands beyond the rules of `intent.ts` (`tags-c06m`): tabs picked out by
 * any word in their title, site, tags or group, duplicates and old tabs, and tag, group, read later
 * and mute. Read with rules only: a model is never asked for these, and never answers with them.
 */
import { routedHashDiffers } from '../duplicates/engine';
import type { TabListItem } from '../tabs/list';
import { type Choice, canonicalChoice, type When, whenOf } from './intent';

export const MATCH_COMMANDS = [
  'close',
  'stash',
  'suspend',
  'snooze',
  'tag',
  'group-as',
  'read-later',
  'mute',
] as const;
export type MatchCommand = (typeof MATCH_COMMANDS)[number];

export type Kind = 'duplicates' | 'old';

/** Which tabs: those with every one of `words` and none of `except`. */
export interface Match {
  words: string[];
  except: string[];
  kinds: Kind[];
}

export interface Asked {
  choice: Choice;
  /** Said in words only this grammar has. Otherwise it is a second try, after the older rules. */
  sure: boolean;
}

const VERBS: Record<string, MatchCommand> = {
  close: 'close',
  save: 'stash',
  'save and close': 'stash',
  stash: 'stash',
  suspend: 'suspend',
  sleep: 'suspend',
  snooze: 'snooze',
  tag: 'tag',
  group: 'group-as',
  read: 'read-later',
  mute: 'mute',
};
const START =
  /^(?:please |can you |could you )?(save and close|close|save|stash|suspend|sleep|snooze|tag|group|read|mute)\s+(.+)$/i;
const NAMED = /\s+(?:as|called|named)\s+["“”#]*([^"“”]+?)["“”]*$/i;

const DUPLICATE = /^(duplicates?|duplicated|dupes?|copies)$/;
const OLD = /^(old|older|idle|unused|inactive|stale)$/;
/** Words that say nothing about which tab. */
const FILLER = new Set(
  'the a an my any of about on in with for to and tabs tab pages page ones one that are is later please open them these those not used'.split(
    ' '
  )
);
const EVERY = /^(all|every|everything|other|others)$/;
/** With one of these the words may mean the opposite, or a set of tabs this cannot pick out. */
const UNSURE =
  /^(no|not|never|dont|don't|only|just|keep|leave|unless|without|besides|than|or|if|until|till|when|after|before|since|first|last|newest|oldest|recent|new|newer|unread|read|pinned|playing|audible|merged|split|left|right|this|current|here|today|yesterday|tonight|tomorrow|evening|morning|weekend|week|month|by)$/;
const EXCEPT = /\b(?:except(?: for)?|but not|but)\b/;
const EVERY_WINDOW =
  /\b(?:(?:in|across|from) )?(?:(?:all|every|each|both)(?: of)?(?: my| the)? windows?|everywhere)\b/;
const TIME =
  /\s+(?:(?:until|till) )?(later today|this evening|tonight|tomorrow|this weekend|next week)$/;
const MAX_WORDS = 12;
const MAX_NAME = 80;

const split = (text: string) =>
  text
    .split(/[^\p{L}\p{N}.#/_'-]+/u)
    .map((w) => w.replace(/^[.'#-]+|[.'-]+$/g, ''))
    .filter(Boolean);

/** What the typed text asks for, or undefined when any word of it is not understood. */
export function askedFor(typed: string): Asked | undefined {
  const text = typed
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '')
    .replace(/’/g, "'");
  const start = START.exec(text);
  if (!start) return undefined;
  const command = VERBS[(start[1] as string).toLowerCase()] as MatchCommand;
  const takesName = command === 'tag' || command === 'group-as';
  let rest = start[2] as string;
  let name = '';
  const named = takesName ? NAMED.exec(` ${rest}`) : null;
  if (named) {
    name = (named[1] as string).trim();
    rest = ` ${rest}`.slice(0, named.index);
  }
  rest = rest.toLowerCase();
  let when: When = '';
  if (command === 'snooze') {
    const time = TIME.exec(rest);
    when = whenOf(time?.[1] ?? '');
    if (time) rest = rest.slice(0, time.index);
  }
  const allWindows = EVERY_WINDOW.test(rest);
  rest = rest
    .replace(EVERY_WINDOW, ' ')
    .replace(/\b(?:in|from) (?:this|the current) window\b/, ' ');
  if (/\bwindows?\b/.test(rest)) return undefined;
  const parts = rest.replace(/\bnot used\b/, 'unused').split(EXCEPT);
  if (parts.length > 2) return undefined;
  const kinds = new Set<Kind>();
  let every = false;
  const words: string[] = [];
  for (const w of split(parts[0] as string)) {
    if (UNSURE.test(w) || /^\d{1,2}$/.test(w)) return undefined;
    if (DUPLICATE.test(w)) kinds.add('duplicates');
    else if (OLD.test(w)) kinds.add('old');
    else if (EVERY.test(w)) every = true;
    else if (!FILLER.has(w)) words.push(w);
  }
  const except = split(parts[1] ?? '').filter((w) => !FILLER.has(w) || w === 'not');
  if (except.some((w) => UNSURE.test(w) || EVERY.test(w) || DUPLICATE.test(w) || OLD.test(w))) {
    return undefined;
  }
  if (parts.length === 2 && except.length === 0) return undefined;
  const mute = command === 'mute';
  if (words.length === 0 && kinds.size === 0) {
    // "Everything" is only enough for what closes and unloads nothing.
    if (!mute && !(every && !['close', 'stash', 'suspend', 'snooze'].includes(command))) {
      return undefined;
    }
  }
  if (words.length + except.length > MAX_WORDS) return undefined;
  if (takesName && !name) name = words[0] ?? '';
  if (takesName && (!name || name.length > MAX_NAME || name.includes(','))) return undefined;
  return {
    choice: {
      command,
      target: '',
      value: takesName ? name : '',
      when,
      allWindows,
      exclude: '',
      match: { words, except, kinds: [...kinds].sort() },
    },
    sure: kinds.size > 0 || takesName || mute || command === 'read-later',
  };
}

const isWords = (v: unknown): v is string[] =>
  Array.isArray(v) &&
  v.length <= MAX_WORDS &&
  v.every((w) => typeof w === 'string' && w.length > 0 && w.length <= 300 && split(w)[0] === w);

/** `raw` when it is a match as `askedFor` makes them. */
function matchArg(raw: unknown): Match | undefined {
  if (typeof raw !== 'object' || raw === null || Object.keys(raw).length !== 3) return undefined;
  const { words, except, kinds } = raw as Record<string, unknown>;
  if (!isWords(words) || !isWords(except) || !Array.isArray(kinds)) return undefined;
  const known = (['duplicates', 'old'] as const).filter((k) => kinds.includes(k));
  if (known.length !== kinds.length) return undefined;
  return { words, except, kinds: known };
}

const isName = (v: unknown): v is string =>
  typeof v === 'string' && v.trim() === v && v !== '' && v.length <= MAX_NAME && !v.includes(',');

/** Any choice this box can carry out, in its one canonical form. */
export function choiceArg(raw: unknown): Choice | undefined {
  if (typeof raw !== 'object' || raw === null || !('match' in raw)) return canonicalChoice(raw);
  const { command, value, match: given, ...rest } = raw as unknown as Choice;
  const match = matchArg(given);
  if (!match || !(MATCH_COMMANDS as readonly string[]).includes(command)) return undefined;
  const takesName = command === 'tag' || command === 'group-as';
  if (takesName ? !isName(value) : value !== '') return undefined;
  // The rest is checked as the same request about one site would be.
  const like = command === 'snooze' ? 'snooze' : 'suspend';
  const base = canonicalChoice({ ...rest, command: like, target: 'site', value: 'x' });
  if (!base || rest.target !== '' || rest.exclude !== '') return undefined;
  return { ...base, command, target: '', value, match };
}

const literal = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether a word of the tab starts with `word`; "recipes" also finds "recipe". */
function says(hay: string, word: string): boolean {
  const starts = (w: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${literal(w)}`, 'u').test(hay);
  return starts(word) || (word.length > 3 && word.endsWith('s') && starts(word.slice(0, -1)));
}

/** All copies but the one to keep: the tab in use, then a pinned one, then the one used last. */
function extras(items: readonly TabListItem[], hostId: number | undefined): Set<TabListItem> {
  const out = new Set<TabListItem>();
  const rank = (t: TabListItem) =>
    (t.tabId === hostId ? 8 : 0) + (t.pinned ? 4 : 0) + (t.audible ? 2 : 0) + (t.active ? 1 : 0);
  const kept = new Map<string, TabListItem[]>();
  const best = [...items].sort((a, b) => rank(b) - rank(a) || b.lastUsed - a.lastUsed);
  for (const t of best) {
    const same = kept.get(t.key) ?? [];
    // `#/one` and `#/two` are two pages of an app.
    if (same.some((k) => !routedHashDiffers(k.url, t.url))) out.add(t);
    else kept.set(t.key, [...same, t]);
  }
  return out;
}

/** The ids of the open tabs `match` means, in the order given. */
export function matchTabs(
  items: readonly TabListItem[],
  match: Match,
  hostId: number | undefined
): Set<number> {
  const more = match.kinds.includes('duplicates') ? extras(items, hostId) : undefined;
  const out = new Set<number>();
  for (const t of items) {
    if (t.tabId === undefined || t.tabId === hostId || t.pinned) continue;
    if (more && !more.has(t)) continue;
    if (match.kinds.includes('old') && !t.idle) continue;
    const hay = `${t.title} ${t.site} ${t.tags.join(' ')} ${t.group?.title ?? ''}`.toLowerCase();
    if (match.words.every((w) => says(hay, w)) && !match.except.some((w) => says(hay, w))) {
      out.add(t.tabId);
    }
  }
  return out;
}

/** "old tabs with “lisbon”", as said in the preview. */
export function describeMatch(m: Match): string {
  const quoted = (list: string[]) => list.map((w) => `“${w}”`).join(' and ');
  return [
    m.kinds.includes('duplicates') ? ' that are open twice' : '',
    m.kinds.includes('old') ? ' not used for a day' : '',
    m.words.length ? ` with ${quoted(m.words)}` : '',
    m.except.length ? `, except ${quoted(m.except)}` : '',
  ].join('');
}
