import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DAY_MS, HOUR_MS } from '../settings';
import {
  MAX_SNAPSHOTS,
  pruneSnapshots,
  SNAPSHOT_ALWAYS_KEEP,
  type SnapshotStub,
} from './retention';

const stub = (id: string, takenAt: number, bytes = 100): SnapshotStub => ({ id, takenAt, bytes });

/** A calendar-day function for a fixed zone, so DST rows do not depend on the host's TZ. */
const dayIn = (timeZone: string) => {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return (ms: number) => f.format(new Date(ms));
};
const LA = dayIn('America/Los_Angeles');
const survivors = (list: SnapshotStub[], dropped: string[]) =>
  list.filter((s) => !dropped.includes(s.id)).map((s) => s.id);

describe('pruneSnapshots (§7.16 rule 1: never lose the last good backup)', () => {
  const NOW = Date.UTC(2026, 11, 17, 20, 0, 0); // Thu 17 Dec 2026 12:00 in Los Angeles

  it.each([
    {
      name: 'keeps everything from the last 24 hours',
      list: [
        stub('a', NOW - 1 * HOUR_MS),
        stub('b', NOW - 5 * HOUR_MS),
        stub('c', NOW - 23 * HOUR_MS),
        stub('d', NOW - 24 * HOUR_MS),
      ],
      keep: ['a', 'b', 'c', 'd'],
    },
    {
      name: 'keeps only the newest of each older calendar day',
      list: [
        stub('new', NOW - 1 * HOUR_MS),
        stub('new2', NOW - 2 * HOUR_MS),
        stub('new3', NOW - 3 * HOUR_MS),
        stub('d2-late', NOW - 2 * DAY_MS),
        stub('d2-early', NOW - 2 * DAY_MS - 5 * HOUR_MS),
        stub('d3-late', NOW - 3 * DAY_MS),
        stub('d3-early', NOW - 3 * DAY_MS - 5 * HOUR_MS),
        stub('d3-earliest', NOW - 3 * DAY_MS - 9 * HOUR_MS),
      ],
      keep: ['new', 'new2', 'new3', 'd2-late', 'd3-late'],
    },
    {
      name: 'drops anything older than 7 days (beyond the newest 3)',
      list: [
        stub('n1', NOW - 1 * HOUR_MS),
        stub('n2', NOW - 2 * HOUR_MS),
        stub('n3', NOW - 3 * HOUR_MS),
        stub('old', NOW - 8 * DAY_MS),
        stub('older', NOW - 20 * DAY_MS),
      ],
      keep: ['n1', 'n2', 'n3'],
    },
    {
      name: 'days with no snapshot cost nothing: the days that have one keep it',
      list: [
        stub('a', NOW - 2 * DAY_MS),
        stub('b', NOW - 6 * DAY_MS),
        stub('c', NOW - 1 * HOUR_MS),
        stub('x', NOW - 1.5 * HOUR_MS),
        stub('y', NOW - 2 * HOUR_MS),
      ],
      keep: ['a', 'b', 'c', 'x', 'y'],
    },
    {
      name: 'a day-2 snapshot from the same calendar day as a recent one is covered by it',
      // 04:00 local yesterday is 32 h old; 23:00 local yesterday is 13 h old (kept as recent).
      list: [
        stub('late', NOW - 13 * HOUR_MS),
        stub('early', NOW - 32 * HOUR_MS),
        stub('p1', NOW - 1 * HOUR_MS),
        stub('p2', NOW - 2 * HOUR_MS),
      ],
      keep: ['late', 'p1', 'p2'],
    },
  ])('$name', ({ list, keep }) => {
    expect(survivors(list, pruneSnapshots(list, NOW, { dayOf: LA })).sort()).toEqual(
      [...keep].sort()
    );
  });

  it('always keeps the newest 3, however old (a laptop shut for 10 days)', () => {
    const list = [
      stub('a', NOW - 10 * DAY_MS),
      stub('b', NOW - 10 * DAY_MS - HOUR_MS),
      stub('c', NOW - 10 * DAY_MS - 2 * HOUR_MS),
      stub('d', NOW - 10 * DAY_MS - 3 * HOUR_MS),
      stub('e', NOW - 40 * DAY_MS),
    ];
    expect(survivors(list, pruneSnapshots(list, NOW, { dayOf: LA }))).toEqual(['a', 'b', 'c']);
  });

  it('with fewer than 3 snapshots it never deletes any, however old', () => {
    const list = [stub('a', NOW - 100 * DAY_MS), stub('b', NOW - 200 * DAY_MS)];
    expect(pruneSnapshots(list, NOW, { dayOf: LA })).toEqual([]);
  });

  describe('daylight saving', () => {
    // US spring-forward: Sun 8 Mar 2026 has 23 hours in Los Angeles (PST to PDT at 02:00).
    const la = (y: number, m: number, d: number, hh: number, mm = 0) => {
      // Build the instant from the zone's wall clock by searching a 2-day window of UTC offsets.
      for (const offset of [8, 7]) {
        const ms = Date.UTC(y, m - 1, d, hh + offset, mm);
        if (
          LA(ms) === `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` &&
          new Date(ms)
            .toLocaleString('en-US', {
              timeZone: 'America/Los_Angeles',
              hour12: false,
              hour: '2-digit',
            })
            .replace(/^24/, '00') === String(hh).padStart(2, '0')
        )
          return ms;
      }
      throw new Error('no such local time');
    };

    it('the 23-hour spring day is ONE day: its first and last snapshots collapse to the last', () => {
      const now = la(2026, 3, 12, 12);
      const list = [
        stub('first', la(2026, 3, 8, 0, 30)),
        stub('last', la(2026, 3, 8, 23, 30)),
        stub('p1', now - HOUR_MS),
        stub('p2', now - 2 * HOUR_MS),
        stub('p3', now - 3 * HOUR_MS),
      ];
      expect(survivors(list, pruneSnapshots(list, now, { dayOf: LA })).sort()).toEqual([
        'last',
        'p1',
        'p2',
        'p3',
      ]);
    });

    it('the 25-hour fall day is ONE day, and its neighbours stay separate days', () => {
      // US fall-back: Sun 1 Nov 2026 has 25 hours.
      const now = la(2026, 11, 5, 12);
      const list = [
        stub('sat', la(2026, 10, 31, 23, 0)),
        stub('sun-first', la(2026, 11, 1, 0, 10)),
        stub('sun-last', la(2026, 11, 1, 23, 50)),
        stub('mon', la(2026, 11, 2, 0, 10)),
        stub('p1', now - HOUR_MS),
        stub('p2', now - 2 * HOUR_MS),
        stub('p3', now - 3 * HOUR_MS),
      ];
      expect(survivors(list, pruneSnapshots(list, now, { dayOf: LA })).sort()).toEqual([
        'mon',
        'p1',
        'p2',
        'p3',
        'sat',
        'sun-last',
      ]);
    });
  });

  describe('a clock that went backwards', () => {
    it('keeps snapshots dated in the future: only age deletes', () => {
      const list = [
        stub('future', NOW + 3 * DAY_MS),
        stub('a', NOW - HOUR_MS),
        stub('b', NOW - 2 * HOUR_MS),
        stub('c', NOW - 3 * HOUR_MS),
      ];
      expect(pruneSnapshots(list, NOW, { dayOf: LA })).toEqual([]);
    });

    it('a future snapshot does not push the real backups out of protection', () => {
      const list = [
        stub('future', NOW + 3 * DAY_MS),
        stub('real-1', NOW - 9 * DAY_MS),
        stub('real-2', NOW - 9 * DAY_MS - HOUR_MS),
        stub('real-3', NOW - 9 * DAY_MS - 2 * HOUR_MS),
      ];
      // Newest 3 by time are future, real-1, real-2: real-3 may go.
      expect(pruneSnapshots(list, NOW, { dayOf: LA })).toEqual(['real-3']);
    });
  });

  describe('caps', () => {
    it('drops the oldest first when over the count cap, never the newest 3', () => {
      const list = [1, 2, 3, 4, 5].map((n) => stub(`s${n}`, NOW - n * HOUR_MS));
      expect(pruneSnapshots(list, NOW, { dayOf: LA, maxSnapshots: 3 }).sort()).toEqual([
        's4',
        's5',
      ]);
      expect(pruneSnapshots(list, NOW, { dayOf: LA, maxSnapshots: 0 }).sort()).toEqual([
        's4',
        's5',
      ]);
    });

    it('drops the oldest first when over the byte cap, never the newest 3', () => {
      const list = [1, 2, 3, 4, 5].map((n) => stub(`s${n}`, NOW - n * HOUR_MS, 1000));
      expect(pruneSnapshots(list, NOW, { dayOf: LA, maxBytes: 3500 }).sort()).toEqual(['s4', 's5']);
      // One huge snapshot among the protected ones is still kept.
      const fat = [
        stub('s1', NOW - HOUR_MS, 10_000),
        stub('s2', NOW - 2 * HOUR_MS, 10_000),
        stub('s3', NOW - 3 * HOUR_MS, 10_000),
        stub('s4', NOW - 4 * HOUR_MS, 10),
      ];
      expect(pruneSnapshots(fat, NOW, { dayOf: LA, maxBytes: 5 })).toEqual(['s4']);
    });

    it('the default count cap is 2000', () => {
      const list = Array.from({ length: MAX_SNAPSHOTS + 5 }, (_, i) =>
        stub(`s${i}`, NOW - i * 1000)
      );
      expect(pruneSnapshots(list, NOW, { dayOf: LA })).toHaveLength(5);
    });
  });

  describe('the richest snapshot of a day survives, and "newest" means the last written', () => {
    const rich = (id: string, takenAt: number, restorable: number, seq: number, bytes = 100) => ({
      ...stub(id, takenAt, bytes),
      restorable,
      seq,
    });

    it('a good snapshot of day 3 survives a near-empty newest one of the same day, plus 3 newer rows', () => {
      const day3 = NOW - 3 * DAY_MS;
      const list = [
        rich('n1', NOW - 1 * HOUR_MS, 30, 9),
        rich('n2', NOW - 2 * HOUR_MS, 30, 8),
        rich('n3', NOW - 3 * HOUR_MS, 30, 7),
        rich('junk-newest', day3 + 6 * HOUR_MS, 0, 6), // a new-tab-page state, the day's newest
        rich('good', day3, 42, 5), // the day's richest, earlier
        rich('meh', day3 - 2 * HOUR_MS, 7, 4),
      ];
      const dropped = pruneSnapshots(list, NOW, { dayOf: LA });
      expect(survivors(list, dropped).sort()).toEqual(['good', 'junk-newest', 'n1', 'n2', 'n3']);
      expect(dropped).toEqual(['meh']);
    });

    it('when the newest of a day is also its richest, one row is kept for that day', () => {
      const day2 = NOW - 2 * DAY_MS;
      const list = [
        rich('n1', NOW - 1 * HOUR_MS, 5, 9),
        rich('n2', NOW - 2 * HOUR_MS, 5, 8),
        rich('n3', NOW - 3 * HOUR_MS, 5, 7),
        rich('late', day2 + HOUR_MS, 20, 6),
        rich('early', day2, 10, 5),
      ];
      expect(pruneSnapshots(list, NOW, { dayOf: LA })).toEqual(['early']);
    });

    it('ties for richest keep the newest of them', () => {
      const day2 = NOW - 2 * DAY_MS;
      const list = [
        rich('n1', NOW - 1 * HOUR_MS, 5, 9),
        rich('n2', NOW - 2 * HOUR_MS, 5, 8),
        rich('n3', NOW - 3 * HOUR_MS, 5, 7),
        rich('a', day2 + 2 * HOUR_MS, 10, 6),
        rich('b', day2 + HOUR_MS, 10, 5),
        rich('c', day2, 10, 4),
      ];
      expect(pruneSnapshots(list, NOW, { dayOf: LA }).sort()).toEqual(['b', 'c']);
    });

    it('the protected newest 3 are the last WRITTEN, not the greatest takenAt', () => {
      const old = NOW - 20 * DAY_MS;
      const list = [
        rich('future', NOW + 400 * DAY_MS, 1, 1), // a wrong clock wrote this one first
        rich('w2', old + 2, 1, 2),
        rich('w3', old + 3, 1, 3),
        rich('w4', old + 4, 1, 4),
      ];
      const dropped = pruneSnapshots(list, NOW, { dayOf: LA });
      // w2..w4 are the three written last; the future-dated one is old news and not protected,
      // but it counts as age 0, so age keeps it.
      expect(dropped).toEqual([]);
      const tooOld = [...list.slice(1), rich('w1', old, 1, 0)];
      expect(pruneSnapshots(tooOld, NOW, { dayOf: LA })).toEqual(['w1']);
    });
  });

  it('property: the newest 3 survive, nothing is invented, and the result is stable', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            age: fc.integer({ min: -3 * DAY_MS, max: 60 * DAY_MS }),
            bytes: fc.integer({ min: 1, max: 5000 }),
          }),
          { maxLength: 40 }
        ),
        fc.integer({ min: 0, max: 50_000 }),
        (rows, maxBytes) => {
          const list = rows.map((r, i) => stub(`s${i}`, NOW - r.age, r.bytes));
          const options = { dayOf: LA, maxBytes };
          const drop = pruneSnapshots(list, NOW, options);
          const kept = list.filter((s) => !drop.includes(s.id));
          const newest = [...list]
            .sort((a, b) => b.takenAt - a.takenAt || (a.id < b.id ? -1 : 1))
            .slice(0, SNAPSHOT_ALWAYS_KEEP);
          for (const n of newest) expect(drop).not.toContain(n.id);
          expect(new Set(drop).size).toBe(drop.length);
          // Pruning what is left prunes nothing more.
          expect(pruneSnapshots(kept, NOW, options)).toEqual([]);
        }
      )
    );
  });
});
