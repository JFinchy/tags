import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetData } from '../domain/data/reset';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { purgePrivateState } from '../domain/sites/purge';
import { STORED_UNDO_PREFIX } from '../domain/stored/kept';
import { type Env, makeEnv } from '../test-support/env';
import { fakePages } from '../test-support/pages';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';
import { mintPopoverUrl } from './popover';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const SITE = 'http://localhost:3000';
const SECRET = 'PLANTED-SECRET-9f3';
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
let e: Env;
let pages: ReturnType<typeof fakePages>;
let router: ReturnType<typeof createMessageRouter>;
let full: unknown;
let said: string[];

const makeRouter = () =>
  createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.now },
    { extensionId: ID, origin: ORIGIN }
  );
beforeEach(async () => {
  e = makeEnv();
  pages = fakePages(e);
  router = makeRouter();
  said = [];
  for (const how of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, how).mockImplementation((...all) => {
      said.push(
        all.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : String(x))).join()
      );
    });
  }
  await e.api.storage.local.set({ [UI_NEXT_KEY]: true });
  const own = await e.api.tabs.create({ url: `${ORIGIN}/tagged.html`, active: true });
  full = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: own };
});
afterEach(() => {
  vi.restoreAllMocks();
  e.close();
});

const call = (op: string, args: unknown, sender: unknown = full) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
// biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
const value = async (op: string, args: unknown): Promise<any> => {
  const r = await call(op, args);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value;
};
const allow = async (permissions = ['cookies']) => {
  e.api.fake.setPermissionAnswer(true);
  await e.api.permissions.request({ origins: ['http://localhost/*'], permissions });
};
const visit = async (url = `${SITE}/x`) => {
  const tab = await e.api.tabs.create({ url, active: false });
  e.api.fake.completeLoad(tab.id);
  return tab;
};
const list = () => value('stored.list', { origin: SITE });
const change = (tabId: number, more: object) =>
  value('stored.change', { origin: SITE, tabId, ...more });
const local = (key: string, v?: string) => ({
  type: 'local',
  key,
  ...(v === undefined ? {} : { value: v }),
});
const history = async () => (await value('history.list', {})).entries;
const kept = async () =>
  Object.keys(await e.api.storage.session.get()).filter((k) => k.startsWith(STORED_UNDO_PREFIX));
const cookie = (name: string, v: string, more = {}) =>
  e.api.cookies.set({ url: `${SITE}/`, name, value: v, ...more });
const cookies = () =>
  (e.api.fake.cookies.all() as Array<{ name: string; value: string; path?: string }>)
    .map((c) => `${c.name}${c.path}=${c.value}`)
    .sort();

describe('who may ask', () => {
  it('only the full page: not the dialog over a website, not the popup, not a private window', async () => {
    await allow(['cookies', 'browsingData']);
    const tab = await visit();
    pages.fill(SITE, { t: SECRET });
    await e.api.tabs.update(tab.id, { active: true });
    await e.api.windows.update(tab.windowId, { focused: true });
    const dialog = {
      id: ID,
      url: await mintPopoverUrl(e.api, tab.id, 'palette', (p) => `${ORIGIN}${p}`),
      frameId: 5,
      tab,
    };
    const asks: Array<[string, object]> = [
      ['stored.list', { origin: SITE }],
      ['stored.change', { origin: SITE, tabId: tab.id, from: local('t') }],
      ['stored.clear', { origin: SITE, confirm: true }],
    ];
    for (const [op, args] of asks) {
      for (const sender of [dialog, popup]) {
        expect(await call(op, args, sender), op).toEqual({ ok: false, error: 'bad-request' });
      }
    }
    const hidden = e.api.fake.addTab({ url: `${ORIGIN}/tagged.html` });
    e.api.fake.setIncognito(hidden.id, true);
    for (const [op, args] of asks) {
      expect(await call(op, args, { ...(full as object), tab: hidden }), op).toEqual({
        ok: false,
        error: 'private-window',
      });
    }
    expect(pages.storage(SITE)).toEqual({ t: SECRET });
  });

  it('the popup cannot undo a change either', async () => {
    await allow();
    const tab = await visit();
    pages.fill(SITE, { t: 'old' });
    const { step } = await change(tab.id, { from: local('t'), to: local('t', 'new') });
    const r = await call('history.undo', { id: step }, popup);
    expect(r).toMatchObject({ ok: true, value: { ok: false } });
    expect(pages.storage(SITE)).toEqual({ t: 'new' });
  });

  it('refuses anything but an exact address, and arguments nobody defined', async () => {
    for (const origin of ['http://*', `${SITE}/`, 'file:///x', 'http://a@localhost', '', 5]) {
      expect((await call('stored.list', { origin })).ok, String(origin)).toBe(false);
    }
    const ok = { origin: SITE, tabId: 1 };
    for (const more of [
      {},
      { from: { type: 'indexedDB', key: 'a' } },
      { from: { ...local('a'), path: '/' } },
      { to: local('a') },
      { from: local('a'), extra: 1 },
    ]) {
      expect((await call('stored.change', { ...ok, ...more })).ok).toBe(false);
    }
    expect((await call('stored.clear', { origin: SITE })).ok).toBe(false);
  });
});

