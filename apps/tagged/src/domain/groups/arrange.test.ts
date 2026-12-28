import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TAB_GROUP_ID_NONE } from '../../platform/chrome-api';
import { STASH_LOCK } from '../../platform/locks';
import { makeEnv } from '../../test-support/env';
import { TAG_COLORS } from '../db';
import { createSiteRegistry, type SiteRegistry } from '../sites';
import { tagPage } from '../tags';
import { WORKSPACE_LOCK } from '../workspaces/links';
import { saveWorkspace } from '../workspaces/store';
import {
  type ArrangeDeps,
  colorForSite,
  groupUngroupedTabs,
  planGrouping,
  undoGrouping,
} from './index';

let env: ReturnType<typeof makeEnv>;
let sites: SiteRegistry;
let deps: ArrangeDeps;
let clock = 5_000_000;
beforeEach(async () => {
  env = makeEnv();
  clock = 5_000_000;
  const now = () => clock;
  sites = createSiteRegistry({ api: env.api, db: env.db, locks: env.locks, now });
  await sites.ready();
  deps = { api: env.api, db: env.db, locks: env.locks, now, sites };
});
afterEach(() => env.close());

const win = async () => (await env.api.windows.getAll())[0]?.id as number;
const tab = (url: string, props: { pinned?: boolean; title?: string } = {}) =>
  env.api.fake.addTab({ url, active: false, ...props });
const order = async (windowId: number) =>
  (await env.api.tabs.query({ windowId })).sort((a, b) => a.index - b.index).map((t) => t.id);
const groupOf = async (id: number) => (await env.api.tabs.get(id)).groupId;
const tagIt = (url: string, ...tags: string[]) =>
  tagPage(env.db, { url, title: url }, tags, { now: () => clock });

describe('planGrouping (pure)', () => {
  const c = (tabId: number, index: number, key: string, title = key) => ({
    tabId,
    index,
    key,
    title,
    color: 'blue' as const,
  });

  it('needs two tabs to start a group, keeps buckets in the order of their first tab', () => {
    const plan = planGrouping([c(1, 5, 'b'), c(2, 1, 'a'), c(3, 2, 'a'), c(4, 9, 'c')], []);
    expect(plan.map((p) => [p.title, p.tabIds])).toEqual([
      ['a', [2, 3]],
      // 'b' and 'c' hold one tab each: no group.
    ]);
  });

  it('a group with the same exact title takes even one tab, unless it is shared', () => {
    const groups = [
      { id: 7, title: 'a', shared: false },
      { id: 8, title: 'b', shared: true },
    ];
    const plan = planGrouping([c(1, 1, 'a'), c(2, 2, 'b'), c(3, 3, 'b')], groups);
    expect(plan).toEqual([
      { title: 'a', color: 'blue', tabIds: [1], existingGroupId: 7 },
      // 'b' matches only a shared group: a new group of two is made instead.
      { title: 'b', color: 'blue', tabIds: [2, 3] },
    ]);
  });

  it('title matching is exact (case and whitespace count)', () => {
    const plan = planGrouping(
      [c(1, 1, 'a', 'Work'), c(2, 2, 'a', 'Work')],
      [{ id: 1, title: 'work', shared: false }]
    );
    expect(plan[0]?.existingGroupId).toBeUndefined();
  });
});

describe('colorForSite', () => {
  it('is stable, case-insensitive and always one of the nine colours', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 40 }), (site) => {
        const a = colorForSite(site);
        expect(TAG_COLORS).toContain(a);
        expect(colorForSite(site)).toBe(a);
        expect(colorForSite(site.toUpperCase())).toBe(colorForSite(site.toLowerCase()));
      })
    );
  });
});

