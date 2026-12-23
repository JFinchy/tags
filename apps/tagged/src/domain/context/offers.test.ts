import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FakeChromeApi } from '../../platform/chrome-api.fake';
import { makeEnv } from '../../test-support/env';
import { takeSnapshot } from '../snapshots';
import { tagPage } from '../tags';
import { linkGroup } from '../workspaces/links';
import { saveWorkspace } from '../workspaces/store';
import {
  beat,
  CRASH_ALARM,
  CRASH_SESSION_KEY,
  checkAfterStart,
  clearCrashOffer,
  crashOffer,
  readCrashState,
  registerCrashRecovery,
} from './crash';
import {
  handleGroupChange,
  LAST_GROUP_KEY,
  readTagOffers,
  registerGroupWatch,
} from './group-watch';
import {
  answerOffer,
  applyTagRules,
  learnedRuleFor,
  listLearned,
  recordCorrection,
} from './learned';
import { createMoveMarkers, OWN_MOVE_MS } from './own-moves';

let e: ReturnType<typeof makeEnv>;
const never = () => false;
let api: FakeChromeApi;

beforeEach(async () => {
  e = makeEnv();
  api = e.api;
  await e.sites.ready();
});
afterEach(() => e.close());

describe('learned rules and tag on drag', () => {
  let moves: ReturnType<typeof createMoveMarkers>;
  let clock: number;
  let watch: ReturnType<typeof registerGroupWatch>;
  let privateHost: string;

  const start = () => {
    watch = registerGroupWatch({
      api,
      db: e.db,
      sites: { ready: async () => undefined, isPrivateUrl: (u) => !!u?.includes(privateHost) },
      now: () => clock,
      isOwnMove: moves.isOwn,
    });
  };
  beforeEach(() => {
    clock = 1_000;
    privateHost = 'secret.example';
    moves = createMoveMarkers({ now: () => clock });
  });

  async function setup(url = 'https://docs.example/a') {
    const tab = api.fake.addTab({ url });
    const anchorA = api.fake.addTab({ url: 'https://x.example/' });
    const anchorB = api.fake.addTab({ url: 'https://y.example/' });
    const from = api.fake.addGroup([tab.id, anchorA.id], { title: 'Inbox' });
    const to = api.fake.addGroup(anchorB.id, { title: 'Reading' });
    return { tab, from, to };
  }
  /** The person drags a tab: the port without Tagged's markers. */
  const drag = async (tabId: number, groupId: number) => {
    await api.tabs.group({ tabIds: tabId, groupId });
    await watch.idle();
  };
  const offers = async () => (await listLearned(e.db)).filter((r) => r.status === 'offered');

  async function twice() {
    const one = await setup('https://docs.example/a');
    const two = api.fake.addTab({ url: 'https://docs.example/b' });
    await api.tabs.group({ tabIds: two.id, groupId: one.from.id });
    return { ...one, two };
  }

  it('offers a rule after the same move twice, and applies it only after a yes', async () => {
    const s = await twice();
    start();
    await watch.idle();
    await drag(s.tab.id, s.to.id);
    expect(await offers()).toEqual([]);
    clock += 5_000;
    await drag(s.two.id, s.to.id);
    const [offer] = await offers();
    expect(offer).toMatchObject({ kind: 'group', host: 'docs.example', value: 'Reading' });
    expect(await learnedRuleFor(e.db, 'https://docs.example/c', never)).toEqual({
      dropTags: [],
      addTags: [],
    });
    await answerOffer(e.db, offer?.id as string, true, 5);
    expect((await learnedRuleFor(e.db, 'https://docs.example/c', never)).group).toBe('Reading');
    expect(
      (await learnedRuleFor(e.db, 'https://docs.example/c', () => true)).group
    ).toBeUndefined();
  });

  it('keeps nothing about a tab created in a private window, not even its group title', async () => {
    const win = await api.windows.create({ url: 'https://private.example/' });
    const [first] = await api.tabs.query({ windowId: win.id });
    api.fake.setIncognito(first?.id as number, true);
    start();
    await watch.idle();
    const created = await api.tabs.create({ windowId: win.id, url: 'https://p.example/' });
    expect(created.incognito).toBe(true);
    await watch.idle();
    const seen = (await api.storage.session.get(LAST_GROUP_KEY))[LAST_GROUP_KEY] ?? {};
    expect(Object.keys(seen)).not.toContain(String(created.id));
  });

  it('a declined rule is never offered again; one page moved back and forth is once', async () => {
    const s = await twice();
    start();
    await watch.idle();
    await drag(s.tab.id, s.to.id);
    await drag(s.tab.id, s.from.id);
    await drag(s.tab.id, s.to.id);
    expect((await offers()).filter((r) => r.value === 'Reading')).toEqual([]);
    clock += 5_000;
    await drag(s.two.id, s.to.id);
    const [offer] = await offers();
    await answerOffer(e.db, offer?.id as string, false, 5);
    for (const url of ['https://docs.example/d', 'https://docs.example/e']) {
      await recordCorrection(e.db, { kind: 'group', url, value: 'Reading' }, 9);
    }
    expect(await offers()).toEqual([]);
  });

  it.each([
    ['Tagged moved it', 'own'],
    ['the target group is shared', 'shared'],
    ['the old group is shared', 'fromShared'],
    ['the tab is incognito', 'incognito'],
    ['the site is private', 'private'],
  ])('counts nothing when %s', async (_name, why) => {
    const s = await twice();
    if (why === 'shared') api.fake.setGroupShared(s.to.id, true);
    if (why === 'fromShared') api.fake.setGroupShared(s.from.id, true);
    if (why === 'incognito') {
      api.fake.setIncognito(s.tab.id, true);
      api.fake.setIncognito(s.two.id, true);
    }
    if (why === 'private') privateHost = 'docs.example';
    start();
    await watch.idle();
    for (const id of [s.tab.id, s.two.id]) {
      if (why === 'own') {
        await moves.wrap(api).tabs.group({ tabIds: id, groupId: s.to.id });
        await watch.idle();
      } else await drag(id, s.to.id);
    }
    expect(await e.db.learned.toArray()).toEqual([]);
  });

  it.each([
    ['shared after Tagged first saw it', false, true],
    ['shared until just now', true, false],
  ])('counts nothing when the old group was %s', async (_n, before, after) => {
    const s = await twice();
    api.fake.setGroupShared(s.from.id, before);
    start();
    await watch.idle();
    api.fake.setGroupShared(s.from.id, after);
    await drag(s.tab.id, s.to.id);
    await drag(s.two.id, s.to.id);
    expect(await e.db.learned.toArray()).toEqual([]);
  });

  it('counts a drag reported as leave then join, but not one rejoined much later', async () => {
    const s = await twice();
    start();
    await watch.idle();
    for (const id of [s.tab.id, s.two.id]) {
      clock += 5_000;
      await api.tabs.ungroup(id);
      await watch.idle();
      await drag(id, s.to.id);
    }
    expect(await offers()).toHaveLength(1);
    await e.db.learned.clear();
    await api.tabs.ungroup([s.tab.id, s.two.id]);
    await watch.idle();
    clock += 60_000;
    await drag(s.tab.id, s.to.id);
    expect(await e.db.learned.toArray()).toEqual([]);
  });

  it('removing a suggested tag twice offers to stop suggesting it', async () => {
    for (const url of ['https://d.example/1', 'https://d.example/2']) {
      await recordCorrection(e.db, { kind: 'tag', url, value: 'work', replacement: 'home' }, 1);
    }
    const [offer] = await offers();
    expect(
      applyTagRules(['work'], await learnedRuleFor(e.db, 'https://d.example/3', never))
    ).toEqual(['work']);
    await answerOffer(e.db, offer?.id as string, true, 2);
    expect(
      applyTagRules(['work', 'x'], await learnedRuleFor(e.db, 'https://d.example/3', never))
    ).toEqual(['x', 'home']);
  });

  it.each([
    ['a different', 'https://d.example/2', 'away'],
    ['no', 'https://d.example/2', undefined],
  ])('keeps no replacement when the second time has %s one', async (_n, url, replacement) => {
    await recordCorrection(
      e.db,
      { kind: 'tag', url: 'https://d.example/1', value: 'work', replacement: 'home' },
      1
    );
    await recordCorrection(
      e.db,
      { kind: 'tag', url, value: 'work', ...(replacement ? { replacement } : {}) },
      2
    );
    const [offer] = await offers();
    expect(offer?.replacement).toBeUndefined();
  });

  it('counts one page once, whatever its query says', async () => {
    for (const url of ['https://d.example/p?a=1', 'https://d.example/p?a=2']) {
      await recordCorrection(e.db, { kind: 'tag', url, value: 'work' }, 1);
    }
    expect(await offers()).toEqual([]);
  });

  it('a tab dragged into a workspace group is offered its tags, and nothing is tagged', async () => {
    const s = await setup();
    const w = await saveWorkspace(
      e.db,
      { name: 'Deep', color: 'blue', include: ['research'], exclude: [] },
      1
    );
    await linkGroup({ api, db: e.db, locks: e.locks, now: e.now }, w.id, s.to.id);
    start();
    await watch.idle();
    await drag(s.tab.id, s.to.id);
    expect(await readTagOffers(api)).toMatchObject([{ workspace: 'Deep', tags: ['research'] }]);
    expect(await e.db.pages.count()).toBe(0);
  });

  it('offers nothing a child tag already satisfies (M4-4)', async () => {
    const s = await setup();
    const w = await saveWorkspace(
      e.db,
      { name: 'Deep', color: 'blue', include: ['research', 'other'], exclude: [] },
      1
    );
    await tagPage(e.db, { url: s.tab.url as string }, ['research/ai'], { now: e.now });
    await linkGroup({ api, db: e.db, locks: e.locks, now: e.now }, w.id, s.to.id);
    start();
    await watch.idle();
    await drag(s.tab.id, s.to.id);
    expect(await readTagOffers(api)).toMatchObject([{ tags: ['other'] }]);
  });

  /** A workspace group with one tab in it, and the watcher running. */
  async function workspaceGroup() {
    const s = await setup();
    const w = await saveWorkspace(
      e.db,
      { name: 'Deep', color: 'blue', include: ['research'], exclude: [] },
      1
    );
    await linkGroup({ api, db: e.db, locks: e.locks, now: e.now }, w.id, s.to.id);
    start();
    await watch.idle();
    const [anchor] = await api.tabs.query({ groupId: s.to.id });
    return { ...s, anchor: anchor?.id as number };
  }
  const open = (openerTabId?: number) =>
    api.fake.addTab({ url: 'https://docs.example/child', ...(openerTabId ? { openerTabId } : {}) });

  it('makes no offer for a link opened from a grouped tab', async () => {
    const s = await workspaceGroup();
    await drag(open(s.anchor).id, s.to.id);
    expect(await readTagOffers(api)).toEqual([]);
  });

  it('makes an offer when that child is moved into the group by hand later', async () => {
    const s = await workspaceGroup();
    const child = open(s.anchor);
    await watch.idle();
    clock += 60_000;
    await drag(child.id, s.to.id);
    expect(await readTagOffers(api)).toMatchObject([{ tabId: child.id }]);
  });

  it('makes an offer for a new tab dragged into a group its opener is not in', async () => {
    const s = await workspaceGroup();
    await drag(open(s.tab.id).id, s.to.id);
    expect(await readTagOffers(api)).toHaveLength(1);
  });

  it('makes no offer for a tab it never saw outside the group', async () => {
    const s = await workspaceGroup();
    const tab = await api.tabs.get(s.anchor);
    await api.storage.session.remove(LAST_GROUP_KEY);
    await handleGroupChange(
      { api, db: e.db, sites: e.sites, now: () => clock, isOwnMove: () => false },
      s.anchor,
      s.to.id,
      tab
    );
    expect(await readTagOffers(api)).toEqual([]);
  });

  it('forgets the previous group when Tagged itself takes a tab out', async () => {
    const s = await twice();
    start();
    await watch.idle();
    for (const id of [s.tab.id, s.two.id]) {
      await moves.wrap(api).tabs.ungroup(id);
      await watch.idle();
      // Past Tagged's own marker, still inside the grace a real leave-then-join gets.
      clock += OWN_MOVE_MS;
      await drag(id, s.to.id);
    }
    expect(await e.db.learned.toArray()).toEqual([]);
  });

  it('counts two tabs dragged together as one correction', async () => {
    const s = await twice();
    start();
    await watch.idle();
    await api.tabs.group({ tabIds: [s.tab.id, s.two.id], groupId: s.to.id });
    await watch.idle();
    expect(await offers()).toEqual([]);
  });

  it.each(['own', 'shared', 'incognito', 'private'])('no tag offer when %s', async (why) => {
    const s = await setup();
    const w = await saveWorkspace(
      e.db,
      { name: 'Deep', color: 'blue', include: ['research'], exclude: [] },
      1
    );
    await linkGroup({ api, db: e.db, locks: e.locks, now: e.now }, w.id, s.to.id);
    if (why === 'shared') api.fake.setGroupShared(s.to.id, true);
    if (why === 'incognito') api.fake.setIncognito(s.tab.id, true);
    if (why === 'private') privateHost = 'docs.example';
    start();
    await watch.idle();
    if (why === 'own') await moves.wrap(api).tabs.group({ tabIds: s.tab.id, groupId: s.to.id });
    else await drag(s.tab.id, s.to.id);
    await watch.idle();
    expect(await readTagOffers(api)).toEqual([]);
  });
});

