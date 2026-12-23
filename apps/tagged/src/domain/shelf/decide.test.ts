import { describe, expect, it } from 'vitest';
import type { Tab } from '../../platform/chrome-api';
import { DAY_MS, DEFAULT_SHELF_SETTINGS, HOUR_MS, type ShelfSettings } from '../settings';
import { groupDecision, type ShelfContext, shelfDecision } from './decide';

const NOW = 1_000 * DAY_MS;
const settings = (over: Partial<ShelfSettings> = {}): ShelfSettings => ({
  ...DEFAULT_SHELF_SETTINGS,
  enabled: true,
  ...over,
});
const tab = (over: Partial<Tab> = {}): Tab => ({
  id: 1,
  windowId: 1,
  index: 0,
  url: 'https://example.com/page',
  active: false,
  pinned: false,
  groupId: -1,
  status: 'complete',
  audible: false,
  incognito: false,
  lastAccessed: NOW - 25 * HOUR_MS,
  ...over,
});
const ctx = (over: Partial<ShelfContext> = {}): ShelfContext => ({
  tagged: false,
  hasPendingClose: false,
  ...over,
});
const decide = (t: Tab, c: ShelfContext, s: ShelfSettings = settings(), now = NOW) =>
  shelfDecision(t, c, s, now);

describe('shelfDecision: exemptions are always keep, whatever the idle time', () => {
  const ancient = { lastAccessed: 1 };
  const cases: Array<[string, Partial<Tab>, Partial<ShelfContext>]> = [
    ['pinned', { pinned: true }, {}],
    ['audible', { audible: true }, {}],
    ['active', { active: true }, {}],
    ['grouped', { groupId: 7 }, {}],
    ['unsupported-url', { url: 'chrome://settings' }, {}],
    ['unsupported-url', { url: 'file:///tmp/a.html' }, {}],
    ['unsupported-url', { url: 'chrome-extension://abc/tagged.html' }, {}],
    ['unsupported-url', { url: undefined }, {}],
    ['loading', { status: 'loading' }, {}],
    ['pending-close', {}, { hasPendingClose: true }],
    ['incognito', { incognito: true }, {}],
    ['private', {}, { private: true }],
  ];
  for (const [reason, tabOver, ctxOver] of cases) {
    it(`${reason} (${JSON.stringify(tabOver)})`, () => {
      const d = decide(tab({ ...ancient, ...tabOver }), ctx(ctxOver));
      expect(d).toEqual({ action: 'keep', reason });
    });
  }

  it('exemptions hold for a tagged tab and a long-idle tab too', () => {
    expect(decide(tab({ pinned: true }), ctx({ tagged: true })).action).toBe('keep');
    expect(decide(tab({ pinned: true, lastAccessed: 1 }), ctx()).action).toBe('keep');
  });

  it('a tab in group 0 is grouped (0 is a real group id, only -1 is none)', () => {
    expect(decide(tab({ groupId: 0 }), ctx()).reason).toBe('grouped');
  });

  it('a tab with groupId undefined is not treated as grouped', () => {
    expect(decide(tab({ groupId: undefined }), ctx()).action).toBe('shelve');
  });

  it('the audible exemption does not depend on the field being present', () => {
    expect(decide(tab({ audible: undefined }), ctx()).action).toBe('shelve');
  });
});

