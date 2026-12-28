import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMessageRouter, MESSAGE_TYPE } from '../../background/messages';
import type { PresentingDone, PresentingPreview } from '../../background/presenting';
import type { Tab } from '../../platform/chrome-api';
import { type Env, makeEnv } from '../../test-support/env';
import { UI_NEXT_KEY } from '../settings/ui-next';
import { setCommitPolls } from '../snapshots/lazy';
import { createSnooze, registerSnooze, UNTIL_LIMIT_MS } from '../snooze';
import { CLOSE_WAIT } from '../stash/remove';
import { PRESENTING_STATE_KEY } from '../visibility/filter';
import { PUT_ASIDE_KEY, type PutAwayDeps, registerPutAway } from './put-away';

const ORIGIN = 'chrome-extension://test-ext';
const SPACE = '11111111-1111-4111-8111-111111111111';
const START = { on: true, mode: 'only', keepId: SPACE, away: true };
const SECRET = 'zebrasecret';
const hid = (n: string) => `https://${SECRET}.example/${n}`;

let env: Env;
let router: ReturnType<typeof createMessageRouter>;
let own: Tab;
let win: number;

const send = (op: string, args: unknown = {}) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, {
    id: 'test-ext',
    url: `${ORIGIN}/tagged.html`,
    frameId: 0,
    tab: own,
  } as never);
async function ask<T = PresentingDone>(op: string, args: unknown = {}): Promise<T> {
  const reply = await send(op, args);
  if (!reply?.ok) throw new Error(`${op}: ${reply?.error}`);
  return reply.value as T;
}
const start = (more: object = {}) => ask('presenting.set', { ...START, ...more });
const stop = () => ask('presenting.set', { on: false });
const deps = (): PutAwayDeps & { sites: Env['sites'] } => ({
  api: env.api,
  db: env.db,
  locks: env.locks,
  now: env.now,
  sites: env.sites,
  isPrivate: (url) => env.sites.isPrivateUrl(url),
});
const add = (url: string, more: object = {}) =>
  env.api.fake.addTab({ windowId: win, active: false, url, title: `Title ${url}`, ...more });
