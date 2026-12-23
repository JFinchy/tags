import { describe, expect, it } from 'vitest';
import { TAB_GROUP_ID_NONE } from './chrome-api';
import {
  chromeApiContractCases,
  createAssert,
  createContext,
  FAKE_CONTRACT_SITES,
  runChromeApiContract,
} from './chrome-api.contract';
import { createFakeChromeApi } from './chrome-api.fake';

runChromeApiContract(
  'in-memory fake',
  () => {
    const api = createFakeChromeApi();
    // The split case needs Chrome 155's calls; no other case looks at them.
    api.fake.setCreateSplit('ok');
    return api;
  },
  { describe, it }
);

// The shipped manifest holds no host access, so the run above only sees the refusal. Real Chrome
// covers this path in tests/tagged-m3-dev.spec.ts, on the build with access granted.
describe('documentId with host access', () => {
  it('passes the contract case', async () => {
    const api = createFakeChromeApi();
    api.fake.setPermission(`${new URL(FAKE_CONTRACT_SITES.a).origin}/*`, true);
    const found = chromeApiContractCases.find((c) => c.name.includes('one documentId'));
    const { ctx, teardown } = createContext();
    try {
      await found?.run(api, createAssert(), ctx);
    } finally {
      await teardown();
    }
    expect(found).toBeDefined();
  });
});