describe('Group tabs by tag', () => {
  it('groups tabs by their first tag in alphabetical order, with the tag name and colour', async () => {
    const w = await win();
    const a = tab('https://a.example/1');
    const b = tab('https://a.example/2');
    const c = tab('https://a.example/3');
    const none = tab('https://a.example/untagged');
    await tagIt('https://a.example/1', 'zebra', 'Alpha');
    await tagIt('https://a.example/2', 'alpha');
    await tagIt('https://a.example/3', 'beta');
    const alpha = await env.db.tags.where('key').equals('alpha').first();
    const r = await groupUngroupedTabs(deps, w, 'tag');
    expect(r).toMatchObject({ status: 'grouped', tabs: 2, groupsCreated: 1, left: 2 });
    const g = await env.api.tabGroups.get((await groupOf(a.id)) as number);
    // "Alpha" (first typed case) and "alpha" are one tag; the title is the tag's own name.
    expect(g.title).toBe(alpha?.name);
    expect(g.color).toBe(alpha?.color);
    expect(await groupOf(b.id)).toBe(await groupOf(a.id));
    // "beta" has one tab: no group. Untagged stays put.
    expect(await groupOf(c.id)).toBe(TAB_GROUP_ID_NONE);
    expect(await groupOf(none.id)).toBe(TAB_GROUP_ID_NONE);
  });

  it('one group per subtree, named for what covers it; workshop is apart (M4-4)', async () => {
    const w = await win();
    const [a, b, c, d, e] = ['1', '2', '3', '4', '5'].map((p) => tab(`https://a.example/${p}`));
    await tagIt('https://a.example/1', 'work/client-a');
    await tagIt('https://a.example/2', 'work/client-b');
    await tagIt('https://a.example/3', 'workshop');
    await tagIt('https://a.example/4', 'ci/cd');
    await tagIt('https://a.example/5', 'ci/cd');
    await groupUngroupedTabs(deps, w, 'tag');
    const title = async (id: number) =>
      (await env.api.tabGroups.get((await groupOf(id)) as number)).title;
    expect(await title(a.id)).toBe('work');
    expect(await groupOf(b.id)).toBe(await groupOf(a.id));
    expect(await groupOf(c.id)).toBe(TAB_GROUP_ID_NONE);
    // Tabs of one tag keep that tag's full name.
    expect(await title(d.id)).toBe('ci/cd');
    expect(await groupOf(e.id)).toBe(await groupOf(d.id));
  });

  it('a sub-page tab groups by the tags on its base record (one PR = one page, review R2)', async () => {
    const w = await win();
    const PR = 'https://github.com/ledger/ledger/pull/482';
    await tagIt(PR, 'alpha');
    const a = tab(`${PR}/files`);
    const b = tab(`${PR}/commits`);
    const r = await groupUngroupedTabs(deps, w, 'tag');
    expect(r).toMatchObject({ status: 'grouped', tabs: 2, groupsCreated: 1, left: 0 });
    expect(await groupOf(a.id)).toBe(await groupOf(b.id));
    expect((await env.api.tabGroups.get((await groupOf(a.id)) as number)).title).toBe('alpha');
  });

  it('a tab with several tags goes to the alphabetically first, and the order is case-folded', async () => {
    const w = await win();
    const x = tab('https://x.example/1');
    const y = tab('https://x.example/2');
    await tagIt('https://x.example/1', 'Banana', 'apple');
    await tagIt('https://x.example/2', 'Apple');
    await groupUngroupedTabs(deps, w, 'tag');
    const gx = await groupOf(x.id);
    expect(gx).not.toBe(TAB_GROUP_ID_NONE);
    expect(gx).toBe(await groupOf(y.id));
    expect((await env.api.tabGroups.get(gx as number)).title?.toLowerCase()).toBe('apple');
  });

  it('adds tabs to an existing group of the same title, even a single tab, and keeps its colour', async () => {
    const w = await win();
    const old1 = tab('https://old.example/1');
    const old2 = tab('https://old.example/2');
    const g = env.api.fake.addGroup([old1.id, old2.id], { title: 'research', color: 'pink' });
    const fresh = tab('https://new.example/1');
    await tagIt('https://new.example/1', 'research');
    const r = await groupUngroupedTabs(deps, w, 'tag');
    expect(r).toMatchObject({ status: 'grouped', tabs: 1, groupsCreated: 0, groupsJoined: 1 });
    expect(await groupOf(fresh.id)).toBe(g.id);
    expect((await env.api.tabGroups.get(g.id)).color).toBe('pink');
  });

  it('never joins a shared group of that title: it makes its own group, leaving the shared one alone', async () => {
    const w = await win();
    const s1 = tab('https://s.example/1');
    const s2 = tab('https://s.example/2');
    const shared = env.api.fake.addGroup([s1.id, s2.id], { title: 'team', shared: true });
    const a = tab('https://m.example/1');
    const b = tab('https://m.example/2');
    await tagIt('https://m.example/1', 'team');
    await tagIt('https://m.example/2', 'team');
    await groupUngroupedTabs(deps, w, 'tag');
    const ga = await groupOf(a.id);
    expect(ga).not.toBe(TAB_GROUP_ID_NONE);
    expect(ga).not.toBe(shared.id);
    expect(await groupOf(b.id)).toBe(ga);
    expect((await env.api.tabs.get(s1.id)).groupId).toBe(shared.id);
    expect(env.api.fake.ops().filter((o) => o === 'tabs.move' || o === 'tabGroups.move')).toEqual(
      []
    );
  });

  it('never touches tabs already in a group, pinned tabs, or private-site tabs', async () => {
    const w = await win();
    const inGroup1 = tab('https://g.example/1');
    const inGroup2 = tab('https://g.example/2');
    const mine = env.api.fake.addGroup([inGroup1.id, inGroup2.id], { title: 'mine', color: 'red' });
    const pinned = tab('https://p.example/1', { pinned: true });
    const priv1 = tab('https://secret.test/1');
    const priv2 = tab('https://secret.test/2');
    const ok1 = tab('https://ok.example/1');
    const ok2 = tab('https://ok.example/2');
    for (const u of [
      'https://g.example/1',
      'https://g.example/2',
      'https://p.example/1',
      'https://secret.test/1',
      'https://secret.test/2',
      'https://ok.example/1',
      'https://ok.example/2',
    ]) {
      await tagIt(u, 'topic');
    }
    await sites.create({ pattern: 'secret.test', private: true });
    const before = (await env.api.tabs.get(inGroup1.id)).index;
    const r = await groupUngroupedTabs(deps, w, 'tag');
    expect(r).toMatchObject({ status: 'grouped', tabs: 2 });
    expect(await groupOf(inGroup1.id)).toBe(mine.id);
    expect(await groupOf(inGroup2.id)).toBe(mine.id);
    expect((await env.api.tabGroups.get(mine.id)).title).toBe('mine');
    expect((await env.api.tabs.get(pinned.id)).pinned).toBe(true);
    expect(await groupOf(pinned.id)).toBe(TAB_GROUP_ID_NONE);
    expect(await groupOf(priv1.id)).toBe(TAB_GROUP_ID_NONE);
    expect(await groupOf(priv2.id)).toBe(TAB_GROUP_ID_NONE);
    expect(await groupOf(ok1.id)).not.toBe(TAB_GROUP_ID_NONE);
    expect(await groupOf(ok1.id)).toBe(await groupOf(ok2.id));
    expect((await env.api.tabs.get(inGroup1.id)).index).toBe(before);
  });

  it('does nothing in a private window, and says so', async () => {
    const w = await win();
    const a = tab('https://a.example/1');
    const b = tab('https://a.example/2');
    env.api.fake.setIncognito(a.id, true);
    env.api.fake.setIncognito(b.id, true);
    const r = await groupUngroupedTabs(deps, w, 'tag');
    expect(r.status).toBe('nothing');
  });

  it('Undo ungroups exactly the tabs it grouped and restores their indexes', async () => {
    const w = await win();
    const a = tab('https://a.example/1');
    const x = tab('https://x.example/plain');
    const b = tab('https://a.example/2');
    const y = tab('https://y.example/plain');
    const c = tab('https://a.example/3');
    await tagIt('https://a.example/1', 'solo');
    await tagIt('https://a.example/2', 'solo');
    await tagIt('https://a.example/3', 'solo');
    const before = await order(w);
    const r = await groupUngroupedTabs(deps, w, 'tag');
    if (r.status !== 'grouped') throw new Error(JSON.stringify(r));
    // Grouping pulled the three tabs together.
    expect(await order(w)).not.toEqual(before);
    const undone = await undoGrouping(deps, r.undoId);
    expect(undone).toMatchObject({ status: 'undone', ungrouped: 3 });
    expect(await order(w)).toEqual(before);
    for (const t of [a, b, c, x, y]) expect(await groupOf(t.id)).toBe(TAB_GROUP_ID_NONE);
    // Used up: a second Undo reports nothing.
    expect((await undoGrouping(deps, r.undoId)).status).toBe('expired');
  });

  it('Undo puts tabs back relative to their old neighbours around a shared group, which it never touches', async () => {
    const w = await win();
    const a1 = tab('https://a.example/1');
    const s1 = tab('https://s.example/1');
    const s2 = tab('https://s.example/2');
    const a2 = tab('https://a.example/2');
    const shared = env.api.fake.addGroup([s1.id, s2.id], { title: 'team', shared: true });
    const before = await order(w);
    const r = await groupUngroupedTabs(deps, w, 'site');
    if (r.status !== 'grouped') throw new Error(JSON.stringify(r));
    env.api.fake.clearLog();
    const undone = await undoGrouping(deps, r.undoId);
    expect(undone).toMatchObject({ status: 'undone', ungrouped: 2 });
    expect(await order(w)).toEqual(before); // a1, [s1, s2], a2: exactly as it was
    expect((await env.api.tabs.query({ groupId: shared.id })).map((t) => t.id)).toEqual([
      s1.id,
      s2.id,
    ]);
    expect(await groupOf(a1.id)).toBe(TAB_GROUP_ID_NONE);
    expect(await groupOf(a2.id)).toBe(TAB_GROUP_ID_NONE);
    const touched = env.api.fake.log
      .filter((l) => l.op === 'tabs.move' || l.op === 'tabs.group' || l.op === 'tabs.ungroup')
      .map((l) => JSON.stringify(l.detail));
    for (const id of [s1.id, s2.id]) expect(touched.join()).not.toContain(`"id":${id},`);
  });

  it('Undo never puts a tab strictly inside a group that formed over its old position', async () => {
    const w = await win();
    const a1 = tab('https://a.example/1');
    const p = tab('https://p.example/1');
    const a2 = tab('https://a.example/2');
    const q = tab('https://q.example/1');
    const r = await groupUngroupedTabs(deps, w, 'site');
    if (r.status !== 'grouped') throw new Error(JSON.stringify(r));
    // Meanwhile the person groups p and q: a2's old spot (right after p) is now inside that group.
    const mine = env.api.fake.addGroup([p.id, q.id], { title: 'mine' });
    await undoGrouping(deps, r.undoId);
    const live = (await env.api.tabs.query({ windowId: w })).sort((x, y) => x.index - y.index);
    expect(live.filter((t) => t.groupId === mine.id).map((t) => t.id)).toEqual([p.id, q.id]);
    const ids = live.map((t) => t.id);
    expect(Math.abs(ids.indexOf(p.id) - ids.indexOf(q.id))).toBe(1); // still adjacent
    expect(await groupOf(a2.id)).toBe(TAB_GROUP_ID_NONE);
    expect(await groupOf(a1.id)).toBe(TAB_GROUP_ID_NONE);
  });

  it('Undo leaves alone a tab the person has since moved into another group, or closed', async () => {
    const w = await win();
    const a = tab('https://a.example/1');
    const b = tab('https://a.example/2');
    const c = tab('https://a.example/3');
    for (const u of ['1', '2', '3']) await tagIt(`https://a.example/${u}`, 'solo');
    const r = await groupUngroupedTabs(deps, w, 'tag');
    if (r.status !== 'grouped') throw new Error('no group');
    const other = tab('https://other.example/');
    const mine = env.api.fake.addGroup([other.id], { title: 'mine' });
    await env.api.tabs.group({ tabIds: a.id, groupId: mine.id });
    await env.api.tabs.remove(c.id);
    const undone = await undoGrouping(deps, r.undoId);
    expect(undone).toMatchObject({ status: 'undone', ungrouped: 1, skipped: 2 });
    expect(await groupOf(a.id)).toBe(mine.id);
    expect(await groupOf(b.id)).toBe(TAB_GROUP_ID_NONE);
  });

  it('Undo expires after an hour and in another browser session', async () => {
    const w = await win();
    tab('https://a.example/1');
    tab('https://a.example/2');
    await tagIt('https://a.example/1', 'solo');
    await tagIt('https://a.example/2', 'solo');
    const r = await groupUngroupedTabs(deps, w, 'tag');
    if (r.status !== 'grouped') throw new Error('no group');
    clock += 61 * 60_000;
    expect((await undoGrouping(deps, r.undoId)).status).toBe('expired');
  });

  it('a wrong undo id does nothing', async () => {
    const w = await win();
    tab('https://a.example/1');
    tab('https://a.example/2');
    await tagIt('https://a.example/1', 'solo');
    await tagIt('https://a.example/2', 'solo');
    await groupUngroupedTabs(deps, w, 'tag');
    expect((await undoGrouping(deps, 'nope')).status).toBe('expired');
  });
});

