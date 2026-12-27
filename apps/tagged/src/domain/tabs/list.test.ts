import { afterEach, describe, expect, it } from 'vitest';
import { createMessageRouter, MESSAGE_TYPE } from '../../background/messages';
import { makeEnv } from '../../test-support/env';
import { UI_NEXT_KEY } from '../settings/ui-next';
import { writePresentingState } from '../visibility/filter';
import { buildTabList } from './list';

const ID = 'test-ext-id';
const ORIGIN = `chrome-extension://${ID}`;
const POLICY = { extensionId: ID, origin: ORIGIN };

const envs: Array<ReturnType<typeof makeEnv>> = [];
afterEach(() => {
  for (const env of envs.splice(0)) env.close();
});

function setup() {
  const env = makeEnv();
  envs.push(env);
  const deps = {
    api: env.api,
    db: env.db,
    mru: env.mru,
    locks: env.locks,
    now: env.now,
    sites: env.sites,
    isPrivate: (url: string) => env.sites.isPrivateUrl(url),
  };
  const router = createMessageRouter(deps, POLICY);
  return { env, deps, router };
}

async function clearInitialTabs(env: ReturnType<typeof makeEnv>) {
  const initial = await env.api.tabs.query({});
  if (initial.length > 0) await env.api.tabs.remove(initial.map((t) => t.id));
}

