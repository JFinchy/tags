import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildExport } from '../domain/data/export';
import { saveProfile } from '../domain/dev/store';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { type Env, makeEnv } from '../test-support/env';
import { fakePages } from '../test-support/pages';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';
import { mintPopoverUrl } from './popover';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 5, url: 'https://news.example/' },
};
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
const LOCAL = 'http://localhost:3000';
const SECRET = 'PLANTED-SECRET-9f3';
let e: Env;
let pages: ReturnType<typeof fakePages>;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(() => {
  e = makeEnv();
  pages = fakePages(e);
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.now },
    { extensionId: ID, origin: ORIGIN }
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  e.close();
});

const call = (op: string, args: unknown, sender: unknown = fullTab) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
// biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
const value = async (op: string, args: unknown, sender: unknown = fullTab): Promise<any> => {
  const r = await call(op, args, sender);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value;
};
const allow = async () => {
  e.api.fake.setPermissionAnswer(true);
  await e.api.permissions.request({ origins: ['http://localhost/*'], permissions: ['cookies'] });
};
const visit = async (url = `${LOCAL}/x`, active = true) => {
  const tab = await e.api.tabs.create({ url, active });
  e.api.fake.completeLoad(tab.id);
  return tab;
};
const admin = (more = {}) =>
  saveProfile(
    e.db,
    {
      name: 'Admin',
      pattern: 'http://localhost/*',
      port: 3000,
      localStorage: { t: SECRET },
      ...more,
    },
    e.now
  );
const cookie = (more = {}) =>
  e.api.cookies.set({ url: `${LOCAL}/`, name: 'sid', value: SECRET, ...more });

describe('becoming a test user', () => {
  it('writes to the page of that address last looked at, and loads it again', async () => {
    await allow();
    const { id } = await admin();
    const page = await visit(`${LOCAL}/x#part`);
    await visit('https://other.test/');
    const r = await value('users.use', { id });
    expect(r).toEqual({ used: true, summary: 'You are now “Admin” on localhost:3000.' });
    expect(pages.storage(LOCAL)).toEqual({ t: SECRET });
    expect(e.api.fake.log.filter((l) => l.op === 'tabs.reload').map((l) => l.detail)).toEqual([
      { id: page.id },
    ]);
  });

  it('says what to do when no page fits, access is missing, or the site refuses', async () => {
    const { id } = await admin();
    await visit('http://localhost:4000/');
    expect((await value('users.use', { id })).summary).toMatch(/Open a page where Admin works/);
    await visit();
    expect((await value('users.use', { id })).summary).toMatch(/needs permission/);
    await allow();
    pages.failKeys.add('t');
    const r = await value('users.use', { id });
    expect(r.used).toBe(false);
    expect(JSON.stringify(r)).not.toContain(SECRET);
    expect(e.api.fake.log.some((l) => l.op === 'tabs.reload')).toBe(false);
  });

  it('writes nothing while the page is on its way elsewhere', async () => {
    await allow();
    const { id } = await admin();
    const page = await visit();
    void e.api.tabs.update(page.id, { url: 'https://other.test/' });
    expect((await value('users.use', { id })).used).toBe(false);
    expect(pages.storage(LOCAL)).toEqual({});
  });
});

describe('editing', () => {
  it('a test user made before keeps everything the form does not mention', async () => {
    const old = await admin({
      cookies: [
        {
          name: 'sid',
          value: SECRET,
          secure: true,
          httpOnly: false,
          sameSite: 'strict',
          path: '/a',
          expiresInDays: 7,
        },
      ],
    });
    const { value: _, ...flags } = (old.cookies as Array<{ value: string }>)[0] as {
      value: string;
    };
    const r = await value('dev.profiles.save', {
      id: old.id,
      name: 'Boss',
      pattern: old.pattern,
      port: 3000,
      localStorage: { t: null },
      cookies: [flags],
      about: 'Runs it all',
      auto: true,
    });
    expect(r.profile).toMatchObject({ about: 'Runs it all', auto: true, cookies: [flags] });
    expect(await e.db.authProfiles.get(old.id)).toEqual({
      ...old,
      name: 'Boss',
      about: 'Runs it all',
      auto: true,
    });
    // The old form knows neither: they stay.
    await value('dev.profiles.save', { id: old.id, name: 'Boss', pattern: old.pattern });
    expect(await e.db.authProfiles.get(old.id)).toMatchObject({ about: 'Runs it all', auto: true });
  });

  it('refuses the wrong kind', async () => {
    const good = { name: 'x', pattern: 'http://localhost/*' };
    for (const more of [{ auto: 'yes' }, { about: 5 }]) {
      expect((await call('dev.profiles.save', { ...good, ...more })).ok).toBe(false);
    }
    const long = await value('dev.profiles.save', { ...good, about: 'x'.repeat(501) });
    expect(long.error).toMatch(/too long/);
  });
});