describe('Group tabs by site', () => {
  it('groups by registrable domain, titled with the site, coloured by a stable hash', async () => {
    const w = await win();
    const a = tab('https://docs.github.com/a');
    const b = tab('https://github.com/b');
    const lone = tab('https://example.org/');
    const r = await groupUngroupedTabs(deps, w, 'site');
    expect(r).toMatchObject({ status: 'grouped', tabs: 2, groupsCreated: 1 });
    const g = await env.api.tabGroups.get((await groupOf(a.id)) as number);
    expect(g.title).toBe('github.com');
    expect(g.color).toBe(colorForSite('github.com'));
    expect(await groupOf(b.id)).toBe(g.id);
    expect(await groupOf(lone.id)).toBe(TAB_GROUP_ID_NONE);
  });

  it('uses the Site rule name as the title when a rule has one', async () => {
    const w = await win();
    await sites.create({ pattern: 'github.com', name: 'Code' });
    const a = tab('https://github.com/a');
    tab('https://github.com/b');
    await groupUngroupedTabs(deps, w, 'site');
    expect((await env.api.tabGroups.get((await groupOf(a.id)) as number)).title).toBe('Code');
  });

  it('two sites that share a rule name land in ONE group (the bucket is the title)', async () => {
    const w = await win();
    await sites.create({ pattern: 'github.com', name: 'Code' });
    await sites.create({ pattern: 'gitlab.com', name: 'Code' });
    const a = tab('https://github.com/a');
    tab('https://github.com/b');
    const c = tab('https://gitlab.com/c');
    tab('https://gitlab.com/d');
    const r = await groupUngroupedTabs(deps, w, 'site');
    expect(r).toMatchObject({ status: 'grouped', tabs: 4, groupsCreated: 1 });
    expect(await groupOf(c.id)).toBe(await groupOf(a.id));
    expect((await env.api.tabGroups.query({ windowId: w })).map((g) => g.title)).toEqual(['Code']);
  });

  it('two sites with different rule names still get their own groups', async () => {
    const w = await win();
    await sites.create({ pattern: 'github.com', name: 'Code' });
    await sites.create({ pattern: 'gitlab.com', name: 'Repos' });
    const a = tab('https://github.com/a');
    tab('https://github.com/b');
    const c = tab('https://gitlab.com/c');
    tab('https://gitlab.com/d');
    const r = await groupUngroupedTabs(deps, w, 'site');
    expect(r).toMatchObject({ status: 'grouped', tabs: 4, groupsCreated: 2 });
    expect(await groupOf(c.id)).not.toBe(await groupOf(a.id));
  });

  it('reuses an existing group with that title; a second run changes nothing', async () => {
    const w = await win();
    tab('https://github.com/a');
    tab('https://github.com/b');
    await groupUngroupedTabs(deps, w, 'site');
    const late = tab('https://github.com/late');
    const second = await groupUngroupedTabs(deps, w, 'site');
    expect(second).toMatchObject({ status: 'grouped', groupsCreated: 0, groupsJoined: 1, tabs: 1 });
    expect(await groupOf(late.id)).not.toBe(TAB_GROUP_ID_NONE);
    expect((await groupUngroupedTabs(deps, w, 'site')).status).toBe('nothing');
    expect((await env.api.tabGroups.query({ windowId: w })).length).toBe(1);
  });

  it('leaves private-site tabs ungrouped', async () => {
    const w = await win();
    await sites.create({ pattern: 'secret.test', private: true });
    const p1 = tab('https://secret.test/1');
    tab('https://secret.test/2');
    const r = await groupUngroupedTabs(deps, w, 'site');
    expect(r.status).toBe('nothing');
    expect(await groupOf(p1.id)).toBe(TAB_GROUP_ID_NONE);
  });

  it('only ever calls tabs.group, tabGroups.update and the Undo-record write (never move or close)', async () => {
    const w = await win();
    tab('https://github.com/a');
    tab('https://github.com/b');
    env.api.fake.clearLog();
    await groupUngroupedTabs(deps, w, 'site');
    const ops = new Set(env.api.fake.ops());
    for (const bad of [
      'tabs.remove',
      'tabs.move',
      'tabGroups.move',
      'tabs.ungroup',
      'bookmarks.create',
    ]) {
      expect(ops.has(bad)).toBe(false);
    }
  });
});

it('by workspace while End of day or a switch waits: neither blocks the other for ever', async () => {
  const input = { name: 'Work', color: 'blue' as const, include: ['work'], exclude: [] };
  await saveWorkspace(env.db, input, clock);
  for (const url of ['https://a.test/', 'https://b.test/']) {
    tab(url);
    await tagIt(url, 'work');
  }
  // As both do: the workspace lock first, and the stash lock a moment later.
  const other = env.locks.request(WORKSPACE_LOCK, async () => {
    await new Promise((r) => setTimeout(r, 5));
    return env.locks.request(STASH_LOCK, async () => 'done');
  });
  const grouping = groupUngroupedTabs(deps, await win(), 'workspace');
  const late = new Promise((r) => setTimeout(() => r('blocked'), 1000));
  expect(await Promise.race([Promise.all([other, grouping]), late])).toMatchObject([
    'done',
    { status: 'grouped', tabs: 2 },
  ]);
});