describe('shelfDecision: thresholds and boundaries', () => {
  const s = settings({ untaggedIdleMs: 24 * HOUR_MS, warnLeadMs: 2 * HOUR_MS });
  const idle = (ms: number) => decide(tab({ lastAccessed: NOW - ms }), ctx(), s);

  it('shelves exactly at the threshold, not 1 ms before, and 1 ms after', () => {
    expect(idle(24 * HOUR_MS - 1).action).not.toBe('shelve');
    expect(idle(24 * HOUR_MS).action).toBe('shelve');
    expect(idle(24 * HOUR_MS + 1).action).toBe('shelve');
  });

  it('warns from exactly warnLeadMs before shelving, not 1 ms earlier', () => {
    expect(idle(22 * HOUR_MS - 1).action).toBe('keep');
    expect(idle(22 * HOUR_MS).action).toBe('warn');
    expect(idle(22 * HOUR_MS + 1).action).toBe('warn');
    expect(idle(24 * HOUR_MS - 1).action).toBe('warn');
  });

  it('reports shelvesAt as baseline + threshold', () => {
    const d = idle(23 * HOUR_MS);
    expect(d).toEqual({ action: 'warn', shelvesAt: NOW + HOUR_MS, reason: 'warning' });
    expect(idle(1 * HOUR_MS)).toMatchObject({ action: 'keep', reason: 'not-idle' });
    expect(idle(25 * HOUR_MS)).toMatchObject({
      action: 'shelve',
      shelvesAt: NOW - HOUR_MS,
      reason: 'idle',
    });
  });

  it('a different warning lead moves the warn boundary', () => {
    const six = settings({ warnLeadMs: 6 * HOUR_MS });
    expect(decide(tab({ lastAccessed: NOW - 18 * HOUR_MS }), ctx(), six).action).toBe('warn');
    expect(decide(tab({ lastAccessed: NOW - 18 * HOUR_MS + 1 }), ctx(), six).action).toBe('keep');
  });

  it('uses the untagged threshold for untagged tabs and the tagged one for tagged tabs', () => {
    const t = tab({ lastAccessed: NOW - 3 * DAY_MS - 1 });
    expect(decide(t, ctx({ tagged: false }), s).action).toBe('shelve');
    expect(decide(t, ctx({ tagged: true }), s).action).toBe('keep'); // 7d default
    const three = settings({ taggedIdleMs: 3 * DAY_MS });
    expect(decide(t, ctx({ tagged: true }), three).action).toBe('shelve');
  });

  it('a tagged tab with taggedIdleMs null never shelves, however idle', () => {
    const never = settings({ taggedIdleMs: null });
    const d = decide(tab({ lastAccessed: 1 }), ctx({ tagged: true }), never);
    expect(d).toEqual({ action: 'keep', reason: 'never' });
    // The same tab untagged still shelves.
    expect(decide(tab({ lastAccessed: 1 }), ctx({ tagged: false }), never).action).toBe('shelve');
  });

  it('a page whose only tag was deleted counts as untagged again', () => {
    const t = tab({ lastAccessed: NOW - 25 * HOUR_MS });
    expect(decide(t, ctx({ tagged: true }), s).action).toBe('keep');
    expect(decide(t, ctx({ tagged: false }), s).action).toBe('shelve');
  });
});

describe('shelfDecision: which timestamp counts as the last activity', () => {
  const s = settings();
  it('takes the most recent of lastAccessed, our last activation and first sight', () => {
    const t = tab({ lastAccessed: NOW - 30 * HOUR_MS });
    expect(decide(t, ctx(), s).action).toBe('shelve');
    expect(decide(t, ctx({ lastActivated: NOW - 1 * HOUR_MS }), s).action).toBe('keep');
    expect(decide(t, ctx({ firstSeen: NOW - 1 * HOUR_MS }), s).action).toBe('keep');
    // An older activation or first sight does not lower the baseline.
    expect(
      decide(
        tab({ lastAccessed: NOW - 1 * HOUR_MS }),
        ctx({ lastActivated: NOW - 40 * HOUR_MS, firstSeen: NOW - 40 * HOUR_MS }),
        s
      ).action
    ).toBe('keep');
  });

  it('a tab we never saw (no lastAccessed, activation or firstSeen) is not shelved', () => {
    const d = decide(tab({ lastAccessed: undefined }), ctx(), s);
    expect(d.action).toBe('keep');
    expect(d.shelvesAt).toBe(NOW + 24 * HOUR_MS);
  });

  it('lastAccessed of 0, negative or NaN counts as missing', () => {
    for (const lastAccessed of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(decide(tab({ lastAccessed }), ctx(), s).action).toBe('keep');
    }
    // ...but a known firstSeen still drives it.
    expect(decide(tab({ lastAccessed: 0 }), ctx({ firstSeen: NOW - 25 * HOUR_MS }), s).action).toBe(
      'shelve'
    );
  });

  it('a clock that went backwards never shelves', () => {
    const t = tab({ lastAccessed: NOW + 10 * DAY_MS });
    const d = decide(t, ctx(), s);
    expect(d.action).toBe('keep');
    expect(d.shelvesAt).toBe(NOW + 10 * DAY_MS + 24 * HOUR_MS);
    // And with the activation timestamp in the future as well.
    expect(decide(tab({ lastAccessed: 1 }), ctx({ lastActivated: NOW + 1 }), s).action).toBe(
      'keep'
    );
  });

  it('huge values do not overflow into a shelve or a crash', () => {
    const huge = Number.MAX_SAFE_INTEGER;
    expect(decide(tab({ lastAccessed: huge }), ctx(), s).action).toBe('keep');
    const d = decide(tab({ lastAccessed: NOW - 1 }), ctx(), settings({ untaggedIdleMs: huge }));
    expect(d.action).toBe('keep');
    expect(decide(tab({ lastAccessed: 1 }), ctx(), s, huge).action).toBe('shelve');
  });
});

