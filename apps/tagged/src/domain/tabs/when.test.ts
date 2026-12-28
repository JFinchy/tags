import { afterEach, describe, expect, it } from 'vitest';
import { splitQuery, whenOf, withoutDates } from './when';

const zone = process.env.TZ;
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});
const at = (y: number, m: number, d: number, hh = 0, mm = 0) =>
  new Date(y, m - 1, d, hh, mm).getTime();
const range = (text: string, now: number) => {
  const w = whenOf(text, now);
  return w && [w.from, w.to];
};
const THURSDAY = at(2026, 12, 24, 14);

describe('whenOf', () => {
  it.each([
    ['today', at(2026, 12, 24), at(2026, 12, 25), 'Today'],
    ['yesterday', at(2026, 12, 23), at(2026, 12, 24), 'Wednesday, Dec 23'],
    ['3 days ago', at(2026, 12, 21), at(2026, 12, 22), 'Monday, Dec 21'],
    ['1 day ago', at(2026, 12, 23), at(2026, 12, 24), 'Wednesday, Dec 23'],
    ['0 days ago', at(2026, 12, 24), at(2026, 12, 25), 'Today'],
    ['this week', at(2026, 12, 21), at(2026, 12, 25), 'This week'],
    ['last week', at(2026, 12, 14), at(2026, 12, 21), 'Last week'],
    ['this month', at(2026, 12, 1), at(2026, 12, 25), 'This month'],
    ['last month', at(2026, 11, 1), at(2026, 12, 1), 'Last month'],
    ['Tuesday', at(2026, 12, 22), at(2026, 12, 23), 'Tuesday, Dec 22'],
    ['last tuesday', at(2026, 12, 22), at(2026, 12, 23), 'Tuesday, Dec 22'],
    // Never today, even when today is one.
    ['on thursday', at(2026, 12, 17), at(2026, 12, 18), 'Thursday, Dec 17'],
  ])('%s', (text, from, to, label) => {
    expect(whenOf(text, THURSDAY)).toMatchObject({ from, to, label, rest: '' });
  });

  it.each([
    'march',
    'in may',
    'toda',
    'usatoday',
    'today.com',
    '#today',
    '-yesterday',
    '"today"',
    '"in today show"',
    'last',
    'week',
    '1000 days ago',
    '',
  ])('“%s” has no date', (text) => expect(whenOf(text, THURSDAY)).toBeUndefined());

  it('leaves the other words, and says where the date was', () => {
    expect(whenOf('lisbon from yesterday metro', THURSDAY)).toMatchObject({
      word: 'yesterday',
      at: 12,
      rest: 'lisbon  metro',
    });
    expect(whenOf('"usa today" Yesterday', THURSDAY)).toMatchObject({
      word: 'Yesterday',
      rest: '"usa today"',
    });
  });

  it('a week starts on Monday, also when today is Monday or Sunday', () => {
    expect(range('last week', at(2026, 12, 21, 0, 0))).toEqual([
      at(2026, 12, 14),
      at(2026, 12, 21),
    ]);
    expect(range('last week', at(2026, 12, 27, 23, 59))).toEqual([
      at(2026, 12, 14),
      at(2026, 12, 21),
    ]);
    expect(range('this week', at(2026, 12, 27, 23, 59))?.[0]).toBe(at(2026, 12, 21));
  });

  it('a day ends at midnight and not a moment later', () => {
    expect(range('yesterday', at(2027, 1, 1))).toEqual([at(2026, 12, 31), at(2027, 1, 1)]);
    expect(range('yesterday', at(2027, 1, 1) - 1)).toEqual([at(2026, 12, 30), at(2026, 12, 31)]);
    expect(range('last month', at(2027, 1, 31))).toEqual([at(2026, 12, 1), at(2027, 1, 1)]);
  });

  it.each([
    // Clocks forward and back; in Santiago the day of the change has no midnight.
    ['America/New_York', [2026, 3, 8], 23],
    ['America/New_York', [2026, 11, 1], 25],
    ['Europe/Lisbon', [2026, 3, 29], 23],
    ['Europe/Lisbon', [2026, 10, 25], 25],
    ['America/Santiago', [2026, 9, 6], 23],
  ] as const)('%s, %j has %i hours and is one day', (tz, [y, m, d], hours) => {
    process.env.TZ = tz;
    const [from, to] = range('yesterday', at(y, m, d + 1, 0, 30)) as number[];
    expect(((to as number) - (from as number)) / 3_600_000).toBe(hours);
    expect(new Date(from as number).getDate()).toBe(d);
    // The day before it ends where this one starts, also seen from the last hour of a long day.
    expect(range('2 days ago', at(y, m, d + 1, 0, 30))?.[1]).toBe(from);
    expect(range('today', (to as number) - 1)).toEqual([from, to]);
    expect(range('today', to as number)?.[0]).toBe(to);
  });

  it('the same moment is another day elsewhere', () => {
    const now = Date.UTC(2026, 11, 24, 2);
    process.env.TZ = 'America/Los_Angeles';
    expect(whenOf('yesterday', now)?.label).toBe('Tuesday, Dec 22');
    process.env.TZ = 'Asia/Tokyo';
    expect(whenOf('yesterday', now)?.label).toBe('Wednesday, Dec 23');
  });
});

describe('the words themselves', () => {
  it('puts only the words that were set aside between quotes', () => {
    expect(withoutDates('USA Today', ['today'])).toBe('USA "Today"');
    expect(withoutDates('on last week', ['last week'])).toBe('on "last week"');
    expect(withoutDates('today yesterday', ['today'])).toBe('"today" yesterday');
    expect(withoutDates('yesterday', ['today'])).toBe('yesterday');
    expect(withoutDates('today today', ['today'])).toBe('"today" "today"');
  });

  it('keeps what is between quotes whole', () => {
    expect(splitQuery('a "b c" -"d e" "open -f')).toEqual([
      { text: 'a' },
      { text: 'b c', quoted: 'with' },
      { text: 'd e', quoted: 'without' },
      { text: '"open' },
      { text: '-f' },
    ]);
  });
});
