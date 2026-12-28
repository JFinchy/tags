/**
 * Days in a search (`tags-smwq`): "yesterday", "last week", "tuesday", "3 days ago", with or
 * without other words. Days are the user's own: they start at local midnight, weeks start on
 * Monday, and a day on which the clocks change is still one day.
 *
 * Month names are left alone, because "march" is usually part of a title. Words between double
 * quotes are never a date either: `"today"` looks for the word itself, wherever it is typed.
 */

export interface When {
  /** The words that are the date, as typed: "last week". */
  word: string;
  /** Where they start in the text. */
  at: number;
  /** "Today", "Wednesday, Dec 23", "Last week". */
  label: string;
  /** The first moment that counts, and the first one that no longer does. */
  from: number;
  to: number;
  /** What is left to search for. */
  rest: string;
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DATE = new RegExp(
  `(^|\\s)((?:from|on)\\s+)?(today|yesterday|(?:this|last) (?:week|month)|(\\d{1,3}) days? ago|(?:last )?(${DAYS.join('|')}))(?=\\s|$)`,
  'i'
);

export function whenOf(text: string, now: number): When | undefined {
  // Quoted words keep their length, so positions stay right.
  const m = DATE.exec(text.replace(/"[^"]*"/g, (q) => '"'.repeat(q.length)));
  if (!m) return undefined;
  const [whole, space = '', on = '', word = '', ago, weekday] = m;
  const today = new Date(now);
  const [y, month, date] = [today.getFullYear(), today.getMonth(), today.getDate()];
  // Built from the calendar, not by taking 24 hours off: a day can have 23 or 25.
  const day = (back: number) => new Date(y, month, date - back).getTime();
  const sinceMonday = (today.getDay() + 6) % 7;
  const name = word.toLowerCase();

  let from: number;
  let to: number;
  let label = name.charAt(0).toUpperCase() + name.slice(1);
  if (name === 'this week') [from, to] = [day(sinceMonday), day(-1)];
  else if (name === 'last week') [from, to] = [day(sinceMonday + 7), day(sinceMonday)];
  else if (name === 'this month') [from, to] = [day(date - 1), day(-1)];
  else if (name === 'last month') [from, to] = [new Date(y, month - 1, 1).getTime(), day(date - 1)];
  else {
    // A weekday is the last one before today.
    const back = weekday
      ? (today.getDay() - DAYS.indexOf(weekday.toLowerCase()) + 7) % 7 || 7
      : ago !== undefined
        ? Number(ago)
        : name === 'today'
          ? 0
          : 1;
    [from, to] = [day(back), day(back - 1)];
    label =
      back === 0
        ? 'Today'
        : new Date(from).toLocaleDateString('en-US', {
            weekday: 'long',
            month: 'short',
            day: 'numeric',
          });
  }
  const after = text.slice(m.index + whole.length);
  return {
    word: text.substr(m.index + space.length + on.length, word.length),
    at: m.index + space.length + on.length,
    label,
    from,
    to,
    rest: `${text.slice(0, m.index)} ${after}`.trim(),
  };
}

/** The same search with `words` as words: each is put between quotes where it was a date. */
export function withoutDates(text: string, words: readonly string[]): string {
  let out = text;
  for (;;) {
    const w = whenOf(out, 0);
    if (!w || !words.includes(w.word.toLowerCase())) return out;
    out = `${out.slice(0, w.at)}"${w.word}"${out.slice(w.at + w.word.length)}`;
  }
}

/** Search text as words, with what is between quotes kept whole. */
export function splitQuery(text: string): Array<{ text: string; quoted?: 'with' | 'without' }> {
  return [...text.matchAll(/(-?)"([^"]+)"(?=\s|$)|\S+/g)].map((m) =>
    m[2] === undefined
      ? { text: m[0] }
      : { text: m[2].trim(), quoted: m[1] ? ('without' as const) : ('with' as const) }
  );
}
