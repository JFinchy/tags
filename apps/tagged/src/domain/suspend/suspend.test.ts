import { describe, expect, it, vi } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import { noSites } from '../../test-support/no-sites';
import { createMruTracker } from '../mru';
import { ACTIVITY_KEY } from './activity';
import { summariseSuspend, suspendSkipReason, suspendTabs } from './index';

const URL_A = 'https://example.com/a';

function setup() {
  const api = createFakeChromeApi();
  const active = api.fake.addTab({ url: 'https://example.com/active', active: true });
  const bg = (url = URL_A, props: { pinned?: boolean } = {}) =>
    api.fake.addTab({ url, active: false, ...props });
  return { api, active, bg };
}

describe('suspendTabs', () => {
  it('skips a held tab, asking at the moment of suspending', async () => {
    const { api, bg } = setup();
    const first = bg();
    const second = bg('https://example.com/b');
    let held = false;
    const result = await suspendTabs(api, [first.id, second.id], {
      // The rule appears while the first tab is being suspended.
      onReplaced: () => {
        held = true;
      },
      hold: () => held,
    });
    expect(result.suspended.map((s) => s.tabId)).toEqual([first.id]);
    expect(result.skipped).toEqual([{ tabId: second.id, reason: 'keep-loaded' }]);
    expect((await api.tabs.get(second.id)).discarded).toBeFalsy();
    expect(summariseSuspend(result)).toBe(
      'Suspended 1 tab · skipped 1 (1 kept loaded by a Sites rule)'
    );
  });

  it('discards a background tab and reports its new id', async () => {
    const { api, bg } = setup();
    const tab = bg();
    const result = await suspendTabs(api, [tab.id]);
    expect(result.skipped).toEqual([]);
    expect(result.suspended).toHaveLength(1);
    const [done] = result.suspended;
    expect(done?.tabId).toBe(tab.id);
    expect(done?.newTabId).not.toBe(tab.id);
    const now = await api.tabs.get(done?.newTabId as number);
    expect(now).toMatchObject({ discarded: true, status: 'unloaded', url: URL_A });
    await expect(api.tabs.get(tab.id)).rejects.toThrow();
  });

  it('keeps the id when Chrome discards in place', async () => {
    const { api, bg } = setup();
    api.fake.setDiscardKeepsId(true);
    const tab = bg();
    expect((await suspendTabs(api, [tab.id])).suspended).toEqual([
      { tabId: tab.id, newTabId: tab.id },
    ]);
    expect((await api.tabs.get(tab.id)).discarded).toBe(true);
  });

  it('skips the active tab, without asking Chrome to discard it', async () => {
    const { api, active } = setup();
    api.fake.clearLog();
    const result = await suspendTabs(api, [active.id]);
    expect(result).toEqual({ suspended: [], skipped: [{ tabId: active.id, reason: 'active' }] });
    expect(api.fake.ops()).not.toContain('tabs.discard');
    expect((await api.tabs.get(active.id)).discarded).toBeFalsy();
  });

  it('skips an already-discarded tab, a non-http page and an audible tab, each with its reason', async () => {
    const { api, bg } = setup();
    const done = bg();
    const first = await suspendTabs(api, [done.id]);
    const already = first.suspended[0]?.newTabId as number;
    const ntp = api.fake.addTab({ active: false }); // chrome://newtab/
    const ext = api.fake.addTab({ url: 'chrome-extension://abc/tagged.html', active: false });
    const loud = bg('https://example.com/loud');
    api.fake.setAudible(loud.id, true);
    const result = await suspendTabs(api, [already, ntp.id, ext.id, loud.id]);
    expect(result.suspended).toEqual([]);
    expect(result.skipped).toEqual([
      { tabId: already, reason: 'already-suspended' },
      { tabId: ntp.id, reason: 'unsupported-url' },
      { tabId: ext.id, reason: 'unsupported-url' },
      { tabId: loud.id, reason: 'audible' },
    ]);
    expect((await api.tabs.get(loud.id)).discarded).toBeFalsy();
  });

  it('suspends an audible tab only when forced', async () => {
    const { api, bg } = setup();
    const loud = bg();
    api.fake.setAudible(loud.id, true);
    const result = await suspendTabs(api, [loud.id], { forceAudible: true });
    expect(result.suspended).toHaveLength(1);
  });

  it('a tab closed before the call is reported as skipped, not thrown', async () => {
    const { api, bg } = setup();
    const tab = bg();
    await api.tabs.remove(tab.id);
    expect(await suspendTabs(api, [tab.id, 999_999])).toEqual({
      suspended: [],
      skipped: [
        { tabId: tab.id, reason: 'closed' },
        { tabId: 999_999, reason: 'closed' },
      ],
    });
  });

  it('a tab closed between the check and the discard is reported as closed; the rest still run', async () => {
    const { api, bg } = setup();
    const doomed = bg('https://example.com/doomed');
    const fine = bg('https://example.com/fine');
    api.fake.beforeCall('tabs.discard', async () => {
      await api.tabs.remove(doomed.id);
    });
    const result = await suspendTabs(api, [doomed.id, fine.id]);
    expect(result.skipped).toEqual([{ tabId: doomed.id, reason: 'closed' }]);
    expect(result.suspended.map((s) => s.tabId)).toEqual([fine.id]);
  });

  it('Chrome refusing a tab that still exists is reported as refused', async () => {
    const { api, bg } = setup();
    const tab = bg();
    api.fake.failNext('tabs.discard', 'Cannot discard tab with id');
    expect(await suspendTabs(api, [tab.id])).toEqual({
      suspended: [],
      skipped: [{ tabId: tab.id, reason: 'refused' }],
    });
  });

  it('ignores duplicate ids and runs the replacement hook for each changed id', async () => {
    const { api, bg } = setup();
    const tab = bg();
    const seen: Array<[number, number]> = [];
    const result = await suspendTabs(api, [tab.id, tab.id], {
      onReplaced: (a, b) => {
        seen.push([a, b]);
      },
    });
    expect(result.suspended).toHaveLength(1);
    expect(seen).toEqual([[tab.id, result.suspended[0]?.newTabId]]);
  });

  it('pinned tabs can be suspended when asked directly', async () => {
    const { api, bg } = setup();
    const pinned = bg(URL_A, { pinned: true });
    expect((await suspendTabs(api, [pinned.id])).suspended).toHaveLength(1);
  });

  it('MRU keeps the suspended tab in place across the id swap', async () => {
    const { api, bg } = setup();
    const mru = createMruTracker(api, { sites: noSites, now: () => Date.now() });
    await mru.ready;
    const a = bg('https://example.com/a');
    const b = bg('https://example.com/b');
    await api.tabs.update(a.id, { active: true });
    await api.tabs.update(b.id, { active: true });
    await api.tabs.update(a.id, { active: true }); // order: a, b, ...
    // b is now a background tab and second in MRU.
    const before = await mru.order();
    expect(before.slice(0, 2)).toEqual([a.id, b.id]);
    const result = await suspendTabs(api, [b.id]);
    const newId = result.suspended[0]?.newTabId as number;
    await vi.waitFor(async () => expect((await mru.order()).slice(0, 2)).toEqual([a.id, newId]));
    expect(await mru.order()).not.toContain(b.id);
    mru.stop();
  });
});