const name = (t: Tab) => (t.url || t.pendingUrl || '').replace(/^https:\/\/[^/]*\//, '');
/** The strip of a window, in order. */
const strip = async (windowId = win) =>
  (await env.api.tabs.query({ windowId })).sort((a, b) => a.index - b.index).map(name);
const all = async () => (await env.api.tabs.query({})).map(name).sort();
const holder = async () => (await env.api.windows.getAll()).find((w) => w.state === 'minimized');

beforeEach(async () => {
  setCommitPolls(0);
  env = makeEnv();
  await env.api.storage.local.set({ [UI_NEXT_KEY]: true });
  await env.db.tags.put({ id: 't', name: 'work', key: 'work', color: 'blue', createdAt: 1 });
  await env.db.pages.put({
    key: 'https://work.example/w',
    url: 'https://work.example/w',
    title: 'Work',
    tagIds: ['t'],
    createdAt: 1,
    updatedAt: 1,
    retrievals: 0,
  });
  await env.db.workspaces.put({
    id: SPACE,
    name: 'Work',
    key: 'work',
    color: 'blue',
    include: ['work'],
    exclude: [],
    createdAt: 1,
    updatedAt: 1,
  });
  win = env.api.fake.addWindow({ focused: true }).id;
  own = env.api.fake.addTab({
    windowId: win,
    url: `${ORIGIN}/tagged.html`,
    title: 'Tagged',
    active: true,
  });
  await env.sites.ready();
  router = createMessageRouter(
    { api: env.api, db: env.db, mru: env.mru, locks: env.locks, now: env.now, sites: env.sites },
    { extensionId: 'test-ext', origin: ORIGIN }
  );
});
afterEach(() => {
  setCommitPolls(50);
  env.close();
});

/** Every tab of the first window but the blank one it was made with. */
const plain = (list: string[]) => list.filter((n) => !/newtab|blank/.test(n));

describe('putting hidden tabs away', () => {
  it('closes them, and opens each in its place, unloaded', async () => {
    add(hid('a'));
    add('https://work.example/w');
    add(hid('b'));
    const before = plain(await strip());
    expect(await start()).toMatchObject({ on: true, refused: 0 });
    expect(plain(await strip())).toEqual([name(own), 'w']);
    expect(await stop()).toMatchObject({ on: false, back: expect.any(Number), refused: 0 });
    expect(plain(await strip())).toEqual(before);
    const back = (await env.api.tabs.query({})).filter((t) => name(t) === 'a');
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ active: false, discarded: true });
    expect(await env.db.putAway.count()).toBe(0);
  });

  it('leaves the strip alone unless it is asked to', async () => {
    add(hid('a'));
    const before = await all();
    await start({ away: undefined });
    expect(await all()).toEqual(before);
    expect(await env.db.history.count()).toBe(0);
  });

  it('leaves pinned tabs, tabs with sound and private windows', async () => {
    add(hid('pinned'), { pinned: true });
    env.api.fake.setAudible(add(hid('sound')).id, true);
    const secretWin = env.api.fake.addWindow({ focused: false }).id;
    const secret = add(hid('incognito'), { windowId: secretWin });
    for (const t of await env.api.tabs.query({ windowId: secretWin })) {
      env.api.fake.setIncognito(t.id, true);
    }
    const seen = await ask<PresentingPreview>('presenting.preview', START);
    expect(seen.away.stay).toBe(2);
    await start();
    expect(await all()).toEqual(expect.arrayContaining(['pinned', 'sound']));
    expect(await env.api.tabs.get(secret.id)).toMatchObject({ windowId: secretWin });
    expect(JSON.stringify(await env.db.putAway.toArray())).not.toMatch(/incognito|pinned|sound/);
  });

  it('writes before it closes, and closes nothing it could not write', async () => {
    const tab = add(hid('a'));
    vi.spyOn(env.db.putAway, 'bulkPut').mockRejectedValueOnce(new Error('disk full'));
    expect(await start()).toMatchObject({ on: true, refused: -1 });
    expect(await env.api.tabs.get(tab.id)).toMatchObject({ url: hid('a') });
    await stop();
    expect((await all()).filter((n) => n === 'a')).toHaveLength(1);
  });

  it('closes nothing that cannot be read back', async () => {
    const tab = add(hid('a'));
    vi.spyOn(env.db.putAway, 'bulkGet').mockResolvedValueOnce([undefined]);
    expect(await start()).toMatchObject({ refused: -1 });
    expect(await env.api.tabs.get(tab.id)).toMatchObject({ url: hid('a') });
  });

  it('puts a tab back into its group, and makes the group again if it is gone', async () => {
    const [a, w, b, c, d] = [
      add(hid('a')),
      add('https://work.example/w'),
      add(hid('b')),
      add(hid('c')),
      add(hid('d')),
    ];
    const some = env.api.fake.addGroup([a.id, w.id, b.id], { title: 'Some', color: 'red' });
    env.api.fake.addGroup([c.id, d.id], { title: 'Whole', color: 'green' });
    const before = plain(await strip());
    await start();
    expect((await env.api.tabGroups.query({})).map((g) => g.title)).toEqual(['Some']);
    await stop();
    expect(plain(await strip())).toEqual(before);
    const inGroup = async (id: number) =>
      (await env.api.tabs.query({ windowId: win })).filter((t) => t.groupId === id).map(name);
    expect((await inGroup(some.id)).sort()).toEqual(['a', 'b', 'w']);
    const whole = (await env.api.tabGroups.query({})).find((g) => g.title === 'Whole');
    expect(whole?.color).toBe('green');
    expect((await inGroup(whole?.id as number)).sort()).toEqual(['c', 'd']);
  });

  it('keeps one tab when everybody is somewhere else, or Chrome would quit', async () => {
    add(hid('a'));
    const elsewhere = env.api.fake.addWindow({ focused: true }).id;
    for (const t of await env.api.tabs.query({ windowId: elsewhere })) {
      env.api.fake.setIncognito(t.id, true);
    }
    for (const t of await env.api.tabs.query({})) {
      if (name(t) !== 'a') await env.api.tabs.remove(t.id);
    }
    await start();
    expect(await all()).not.toContain('a');
    expect((await env.api.tabs.query({})).length).toBeGreaterThan(0);
  });
});

