import { describe, expect, it } from 'vitest';
import { type BrowserWindow, SPLIT_VIEW_ID_NONE, type Tab } from '../../platform/chrome-api';
import {
  activeSplitIds,
  type Candidate,
  candidateExemption,
  type ExemptionContext,
  freeFraction,
  MEMORY_STEP,
  memoryPressure,
  orderCandidates,
  pickCandidates,
  windowsOverBudget,
} from './memory-policy';

let nextId = 1;
const tab = (over: Partial<Tab> = {}): Tab => ({
  id: nextId++,
  windowId: 1,
  index: 0,
  url: 'https://example.com/a',
  title: 'a',
  active: false,
  pinned: false,
  status: 'complete',
  ...over,
});
const ctx = (over: Partial<ExemptionContext> = {}): ExemptionContext => ({
  private: false,
  keepLoaded: false,
  pendingClose: false,
  activeSplitIds: new Set(),
  ...over,
});
const GB = 1024 ** 3;
const mem = (freeFractionOf: number) => ({
  capacity: 16 * GB,
  availableCapacity: freeFractionOf * 16 * GB,
});

describe('memoryPressure', () => {
  it.each([
    // [free, threshold, pressure]
    [0.149, 0.15, true],
    [0.15, 0.15, false], // the boundary is not pressure
    [0.151, 0.15, false],
    [0.001, 0.1, true],
    [0.249, 0.25, true],
    [0.25, 0.25, false],
    [0.099, 0.1, true],
    [0.05, 'off', false], // off never triggers
  ] as const)('free %f with threshold %s is pressure: %s', (free, threshold, expected) => {
    expect(memoryPressure(mem(free), threshold)).toBe(expected);
  });

  it('an unreadable reading is never pressure', () => {
    expect(memoryPressure(undefined, 0.15)).toBe(false);
    expect(memoryPressure({ capacity: 0, availableCapacity: 0 }, 0.15)).toBe(false);
    expect(memoryPressure({ capacity: 100, availableCapacity: Number.NaN }, 0.15)).toBe(false);
    expect(freeFraction({ capacity: 100, availableCapacity: 500 })).toBe(1);
    expect(freeFraction({ capacity: 100, availableCapacity: -5 })).toBeUndefined();
  });

  it.each([
    ['free memory of exactly 0', { capacity: 100, availableCapacity: 0 }],
    ['capacity missing', { availableCapacity: 1 } as never],
    ['free memory missing', { capacity: 100 } as never],
  ])('%s is no reading', (_name, info) => {
    expect(freeFraction(info)).toBeUndefined();
    expect(memoryPressure(info, 0.1)).toBe(false);
  });
});

describe('candidateExemption', () => {
  const cases: Array<[string, Tab, Partial<ExemptionContext>, string | undefined]> = [
    ['an ordinary background tab', tab(), {}, undefined],
    ['pinned', tab({ pinned: true }), {}, 'pinned'],
    ['audible', tab({ audible: true }), {}, 'audible'],
    ['active', tab({ active: true }), {}, 'active'],
    ['a private site', tab(), { private: true }, 'private'],
    ['a keep-loaded site', tab(), { keepLoaded: true }, 'keep-loaded'],
    ['already discarded', tab({ discarded: true }), {}, 'discarded'],
    ['unloaded status', tab({ status: 'unloaded' }), {}, 'discarded'],
    ['a chrome:// page', tab({ url: 'chrome://settings' }), {}, 'unsupported-url'],
    [
      'an extension page',
      tab({ url: 'chrome-extension://abc/tagged.html' }),
      {},
      'unsupported-url',
    ],
    ['no url', tab({ url: undefined }), {}, 'unsupported-url'],
    ['a pending close journal row', tab(), { pendingClose: true }, 'pending-close'],
    ['an incognito tab', tab({ incognito: true }), {}, 'incognito'],
    ['a tab still loading', tab({ status: 'loading' }), {}, 'loading'],
  ];
  it.each(cases)('%s', (_name, t, over, expected) => {
    expect(candidateExemption(t, ctx(over))).toBe(expected);
  });

  it('both panes of an active split are exempt; a split with no active pane is not', () => {
    const active = tab({ active: true, splitViewId: 7 });
    const other = tab({ splitViewId: 7 });
    const idle = tab({ splitViewId: 9 });
    const ids = activeSplitIds([active, other, idle]);
    expect([...ids]).toEqual([7]);
    expect(candidateExemption(other, ctx({ activeSplitIds: ids }))).toBe('split');
    expect(candidateExemption(idle, ctx({ activeSplitIds: ids }))).toBeUndefined();
  });

  it('a browser without split view (no splitViewId) or SPLIT_VIEW_ID_NONE is unaffected', () => {
    const none = tab({ splitViewId: SPLIT_VIEW_ID_NONE });
    expect(activeSplitIds([tab({ active: true }), none])).toEqual(new Set());
    expect(candidateExemption(tab(), ctx())).toBeUndefined();
    expect(
      candidateExemption(none, ctx({ activeSplitIds: new Set([SPLIT_VIEW_ID_NONE]) }))
    ).toBeUndefined();
  });
});