describe('suspendSkipReason', () => {
  it('checks the active tab before anything else', () => {
    const tab = { id: 1, windowId: 1, index: 0, active: true, pinned: false, discarded: true };
    expect(suspendSkipReason(tab, false)).toBe('active');
  });
  it('treats status unloaded like discarded', () => {
    const tab = {
      id: 1,
      windowId: 1,
      index: 0,
      active: false,
      pinned: false,
      status: 'unloaded' as const,
      url: URL_A,
    };
    expect(suspendSkipReason(tab, false)).toBe('already-suspended');
  });
});

describe('summariseSuspend', () => {
  it.each([
    [{ suspended: [{ tabId: 1, newTabId: 2 }], skipped: [] }, 'Suspended 1 tab'],
    [
      {
        suspended: [
          { tabId: 1, newTabId: 2 },
          { tabId: 3, newTabId: 4 },
        ],
        skipped: [],
      },
      'Suspended 2 tabs',
    ],
    [
      {
        suspended: [{ tabId: 1, newTabId: 2 }],
        skipped: [
          { tabId: 5, reason: 'audible' as const },
          { tabId: 6, reason: 'audible' as const },
          { tabId: 7, reason: 'active' as const },
        ],
      },
      'Suspended 1 tab · skipped 3 (2 playing audio, 1 the active tab)',
    ],
    [
      { suspended: [], skipped: [{ tabId: 5, reason: 'unsupported-url' as const }] },
      'Suspended nothing · skipped 1 (1 not a web page)',
    ],
  ])('%j', (result, text) => {
    expect(summariseSuspend(result)).toBe(text);
  });
});