describe('crash recovery', () => {
  const urls = [1, 2, 3, 4, 5].map((i) => `https://p${i}.example/`);
  const deps = () => ({ api, db: e.db, sites: e.sites, locks: e.locks, now: e.now });
  let tabs: number[];

  /** Tabs are open, a snapshot is taken, and the count is recorded. */
  async function session() {
    tabs = urls.map((url) => api.fake.addTab({ url }).id);
    api.fake.addTab({ url: 'chrome://newtab/' });
    await takeSnapshot(
      {
        api,
        db: e.db,
        locks: e.locks,
        now: e.now,
        isPrivate: () => false,
        ready: async () => undefined,
      },
      'manual'
    );
    await checkAfterStart(deps());
  }
  /** A new browser session: `storage.session` is gone. */
  const restart = async (restored: boolean) => {
    await api.storage.session.remove(CRASH_SESSION_KEY);
    if (!restored) await api.tabs.remove(tabs);
  };

  it('asks only after Chrome has been seen to restore, then did not', async () => {
    await session();
    await restart(true);
    await checkAfterStart(deps());
    expect(await crashOffer(deps())).toBeNull();
    expect((await readCrashState(api))?.restores).toBe(true);

    await restart(false);
    await checkAfterStart(deps());
    expect(await crashOffer(deps())).toMatchObject({ tabs: 5 });
    // Chrome's own "Restore" brings some back: only the rest is offered, then nothing.
    for (const url of urls.slice(0, 3)) api.fake.addTab({ url });
    expect(await crashOffer(deps())).toMatchObject({ tabs: 2 });
    for (const url of urls.slice(3)) api.fake.addTab({ url });
    expect(await crashOffer(deps())).toBeNull();
  });

  it('never asks someone whose Chrome starts empty', async () => {
    await session();
    await restart(false);
    await checkAfterStart(deps());
    expect(await crashOffer(deps())).toBeNull();
  });

  it('closing the tabs yourself and quitting is not a crash', async () => {
    await session();
    await restart(true);
    await checkAfterStart(deps());
    const watch = registerCrashRecovery(deps(), () => undefined);
    await api.tabs.remove(tabs);
    await watch.idle();
    await api.storage.session.remove(CRASH_SESSION_KEY);
    await checkAfterStart(deps());
    expect(await crashOffer(deps())).toBeNull();
  });

  it('a reload or update (no browser start) schedules no check', async () => {
    let startup: (() => void) | undefined;
    const watch = registerCrashRecovery(deps(), (l) => {
      startup = l;
    });
    await watch.idle();
    expect(await api.alarms.get(CRASH_ALARM)).toBeUndefined();
    startup?.();
    await watch.idle();
    expect(await api.alarms.get(CRASH_ALARM)).toBeDefined();
  });

  it('dismiss hides it and does not ask again until Chrome restores once more', async () => {
    await session();
    await restart(true);
    await checkAfterStart(deps());
    await restart(false);
    await checkAfterStart(deps());
    await clearCrashOffer(deps(), true);
    expect(await crashOffer(deps())).toBeNull();
    expect((await readCrashState(api))?.restores).toBe(false);
  });

  const snapshot = () =>
    takeSnapshot(
      {
        api,
        db: e.db,
        locks: e.locks,
        now: e.now,
        isPrivate: () => false,
        ready: async () => undefined,
      },
      'manual'
    );

  it('offers a snapshot taken long after the last tab change, not an older smaller one', async () => {
    let clock = 0;
    const later = () => ({ ...deps(), now: () => clock });
    const restores = () => restart(true).then(() => checkAfterStart(later()));
    await session();
    await restores();
    // More tabs, recorded by the count; the periodic snapshot comes twenty minutes on.
    tabs.push(...[6, 7, 8].map((i) => api.fake.addTab({ url: `https://p${i}.example/` }).id));
    clock = e.now();
    await beat(later());
    await snapshot();
    await restart(false);
    clock = e.now() + 20 * 60_000;
    await checkAfterStart(later());
    expect(await crashOffer(deps())).toMatchObject({ tabs: 8, total: 8 });
  });

  it('never offers a snapshot taken after this browser session started', async () => {
    await session();
    await restart(true);
    await checkAfterStart(deps());
    await restart(false);
    await beat(deps());
    const fresh = api.fake.addTab({ url: 'https://new.example/' });
    await snapshot();
    await api.tabs.remove(fresh.id);
    await checkAfterStart(deps());
    expect(await crashOffer(deps())).toMatchObject({ tabs: 5 });
  });

  it('keeps the last session count when two first beats cross', async () => {
    await session();
    await restart(false);
    const get = api.storage.session.get;
    let calls = 0;
    api.storage.session.get = async (key) => {
      const out = await get(key);
      // The first caller reads "no mark yet" and is then slow to carry on.
      calls += 1;
      if (calls === 1) await new Promise((r) => setTimeout(r, 20));
      return out;
    };
    await Promise.all([beat(deps()), beat(deps())]);
    await beat(deps());
    expect((await readCrashState(api))?.previous?.count).toBe(5);
  });

  it('a dismissal is not undone by a beat running beside it', async () => {
    await session();
    await restart(true);
    await checkAfterStart(deps());
    await restart(false);
    await checkAfterStart(deps());
    await Promise.all([beat(deps()), clearCrashOffer(deps(), true)]);
    expect((await readCrashState(api))?.offer).toBeUndefined();
    expect((await readCrashState(api))?.restores).toBe(false);
  });

  it('does not count private or incognito tabs', async () => {
    const t = api.fake.addTab({ url: 'https://p.example/' });
    api.fake.setIncognito(t.id, true);
    await checkAfterStart(deps());
    expect((await readCrashState(api))?.count).toBe(0);
  });
});

describe('learned tag rules with nested tags (M4-4)', () => {
  it('"drop X" means exactly X, never what is under it', () => {
    const rules = { dropTags: ['work'], addTags: ['job'] };
    expect(applyTagRules(['work/a', 'workshop', 'Work'], rules)).toEqual([
      'work/a',
      'workshop',
      'job',
    ]);
  });

  it('replaces a parent with its child', () => {
    const rules = { dropTags: ['work'], addTags: ['work/client-a'] };
    expect(applyTagRules(['work'], rules)).toEqual(['work/client-a']);
  });

  it('never drops what another rule adds', () => {
    const rules = { dropTags: ['work', 'client'], addTags: ['client', 'work'] };
    expect(applyTagRules(['work'], rules)).toEqual(['client', 'work']);
  });
});
