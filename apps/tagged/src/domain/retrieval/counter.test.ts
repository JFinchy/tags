import { afterEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../test-support/env';
import {
  addWeeks,
  clearRetrievals,
  DEDUPE_WINDOW_MS,
  MAX_STORED_WEEKS,
  pruneWeeks,
  RETRIEVAL_META_KEY,
  readRetrievalStats,
  recordRetrieval,
  sanitiseCounter,
  streakOf,
  windowWeeks,
} from './index';

const NY = 'America/New_York';
const at = (iso: string) => Date.parse(iso);
const MIN = 60_000;

let env: ReturnType<typeof makeEnv>;
afterEach(() => env?.close());

async function seedPage(key: string, retrievals = 0) {
  await env.db.pages.put({
    key,
    url: key,
    title: key,
    tagIds: [],
    bookmarkId: 'b1',
    createdAt: 1,
    updatedAt: 1,
    retrievals,
  });
}
const weeksOf = async () =>
  sanitiseCounter((await env.db.meta.get(RETRIEVAL_META_KEY))?.value).weeks;
const retrievalsOf = async (key: string) => (await env.db.pages.get(key))?.retrievals;

describe('recordRetrieval', () => {
  it('counts into the local ISO week and bumps the page counter', async () => {
    env = makeEnv();
    await seedPage('https://a.test/');
    const t = at('2026-12-16T15:00:00Z'); // Wednesday
    expect(await recordRetrieval(env.db, 'https://a.test/', t, { timeZone: 'UTC' })).toEqual({
      counted: true,
    });
    expect(await weeksOf()).toEqual({ '2026-12-14': 1 });
    expect(await retrievalsOf('https://a.test/')).toBe(1);
  });

  it('puts a retrieval in the week of the user’s wall clock, not UTC', async () => {
    env = makeEnv();
    // Sunday 23:30 in New York is Monday 04:30 UTC (EST): last week locally.
    await recordRetrieval(env.db, 'p1', at('2026-12-21T04:30:00Z'), { timeZone: NY });
    // Monday 00:30 in New York.
    await recordRetrieval(env.db, 'p2', at('2026-12-21T05:30:00Z'), { timeZone: NY });
    expect(await weeksOf()).toEqual({ '2026-12-14': 1, '2026-12-21': 1 });
  });

  it('counts the same page once within 10 minutes, and again at exactly 10', async () => {
    env = makeEnv();
    await seedPage('p');
    const t0 = at('2026-12-16T10:00:00Z');
    const opts = { timeZone: 'UTC' };
    expect((await recordRetrieval(env.db, 'p', t0, opts)).counted).toBe(true);
    expect((await recordRetrieval(env.db, 'p', t0 + 1, opts)).counted).toBe(false);
    expect((await recordRetrieval(env.db, 'p', t0 + DEDUPE_WINDOW_MS - 1, opts)).counted).toBe(
      false
    );
    // The window is fixed from the counted retrieval: it does not slide with the duplicates.
    expect((await recordRetrieval(env.db, 'p', t0 + DEDUPE_WINDOW_MS, opts)).counted).toBe(true);
    expect(await weeksOf()).toEqual({ '2026-12-14': 2 });
    expect(await retrievalsOf('p')).toBe(2); // duplicates did not move the page counter either
  });

  it('counts different pages independently inside the same 10 minutes', async () => {
    env = makeEnv();
    const t0 = at('2026-12-16T10:00:00Z');
    for (const key of ['a', 'b', 'c']) {
      expect((await recordRetrieval(env.db, key, t0, { timeZone: 'UTC' })).counted).toBe(true);
    }
    expect((await weeksOf())['2026-12-14']).toBe(3);
  });

  it('off records nothing and keeps what is already there', async () => {
    env = makeEnv();
    await seedPage('p', 4);
    const t0 = at('2026-12-16T10:00:00Z');
    await recordRetrieval(env.db, 'q', t0, { timeZone: 'UTC' });
    const before = (await env.db.meta.get(RETRIEVAL_META_KEY))?.value;
    expect(
      await recordRetrieval(env.db, 'p', t0 + 20 * MIN, { enabled: false, timeZone: 'UTC' })
    ).toEqual({ counted: false });
    expect((await env.db.meta.get(RETRIEVAL_META_KEY))?.value).toEqual(before);
    expect(await retrievalsOf('p')).toBe(4);
    // Turning it back on counts again: being off left no de-duplication memory behind.
    expect((await recordRetrieval(env.db, 'p', t0 + 21 * MIN, { timeZone: 'UTC' })).counted).toBe(
      true
    );
  });

  it('with no page record it still counts the week (a bookmark-only page has none yet)', async () => {
    env = makeEnv();
    expect(
      (await recordRetrieval(env.db, 'no-record', at('2026-12-16T10:00:00Z'), { timeZone: 'UTC' }))
        .counted
    ).toBe(true);
    expect(await env.db.pages.count()).toBe(0);
  });

  it('bounds storage at 24 weeks (the oldest go) and reports only the last 12', async () => {
    env = makeEnv();
    const monday = at('2026-01-05T12:00:00Z');
    let last = monday;
    for (let i = 0; i < 30; i += 1) {
      last = monday + i * 7 * 86_400_000;
      await recordRetrieval(env.db, `p${i}`, last, { timeZone: 'UTC' });
    }
    const weeks = Object.keys(await weeksOf()).sort();
    expect(weeks).toHaveLength(MAX_STORED_WEEKS);
    expect(weeks[0]).toBe('2026-02-16'); // 30 recorded: the first six are gone
    expect(weeks.at(-1)).toBe('2026-07-27');
    const stats = await readRetrievalStats(env.db, last, 'UTC');
    expect(stats.streak).toBe(0);
    expect(stats.thisWeek).toBe(1);
  });

  describe('a clock that went backwards', () => {
    it('counts in the earlier week, dedupes on absolute distance, deletes nothing', async () => {
      env = makeEnv();
      const opts = { timeZone: 'UTC' };
      const later = at('2026-12-23T10:00:00Z'); // the week of the 21st
      await recordRetrieval(env.db, 'p', later, opts);
      // The clock jumps back two days: same page, 'before' the counted one, within the window.
      expect((await recordRetrieval(env.db, 'p', later - 5 * MIN, opts)).counted).toBe(false);
      // Well before: a different week, counted there; the newer week survives.
      expect((await recordRetrieval(env.db, 'p', later - 4 * 86_400_000, opts)).counted).toBe(true);
      expect(await weeksOf()).toEqual({ '2026-12-14': 1, '2026-12-21': 1 });
      // A year back counts in its own week; nothing else is deleted by the jump.
      await recordRetrieval(env.db, 'q', later - 365 * 86_400_000, opts);
      expect(await weeksOf()).toEqual({ '2025-12-22': 1, '2026-12-14': 1, '2026-12-21': 1 });
    });
  });

  describe('a clock that jumped FORWARD (a VM or RTC glitch)', () => {
    it('does not delete the real history or hide the real week once the clock is right', async () => {
      env = makeEnv();
      const opts = { timeZone: 'UTC' };
      const real = at('2026-12-16T10:00:00Z');
      await recordRetrieval(env.db, 'a', real - 7 * 86_400_000, opts);
      await recordRetrieval(env.db, 'b', real, opts);
      await recordRetrieval(env.db, 'glitch', at('2030-06-05T10:00:00Z'), opts);
      // The clock is back. The 2030 week is stored but ignored; the real history is intact.
      expect((await recordRetrieval(env.db, 'c', real + 3_600_000, opts)).counted).toBe(true);
      const stats = await readRetrievalStats(env.db, real + 3_600_000, 'UTC');
      expect(stats.thisWeek).toBe(2);
      expect(stats.recent.map((w) => w.count)).toEqual([0, 0, 1, 2]);
      expect(await weeksOf()).toMatchObject({ '2026-12-07': 1, '2026-12-14': 2 });
    });

    it('hides stored weeks more than one ahead of now on read, but shows next week', async () => {
      env = makeEnv();
      await env.db.meta.put({
        key: RETRIEVAL_META_KEY,
        value: { v: 1, weeks: { '2026-12-14': 4, '2026-12-21': 3, '2026-12-28': 9 }, recent: {} },
      });
      const stats = await readRetrievalStats(env.db, at('2026-12-16T10:00:00Z'), 'UTC');
      expect(stats).toMatchObject({ thisWeek: 4, streak: 1 });
    });
  });

  describe('the `recent` page keys', () => {
    it('are expired on read, even with the counter off', async () => {
      env = makeEnv();
      const t = at('2026-12-16T10:00:00Z');
      await recordRetrieval(env.db, 'https://secret.test/x', t, { timeZone: 'UTC' });
      const recentOf = async () =>
        sanitiseCounter((await env.db.meta.get(RETRIEVAL_META_KEY))?.value).recent;
      expect(Object.keys(await recentOf())).toEqual(['https://secret.test/x']);
      await readRetrievalStats(env.db, t + 5 * MIN, 'UTC');
      expect(Object.keys(await recentOf())).toHaveLength(1);
      await readRetrievalStats(env.db, t + DEDUPE_WINDOW_MS, 'UTC');
      expect(await recentOf()).toEqual({});
      expect(await weeksOf()).toEqual({ '2026-12-14': 1 });
    });

    it('are expired on write and stay capped', async () => {
      env = makeEnv();
      const t = at('2026-12-16T10:00:00Z');
      for (let i = 0; i < 250; i++)
        await recordRetrieval(env.db, `p${i}`, t + i, { timeZone: 'UTC' });
      const recent = sanitiseCounter((await env.db.meta.get(RETRIEVAL_META_KEY))?.value).recent;
      expect(Object.keys(recent)).toHaveLength(200);
      await recordRetrieval(env.db, 'late', t + 11 * MIN, { timeZone: 'UTC' });
      const after = sanitiseCounter((await env.db.meta.get(RETRIEVAL_META_KEY))?.value).recent;
      expect(Object.keys(after)).toEqual(['late']);
    });
  });

  it('survives a corrupt stored value', async () => {
    env = makeEnv();
    await env.db.meta.put({
      key: RETRIEVAL_META_KEY,
      value: {
        v: 1,
        weeks: { nope: 3, '2026-12-14': -2, '2026-12-07': 2.5, '2026-11-30': 4 },
        recent: 'x',
      },
    });
    await recordRetrieval(env.db, 'p', at('2026-12-16T10:00:00Z'), { timeZone: 'UTC' });
    expect(await weeksOf()).toEqual({ '2026-11-30': 4, '2026-12-14': 1 });
  });
});

describe('pruneWeeks', () => {
  it('keeps everything up to the storage bound', () => {
    const weeks = { '2025-01-06': 1, '2026-12-14': 2 };
    expect(pruneWeeks(weeks, '2026-12-14')).toEqual(weeks);
  });

  it('evicts the weeks farthest from now, a future week losing a tie', () => {
    const now = '2026-12-14';
    const weeks: Record<string, number> = {};
    for (let i = -(MAX_STORED_WEEKS - 1); i <= 0; i++) weeks[addWeeks(now, i)] = 1;
    weeks['2030-06-03'] = 1;
    weeks[addWeeks(now, 1)] = 1; // next week: nearer than the oldest, kept
    const pruned = pruneWeeks(weeks, now);
    expect(Object.keys(pruned)).toHaveLength(MAX_STORED_WEEKS);
    expect(pruned['2030-06-03']).toBeUndefined();
    expect(pruned[addWeeks(now, 1)]).toBe(1);
    expect(pruned[now]).toBe(1);
  });
});

describe('streakOf: consecutive weeks with at least 3 retrievals', () => {
  const cur = '2026-12-14';
  it.each([
    ['empty', {}, 0],
    ['running week only, below 3: no streak yet', { '2026-12-14': 2 }, 0],
    ['running week at 3', { '2026-12-14': 3 }, 1],
    [
      'four straight completed weeks, running week still low',
      { '2026-12-07': 3, '2026-11-30': 9, '2026-11-23': 3, '2026-11-16': 4, '2026-12-14': 1 },
      4,
    ],
    ['running week extends the streak', { '2026-12-14': 5, '2026-12-07': 3, '2026-11-30': 3 }, 3],
    ['a 2-count week breaks it', { '2026-12-07': 3, '2026-11-30': 2, '2026-11-23': 9 }, 1],
    ['a missing week breaks it', { '2026-12-07': 3, '2026-11-23': 9 }, 1],
    ['last week low, older weeks fine: broken', { '2026-12-07': 2, '2026-11-30': 9 }, 0],
  ])('%s', (_name, weeks, expected) => {
    expect(streakOf(weeks as Record<string, number>, cur)).toBe(expected);
  });

  it('crosses a year boundary (ISO week 53)', () => {
    const weeks = { '2020-12-28': 3, '2021-01-04': 3, '2021-01-11': 3 };
    expect(streakOf(weeks, '2021-01-11')).toBe(3);
  });
});

describe('readRetrievalStats and clearRetrievals', () => {
  it('returns this week, the last four weeks (zeros included) and the streak; clear empties them', async () => {
    env = makeEnv();
    const base = at('2026-12-16T10:00:00Z');
    const opts = { timeZone: 'UTC' };
    for (let i = 0; i < 3; i += 1) await recordRetrieval(env.db, `a${i}`, base, opts);
    for (let i = 0; i < 4; i += 1)
      await recordRetrieval(env.db, `b${i}`, base - 7 * 86_400_000, opts);
    await recordRetrieval(env.db, 'c', base - 21 * 86_400_000, opts);
    const stats = await readRetrievalStats(env.db, base, 'UTC');
    expect(stats.thisWeek).toBe(3);
    expect(stats.recent.map((w) => [w.weekStart, w.count])).toEqual([
      ['2026-11-23', 1],
      ['2026-11-30', 0],
      ['2026-12-07', 4],
      ['2026-12-14', 3],
    ]);
    expect(stats.recent.map((w) => w.label)).toEqual([
      '2026-W48',
      '2026-W49',
      '2026-W50',
      '2026-W51',
    ]);
    expect(stats.streak).toBe(2);

    await clearRetrievals(env.db);
    expect(await readRetrievalStats(env.db, base, 'UTC')).toMatchObject({ thisWeek: 0, streak: 0 });
    // Clear also forgot the de-duplication memory.
    expect((await recordRetrieval(env.db, 'a0', base + MIN, opts)).counted).toBe(true);
  });
});

describe('windowWeeks', () => {
  const now = '2026-12-14'; // a Monday
  const weeksAt = (offsets: number[]) =>
    Object.fromEntries(offsets.map((o) => [addWeeks(now, o), 1]));

  it('keeps the last 12 weeks up to one week ahead, and hides everything else (both bounds)', () => {
    const all = weeksAt([-13, -12, -11, 0, 1, 2, 52]);
    expect(Object.keys(windowWeeks(all, now)).sort()).toEqual(
      [addWeeks(now, -11), addWeeks(now, 0), addWeeks(now, 1)].sort()
    );
  });
});