describe("shelfDecision: a site rule's Shelf override (§7.10)", () => {
  const HOURS_2 = 2 * HOUR_MS;
  const DAYS_3 = 3 * DAY_MS;
  // [override, tagged, idle ms, expected action]
  const table: Array<[ShelfContext['shelfOverride'], boolean, number, string]> = [
    ['fast', false, HOURS_2 - 1, 'warn'], // within the 2 h warning lead of the 2 h threshold
    ['fast', false, HOURS_2, 'shelve'],
    ['fast', true, HOURS_2, 'shelve'], // a tag does not protect a `fast` site
    ['fast', false, HOURS_2 - 3 * HOUR_MS, 'keep'],
    ['slow', false, 25 * HOUR_MS, 'keep'], // would have shelved by default (24 h)
    ['slow', false, DAYS_3, 'shelve'],
    ['slow', true, 8 * DAY_MS, 'shelve'],
    ['slow', true, 6 * DAY_MS, 'shelve'], // the default tagged threshold is 7 d; slow is 3 d
    ['never', false, 365 * DAY_MS, 'keep'],
    ['never', true, 365 * DAY_MS, 'keep'],
    ['default', false, 25 * HOUR_MS, 'shelve'],
    ['default', true, 25 * HOUR_MS, 'keep'], // tagged: 7 d
    [undefined, false, 25 * HOUR_MS, 'shelve'],
  ];
  for (const [override, tagged, idle, action] of table) {
    it(`${override ?? 'no rule'}, ${tagged ? 'tagged' : 'untagged'}, idle ${idle / HOUR_MS} h -> ${action}`, () => {
      const d = decide(
        tab({ lastAccessed: NOW - idle }),
        ctx({ tagged, shelfOverride: override }),
        settings({ warnLeadMs: 2 * HOUR_MS })
      );
      expect(d.action).toBe(action);
    });
  }

  it('`never` reports the reason, and `fast` ignores a settings value of null for tagged tabs', () => {
    expect(decide(tab({ lastAccessed: 1 }), ctx({ shelfOverride: 'never' })).reason).toBe('never');
    expect(
      decide(
        tab({ lastAccessed: NOW - HOURS_2 }),
        ctx({ tagged: true, shelfOverride: 'fast' }),
        settings({ taggedIdleMs: null })
      ).action
    ).toBe('shelve');
  });

  it('private beats every override', () => {
    for (const o of ['fast', 'slow', 'never', 'default'] as const) {
      const d = decide(tab({ lastAccessed: 1 }), ctx({ private: true, shelfOverride: o }));
      expect(d).toEqual({ action: 'keep', reason: 'private' });
    }
  });
});