describe('the list', () => {
  it('has all three kinds, marks HttpOnly, and tells namesakes apart by path', async () => {
    await allow();
    const tab = await visit(`${SITE}/app/x`);
    pages.fill(SITE, { b: '1', a: '{"broken"' });
    pages.put(SITE, '__proto__', 'odd');
    pages.fillSession(tab.id, SITE, { s: '2' });
    await cookie('sid', 'root', { httpOnly: true });
    await cookie('sid', 'deep', { path: '/app' });
    // Not sent to the open page, and still something the site has stored.
    await cookie('other', 'v', { path: '/admin' });
    const r = await list();
    expect(r).toMatchObject({ status: 'ok', tabId: tab.id, pages: 1, cookies: true });
    expect(
      r.items.map((i: { type: string; key: string; value: string; path?: string }) =>
        [i.type, i.key, i.path ?? '', i.value].join(' ')
      )
    ).toEqual([
      'local __proto__  odd',
      'local a  {"broken"',
      'local b  1',
      'session s  2',
      'cookie other /admin v',
      'cookie sid /app deep',
      'cookie sid / root',
    ]);
    expect(r.items.at(-1).httpOnly).toBe(true);
  });

  it('says why there is none: no page, a sleeping one, no access, a private site', async () => {
    expect(await list()).toEqual({ status: 'none' });
    const tab = await visit();
    expect(await list()).toEqual({ status: 'access' });
    await allow();
    expect(await list()).toMatchObject({ status: 'ok' });
    const asleep = await e.api.tabs.discard(tab.id);
    expect(await list()).toEqual({ status: 'asleep', tabId: asleep?.id });
    await e.sites.create({ pattern: 'localhost', private: true });
    expect(await list()).toEqual({ status: 'private' });
  });

  it('never looks into a private window or a page of another port', async () => {
    await allow();
    const hidden = await visit();
    e.api.fake.setIncognito(hidden.id, true);
    await visit('http://localhost:4000/');
    expect(await list()).toEqual({ status: 'none' });
    expect(pages.calls).toBe(0);
  });

  it('works without cookies when only those were refused', async () => {
    await allow([]);
    await visit();
    pages.fill(SITE, { a: '1' });
    expect(await list()).toMatchObject({ status: 'ok', cookies: false, items: [{ key: 'a' }] });
  });

  it('a page that moved on while it was read gives nothing', async () => {
    await allow();
    const tab = await visit();
    pages.fill(SITE, { t: SECRET });
    pages.before = (n) => {
      if (n === 2) void e.api.tabs.update(tab.id, { url: 'https://other.test/' });
    };
    expect(await list()).toEqual({ status: 'silent' });
  });
});