const cand = (over: Partial<Candidate> & { id?: number; windowId?: number } = {}): Candidate => ({
  tab: tab({ id: over.id ?? nextId++, windowId: over.windowId ?? 1 }),
  idleMs: over.idleMs ?? 0,
  suspendFirst: over.suspendFirst ?? false,
  tagged: over.tagged ?? false,
});

describe('orderCandidates', () => {
  it('puts suspend-first sites first, then the longest idle, then the lowest id', () => {
    const list = [
      cand({ id: 1, idleMs: 100 }),
      cand({ id: 2, idleMs: 900 }),
      cand({ id: 3, idleMs: 10, suspendFirst: true }),
      cand({ id: 4, idleMs: 500, suspendFirst: true }),
      cand({ id: 5, idleMs: 900 }),
    ];
    expect(orderCandidates(list).map((c) => c.tab.id)).toEqual([4, 3, 2, 5, 1]);
  });

  it('does not mutate its input', () => {
    const list = [cand({ id: 1, idleMs: 1 }), cand({ id: 2, idleMs: 2 })];
    orderCandidates(list);
    expect(list.map((c) => c.tab.id)).toEqual([1, 2]);
  });
});

const win = (id: number, over: Partial<BrowserWindow> = {}): BrowserWindow => ({
  id,
  focused: false,
  type: 'normal',
  ...over,
});

describe('windowsOverBudget', () => {
  const many = (windowId: number, n: number, over: Partial<Tab> = {}) =>
    Array.from({ length: n }, () => tab({ windowId, ...over }));

  it('reports only windows with MORE loaded tabs than the budget, with the excess', () => {
    const tabs = [...many(1, 25), ...many(2, 26), ...many(3, 30)];
    expect(windowsOverBudget(tabs, [win(1), win(2), win(3)], 25)).toEqual([
      { windowId: 2, loaded: 26, budget: 25, excess: 1 },
      { windowId: 3, loaded: 30, budget: 25, excess: 5 },
    ]);
  });

  it('off never reports', () => {
    expect(windowsOverBudget(many(1, 500), [win(1)], 'off')).toEqual([]);
  });

  it('suspended tabs do not count toward the budget', () => {
    const tabs = [...many(1, 20), ...many(1, 10, { discarded: true })];
    expect(windowsOverBudget(tabs, [win(1)], 25)).toEqual([]);
    expect(windowsOverBudget([...tabs, ...many(1, 6)], [win(1)], 25)).toEqual([
      { windowId: 1, loaded: 26, budget: 25, excess: 1 },
    ]);
  });

  it('popup windows, private windows and private tabs are not counted', () => {
    const tabs = [...many(1, 30), ...many(2, 30), ...many(3, 30, { incognito: true })];
    expect(
      windowsOverBudget(tabs, [win(1, { type: 'popup' }), win(2), win(3, { incognito: true })], 25)
    ).toEqual([{ windowId: 2, loaded: 30, budget: 25, excess: 5 }]);
  });
});