describe('tabs that may not be saved', () => {
  it('waits in a minimized window, is never written down, and goes back', async () => {
    await env.sites.create({ pattern: 'bank.example', private: true });
    const bank = add('https://bank.example/account');
    add('https://work.example/w');
    const file = add('file:///Users/me/plan.pdf');
    const login = add(`https://me:pass@${SECRET}.example/login`);
    add(hid('a'));
    const before = plain(await strip());
    const seen = await ask<PresentingPreview>('presenting.preview', START);
    expect(seen.away.aside).toBeGreaterThanOrEqual(3);
    await start();
    const kept = await holder();
    for (const t of [bank, file, login]) {
      expect((await env.api.tabs.get(t.id)).windowId).toBe(kept?.id);
    }
    const stored = JSON.stringify([
      await env.db.putAway.toArray(),
      await env.db.history.toArray(),
      await env.api.storage.local.get(),
      await env.api.storage.session.get(PUT_ASIDE_KEY),
    ]);
    expect(stored).not.toMatch(/account|plan\.pdf|me:pass/);
    await stop();
    expect(plain(await strip())).toEqual(before);
    expect(await holder()).toBeUndefined();
  });

  it('moves a shared group whole, and only when all of it is hidden', async () => {
    const [a, b] = [add(hid('a')), add(hid('b'))];
    const team = env.api.fake.addGroup([a.id, b.id], { title: 'Team', shared: true });
    const [c, w] = [add(hid('c')), add('https://work.example/w')];
    const mixed = env.api.fake.addGroup([c.id, w.id], { title: 'Mixed', shared: true });
    const before = plain(await strip());
    expect((await ask<PresentingPreview>('presenting.preview', START)).away.stay).toBe(1);
    await start();
    const kept = await holder();
    expect(await env.api.tabGroups.get(team.id)).toMatchObject({ windowId: kept?.id });
    expect(await env.api.tabGroups.get(mixed.id)).toMatchObject({ windowId: win });
    expect((await env.api.tabs.get(c.id)).groupId).toBe(mixed.id);
    expect(JSON.stringify(await env.db.putAway.toArray())).not.toMatch(/\/[abc]"/);
    await stop();
    expect(plain(await strip())).toEqual(before);
    expect((await env.api.tabs.get(a.id)).groupId).toBe(team.id);
  });

  it('touches no group when Chrome cannot say which are shared', async () => {
    const a = add(hid('a'));
    env.api.fake.addGroup(a.id, { title: 'Team' });
    const query = env.api.tabGroups.query;
    vi.spyOn(env.api.tabGroups, 'query').mockImplementation((q) =>
      q && Object.keys(q).length ? query(q) : Promise.reject(new Error('no'))
    );
    expect((await ask<PresentingPreview>('presenting.preview', START)).away.stay).toBe(1);
    await start();
    expect(await env.api.tabs.get(a.id)).toMatchObject({ windowId: win });
  });

  it('one in the middle of a group goes back to the middle', async () => {
    const ids = [
      add(hid('a')),
      add('chrome://settings/'),
      add('https://work.example/w'),
      add(hid('b')),
    ].map((t) => t.id);
    env.api.fake.addGroup(ids, { title: 'Some' });
    const before = plain(await strip());
    await start();
    await stop();
    expect(plain(await strip())).toEqual(before);
    const [group] = await env.api.tabGroups.query({});
    expect(await env.api.tabs.query({ groupId: group?.id as number })).toHaveLength(4);
  });

  it('uses no window that did not become small', async () => {
    const page = add('chrome://settings/');
    vi.spyOn(env.api.windows, 'update').mockResolvedValueOnce({ id: 1, focused: false });
    expect((await start()).refused).toBeGreaterThan(0);
    expect((await env.api.tabs.get(page.id)).windowId).toBe(win);
  });

  it('leaves them in the strip when Chrome refuses, and says how many', async () => {
    const chrome = add('chrome://settings/');
    const windows = (await env.api.windows.getAll()).length;
    env.api.fake.failNext('windows.update');
    const { refused } = await start();
    expect(refused).toBeGreaterThan(0);
    expect(await env.api.tabs.get(chrome.id)).toMatchObject({ windowId: win });
    expect((await env.api.windows.getAll()).length).toBe(windows);
  });

  it('one that was unloaded meanwhile still goes back', async () => {
    const running = registerPutAway(deps());
    await running.ready;
    const file = add('file:///Users/me/plan.pdf');
    await start();
    expect((await env.api.tabs.get(file.id)).windowId).not.toBe(win);
    const other = env.api.fake.replaceTab(file.id);
    await vi.waitFor(async () =>
      expect(JSON.stringify(await env.api.storage.session.get(PUT_ASIDE_KEY))).toContain(
        `"id":${other.id}`
      )
    );
    await stop();
    expect((await env.api.tabs.get(other.id)).windowId).toBe(win);
    running.stop();
  });

  it('opens the minimized window when the old one is gone', async () => {
    const second = env.api.fake.addWindow({ focused: false }).id;
    const file = add('file:///Users/me/plan.pdf', { windowId: second });
    await start();
    if ((await env.api.windows.getAll()).some((w) => w.id === second)) {
      await env.api.windows.remove(second);
    }
    await stop();
    const now = await env.api.tabs.get(file.id);
    expect((await env.api.windows.get(now.windowId)).state).not.toBe('minimized');
  });

  it('a site that turns private while its tab is away: no address stays, no tab is lost', async () => {
    add(hid('a'));
    await start();
    expect(await env.db.putAway.count()).toBeGreaterThan(0);
    await env.sites.create({ pattern: `${SECRET}.example`, private: true });
    const { purgePrivateState } = await import('../sites');
    await purgePrivateState({ ...deps(), mru: env.mru });
    expect(JSON.stringify(await env.db.putAway.toArray())).not.toContain(SECRET);
    const [tab] = (await env.api.tabs.query({})).filter((t) => name(t) === 'a');
    expect((await env.api.windows.get(tab?.windowId as number)).state).toBe('minimized');
    await stop();
    expect((await env.api.tabs.get(tab?.id as number)).windowId).toBe(win);
  });
});

describe('no tab is ever lost', () => {
  /** Chrome quits and starts: other ids, nothing in session storage, only `urls` are open. */
  const restart = async (urls: string[]) => {
    await env.api.storage.session.remove(Object.keys(await env.api.storage.session.get()));
    const fresh = env.api.fake.addWindow({ focused: true }).id;
    const old = (await env.api.windows.getAll()).filter((w) => w.id !== fresh);
    for (const url of urls) env.api.fake.addTab({ windowId: fresh, url, active: false });
    for (const w of old) await env.api.windows.remove(w.id);
    win = fresh;
    own = env.api.fake.addTab({ windowId: fresh, url: `${ORIGIN}/tagged.html`, active: true });
  };

  it('Chrome is restarted while presenting: still on, still away, and back on stopping', async () => {
    add(hid('a'));
    add(hid('b'));
    await start();
    await restart(['https://work.example/w']);
    const running = registerPutAway(deps());
    await running.ready;
    expect(await ask('presenting.get')).toMatchObject({ on: true });
    expect(await all()).not.toContain('a');
    await stop();
    expect((await all()).filter((n) => n === 'a' || n === 'b')).toEqual(['a', 'b']);
    running.stop();
  });

  it('Chrome quits halfway: closed tabs come back once, open ones are not doubled', async () => {
    add(hid('a'));
    const b = add(hid('b'));
    // Written, `a` closed, and then nothing more.
    env.api.fake.beforeCall('tabs.remove', () => new Promise(() => undefined), { skip: 2 });
    void start();
    await vi.waitFor(async () => {
      const rows = await env.db.putAway.toArray();
      expect(rows.filter((r) => r.state === 'away')).toHaveLength(1);
    });
    const { url } = (await env.db.putAway.toArray()).find((r) => r.state === 'away') as {
      url: string;
    };
    expect(await env.api.tabs.get(b.id)).toBeTruthy();
    const left = [hid('a'), hid('b')].filter((u) => u !== url);
    await restart(left);
    await env.api.storage.local.set({ [PRESENTING_STATE_KEY]: { on: false } });
    // The locks went with the old worker.
    const { createInMemoryLockManager } = await import('../../platform/locks');
    const running = registerPutAway({ ...deps(), locks: createInMemoryLockManager() });
    await running.ready;
    expect((await all()).filter((n) => n === 'a' || n === 'b')).toEqual(['a', 'b']);
    expect(await env.db.putAway.count()).toBe(0);
    running.stop();
  });

  it('the worker dies while bringing them back: nothing is opened twice', async () => {
    add(hid('a'));
    add(hid('b'));
    await start();
    const kept = await env.db.putAway.toArray();
    const { sessionId } = kept.find((r) => r.url === hid('a')) as { sessionId: string };
    // `a` is open again, and its row was not removed yet.
    await env.api.storage.local.set({ [PRESENTING_STATE_KEY]: { on: false } });
    await env.db.putAway.toCollection().modify({ state: 'returning', had: 0, sessionId });
    add(hid('a'));
    const running = registerPutAway(deps());
    await running.ready;
    expect((await all()).filter((n) => n === 'a' || n === 'b')).toEqual(['a', 'b']);
    running.stop();
  });

  it('the same page open twice comes back twice', async () => {
    add(hid('a'));
    add(hid('a'));
    await start();
    await stop();
    expect((await all()).filter((n) => n === 'a')).toHaveLength(2);
  });

  it('stopping twice opens them once', async () => {
    add(hid('a'));
    await start();
    const [one, two] = await Promise.all([stop(), stop()]);
    expect((await all()).filter((n) => n === 'a')).toHaveLength(1);
    expect(Math.min(one.back ?? 0, two.back ?? 0)).toBe(0);
  });

  it('stopping while they are being put away leaves everything open', async () => {
    const last = [add(hid('a')), add(hid('b')), add(hid('c'))].at(-1);
    const before = plain(await strip());
    let stopping: Promise<unknown> | undefined;
    // While `a` closes (the first one that goes is the blank tab of the minimized window).
    env.api.fake.beforeCall(
      'tabs.remove',
      async () => {
        stopping = stop();
        await vi.waitFor(async () =>
          expect(await ask('presenting.get')).toMatchObject({ on: false })
        );
      },
      { skip: 1 }
    );
    await start();
    await stopping;
    // Never closed at all.
    expect(await env.api.tabs.get(last?.id as number)).toMatchObject({ url: hid('c') });
    expect(plain(await strip())).toEqual(before);
    expect(await env.db.putAway.count()).toBe(0);
  });

  it('the window was closed meanwhile: they come back together in a new one', async () => {
    const second = env.api.fake.addWindow({ focused: false, left: 40, top: 50 }).id;
    add(hid('a'), { windowId: second });
    add('https://work.example/w', { windowId: second });
    add(hid('b'), { windowId: second });
    await start();
    await env.api.windows.remove(second);
    await stop();
    const back = (await env.api.tabs.query({})).filter((t) => ['a', 'b'].includes(name(t)));
    expect(back).toHaveLength(2);
    expect(new Set(back.map((t) => t.windowId)).size).toBe(1);
    expect(back[0]?.windowId).not.toBe(win);
    expect(await env.api.windows.get(back[0]?.windowId as number)).toMatchObject({ left: 40 });
  });

  it('a page that asks before it closes stays, and is not opened twice', async () => {
    const wait = CLOSE_WAIT.ms;
    CLOSE_WAIT.ms = 5;
    try {
      const a = add(hid('a'));
      env.api.fake.askBeforeClose(a.id);
      expect(await start()).toMatchObject({ refused: 1 });
      env.api.fake.answerClose(a.id, 'cancel');
      await stop();
      expect((await all()).filter((n) => n === 'a')).toHaveLength(1);
      expect(await env.db.putAway.count()).toBe(0);
    } finally {
      CLOSE_WAIT.ms = wait;
    }
  });

  it('a page that leaves after all comes back', async () => {
    const wait = CLOSE_WAIT.ms;
    CLOSE_WAIT.ms = 5;
    try {
      const a = add(hid('a'));
      env.api.fake.askBeforeClose(a.id);
      await start();
      env.api.fake.answerClose(a.id, 'leave');
      await stop();
      expect((await all()).filter((n) => n === 'a')).toHaveLength(1);
    } finally {
      CLOSE_WAIT.ms = wait;
    }
  });

  it('one that Chrome will not open yet is kept for the next try', async () => {
    add(hid('a'));
    await start();
    env.api.fake.failNext('tabs.create');
    expect(await stop()).toMatchObject({ refused: 1 });
    expect(await env.db.putAway.count()).toBe(1);
    const running = registerPutAway(deps());
    await running.ready;
    expect((await all()).filter((n) => n === 'a')).toHaveLength(1);
    running.stop();
  });

  it('a tab the person went to meanwhile is not closed under them', async () => {
    const a = add(hid('a'));
    env.api.fake.beforeCall('storage.session.get', async () => {
      await env.api.tabs.update(a.id, { active: true });
    });
    await start();
    expect(await env.api.tabs.get(a.id)).toBeTruthy();
  });
});

describe('what others can see', () => {
  it('nothing that is away shows in a list or in the words of History', async () => {
    const a = add(hid('a'));
    env.api.fake.addGroup(a.id, { title: `Trip ${SECRET}` });
    await start();
    const { ALL_OPS, shownWhilePresenting } = await import('../../background/presenting');
    const { ACCESS } = await import('../../background/access');
    for (const op of ALL_OPS) {
      if (ACCESS[op].changes || shownWhilePresenting(op) === 'held') continue;
      expect(JSON.stringify(await send(op, {})), op).not.toContain(SECRET);
    }
    expect(JSON.stringify(await env.db.history.toArray())).not.toContain(SECRET);
    // Chrome's own address bar suggests bookmarks.
    expect(await env.api.bookmarks.search(SECRET)).toEqual([]);
  });

  it('Undo of the start stops it and brings them back', async () => {
    add(hid('a'));
    await start();
    const { entries } = await ask<{ entries: Array<{ id: string }> }>('history.list');
    expect(entries).toHaveLength(1);
    await ask('history.undo', { id: entries[0]?.id });
    expect(await ask('presenting.get')).toMatchObject({ on: false });
    expect(await all()).toContain('a');
  });

  it('after stopping, History has no step that could stop it again', async () => {
    add(hid('a'));
    await start();
    await stop();
    expect(await env.db.history.count()).toBe(0);
  });
});

it('a tab that comes back is not you opening that website: what waits for it sleeps on', async () => {
  let later = 0;
  const wake = registerSnooze({ ...deps(), now: () => env.now() + later });
  await wake.ready;
  add(hid('stays'));
  const page = add(hid('later'));
  await createSnooze(deps(), {
    tabIds: [page.id],
    wakeAt: env.now() + UNTIL_LIMIT_MS,
    until: { kind: 'site', site: `${SECRET}.example` },
  });
  await wake.check();
  await env.db.snoozes.toCollection().modify((r) => {
    // Well after Chrome started, when a new tab counts.
    if (r.seen) r.seen.since = env.now() - 3_600_000;
  });
  await start();
  await wake.check();
  await stop();
  await wake.check();
  expect(await all()).toContain('stays');
  expect(await all()).not.toContain('later');
  expect((await env.db.snoozes.toArray())[0]).toMatchObject({ status: 'sleeping' });
  // The tab that came back is used for something else, and later goes to that website by hand.
  const back = (await env.api.tabs.query({})).find((t) => name(t) === 'stays') as Tab;
  await env.api.tabs.update(back.id, { url: 'https://else.example/' });
  await wake.check();
  expect((await env.db.snoozes.toArray())[0]).toMatchObject({ status: 'sleeping' });
  later = 120_000;
  await env.api.tabs.update(back.id, { url: hid('by hand') });
  await wake.check();
  expect((await env.db.snoozes.toArray())[0]?.happened).toBeTruthy();
  wake.stop();
});