describe('a change', () => {
  beforeEach(() => allow());

  it('adds, changes, renames and deletes, and each can be undone and done again', async () => {
    const tab = await visit();
    pages.fill(SITE, { a: '1', ' spaced ': 'x' });
    const before = pages.storage(SITE);
    const cases: Array<[object, Record<string, string>, string]> = [
      [{ to: local('new', 'v') }, { ...before, new: 'v' }, 'Added a localStorage value to'],
      [{ from: local('a'), to: local('a', '2') }, { ...before, a: '2' }, 'Changed a localStorage'],
      [{ from: local('a'), to: local('b', '1') }, { ' spaced ': 'x', b: '1' }, 'Changed a'],
      [{ from: local(' spaced ') }, { a: '1' }, 'Deleted a localStorage value of localhost:3000'],
      [{ to: local('__proto__', 'p') }, JSON.parse('{"a":"1"," spaced ":"x","__proto__":"p"}'), ''],
    ];
    for (const [args, after, label] of cases) {
      const r = await change(tab.id, args);
      expect(r).toEqual({ done: true, step: expect.any(String) });
      expect(pages.storage(SITE)).toEqual(after);
      expect((await history())[0].label).toContain(label);
      expect((await history())[0].gone).toBeUndefined();
      expect(await value('history.undo', { id: r.step })).toMatchObject({ ok: true });
      expect(pages.storage(SITE)).toEqual(before);
      expect(await value('history.redo', { id: r.step })).toMatchObject({ ok: true });
      expect(pages.storage(SITE)).toEqual(after);
      await value('history.undo', { id: r.step });
    }
  });

  it('a value of 1 MB, and text that is not whole, come back exactly', async () => {
    const tab = await visit();
    const odd = `\ud800${'é'.repeat(1_000_000)}\udc00`;
    pages.fill(SITE, { big: odd });
    const { step } = await change(tab.id, { from: local('big') });
    expect(pages.storage(SITE)).toEqual({});
    await value('history.undo', { id: step });
    expect(pages.storage(SITE).big === odd).toBe(true);
  });

  it('a cookie keeps its settings, and its namesake in another path is left alone', async () => {
    const tab = await visit(`${SITE}/app/`);
    await cookie('sid', 'root', { httpOnly: true, sameSite: 'strict' });
    await cookie('sid', 'deep', { path: '/app' });
    const plain = () => e.api.fake.cookies.all().map(({ url: _, ...c }) => c);
    const all = plain();
    const ref = { type: 'cookie', key: 'sid', path: '/app', domain: 'localhost' };
    const gone = await change(tab.id, { from: ref });
    expect(cookies()).toEqual(['sid/=root']);
    await value('history.undo', { id: gone.step });
    expect(cookies()).toEqual(['sid/=root', 'sid/app=deep']);
    const root = { ...ref, path: '/' };
    const { step } = await change(tab.id, {
      from: root,
      to: { type: 'cookie', key: 'sid', value: 'mine' },
    });
    expect(e.api.fake.cookies.all()).toContainEqual(
      expect.objectContaining({ value: 'mine', httpOnly: true, sameSite: 'strict', path: '/' })
    );
    expect(cookies()).toContain('sid/app=deep');
    await value('history.undo', { id: step });
    expect(plain()).toEqual(expect.arrayContaining(all));
  });

  it('an item can move to another kind; nothing is lost when that is refused', async () => {
    const tab = await visit();
    pages.fill(SITE, { t: 'v' });
    const args = { from: local('t'), to: { type: 'cookie', key: 't', value: 'v' } };
    const set = vi.spyOn(e.api.cookies, 'set').mockRejectedValueOnce(new Error(SECRET));
    expect(await change(tab.id, args)).toMatchObject({ done: false });
    expect(pages.storage(SITE)).toEqual({ t: 'v' });
    expect(await history()).toEqual([]);
    set.mockRestore();
    const { step } = await change(tab.id, args);
    expect([pages.storage(SITE), cookies()]).toEqual([{}, ['t/=v']]);
    await value('history.undo', { id: step });
    expect([pages.storage(SITE), cookies()]).toEqual([{ t: 'v' }, []]);
  });

  it('a refused rename leaves the old one, and no step in History', async () => {
    const tab = await visit();
    pages.fill(SITE, { a: '1' });
    pages.failKeys.add('b');
    const r = await change(tab.id, { from: local('a'), to: local('b', SECRET) });
    expect(r).toEqual({ done: false, problem: expect.stringContaining('not accepted') });
    expect(pages.storage(SITE)).toEqual({ a: '1' });
    expect(await history()).toEqual([]);
    expect(await kept()).toEqual([]);
  });

  it('writes nothing to a page that moved on, was closed, or lost its access', async () => {
    const tab = await visit();
    pages.fill(SITE, { a: '1' });
    const args = { from: local('a'), to: local('a', '2') };
    // Right before the write: after the look that found it in place.
    pages.before = (n) => {
      if (n === 4) void e.api.tabs.update(tab.id, { url: 'https://other.test/' });
    };
    expect(await change(tab.id, args)).toMatchObject({ done: false });
    pages.before = () => undefined;
    e.api.fake.completeLoad(tab.id);
    expect((await change(tab.id, args)).problem).toMatch(/Open a page of localhost:3000 first/);
    await visit();
    await e.api.permissions.remove({ origins: ['http://localhost/*'] });
    expect((await change(tab.id, args)).problem).toMatch(/no access/);
    expect(pages.storage(SITE)).toEqual({ a: '1' });
    expect(pages.storage('https://other.test')).toEqual({});
    expect(await history()).toEqual([]);
  });

  it('never over what the site wrote in the meantime', async () => {
    const tab = await visit();
    pages.fill(SITE, { a: '1' });
    pages.before = (n) => {
      if (n === 4) pages.fill(SITE, { a: 'theirs' });
    };
    const r = await change(tab.id, { from: local('a'), to: local('a', '2') });
    expect(r).toMatchObject({ done: false, problem: expect.stringContaining('changed that') });
    expect(pages.storage(SITE)).toEqual({ a: 'theirs' });
  });

  it('sessionStorage belongs to its tab: another one is never written to', async () => {
    const one = await visit();
    const two = await visit();
    pages.fillSession(one.id, SITE, { s: '1' });
    pages.fillSession(two.id, SITE, { s: 'two' });
    const s = { type: 'session', key: 's' };
    const { step } = await change(one.id, { from: s });
    expect(pages.session(one.id, SITE)).toEqual({});
    await e.api.tabs.remove(one.id);
    expect((await change(one.id, { from: s })).problem).toMatch(/closed/);
    expect((await value('history.undo', { id: step })).notes.join()).toMatch(/closed/);
    expect(pages.session(two.id, SITE)).toEqual({ s: 'two' });
  });

  it('saving the same again is no step', async () => {
    const tab = await visit();
    pages.fill(SITE, { a: '1' });
    expect(await change(tab.id, { from: local('a'), to: local('a', '1') })).toEqual({ done: true });
    expect(await history()).toEqual([]);
  });

  it('is refused while its old value has no room', async () => {
    const tab = await visit();
    pages.fill(SITE, { a: 'x'.repeat(6 * 1024 * 1024) });
    expect((await change(tab.id, { from: local('a') })).problem).toMatch(/too large to keep/);
    expect(Object.keys(pages.storage(SITE))).toEqual(['a']);
  });
});

