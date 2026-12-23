// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeAiEnv } from '../../test-support/ai-env';
import { type FakeModelServer, startFakeModelServer } from '../../test-support/fake-model-server';
import { UNDO_META_KEY } from '../bulk/close';
import { undoBulkClose } from '../bulk/undo';
import { undoGrouping } from '../groups/arrange';
import { tagPage } from '../tags';
import { applyTidy, cluster, planTidy, type TidyDeps, type TidyPlan } from './tidy';

let server: FakeModelServer;
let e: ReturnType<typeof makeAiEnv>;
let deps: TidyDeps;
let windowId: number;
beforeAll(async () => {
  server = await startFakeModelServer();
});
afterAll(() => server.close());
beforeEach(async () => {
  server.mode = 'ok';
  server.seen.length = 0;
  e = makeAiEnv(server);
  deps = {
    api: e.api,
    db: e.db,
    locks: e.locks,
    now: e.now,
    sites: e.sites,
    ai: e.ai,
    meaning: e.service,
  };
  windowId = (await e.api.windows.getAll())[0]?.id as number;
});

const open = (url: string, title = url, props: { pinned?: boolean } = {}) =>
  e.api.fake.addTab({ url, title, windowId, active: false, ...props });
const okPlan = async (): Promise<Extract<TidyPlan, { status: 'ok' }>> => {
  const plan = await planTidy(deps, windowId);
  if (plan.status !== 'ok') throw new Error(plan.reason);
  return plan;
};
const choicesOf = (plan: Extract<TidyPlan, { status: 'ok' }>) =>
  plan.groups.map((g) => ({
    name: g.name,
    tabs: g.tabs.map((t) => ({ tabId: t.tabId, url: t.url })),
  }));
const openUrls = async () => (await e.api.tabs.query({})).map((t) => t.url || t.pendingUrl);
const bookmarked = async (url: string) => (await e.api.bookmarks.search({ url })).length > 0;

/** Two loose github tabs, plus one of everything Tidy must leave alone. */
async function world() {
  const a = open('https://github.example/one', 'One');
  const b = open('https://github.example/two?t=s3cret', 'Two');
  const pinned = open('https://github.example/pinned', 'Pinned', { pinned: true });
  const grouped = open('https://github.example/grouped', 'Grouped');
  e.api.fake.addGroup(grouped.id, { title: 'Mine' });
  const shared = open('https://github.example/shared', 'Shared');
  e.api.fake.addGroup(shared.id, { title: 'Ours', shared: true });
  const incognito = open('https://github.example/incognito', 'Hidden');
  e.api.fake.setIncognito(incognito.id, true);
  await e.makePrivate('bank.example');
  const secret = open('https://bank.example/a', 'Account');
  return { a, b, left: [pinned, grouped, shared, incognito, secret] };
}