describe('fake-only controls', () => {
  it('tabs.group without createProperties puts a new group in the last-focused window (worker semantics)', async () => {
    const api = createFakeChromeApi();
    const win2 = api.fake.addWindow({ focused: false });
    const [home] = await api.tabs.query({ windowId: win2.id });
    const w1 = (await api.tabs.query({})).find((t) => t.windowId !== win2.id) as { id: number };
    const groupId = await api.tabs.group({ tabIds: [(home as { id: number }).id] });
    const moved = await api.tabs.get((home as { id: number }).id);
    expect(moved.windowId).not.toBe(win2.id);
    expect((await api.tabs.get(w1.id)).windowId).toBe(moved.windowId);
    expect((await api.tabGroups.get(groupId)).windowId).toBe(moved.windowId);
  });

  it('failNext rejects exactly once, then recovers', async () => {
    const api = createFakeChromeApi();
    api.fake.failNext('bookmarks.create', 'disk full');
    await expect(api.bookmarks.create({ title: 'x', url: 'https://example.com/' })).rejects.toThrow(
      'disk full'
    );
    await expect(
      api.bookmarks.create({ title: 'x', url: 'https://example.com/' })
    ).resolves.toMatchObject({ title: 'x' });
    expect(api.fake.log.map((e) => `${e.op}:${e.outcome}`)).toEqual([
      'bookmarks.create:failed',
      'bookmarks.create:ok',
      'event:bookmarks.onCreated:ok',
    ]);
  });

  it('the operation log orders calls and event deliveries', async () => {
    const api = createFakeChromeApi();
    const tab = await api.tabs.create({ url: 'https://example.com/', active: false });
    api.fake.clearLog();
    await api.tabs.remove(tab.id);
    expect(api.fake.ops()).toEqual(['tabs.remove', 'event:tabs.onRemoved']);
  });

  it('fireAlarm delivers a one-shot alarm and removes it', async () => {
    const api = createFakeChromeApi({ now: () => 1000 });
    const seen: string[] = [];
    api.alarms.onAlarm((a) => seen.push(a.name));
    await api.alarms.create('sweep', { delayInMinutes: 1 });
    api.fake.fireAlarm('sweep');
    expect(seen).toEqual(['sweep']);
    expect(await api.alarms.clear('sweep')).toBe(false);
  });

  it('listener errors do not break the call that triggered the event', async () => {
    const api = createFakeChromeApi();
    api.tabs.onCreated(() => {
      throw new Error('boom');
    });
    await expect(api.tabs.create({ url: 'https://example.com/' })).resolves.toBeDefined();
    expect(api.fake.listenerErrors).toHaveLength(1);
  });

  it('preserves favIconUrl on addTab and models activeTab scripting grants', async () => {
    const api = createFakeChromeApi();
    const tab = api.fake.addTab({
      url: 'https://example.com/',
      title: 'Example',
      favIconUrl: 'https://example.com/favicon.ico',
    });
    expect(tab.favIconUrl).toBe('https://example.com/favicon.ico');
    expect((await api.tabs.get(tab.id)).favIconUrl).toBe('https://example.com/favicon.ico');

    await expect(
      api.scripting.executeScript({ target: { tabId: tab.id }, func: () => true })
    ).rejects.toThrow(/Missing host permission/);

    api.fake.grantActiveTab(tab.id);
    await expect(
      api.scripting.executeScript({ target: { tabId: tab.id }, func: () => true })
    ).resolves.toEqual([{ result: undefined, documentId: expect.any(String) }]);

    api.fake.revokeActiveTab(tab.id);
    await expect(
      api.scripting.executeScript({ target: { tabId: tab.id }, func: () => true })
    ).rejects.toThrow(/Missing host permission/);
  });

  it('supports addGroup with shared flag, setGroupShared, and failNext for tabGroups', async () => {
    const api = createFakeChromeApi();
    const a = api.fake.addTab({ url: 'https://example.com/a', active: false });
    const b = api.fake.addTab({ url: 'https://example.com/b', active: false });
    const g = api.fake.addGroup([a.id, b.id], {
      title: 'Shared Team',
      color: 'blue',
      shared: true,
    });
    expect(g).toMatchObject({ title: 'Shared Team', color: 'blue', shared: true });
    expect((await api.tabGroups.get(g.id)).shared).toBe(true);

    api.fake.setGroupShared(g.id, false);
    expect((await api.tabGroups.get(g.id)).shared).toBe(false);

    api.fake.failNext('tabGroups.update', 'group locked');
    await expect(api.tabGroups.update(g.id, { title: 'Nope' })).rejects.toThrow('group locked');
    await expect(api.tabGroups.update(g.id, { title: 'Renamed' })).resolves.toMatchObject({
      title: 'Renamed',
    });
  });

  it('matches Chrome tabGroups parity on pinning, unpinning via tabs.group (kills M29), and cross-window sole-tab group move (Minor #3)', async () => {
    const api = createFakeChromeApi();
    const t1 = api.fake.addTab({ url: 'https://example.com/1', active: false });
    const g1 = await api.tabs.group({ tabIds: [t1.id] });

    // Pinning a grouped tab immediately ungroups it and removes the empty group.
    const pinned = await api.tabs.update(t1.id, { pinned: true });
    expect(pinned.groupId).toBe(TAB_GROUP_ID_NONE);
    await expect(api.tabGroups.get(g1)).rejects.toThrow(/No group with id/i);

    // Grouping a pinned tab unpins it, places it after remaining pinned tabs, and emits onUpdated (kills M29).
    const p0 = api.fake.addTab({ url: 'https://example.com/p0', active: false, pinned: true });
    expect((await api.tabs.get(t1.id)).index).toBe(0);
    expect((await api.tabs.get(p0.id)).index).toBe(1);
    const changes: Array<{ tabId: number; pinned?: boolean }> = [];
    api.tabs.onUpdated((tabId, info) => {
      if (tabId === t1.id && info.pinned !== undefined)
        changes.push({ tabId, pinned: info.pinned });
    });
    const regrouped = await api.tabs.group({ tabIds: [t1.id] });
    const afterGroup = await api.tabs.get(t1.id);
    expect(afterGroup.pinned).toBe(false);
    expect(afterGroup.groupId).toBe(regrouped);
    expect(afterGroup.index).toBe(1);
    expect((await api.tabs.get(p0.id)).index).toBe(0);
    expect(changes).toEqual([{ tabId: t1.id, pinned: false }]);

    // Moving the sole tab of another window into an existing group closes the emptied window.
    const t2 = api.fake.addTab({ url: 'https://example.com/2', active: false });
    const g2 = await api.tabs.group({ tabIds: [t2.id] });
    const w2 = api.fake.addWindow({ focused: false });
    const [solo] = await api.tabs.query({ windowId: w2.id });
    if (!solo) throw new Error('expected solo tab in w2');

    await api.tabs.group({ tabIds: [solo.id], groupId: g2 });
    expect((await api.tabs.get(solo.id)).windowId).toBe(t2.windowId);
    expect((await api.tabs.get(solo.id)).groupId).toBe(g2);
    await expect(api.windows.get(w2.id)).rejects.toThrow(/No window with id/i);
  });
});