describe('Undo', () => {
  beforeEach(() => allow());

  it('is gone after a restart, and the step says so', async () => {
    const tab = await visit();
    pages.fill(SITE, { a: '1' });
    const { step } = await change(tab.id, { from: local('a') });
    await e.api.storage.session.remove(Object.keys(await e.api.storage.session.get()));
    router = makeRouter();
    expect((await history())[0]).toMatchObject({ id: step, gone: true });
    const r = await value('history.undo', { id: step });
    expect(r).toMatchObject({ ok: false, notes: [expect.stringContaining('no longer')] });
    expect(pages.storage(SITE)).toEqual({});
  });

  it('leaves alone what the site wrote since, and then lets go of it', async () => {
    const tab = await visit();
    pages.fill(SITE, { a: '1' });
    const { step } = await change(tab.id, { from: local('a'), to: local('a', '2') });
    pages.fill(SITE, { a: 'theirs' });
    expect((await value('history.undo', { id: step })).notes.join()).toMatch(/changed it since/);
    expect(pages.storage(SITE)).toEqual({ a: 'theirs' });
    expect((await history())[0].gone).toBe(true);
  });

  it('needs a page of that address, and works once there is one', async () => {
    const tab = await visit();
    pages.fill(SITE, { a: '1' });
    const { step } = await change(tab.id, { from: local('a') });
    await e.api.tabs.remove(tab.id);
    expect((await value('history.undo', { id: step })).notes.join()).toMatch(/Open a page/);
    await visit();
    expect((await value('history.undo', { id: step })).ok).toBe(true);
    expect(pages.storage(SITE)).toEqual({ a: '1' });
  });

  it('a step Chrome cut short: puts back what was written, and nothing when nothing was', async () => {
    const tab = await visit();
    for (const written of [true, false]) {
      pages.fill(SITE, { a: '1' });
      const { step } = await change(tab.id, { from: local('a'), to: local('a', '2') });
      const row = await e.db.history.get(step);
      await e.db.history.update(step, {
        status: 'pending',
        parts: (row?.parts ?? []).map((p) => ({ ...p, done: false })),
      });
      if (!written) pages.fill(SITE, { a: '1' });
      expect((await value('history.undo', { id: step })).ok).toBe(true);
      expect(pages.storage(SITE)).toEqual({ a: '1' });
    }
  });

  it('old values go with History, with a reset, and with a site that turns private', async () => {
    const tab = await visit();
    const one = async () => {
      pages.fill(SITE, { a: '1' });
      await change(tab.id, { from: local('a') });
      expect(await kept()).toHaveLength(1);
    };
    await one();
    await value('history.clear', {});
    expect(await kept()).toEqual([]);
    await one();
    await resetData({ api: e.api, db: e.db, locks: e.locks });
    expect(await kept()).toEqual([]);
    await allow();
    await one();
    await e.sites.create({ pattern: 'localhost', private: true });
    await purgePrivateState(e);
    expect(await kept()).toEqual([]);
  });
});