describe('planTidy', () => {
  it('by site with no model at all, leaving pinned, grouped, shared, private and incognito', async () => {
    const { a, b } = await world();
    const plan = await okPlan();
    expect(plan.method).toBe('site');
    expect(plan.groups.map((g) => g.tabs.map((t) => t.tabId))).toEqual([[a.id, b.id]]);
    expect(plan.groups[0]?.name).toBe('github.example');
    expect(e.urls).toHaveLength(0);
  });

  it('by meaning across sites, and never puts a private tab in front of a model', async () => {
    await world();
    open('https://db.example/x', 'PostgreSQL vacuum');
    open('https://other.example/y', 'database bloat cleanup');
    await e.on();
    await e.connect();
    const plan = await okPlan();
    expect(plan.method).toBe('meaning');
    expect(plan.namedBy).toBe('local');
    expect(plan.groups.some((g) => g.tabs.length === 2 && g.name.startsWith('Model'))).toBe(true);
    const sent = server.seen.map((s) => s.body).join();
    for (const secret of [
      's3cret',
      'bank.example',
      'incognito',
      '/pinned',
      '/grouped',
      '/shared',
    ]) {
      expect(sent).not.toContain(secret);
    }
    expect(e.embedded.join()).not.toContain('bank');
  });

  it('keeps its own names when the model reply is unusable', async () => {
    await world();
    await e.connect();
    server.replies.group_names = { names: ['a', 'b', 'c'] };
    const plan = await okPlan();
    expect(plan.problem).toBe('bad-reply');
    expect(plan.groups[0]?.name).toBe('github.example');
    delete server.replies.group_names;
  });

  it('asks for a learned rule first', async () => {
    const x = open('https://a.example/', 'A');
    const y = open('https://b.example/', 'B');
    deps.ruleFor = async () => 'Work';
    const plan = await okPlan();
    expect(plan.groups).toMatchObject([{ name: 'Work', tabs: [{ tabId: x.id }, { tabId: y.id }] }]);
  });

  it('a rule and a cluster with one name are one group, the rule named as its source', async () => {
    const x = open('https://a.example/', 'A');
    const y = open('https://github.example/one', 'One');
    const z = open('https://github.example/two', 'Two');
    // One lone ruled tab, its rule named like the cluster (in another case).
    deps.ruleFor = async (p) => (p.url.includes('a.example') ? 'GitHub.Example' : undefined);
    const plan = await okPlan();
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0]).toMatchObject({ name: 'GitHub.Example', source: 'rule' });
    expect(plan.groups[0]?.tabs.map((t) => t.tabId)).toEqual([x.id, y.id, z.id]);
    expect(plan.left).toBe(0);
  });

  it('names a meaning cluster for a parent tag its tabs share (M4-4)', async () => {
    open('https://db.example/x', 'PostgreSQL vacuum');
    open('https://other.example/y', 'database bloat cleanup');
    await tagPage(e.db, { url: 'https://db.example/x' }, ['ops/postgres'], e.deps);
    await tagPage(e.db, { url: 'https://other.example/y' }, ['ops/storage'], e.deps);
    await e.on();
    const plan = await okPlan();
    expect(plan.method).toBe('meaning');
    expect(plan.groups[0]?.name).toBe('ops');
  });

  it('each name says whether the rule, the model or no AI gave it', async () => {
    open('https://a.example/', 'A');
    open('https://b.example/', 'B');
    open('https://c.example/1', 'C1');
    open('https://c.example/2', 'C2');
    deps.ruleFor = async (p) => (/\/\/[ab]\./.test(p.url) ? 'Work' : undefined);
    const plain = await okPlan();
    expect(plain.groups.map((g) => g.source)).toEqual(['rule', 'none']);
    await e.connect();
    delete server.replies.group_names;
    const named = await okPlan();
    expect(named.groups.map((g) => g.source)).toEqual(['rule', 'model']);
    server.replies.group_names = { names: ['a', 'b', 'c'] };
    expect((await okPlan()).groups.map((g) => g.source)).toEqual(['rule', 'none']);
    delete server.replies.group_names;
  });

  it('only proposes: nothing moves, closes or is saved', async () => {
    await world();
    await e.connect();
    const calls = e.api.fake.log.length;
    await okPlan();
    const writes = e.api.fake.log
      .slice(calls)
      .filter((l) => /tabs\.(group|remove|create|move)|bookmarks\.create/.test(l.op));
    expect(writes).toEqual([]);
  });

  it('clusters by average similarity', () => {
    const v = (x: number, y: number) => [x, y];
    expect(cluster([v(1, 0), v(0, 1), v(1, 0)], 0.5)).toEqual([[0, 2], [1]]);
    expect(cluster([], 0.5)).toEqual([]);
  });
});

describe('applyTidy as tab groups', () => {
  it('groups the chosen tabs, and Undo takes them out again', async () => {
    const { a, b, left } = await world();
    const r = await applyTidy(deps, windowId, 'group', choicesOf(await okPlan()));
    expect(r.undo?.kind).toBe('group');
    const group = (await e.api.tabs.get(a.id)).groupId;
    expect((await e.api.tabs.get(b.id)).groupId).toBe(group);
    expect((await e.api.tabGroups.get(group as number)).title).toBe('github.example');
    await undoGrouping(deps as never, r.undo?.id as string);
    expect((await e.api.tabs.get(a.id)).groupId).toBe(-1);
    expect((await e.api.tabs.get((left[1] as { id: number }).id)).groupId).not.toBe(-1);
  });

  it('leaves alone tabs that were grouped, pinned or navigated since the preview', async () => {
    const tabs = [1, 2, 3, 4, 5].map((n) => open(`https://s.example/${n}`));
    const choices = choicesOf(await okPlan());
    e.api.fake.addGroup((tabs[0] as { id: number }).id, { title: 'Other', shared: true });
    await e.api.tabs.update((tabs[1] as { id: number }).id, { pinned: true });
    await e.api.tabs.update((tabs[2] as { id: number }).id, { url: 'https://s.example/new' });
    e.api.fake.completeLoad((tabs[2] as { id: number }).id);
    const r = await applyTidy(deps, windowId, 'group', choices);
    expect(r.summary).toContain('3 tabs changed');
    const after = await Promise.all(tabs.map((t) => e.api.tabs.get(t.id)));
    expect(after[1]?.groupId).toBe(-1);
    expect(after[2]?.groupId).toBe(-1);
    expect(after[3]?.groupId).toBe(after[4]?.groupId);
    expect((await e.api.tabGroups.get(after[0]?.groupId as number)).title).toBe('Other');
  });

  it('refuses a choice that names a grouped or private tab the preview never had', async () => {
    const { left } = await world();
    const tabs = left.map((t) => ({ tabId: t.id, url: t.url as string }));
    const before = await openUrls();
    const r = await applyTidy(deps, windowId, 'stash', [{ name: 'X', tabs }]);
    expect(r.summary).toContain('Nothing was stashed');
    expect(await openUrls()).toEqual(before);
    expect(await bookmarked('https://bank.example/a')).toBe(false);
  });
});

