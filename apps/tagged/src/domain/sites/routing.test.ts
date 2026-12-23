import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { createOpenMarkers } from '../duplicates/opened';
import { updateDuplicateSettings } from '../settings';
import { purgePrivateState } from './purge';
import {
  purgePrivateRouting,
  ROUTE_NEW_MS,
  ROUTE_STARTUP_MS,
  ROUTE_STATE_KEY,
  registerRouting,
} from './routing';

let e: Env;
let clock: number;
let markers: ReturnType<typeof createOpenMarkers>;
let routing: ReturnType<typeof registerRouting>;
const now = () => {
  clock += 1;
  return clock;
};
const start = (detectBrowserStart = false, isOwnMove?: (tabId: number) => boolean) => {
  routing = registerRouting({
    ...(isOwnMove ? { isOwnMove } : {}),
    api: e.api,
    db: e.db,
    locks: e.locks,
    now,
    sites: e.sites,
    markers,
    detectBrowserStart,
    settleMs: 5,
  });
};
const rule = (openIn: string, pattern = 'docs.test') => e.sites.create({ pattern, openIn });

beforeEach(async () => {
  e = makeEnv();
  clock = 1_000_000;
  markers = createOpenMarkers({ api: e.api, now });
  await e.sites.ready();
  e.api.fake.addTab({ url: 'https://home.test/' });
});
afterEach(() => {
  routing?.stop();
  e.close();
});

/** Lets the opener burst window pass between tabs a test opens one by one. */
const later = () => {
  clock += 10_000;
};
const open = async (url: string, props: Record<string, unknown> = {}) => {
  const tab = e.api.fake.addTab({ url, active: false, ...props });
  await routing.idle();
  return e.api.tabs.get(tab.id);
};
const groupTitle = async (groupId: number | undefined) =>
  groupId === undefined || groupId < 0 ? undefined : (await e.api.tabGroups.get(groupId)).title;
const windowsUsed = async () => new Set((await e.api.tabs.query({})).map((t) => t.windowId)).size;

describe('what a worker wake reads', () => {
  const tabs = () => {
    for (let n = 0; n < 20; n += 1) {
      e.api.fake.addTab({ url: `https://docs.test/${n}`, active: false });
    }
  };
  const storage = (op: 'get' | 'set') =>
    e.api.fake.ops().filter((o) => o === `storage.session.${op}`).length;
  const wake = async () => {
    e.api.fake.clearLog();
    start();
    await routing.idle();
  };

  it('nothing while no rule routes anything', async () => {
    tabs();
    await e.sites.create({ pattern: 'docs.test', shelf: 'never' });
    await rule('anywhere', 'other.test');
    await wake();
    expect([storage('get'), storage('set')]).toEqual([0, 0]);
  });

  it('records no private page', async () => {
    await rule('group:work');
    await e.sites.create({ pattern: 'secret.test', private: true });
    const secret = e.api.fake.addTab({ url: 'https://secret.test/', active: false });
    await wake();
    const got = (await e.api.storage.session.get(ROUTE_STATE_KEY))[ROUTE_STATE_KEY];
    expect(Object.keys((got as { open: Record<string, string> }).open)).not.toContain(
      String(secret.id)
    );
  });

  it('the record once, however many tabs are open', async () => {
    await rule('group:work');
    tabs();
    await wake();
    expect([storage('get'), storage('set')]).toEqual([1, 1]);
  });
});