describe('groupDecision (Shelf groups as a unit, §7.11)', () => {
  const member = (over: Partial<Tab> = {}, c: Partial<ShelfContext> = {}) => ({
    tab: tab({ groupId: 7, ...over }),
    ctx: ctx(c),
  });
  const group = (members: ReturnType<typeof member>[], s: ShelfSettings = settings(), now = NOW) =>
    groupDecision(members, s, now).decision;

  it('shelves a group whose newest tab is idle past the threshold, at newest + threshold', () => {
    const d = group([
      member({ lastAccessed: NOW - 90 * HOUR_MS }),
      member({ lastAccessed: NOW - 30 * HOUR_MS }),
    ]);
    expect(d.action).toBe('shelve');
    expect(d.shelvesAt).toBe(NOW - 30 * HOUR_MS + 24 * HOUR_MS);
  });

  it('one recently used tab keeps the whole group, however idle the others are', () => {
    const d = group([
      member({ lastAccessed: NOW - 400 * HOUR_MS }),
      member({ lastAccessed: NOW - 1 * HOUR_MS }),
    ]);
    expect(d.action).toBe('keep');
    expect(d.reason).toBe('not-idle');
  });

  it('the newest of lastAccessed, our activation and first-seen counts, per tab', () => {
    const d = group([
      member({ lastAccessed: 1 }, { lastActivated: NOW - 2 * HOUR_MS }),
      member({ lastAccessed: NOW - 400 * HOUR_MS }, { firstSeen: NOW - 400 * HOUR_MS }),
    ]);
    expect(d.action).toBe('keep');
  });

  it('a tab nothing is known about counts as used now: the group is not shelved on first sight', () => {
    const d = group([
      member({ lastAccessed: NOW - 400 * HOUR_MS }),
      member({ lastAccessed: undefined }),
    ]);
    expect(d.action).toBe('keep');
  });

  it.each<[string, Partial<Tab>, Partial<ShelfContext>]>([
    ['audible', { audible: true }, {}],
    ['active', { active: true }, {}],
    ['pinned', { pinned: true }, {}],
    ['loading', { status: 'loading' }, {}],
    ['pending-close', {}, { hasPendingClose: true }],
    ['private', {}, { private: true }],
    ['incognito', { incognito: true }, {}],
    ['unsupported-url', { url: 'chrome://settings' }, {}],
    ['shared', {}, { sharedGroup: true }],
  ])('a single %s tab keeps the whole group', (reason, tabOver, ctxOver) => {
    const d = group([
      member({ lastAccessed: 1 }),
      member({ lastAccessed: 1, ...tabOver }, ctxOver),
      member({ lastAccessed: 1 }),
    ]);
    expect(d).toEqual({ action: 'keep', reason });
  });

  it('the group is tagged when any member is: the tagged threshold applies to it', () => {
    const idle3d = { lastAccessed: NOW - 3 * 24 * HOUR_MS };
    const none = group([member(idle3d), member(idle3d)]);
    expect(none.action).toBe('shelve');
    const one = group([member(idle3d, { tagged: true }), member(idle3d)]);
    expect(one.action).toBe('keep'); // 7 days for tagged
    const never = group(
      [member(idle3d, { tagged: true }), member(idle3d)],
      settings({ taggedIdleMs: null })
    );
    expect(never).toEqual({ action: 'keep', reason: 'never' });
  });

  it('site overrides: the longest wins, and never beats everything', () => {
    const idle = { lastAccessed: NOW - 30 * HOUR_MS };
    // fast (2h) next to the default (24h): the 24h threshold decides.
    expect(group([member(idle, { shelfOverride: 'fast' }), member(idle)]).action).toBe('shelve');
    expect(
      group([
        member({ lastAccessed: NOW - 10 * HOUR_MS }, { shelfOverride: 'fast' }),
        member({ lastAccessed: NOW - 10 * HOUR_MS }),
      ]).action
    ).toBe('keep');
    // slow (3d) next to the default: 3 days.
    expect(group([member(idle, { shelfOverride: 'slow' }), member(idle)]).action).toBe('keep');
    // never.
    expect(group([member(idle, { shelfOverride: 'never' }), member({ lastAccessed: 1 })])).toEqual({
      action: 'keep',
      reason: 'never',
    });
  });

  it('warns inside the lead time, for the whole group', () => {
    const d = group([member({ lastAccessed: NOW - 23 * HOUR_MS })]);
    expect(d.action).toBe('warn');
  });

  it('an empty group is never shelved', () => {
    expect(group([]).action).toBe('keep');
  });
});

describe('shelfDecision: the group fields', () => {
  it('a shared group is exempt in every mode, even `tab`', () => {
    expect(
      decide(tab({ groupId: 4, lastAccessed: 1 }), ctx({ sharedGroup: true, groupPolicy: 'tab' }))
    ).toEqual({
      action: 'keep',
      reason: 'shared',
    });
  });
  it('`tab` mode lets a grouped tab shelve like any other', () => {
    expect(decide(tab({ groupId: 4, lastAccessed: 1 }), ctx({ groupPolicy: 'tab' })).action).toBe(
      'shelve'
    );
    expect(decide(tab({ groupId: 4, lastAccessed: 1 }), ctx()).reason).toBe('grouped');
  });
});