describe('automatic suspending', () => {
  const clock = { t: 100_000_000 };
  const automatic = { automatic: true, now: () => clock.t };
  const activity = (id: number, kind: 'sound' | 'changed', ago = 1000) => ({
    [ACTIVITY_KEY]: { [String(id)]: { [kind]: clock.t - ago } },
  });

  it.each([
    ['recent-sound', 'played sound lately'],
    ['changed', 'changed lately'],
  ] as const)('leaves a tab loaded for %s', async (reason, text) => {
    const { api, bg } = setup();
    const tab = bg();
    const other = bg('https://example.com/quiet');
    await api.storage.session.set(activity(tab.id, reason === 'changed' ? 'changed' : 'sound'));
    const result = await suspendTabs(api, [tab.id, other.id], automatic);
    expect(result.skipped).toEqual([{ tabId: tab.id, reason }]);
    expect(result.suspended.map((s) => s.tabId)).toEqual([other.id]);
    expect(summariseSuspend(result)).toContain(text);
  });

  it('leaves a tab pinned since the list was made, and one still loading', async () => {
    const { api, bg } = setup();
    const pinned = bg(URL_A, { pinned: true });
    const loading = api.fake.addTab({ url: URL_A, active: false, loading: true });
    const result = await suspendTabs(api, [pinned.id, loading.id], automatic);
    expect(result.skipped.map((s) => s.reason)).toEqual(['pinned', 'loading']);
  });

  it('asks again right before each tab: a call that starts mid-run survives', async () => {
    const { api, bg } = setup();
    const first = bg();
    const second = bg('https://example.com/b');
    const result = await suspendTabs(api, [first.id, second.id], {
      ...automatic,
      onReplaced: () => api.storage.session.set(activity(second.id, 'sound')),
    });
    expect(result.skipped).toEqual([{ tabId: second.id, reason: 'recent-sound' }]);
  });

  it('a suspend by hand still works, and says the tab may have held a call or typed text', async () => {
    const { api, bg } = setup();
    const call = bg('https://meet.google.com/abc');
    const quiet = bg();
    const result = await suspendTabs(api, [call.id, quiet.id], { now: () => clock.t });
    expect(result.suspended).toHaveLength(2);
    expect(result.atRisk).toBe(1);
    expect(summariseSuspend(result)).toBe(
      'Suspended 2 tabs · 1 may have been in a call or held unsent text'
    );
  });

  it('by hand says nothing extra for quiet tabs', async () => {
    const { api, bg } = setup();
    const tab = bg();
    const result = await suspendTabs(api, [tab.id], { now: () => clock.t });
    expect(summariseSuspend(result)).toBe('Suspended 1 tab');
  });
});