describe('tabs.list and unified visibility filter (tags-qgz7)', () => {
  it('enriches open tabs and saved pages with tags, workspace, lastUsed, reading, snooze, duplicate, asleep', async () => {
    const { env, deps } = setup();
    const baseNow = 1_800_000_000_000;
    const listDeps = { ...deps, now: () => baseNow };
    await env.sites.ready();
    await clearInitialTabs(env);
    await env.db.tags.bulkPut([
      { id: 't-work', name: 'work', key: 'work', color: 'blue', createdAt: 1 },
      { id: 't-read', name: 'read', key: 'read', color: 'green', createdAt: 1 },
    ]);
    await env.db.workspaces.put({
      id: 'ws-work',
      name: 'Work',
      key: 'work',
      color: 'blue',
      include: ['work'],
      exclude: [],
      createdAt: 1,
      updatedAt: 1,
    });
    const tab1 = env.api.fake.addTab({
      url: 'https://dup.example/a',
      title: 'Dup A',
      active: true,
    });
    env.api.fake.setLastAccessed(tab1.id, baseNow - 1_000);
    const tab2 = env.api.fake.addTab({
      url: 'https://dup.example/a',
      title: 'Dup A Copy',
      active: false,
    });
    const discardedTab2 = await env.api.tabs.discard(tab2.id);
    env.api.fake.setLastAccessed(discardedTab2?.id ?? tab2.id, baseNow - 30 * 3_600_000);
    const tabPriv = env.api.fake.addTab({
      url: 'https://secret.example/x',
      title: 'Secret',
      active: false,
    });
    env.api.fake.setIncognito(tabPriv.id, true);
    await env.db.pages.bulkPut([
      {
        key: 'https://dup.example/a',
        url: 'https://dup.example/a',
        title: 'Dup A',
        tagIds: ['t-work'],
        note: 'important note',
        createdAt: 1,
        updatedAt: baseNow - 5_000,
        retrievals: 0,
      },
      {
        key: 'https://saved.example/article',
        url: 'https://saved.example/article',
        title: 'Saved Article',
        tagIds: ['t-read'],
        createdAt: 1,
        updatedAt: baseNow - 10_000,
        retrievals: 0,
      },
    ]);
    await env.db.reading.put({
      key: 'https://saved.example/article',
      status: 'unread',
      addedAt: baseNow - 10_000,
      words: 1200,
    });
    await env.db.snoozes.put({
      id: 'snz-1',
      wakeAt: baseNow + 86_400_000,
      createdAt: baseNow,
      sessionId: 's1',
      status: 'sleeping',
      items: [{ url: 'https://snoozed.example/later', title: 'Later', pinned: false, index: 0 }],
    });

    const res = await buildTabList(listDeps, { filter: 'all', sort: 'order' });
    expect(res.open.map((x) => x.tabId)).toEqual([tab1.id, discardedTab2?.id ?? tab2.id]);
    expect(res.open[0]).toMatchObject({
      duplicate: true,
      tags: ['work'],
      workspaceIds: ['ws-work'],
      workspaceName: 'Work',
      note: 'important note',
    });
    expect(res.open[1]).toMatchObject({ duplicate: true, asleep: true, idle: true });
    expect(
      res.saved.some((x) => x.key === 'https://saved.example/article' && x.reading?.words === 1200)
    ).toBe(true);
    expect(
      res.saved.some((x) => x.key === 'https://snoozed.example/later' && x.snooze?.id === 'snz-1')
    ).toBe(true);
    expect(res.counts.all).toBe(4);
    expect(res.counts.open).toBe(2);
    expect(res.counts.saved).toBe(1);
    expect(res.counts.snoozed).toBe(1);
    expect(res.counts.dup).toBe(2);
    expect(res.counts.asleep).toBe(1);
    expect(res.counts.reading).toBe(1);
  });

  it('handles 500 open tabs + 5,000 saved pages with exact totals, sort-before-slice, and cold-worker speed', async () => {
    const { env, router } = setup();
    await clearInitialTabs(env);
    await env.api.storage.local.set({ [UI_NEXT_KEY]: true });
    const pageTab = await env.api.tabs.create({ url: `${ORIGIN}/tagged.html`, active: true });
    const pageSender = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: pageTab };

    const openTabs = [];
    for (let i = 0; i < 500; i += 1) {
      openTabs.push(
        env.api.fake.addTab({
          url: `https://open-${i % 20}.example/page-${i}`,
          title: `Open Tab ${String(i).padStart(4, '0')}`,
          active: false,
        })
      );
    }
    const pages = [];
    const now = env.now();
    for (let i = 0; i < 5_000; i += 1) {
      const label =
        i === 4_231 ? 'AAA Needle Match' : `Saved Item ${String(5_000 - i).padStart(4, '0')}`;
      pages.push({
        key: `https://saved-${i % 50}.example/doc-${i}`,
        url: `https://saved-${i % 50}.example/doc-${i}`,
        title: label,
        tagIds: [],
        createdAt: now - i * 1000,
        updatedAt: now - i * 1000,
        retrievals: 0,
      });
    }
    await env.db.pages.bulkPut(pages);

    // Cold/asleep worker: router.warm() was NOT called.
    const t0 = performance.now();
    const firstPage = await router.handle(
      {
        type: MESSAGE_TYPE,
        op: 'tabs.list',
        args: { filter: 'all', sort: 'name', savedOffset: 0, savedLimit: 25 },
      },
      pageSender
    );
    const listMs = performance.now() - t0;
    expect(firstPage?.ok).toBe(true);
    const val = (firstPage as { ok: true; value: Awaited<ReturnType<typeof buildTabList>> }).value;
    expect(val.totalOpen).toBe(501); // 500 + tagged.html
    expect(val.totalSaved).toBe(5_000);
    expect(val.saved).toHaveLength(25);
    expect(val.hasMoreSaved).toBe(true);
    // Exact sort order across ALL 5,000 saved pages before slicing:
    expect(val.saved[0]?.title).toBe('AAA Needle Match');
    expect(val.saved[1]?.title).toBe('Saved Item 0001');
    expect(listMs).toBeLessThan(150);

    const t1 = performance.now();
    const searched = await router.handle(
      {
        type: MESSAGE_TYPE,
        op: 'tabs.list',
        args: { filter: 'all', sort: 'name', query: 'needle' },
      },
      pageSender
    );
    const searchMs = performance.now() - t1;
    expect(searched?.ok).toBe(true);
    const sVal = (searched as { ok: true; value: Awaited<ReturnType<typeof buildTabList>> }).value;
    expect(sVal.totalSaved).toBe(1);
    expect(sVal.saved[0]?.title).toBe('AAA Needle Match');
    expect(searchMs).toBeLessThan(150);
  });

  it('hides pages immediately when a site turns private or Presenting is turned on', async () => {
    const { env, deps } = setup();
    await env.sites.ready();
    await env.db.tags.bulkPut([
      { id: 't-work', name: 'work', key: 'work', color: 'blue', createdAt: 1 },
      { id: 't-home', name: 'home', key: 'home', color: 'green', createdAt: 1 },
    ]);
    await env.db.workspaces.bulkPut([
      {
        id: 'ws-work',
        name: 'Work',
        key: 'work',
        color: 'blue',
        include: ['work'],
        exclude: [],
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'ws-home',
        name: 'Home',
        key: 'home',
        color: 'green',
        include: ['home'],
        exclude: [],
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    await env.db.pages.bulkPut([
      {
        key: 'https://work.example/a',
        url: 'https://work.example/a',
        title: 'Work Doc',
        tagIds: ['t-work'],
        note: 'secret note',
        createdAt: 1,
        updatedAt: 1,
        retrievals: 0,
      },
      {
        key: 'https://home.example/b',
        url: 'https://home.example/b',
        title: 'Home Doc',
        tagIds: ['t-home'],
        note: 'personal note',
        createdAt: 1,
        updatedAt: 1,
        retrievals: 0,
      },
    ]);
    const active = env.api.fake.addTab({ url: 'https://home.example/active', active: true });
    await writePresentingState(env.api, {
      on: true,
      mode: 'only',
      keepId: 'ws-work',
      hideIds: [],
    });

    const presentingList = await buildTabList(deps, {});
    expect(presentingList.presenting).toBe(true);
    // Active non-private tab stays visible while presenting.
    expect(presentingList.open.map((t) => t.tabId)).toEqual([active.id]);
    // Only Work workspace saved pages are visible, and notes are stripped.
    expect(presentingList.saved.map((p) => p.key)).toEqual(['https://work.example/a']);
    expect(presentingList.saved[0]?.note).toBeUndefined();
    // Searching by hidden note must not match while presenting.
    const noteSearch = await buildTabList(deps, { query: 'secret' });
    expect(noteSearch.saved).toEqual([]);

    // Adding a private site rule hides it immediately on the next list call.
    await env.sites.create({ pattern: 'work.example', private: true });
    const afterPrivate = await buildTabList(deps, {});
    expect(afterPrivate.saved).toEqual([]);
  });

  it('does not mark a visible tab duplicate when the other copy is hidden by Presenting mode', async () => {
    const { env, deps, router } = setup();
    await env.sites.ready();
    await clearInitialTabs(env);
    await env.api.storage.local.set({ [UI_NEXT_KEY]: true });
    await env.db.tags.put({
      id: 't-hid',
      name: 'personal',
      key: 'personal',
      color: 'red',
      createdAt: 1,
    });
    await env.db.workspaces.put({
      id: 'ws-hid',
      name: 'Personal',
      key: 'personal',
      color: 'red',
      include: ['personal'],
      exclude: [],
      createdAt: 1,
      updatedAt: 1,
    });
    await env.db.pages.put({
      key: 'https://shared.example/page',
      url: 'https://shared.example/page',
      title: 'Shared Page',
      tagIds: ['t-hid'],
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    });
    const activeTab = env.api.fake.addTab({ url: 'https://shared.example/page', active: true });
    env.api.fake.addTab({ url: 'https://shared.example/page', active: false });
    await writePresentingState(env.api, {
      on: true,
      mode: 'except',
      hideIds: ['ws-hid'],
    });

    const list = await buildTabList(deps, {});
    expect(list.open.map((t) => t.tabId)).toEqual([activeTab.id]);
    expect(list.open[0]?.duplicate).toBe(false);

    // palette.query also hides non-active open tabs in hidden workspaces during Presenting.
    const otherTab = env.api.fake.addTab({
      url: 'https://hidden-only.example/secret',
      active: false,
    });
    await env.db.pages.put({
      key: 'https://hidden-only.example/secret',
      url: 'https://hidden-only.example/secret',
      title: 'Personal Secret Tab',
      tagIds: ['t-hid'],
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    });
    const pageTab = await env.api.tabs.create({ url: `${ORIGIN}/tagged.html`, active: false });
    const pal = await router.handle(
      { type: MESSAGE_TYPE, op: 'palette.query', args: { input: '' } },
      { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: pageTab }
    );
    expect(pal?.ok).toBe(true);
    const results = (
      pal as { ok: true; value: { results: Array<{ kind: string; tab?: { id: number } }> } }
    ).value.results;
    expect(results.some((r) => r.kind === 'tab' && r.tab?.id === otherTab.id)).toBe(false);
  });

  it('survives a tab closing mid-call', async () => {
    const { env, deps } = setup();
    const tab = env.api.fake.addTab({ url: 'https://closing.example/a', title: 'Closing' });
    const origQuery = env.api.tabs.query.bind(env.api.tabs);
    env.api.tabs.query = async (q) => {
      const list = await origQuery(q);
      await env.api.tabs.remove(tab.id).catch(() => undefined);
      return list;
    };
    const res = await buildTabList(deps, {});
    expect(res.totalOpen).toBeGreaterThanOrEqual(0);
  });
});