describe('saving what is stored now', () => {
  it('gives every value with its settings, and says what does not fit', async () => {
    await allow();
    await visit(`${LOCAL}/app/x`);
    pages.fill(LOCAL, { t: SECRET, big: 'x'.repeat(16 * 1024 + 1), '': 'no name' });
    const at = Math.floor(e.now() / 1000);
    await cookie({ httpOnly: true, sameSite: 'strict', expirationDate: at + 86_400 * 3 });
    await e.api.cookies.set({ url: `${LOCAL}/app`, name: 'sid', value: 'deeper', path: '/app' });
    await e.api.cookies.set({
      url: `${LOCAL}/`,
      name: 'old',
      value: 'v',
      expirationDate: at + 86_400 * 9_999,
    });
    const r = await value('users.readNow', { origin: LOCAL });
    expect(r.localStorage).toEqual({ t: SECRET });
    // Two of one name: the one the page would be sent first.
    expect(r.cookies).toEqual([
      { name: 'sid', value: 'deeper', secure: false, httpOnly: false, path: '/app' },
      { name: 'old', value: 'v', secure: false, httpOnly: false, path: '/', expiresInDays: 400 },
    ]);
    expect(r.left).toEqual(['big', '', 'sid']);
    // What came back can be saved as it is.
    const saved = await value('dev.profiles.save', {
      name: 'Now',
      pattern: 'http://localhost/*',
      port: 3000,
      localStorage: r.localStorage,
      cookies: r.cookies,
    });
    expect(saved.error).toBeUndefined();
  });

  it('needs an open page of exactly that address, and access to it', async () => {
    await visit('http://localhost:4000/');
    expect((await value('users.readNow', { origin: LOCAL })).problem).toMatch(/Open a page of/);
    await visit();
    expect((await value('users.readNow', { origin: LOCAL })).problem).toMatch(/not allowed/);
    expect(pages.calls).toBe(0);
  });

  it('is for the full page only; the dialog gets nothing about test users', async () => {
    const { id } = await admin();
    await e.api.storage.local.set({ [UI_NEXT_KEY]: true });
    expect((await call('users.readNow', { origin: LOCAL }, popup)).ok).toBe(false);
    expect((await value('users.list', {}, popup)).users).toHaveLength(1);
    const tab = await visit();
    const url = await mintPopoverUrl(e.api, tab.id, 'palette', (p) => `${ORIGIN}${p}`);
    const dialog = { id: ID, url, frameId: 2, tab: { ...tab, url: `${LOCAL}/x` } };
    for (const [op, args] of [
      ['users.list', {}],
      ['users.use', { id }],
      ['users.readNow', { origin: LOCAL }],
    ] as const) {
      expect((await call(op, args, dialog)).ok, op).toBe(false);
    }
  });

  it('a planted secret is only ever in that one answer', async () => {
    const logs = ['log', 'info', 'warn', 'error', 'debug'].map((m) =>
      vi.spyOn(console, m as 'log').mockImplementation(() => undefined)
    );
    await allow();
    await visit();
    pages.fill(LOCAL, { t: SECRET });
    await cookie();
    const read = await value('users.readNow', { origin: LOCAL });
    expect(JSON.stringify(read)).toContain(SECRET);
    const { left: _, ...stored } = read;
    const saved = await value('dev.profiles.save', {
      name: 'Now',
      pattern: 'http://localhost/*',
      port: 3000,
      ...stored,
    });
    const used = await value('users.use', { id: saved.profile.id });
    const others = [
      saved,
      used,
      await value('users.list', {}),
      await value('dev.list', { filter: '' }),
      await value('dev.profiles.get', { id: saved.profile.id }),
      await value('paths.list', { host: 'localhost:3000' }),
      await value('dev.profiles.delete', { id: saved.profile.id }),
      await value('history.list', {}),
      await buildExport(e.api, e.db, { now: e.now, appVersion: '1', sites: e.sites }),
      logs.map((l) => l.mock.calls),
      e.api.fake.log,
    ];
    for (const [i, x] of others.entries())
      expect(JSON.stringify(x), `answer ${i}`).not.toContain(SECRET);
  });
});