describe('applyTidy as stashes', () => {
  it('bookmarks before closing, tags, and Undo reopens', async () => {
    const { a, b } = await world();
    const r = await applyTidy(deps, windowId, 'stash', choicesOf(await okPlan()));
    expect(r.undo?.kind).toBe('stash');
    expect(await openUrls()).not.toContain(a.url);
    expect(await bookmarked(a.url as string)).toBe(true);
    expect(await bookmarked(b.url as string)).toBe(true);
    const tags = (await e.db.tags.toArray()).map((t) => t.name);
    expect(tags).toEqual(['github.example']);
    expect(await e.db.stashedGroups.count()).toBe(1);
    await undoBulkClose(e.api, e.db, r.undo?.id as string, e.now());
    expect(await openUrls()).toEqual(expect.arrayContaining([a.url, b.url]));
  });

  it('closes nothing when the bookmark cannot be made or verified', async () => {
    const { a, b } = await world();
    const plan = await okPlan();
    e.api.fake.beforeCall('bookmarks.create', () => {
      throw new Error('bookmarks are read-only');
    });
    const r = await applyTidy(deps, windowId, 'stash', choicesOf(plan));
    expect(r).toEqual({
      summary:
        'Nothing was stashed · stopped because Tagged could not save a bookmark, 2 tabs left open',
    });
    expect(await openUrls()).toEqual(expect.arrayContaining([a.url, b.url]));
  });

  it('leaves a tab whose site turns private between its bookmark and its close', async () => {
    const x = open('https://s.example/1');
    open('https://s.example/2');
    const plan = await okPlan();
    e.api.fake.beforeCall('bookmarks.create', () => e.makePrivate('s.example'));
    await applyTidy(deps, windowId, 'stash', choicesOf(plan));
    expect(await openUrls()).toContain(x.url);
  });

  it('leaves a tab that was grouped between its bookmark and its close', async () => {
    const x = open('https://s.example/1');
    const y = open('https://s.example/2');
    const plan = await okPlan();
    e.api.fake.beforeCall('bookmarks.create', () => {
      e.api.fake.addGroup(x.id, { title: 'Just now' });
    });
    await applyTidy(deps, windowId, 'stash', choicesOf(plan));
    expect(await openUrls()).toContain(x.url);
    expect(await openUrls()).not.toContain(y.url);
  });
});

describe('Tidy guards', () => {
  const two = () => [open('https://s.example/1'), open('https://s.example/2')];
  /** The same browser, but the window says it is private. */
  const inPrivateWindow = (): TidyDeps => ({
    ...deps,
    api: {
      ...e.api,
      windows: {
        ...e.api.windows,
        get: async (id: number) => ({ ...(await e.api.windows.get(id)), incognito: true }),
      },
    },
  });

  it('plans and applies nothing in a private window', async () => {
    two();
    const choices = choicesOf(await okPlan());
    expect(await planTidy(inPrivateWindow(), windowId)).toEqual({
      status: 'nothing',
      reason: 'private-window',
    });
    const before = await openUrls();
    const r = await applyTidy(inPrivateWindow(), windowId, 'stash', choices);
    expect(r.summary).toContain('private windows');
    expect(await openUrls()).toEqual(before);
    expect(await bookmarked('https://s.example/1')).toBe(false);
  });

  it('leaves a tab that moved to another window since the preview', async () => {
    const [a] = two();
    const choices = choicesOf(await okPlan());
    e.api.fake.addWindow({ focused: false });
    const other = (await e.api.windows.getAll()).find((w) => w.id !== windowId)?.id as number;
    await e.api.tabs.move(a?.id as number, { windowId: other, index: -1 });
    const r = await applyTidy(deps, windowId, 'stash', choices);
    expect(r.summary).toContain('1 tab changed');
    expect((await e.api.tabs.get(a?.id as number)).windowId).toBe(other);
  });

  it('leaves a tab that starts playing between its bookmark and its close', async () => {
    const [a, b] = two();
    const plan = await okPlan();
    e.api.fake.beforeCall('bookmarks.create', () => {
      e.api.fake.setAudible(a?.id as number, true);
    });
    await applyTidy(deps, windowId, 'stash', choicesOf(plan));
    expect(await openUrls()).toContain(a?.url);
    expect(await openUrls()).not.toContain(b?.url);
  });

  it('has the Undo slot written before the first tab closes', async () => {
    two();
    const plan = await okPlan();
    let slot: unknown;
    e.api.fake.beforeCall('tabs.remove', async () => {
      slot = (await e.db.meta.get(UNDO_META_KEY))?.value;
    });
    await applyTidy(deps, windowId, 'stash', choicesOf(plan));
    expect(slot).toMatchObject({
      tabs: [{ url: 'https://s.example/1' }, { url: 'https://s.example/2' }],
    });
  });
});