describe('Open in a group', () => {
  it('creates the group for a new matching tab, then reuses it', async () => {
    await rule('group:work');
    start();
    const a = await open('https://docs.test/a');
    expect(await groupTitle(a.groupId)).toBe('work');
    later();
    const b = await open('https://docs.test/b');
    expect(b.groupId).toBe(a.groupId);
    later();
    const other = await open('https://other.test/');
    expect(other.groupId ?? -1).toBe(-1);
  });

  it('finds the group in another window, ignoring case', async () => {
    await rule('group:Work');
    const w = e.api.fake.addWindow({ focused: false });
    const [blank] = await e.api.tabs.query({ windowId: w.id });
    const g = e.api.fake.addGroup(blank!.id, {
      title: 'work',
      createProperties: { windowId: w.id },
    } as never);
    start();
    const a = await open('https://docs.test/a');
    expect(a.groupId).toBe(g.id);
    expect(a.windowId).toBe(w.id);
  });

  it('routes a blank tab when its first address arrives, but not a long-idle one', async () => {
    await rule('group:work');
    start();
    const blank = await open('chrome://newtab/');
    await e.api.tabs.update(blank.id, { url: 'https://docs.test/a' });
    e.api.fake.completeLoad(blank.id);
    await routing.idle();
    expect(await groupTitle((await e.api.tabs.get(blank.id)).groupId)).toBe('work');

    later();
    const old = await open('about:blank');
    clock += ROUTE_NEW_MS;
    await e.api.tabs.update(old.id, { url: 'https://docs.test/b' });
    e.api.fake.completeLoad(old.id);
    await routing.idle();
    expect((await e.api.tabs.get(old.id)).groupId ?? -1).toBe(-1);
  });

  it('never a tab that was already open when it navigates', async () => {
    await rule('group:work');
    start();
    const [first] = await e.api.tabs.query({});
    await e.api.tabs.update(first!.id, { url: 'https://docs.test/a' });
    await routing.idle();
    expect((await e.api.tabs.get(first!.id)).groupId ?? -1).toBe(-1);
  });

  it('looks at a tab once: moving it out afterwards sticks', async () => {
    await rule('group:work');
    start();
    const a = await open('https://docs.test/a');
    await e.api.tabs.ungroup(a.id);
    await e.api.tabs.update(a.id, { url: 'https://docs.test/b' });
    await routing.idle();
    expect((await e.api.tabs.get(a.id)).groupId ?? -1).toBe(-1);
  });

  it.each([
    ['moved into a group', async (id: number) => void e.api.fake.addGroup(id, { title: 'mine' })],
    ['pinned', async (id: number) => void (await e.api.tabs.update(id, { pinned: true }))],
    [
      'pinned and unpinned again',
      async (id: number) => {
        await e.api.tabs.update(id, { pinned: true });
        await e.api.tabs.update(id, { pinned: false });
      },
    ],
    [
      'dragged to another window',
      async (id: number) => {
        const w = e.api.fake.addWindow({ focused: false });
        await e.api.tabs.move(id, { windowId: w.id, index: -1 });
      },
    ],
  ])('leaves a tab %s before it was decided', async (_name, act) => {
    await rule('group:work');
    start();
    const tab = e.api.fake.addTab({ url: 'https://docs.test/a', active: false });
    await act(tab.id);
    const before = await e.api.tabs.get(tab.id);
    await routing.idle();
    const after = await e.api.tabs.get(tab.id);
    expect(after.windowId).toBe(before.windowId);
    expect(after.groupId).toBe(before.groupId);
    expect(await groupTitle(after.groupId)).not.toBe('work');
  });

  it('leaves private sites, incognito tabs and discarded tabs', async () => {
    await e.sites.create({ pattern: 'secret.test', private: true, openIn: 'group:work' });
    await rule('group:work');
    start();
    const secret = await open('https://secret.test/x');
    expect(secret.groupId ?? -1).toBe(-1);
    later();
    const tab = e.api.fake.addTab({ url: 'https://docs.test/i', active: false });
    e.api.fake.setIncognito(tab.id, true);
    await routing.idle();
    expect((await e.api.tabs.get(tab.id)).groupId ?? -1).toBe(-1);
    expect(await e.api.tabGroups.query({})).toEqual([]);
  });

  it('never into a shared group, and makes no twin beside it', async () => {
    await rule('group:team');
    const t = e.api.fake.addTab({ url: 'https://x.test/', active: false });
    const g = e.api.fake.addGroup(t.id, { title: 'team', shared: true });
    start();
    const a = await open('https://docs.test/a');
    expect(a.groupId ?? -1).toBe(-1);
    expect((await e.api.tabGroups.query({})).map((x) => x.id)).toEqual([g.id]);
  });

  it('never out of a shared group', async () => {
    await rule('group:work');
    const t = e.api.fake.addTab({ url: 'https://x.test/', active: false });
    const g = e.api.fake.addGroup(t.id, { title: 'team', shared: true });
    start();
    const tab = e.api.fake.addTab({ url: 'https://docs.test/a', openerTabId: t.id });
    await e.api.tabs.group({ tabIds: tab.id, groupId: g.id });
    await routing.idle();
    expect((await e.api.tabs.get(tab.id)).groupId).toBe(g.id);
  });

  it('follows a link Chrome put into its opener’s group', async () => {
    await rule('group:work');
    const t = e.api.fake.addTab({ url: 'https://x.test/', active: false });
    const g = e.api.fake.addGroup(t.id, { title: 'mine' });
    start();
    const tab = e.api.fake.addTab({ url: 'https://docs.test/a', openerTabId: t.id });
    await e.api.tabs.group({ tabIds: tab.id, groupId: g.id });
    await routing.idle();
    expect(await groupTitle((await e.api.tabs.get(tab.id)).groupId)).toBe('work');
  });

  it('leaves what Tagged opens itself', async () => {
    await rule('group:work');
    start();
    const tab = await markers.wrap(e.api).tabs.create({ url: 'https://docs.test/a' });
    await routing.idle();
    expect((await e.api.tabs.get(tab.id)).groupId ?? -1).toBe(-1);
  });

  it('leaves a reopened tab (same page just closed, no opener), not a link to it', async () => {
    await rule('group:work');
    start();
    const [home] = await e.api.tabs.query({});
    const a = await open('https://docs.test/a');
    await e.api.tabs.remove(a.id);
    await routing.idle();
    later();
    expect((await open('https://docs.test/a')).groupId ?? -1).toBe(-1);
    later();
    const clicked = await open('https://docs.test/a', { openerTabId: home!.id });
    expect(await groupTitle(clicked.groupId)).toBe('work');
  });

  it('remembers a closed page across a worker restart', async () => {
    await rule('group:work');
    const a = e.api.fake.addTab({ url: 'https://docs.test/a', active: false });
    start();
    await routing.idle();
    routing.stop();
    start();
    await e.api.tabs.remove(a.id);
    await routing.idle();
    later();
    expect((await open('https://docs.test/a')).groupId ?? -1).toBe(-1);
  });

  it('leaves a burst of tabs that nothing opened (a restored window)', async () => {
    await rule('group:work');
    start();
    const ids = [1, 2, 3, 4].map(
      (n) => e.api.fake.addTab({ url: `https://docs.test/${n}`, active: false }).id
    );
    await routing.idle();
    for (const id of ids) expect((await e.api.tabs.get(id)).groupId ?? -1).toBe(-1);
  });

  it('links hours apart are never a burst', async () => {
    await rule('group:work');
    start();
    for (const n of [1, 2, 3, 4, 5]) {
      clock += 3_600_000;
      expect(await groupTitle((await open(`https://docs.test/${n}`)).groupId), `${n}`).toBe('work');
    }
  });

  it('links hours apart are never a burst, across a worker restart too', async () => {
    await rule('group:work');
    start();
    for (const n of [1, 2, 3, 4, 5]) {
      clock += 3_600_000;
      if (n === 3) {
        routing.stop();
        start();
      }
      expect(await groupTitle((await open(`https://docs.test/${n}`)).groupId), `${n}`).toBe('work');
    }
  });

  it('a tab closed at once does not count towards a burst', async () => {
    await rule('group:work');
    start();
    for (const n of [1, 2]) {
      await e.api.tabs.remove(e.api.fake.addTab({ url: `https://x.test/${n}` }).id);
    }
    expect(await groupTitle((await open('https://docs.test/a')).groupId)).toBe('work');
  });

  it('leaves a tab the person dragged along the strip', async () => {
    await rule('group:work');
    start();
    const tab = e.api.fake.addTab({ url: 'https://docs.test/a', active: false });
    await e.api.tabs.move(tab.id, { index: 0 });
    await routing.idle();
    expect((await e.api.tabs.get(tab.id)).groupId ?? -1).toBe(-1);
  });

  it('still routes a tab that only Tagged moved', async () => {
    await rule('group:work');
    start(false, () => true);
    const tab = e.api.fake.addTab({ url: 'https://docs.test/a', active: false });
    await e.api.tabs.move(tab.id, { index: 0 });
    await routing.idle();
    expect(await groupTitle((await e.api.tabs.get(tab.id)).groupId)).toBe('work');
  });

  it('leaves a tab in a split view', async () => {
    await rule('group:work');
    start();
    const [home] = await e.api.tabs.query({});
    const tab = e.api.fake.addTab({ url: 'https://docs.test/a', active: false });
    e.api.fake.setSplitView([home!.id, tab.id]);
    await routing.idle();
    expect((await e.api.tabs.get(tab.id)).groupId ?? -1).toBe(-1);
  });

  it('leaves a tab opened by hand inside a group', async () => {
    await rule('group:work');
    const a = e.api.fake.addTab({ url: 'https://x.test/1', active: false });
    const b = e.api.fake.addTab({ url: 'https://x.test/2', active: false });
    const g = e.api.fake.addGroup(a.id, { title: 'mine' });
    await e.api.tabs.group({ tabIds: b.id, groupId: g.id });
    start();
    const born = await open('https://docs.test/a', { index: (await e.api.tabs.get(b.id)).index });
    expect(born.groupId).toBe(g.id);
  });

  it('leaves a tab pinned or discarded by the time it settles, event or not', async () => {
    await rule('group:work');
    start();
    for (const change of [{ pinned: true }, { discarded: true }]) {
      later();
      const tab = e.api.fake.addTab({ url: 'https://docs.test/p', active: false });
      const get = e.api.tabs.get.bind(e.api.tabs);
      const spy = vi
        .spyOn(e.api.tabs, 'get')
        .mockImplementationOnce(async (id) => ({ ...(await get(id)), ...change }));
      await routing.idle();
      spy.mockRestore();
      expect((await e.api.tabs.get(tab.id)).groupId ?? -1).toBe(-1);
    }
  });

  it('leaves a blank tab that Tagged then navigates itself', async () => {
    await rule('group:work');
    start();
    const blank = await open('about:blank');
    await markers.wrap(e.api).tabs.update(blank.id, { url: 'https://docs.test/a' });
    e.api.fake.completeLoad(blank.id);
    await routing.idle();
    expect((await e.api.tabs.get(blank.id)).groupId ?? -1).toBe(-1);
  });

  it('new tab pages and our own pages are not a burst', async () => {
    await rule('group:work');
    start();
    for (const url of ['chrome://newtab/', 'chrome-extension://x/tagged.html', 'about:blank']) {
      e.api.fake.addTab({ url, active: false });
    }
    expect(await groupTitle((await open('https://docs.test/a')).groupId)).toBe('work');
  });

  it('does nothing in the browser-start window, and works after it', async () => {
    await rule('group:work');
    start(true);
    await routing.idle();
    expect((await open('https://docs.test/a')).groupId ?? -1).toBe(-1);
    clock += ROUTE_STARTUP_MS;
    expect(await groupTitle((await open('https://docs.test/b')).groupId)).toBe('work');
  });

  it('a worker restart later in the session is not a browser start', async () => {
    await rule('group:work');
    start(true);
    await routing.idle();
    routing.stop();
    clock += ROUTE_STARTUP_MS;
    start(true);
    await routing.idle();
    expect(await groupTitle((await open('https://docs.test/a')).groupId)).toBe('work');
  });

  it('respects “wherever it opens” on a narrower rule', async () => {
    await rule('group:work');
    await rule('anywhere', 'docs.test/free');
    start();
    expect((await open('https://docs.test/free/a')).groupId ?? -1).toBe(-1);
  });

  it('leaves a copy beside its original, and a duplicate that is about to be jumped', async () => {
    await rule('group:work');
    const original = e.api.fake.addTab({ url: 'https://docs.test/a', active: false });
    start();
    expect((await open('https://docs.test/a', { openerTabId: original.id })).groupId ?? -1).toBe(
      -1
    );
    await updateDuplicateSettings(e.api, { action: 'jump' });
    await e.sites.create({ pattern: 'docs.test/a', duplicates: { action: 'jump' } });
    later();
    expect((await open('https://docs.test/a')).groupId ?? -1).toBe(-1);
  });

  it('leaves popup windows alone', async () => {
    await rule('group:work');
    const popup = e.api.fake.addWindow({ type: 'popup', focused: false });
    start();
    expect((await open('https://docs.test/a', { windowId: popup.id })).groupId ?? -1).toBe(-1);
  });
});