describe('Clear all', () => {
  it('empties every tab of the address, never a cookie, and cannot be undone', async () => {
    await allow(['cookies', 'browsingData']);
    const one = await visit();
    const two = await visit();
    pages.fill(SITE, { a: '1', b: '2' });
    pages.fillSession(one.id, SITE, { s: '1' });
    pages.fillSession(two.id, SITE, { s: '1' });
    await cookie('sid', 'v');
    await change(one.id, { from: local('b'), to: local('b', '3') });
    expect(await value('stored.clear', { origin: SITE, confirm: true })).toEqual({ cleared: 4 });
    expect([pages.storage(SITE), pages.session(one.id, SITE), pages.session(two.id, SITE)]).toEqual(
      [{}, {}, {}]
    );
    expect(cookies()).toEqual(['sid/=v']);
    // Nor does an old value stay behind for an earlier step.
    expect(await kept()).toEqual([]);
    const steps = await history();
    expect(steps).toHaveLength(2);
    expect(steps.every((s: { gone?: true }) => s.gone)).toBe(true);
  });

  it('clears nothing without access', async () => {
    await allow();
    await visit();
    pages.fill(SITE, { a: '1' });
    const r = await value('stored.clear', { origin: SITE, confirm: true });
    expect(r.problem).toMatch(/Nothing was cleared/);
    expect(pages.storage(SITE)).toEqual({ a: '1' });
    expect(await history()).toEqual([]);
  });
});

it('a planted value is only ever in the answer to stored.list', async () => {
  await allow(['cookies', 'browsingData']);
  const tab = await visit();
  const others: string[] = [];
  const see = async (op: string, args: unknown) => {
    const r = await call(op, args);
    others.push(JSON.stringify(r));
    // biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
    return r.ok ? (r.value as any) : {};
  };
  pages.fill(SITE, { t: SECRET, u: SECRET });
  pages.fillSession(tab.id, SITE, { s: SECRET });
  await cookie('sid', SECRET, { httpOnly: true });
  expect(JSON.stringify(await list()).split(SECRET)).toHaveLength(5);

  const sid = { type: 'cookie', key: 'sid', path: '/', domain: 'localhost' };
  const at = { origin: SITE, tabId: tab.id };
  const steps = [
    await see('stored.change', { ...at, from: local('t'), to: local('t', `${SECRET}2`) }),
    await see('stored.change', { ...at, from: { type: 'session', key: 's' } }),
    await see('stored.change', {
      ...at,
      from: sid,
      to: { ...local('sid', `${SECRET}3`), type: 'cookie' },
    }),
    await see('stored.change', { ...at, from: sid }),
  ];
  // Every way to fail, with the value in the browser’s own words.
  pages.failKeys.add('bad');
  await see('stored.change', { ...at, to: local('bad', SECRET) });
  const refuse = () => Promise.reject(new Error(`no: ${SECRET}`));
  for (const break_ of [
    () => vi.spyOn(e.api.cookies, 'set').mockImplementation(refuse),
    () => vi.spyOn(e.api.cookies, 'getAll').mockImplementation(refuse),
    () => vi.spyOn(e.api.scripting, 'executeScript').mockImplementation(refuse),
    () => vi.spyOn(e.api.storage.session, 'set').mockImplementation(refuse),
    () => vi.spyOn(e.api.tabs, 'query').mockImplementation(refuse),
  ]) {
    const spy = break_();
    await see('stored.change', { ...at, to: { ...local('new', SECRET), type: 'cookie' } });
    await see('stored.list', { origin: SITE });
    for (const { step } of steps) if (step) await see('history.undo', { id: step });
    spy.mockRestore();
  }
  for (const { step } of steps) if (step) await see('history.undo', { id: step });
  await see('history.list', {});
  await see('stored.clear', { origin: SITE, confirm: true });
  await see('history.list', {});
  expect((await see('data.export', {})).error).toBeUndefined();

  const tables: string[] = [];
  for (const table of e.db.tables) tables.push(JSON.stringify(await table.toArray()));
  const areas = [await e.api.storage.local.get(), await e.api.storage.sync.get()];
  // `stored.list` failing is in `others` too: its problem may not hold the value either.
  const listed = others.filter((o) => o.includes('"status":"ok"'));
  const rest = others.filter((o) => !listed.includes(o));
  expect(steps.every((s) => s.step)).toBe(true);
  expect(rest.join('\n')).not.toContain(SECRET);
  expect(tables.join('\n')).not.toContain(SECRET);
  expect(JSON.stringify(areas)).not.toContain(SECRET);
  expect(said.join('\n')).not.toContain(SECRET);
});