describe('pickCandidates', () => {
  const over = (windowId: number, excess: number) => ({
    windowId,
    loaded: excess + 25,
    budget: 25,
    excess,
  });
  const ids = (picks: ReturnType<typeof pickCandidates>) => picks.map((p) => p.tab.id);

  it('with no pressure and no window over budget, picks nothing', () => {
    expect(pickCandidates([cand(), cand()], [], false, MEMORY_STEP)).toEqual([]);
  });

  it('memory pressure picks a fixed step of the first candidates', () => {
    const list = Array.from({ length: 12 }, (_v, i) => cand({ id: 100 + i }));
    const picks = pickCandidates(list, [], true, MEMORY_STEP);
    expect(ids(picks)).toEqual([100, 101, 102, 103, 104]);
    expect(picks.every((p) => p.reasons.join() === 'memory')).toBe(true);
  });

  it('a step of 0 (a check that must not take a memory step) picks nothing for memory', () => {
    expect(pickCandidates([cand(), cand()], [], true, 0)).toEqual([]);
  });

  it('fewer candidates than the step picks them all', () => {
    expect(pickCandidates([cand({ id: 1 }), cand({ id: 2 })], [], true, MEMORY_STEP)).toHaveLength(
      2
    );
  });

  it('the budget picks exactly the excess, per window, from that window only', () => {
    const list = [
      cand({ id: 1, windowId: 1 }),
      cand({ id: 2, windowId: 2 }),
      cand({ id: 3, windowId: 2 }),
      cand({ id: 4, windowId: 2 }),
      cand({ id: 5, windowId: 1 }),
    ];
    const picks = pickCandidates(list, [over(2, 2)], false, MEMORY_STEP);
    expect(ids(picks)).toEqual([2, 3]);
    expect(picks.every((p) => p.reasons.join() === 'budget')).toBe(true);
  });

  it('an over-budget window with too few candidates picks what it has', () => {
    expect(pickCandidates([cand({ id: 1 })], [over(1, 5)], false, 0)).toHaveLength(1);
  });

  it('a tab picked for both the budget and the memory step carries both reasons', () => {
    const list = Array.from({ length: 10 }, (_v, i) => cand({ id: 10 + i }));
    const picks = pickCandidates(list, [over(1, 3)], true, MEMORY_STEP);
    expect(ids(picks)).toEqual([10, 11, 12, 13, 14]);
    expect(picks.slice(0, 3).every((p) => p.reasons.includes('budget'))).toBe(true);
    expect(picks.slice(0, 3).every((p) => p.reasons.includes('memory'))).toBe(true);
    expect(picks.slice(3).map((p) => p.reasons)).toEqual([['memory'], ['memory']]);
  });

  it('with a `counts` filter, uncountable candidates are returned but do not use up the step', () => {
    const list = [
      cand({ id: 1, tagged: true }),
      cand({ id: 2, tagged: true }),
      cand({ id: 3 }),
      cand({ id: 4, tagged: true }),
      cand({ id: 5 }),
      cand({ id: 6 }),
    ];
    const picks = pickCandidates(list, [], true, 2, (c) => !c.tagged);
    expect(ids(picks)).toEqual([1, 2, 3, 4, 5]);
    expect(picks.filter((p) => !list.find((c) => c.tab.id === p.tab.id)?.tagged)).toHaveLength(2);
  });

  it('the budget walk also skips uncountable candidates when counting the excess', () => {
    const list = [cand({ id: 1, tagged: true }), cand({ id: 2 }), cand({ id: 3 }), cand({ id: 4 })];
    expect(ids(pickCandidates(list, [over(1, 2)], false, 0, (c) => !c.tagged))).toEqual([1, 2, 3]);
  });
});