describe('Open in its own window', () => {
  it('moves the first into a new window and the next one to join it', async () => {
    await rule('window');
    start();
    const a = await open('https://docs.test/a', { active: true });
    expect(await windowsUsed()).toBe(2);
    later();
    const [home] = await e.api.tabs.query({ url: 'https://home.test/*' });
    const b = await open('https://docs.test/b', { windowId: home!.windowId });
    expect(b.windowId).toBe(a.windowId);
    expect(await windowsUsed()).toBe(2);
  });

  it('stays put when its window already holds only that site', async () => {
    await rule('window');
    const w = e.api.fake.addWindow({ focused: false });
    const [blank] = await e.api.tabs.query({ windowId: w.id });
    await e.api.tabs.update(blank!.id, { url: 'https://docs.test/x' });
    start();
    e.api.fake.clearLog();
    const a = await open('https://docs.test/a', { windowId: w.id });
    expect(a.windowId).toBe(w.id);
    expect(e.api.fake.ops()).not.toContain('windows.create');
  });
});

describe('what routing remembers and private sites', () => {
  const P = 'https://secret.test/diagnosis';
  const stored = async () =>
    (await e.api.storage.session.get(ROUTE_STATE_KEY))[ROUTE_STATE_KEY] as
      | { open: Record<string, string>; closed: string[] }
      | undefined;
  const hashes = async () => {
    const s = await stored();
    return [...Object.values(s?.open ?? {}), ...(s?.closed ?? [])];
  };
  const purge = () =>
    purgePrivateState({ api: e.api, sites: e.sites, mru: e.mru, db: e.db, locks: e.locks });
  const goPrivate = () => e.sites.create({ pattern: 'secret.test', private: true });
  const blank = async () => {
    for (const t of await e.api.tabs.query({})) await e.api.tabs.remove(t.id);
    await routing.idle();
  };

  it('never remembers a private page, opened, navigated to or closed', async () => {
    await goPrivate();
    e.api.fake.addTab({ url: 'https://kept.test/' });
    start();
    await blank();
    await e.api.storage.session.remove(ROUTE_STATE_KEY);
    const tab = await open(P);
    await e.api.tabs.update(tab.id, { url: `${P}/more` });
    await routing.idle();
    await e.api.tabs.remove(tab.id);
    await routing.idle();
    expect(await hashes()).toEqual([]);
  });

  it('forgets every address at once when a site turns private', async () => {
    start();
    const tab = await open(P);
    await open('https://public.test/');
    await e.api.tabs.remove(tab.id);
    await routing.idle();
    expect((await stored())?.closed).toHaveLength(1);
    await goPrivate();
    await purge();
    expect(await hashes()).toEqual([]);
  });

  it('keeps them across a worker start when the private rules are the same', async () => {
    await goPrivate();
    start();
    await open('https://public.test/');
    const before = await hashes();
    expect(before.length).toBeGreaterThan(0);
    await purge();
    expect(await hashes()).toEqual(before);
  });

  it('a read already under way does not bring a forgotten address back', async () => {
    start();
    await open(P);
    const [first] = await hashes().then((all) => all.slice(-1));
    const get = e.api.storage.session.get;
    let release = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    let holding = false;
    e.api.storage.session.get = (async (key: string) => {
      const got = await get(key);
      if (key === ROUTE_STATE_KEY && !holding) {
        holding = true;
        await held;
      }
      return got;
    }) as typeof get;
    e.api.fake.addTab({ url: 'https://public.test/', active: false });
    await vi.waitFor(() => expect(holding).toBe(true));
    await goPrivate();
    // Routing's own purge alone: the others could outlast the wait and hide the race.
    const purged = purgePrivateRouting({ api: e.api, db: e.db });
    await new Promise((r) => setTimeout(r, 20));
    release();
    await purged;
    await routing.idle();
    expect(await hashes()).not.toContain(first);
  });

  it('the one record made at a worker wake never writes back a page that turned private', async () => {
    await e.sites.create({ pattern: 'routed.test', openIn: 'group:Work' });
    e.api.fake.addTab({ url: 'https://public.test/', active: false });
    e.api.fake.addTab({ url: P, active: false });
    const get = e.api.storage.session.get;
    let release = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    let holding = false;
    e.api.storage.session.get = (async (key: string) => {
      const got = await get(key);
      if (key === ROUTE_STATE_KEY && !holding) {
        holding = true;
        await held;
      }
      return got;
    }) as typeof get;
    start();
    await vi.waitFor(() => expect(holding).toBe(true));
    await goPrivate();
    await purgePrivateRouting({ api: e.api, db: e.db });
    release();
    await routing.idle();
    // Every other web page is remembered; the private one is not there under the new rules either.
    const web = (await e.api.tabs.query({})).filter(
      (t) => t.url?.startsWith('http') && t.url !== P
    );
    expect(web.length).toBeGreaterThan(0);
    expect(await hashes()).toHaveLength(web.length);
  });
});
