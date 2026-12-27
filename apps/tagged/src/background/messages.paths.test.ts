import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveEnvironment, saveProfile } from '../domain/dev/store';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { linkOf, readPath } from '../domain/sites/path-links';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';
import { createPathsHandlers } from './messages.paths';
import { mintPopoverUrl } from './popover';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 5, url: 'https://news.example/' },
};
const LOCAL = 'http://localhost:3000';
let e: Env;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(() => {
  e = makeEnv();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.now },
    { extensionId: ID, origin: ORIGIN }
  );
});
afterEach(() => e.close());

const call = (op: string, args: unknown, sender: unknown = fullTab) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
// biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
const value = async (op: string, args: unknown, sender: unknown = fullTab): Promise<any> => {
  const r = await call(op, args, sender);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value;
};
const path = (more = {}) => ({
  site: 'localhost:3000',
  name: 'Dashboard',
  path: '/dashboard',
  params: { view: 'list' },
  tags: ['dev'],
  ...more,
});
const save = async (more = {}) => (await value('paths.save', { path: path(more) })).path;
const staging = () =>
  saveEnvironment(
    e.db,
    { label: 'Staging', origin: 'https://staging.test', site: 'localhost:3000' },
    e.now
  );
const admin = () =>
  saveProfile(e.db, { name: 'Admin', pattern: 'http://localhost/*', port: 3000 }, e.now);
/** The dialog over a page, with its one-time address. */
async function dialog(url = `${LOCAL}/x`) {
  await e.api.storage.local.set({ [UI_NEXT_KEY]: true });
  const tab = await e.api.tabs.create({ url, active: true });
  e.api.fake.completeLoad(tab.id);
  const src = await mintPopoverUrl(e.api, tab.id, 'palette', (p) => `${ORIGIN}${p}`);
  return { id: ID, url: src, frameId: 2, tab: { ...tab, url } };
}

describe('saved paths', () => {
  it('are kept, edited, listed for every address of the site, and deleted', async () => {
    await staging();
    const made = await save();
    await save({ id: made.id, name: 'Home', profileId: 'u' });
    for (const host of ['localhost:3000', 'staging.test']) {
      const r = await value('paths.list', { host });
      expect(r.site).toBe('localhost:3000');
      expect(r.paths).toEqual([{ ...made, name: 'Home', profileId: 'u' }]);
      expect(r.addresses.map((a: { label: string }) => a.label)).toEqual(['Staging']);
    }
    expect((await value('paths.list', { host: 'localhost:4000' })).paths).toEqual([]);
    expect(await value('paths.delete', { id: made.id })).toEqual({ deleted: true });
    expect(await value('paths.delete', { id: made.id })).toEqual({ deleted: false });
  });

  it('a test user is kept when it is not mentioned, and taken off with null', async () => {
    const { id } = await save({ profileId: 'u' });
    expect((await save({ id })).profileId).toBe('u');
    expect((await save({ id, profileId: null })).profileId).toBeUndefined();
  });

  it('may be on one address alone, but not on another site', async () => {
    const other = { path: path({ origin: 'https://staging.test' }) };
    expect((await value('paths.save', other)).error).toMatch(/another site/);
    await staging();
    expect((await value('paths.save', other)).path.origin).toBe('https://staging.test');
  });

  it.each([
    ['no name', { name: ' ' }],
    ['another host in the path', { path: '//evil.com/x' }],
    ['a script', { path: 'javascript:alert(1)' }],
    ['a value that is not text', { params: { a: 1 } }],
  ])('refuses %s', async (_name, more) => {
    expect((await value('paths.save', { path: path(more) })).error).toBeTruthy();
    expect(await e.db.savedPaths.count()).toBe(0);
  });

  it('older addresses without a site count only for a site that is one of them', async () => {
    await saveEnvironment(e.db, { label: 'local', origin: LOCAL }, e.now);
    await saveEnvironment(e.db, { label: 'prod', origin: 'https://app.test' }, e.now);
    const labels = async (host: string) =>
      (await value('paths.list', { host })).addresses.map((a: { label: string }) => a.label);
    expect(await labels('app.test')).toEqual(['local', 'prod']);
    expect(await labels('github.com')).toEqual([]);
  });

  it('the dialog is told nothing about test users, and cannot lose one by saving', async () => {
    await admin();
    const { id } = await save({ profileId: 'u' });
    const from = await dialog();
    const seen = await value('paths.list', { host: 'localhost:3000' }, from);
    expect(seen.users).toEqual([]);
    expect(seen.paths).toHaveLength(1);
    expect(JSON.stringify(seen)).not.toContain('profileId');
    await value('paths.save', { path: path({ id, name: 'New' }) }, from);
    expect(await e.db.savedPaths.get(id)).toMatchObject({ name: 'New', profileId: 'u' });
  });

  it('Undo of a delete in the dialog brings the test user back too', async () => {
    const made = await save({ profileId: 'u' });
    const inDialog = await dialog();
    const [{ createdAt: _, ...shown }] = (
      await value('paths.list', { host: 'localhost:3000' }, inDialog)
    ).paths;
    await value('paths.delete', { id: made.id }, inDialog);
    await value('paths.save', { path: shown }, inDialog);
    expect(await e.db.savedPaths.get(made.id)).toEqual(made);
  });

  it('the dialog is told nothing about a private site', async () => {
    await save();
    const from = await dialog('https://news.test/');
    await e.sites.create({ pattern: 'localhost:3000', private: true });
    const seen = await value('paths.list', { host: 'localhost:3000' }, from);
    expect(seen.paths).toEqual([]);
  });
});

describe('opening', () => {
  const urls = async () => (await e.api.tabs.query({})).map((t) => t.pendingUrl || t.url);

  it('opens on the chosen address, tags the pages, and leaves one-address paths where they are', async () => {
    await staging();
    const a = await save();
    const b = await save({ name: 'Only here', origin: LOCAL, tags: [], params: {} });
    const r = await value('paths.open', { ids: [a.id, b.id], base: 'https://staging.test' });
    expect(r).toEqual({ opened: 2, summary: 'Opened 2 pages.' });
    expect(await urls()).toEqual(
      expect.arrayContaining(['https://staging.test/dashboard?view=list', `${LOCAL}/dashboard`])
    );
    expect((await e.db.pages.toArray()).map((p) => p.url)).toEqual([
      'https://staging.test/dashboard?view=list',
    ]);
  });

  it('a private address is opened and never tagged', async () => {
    const a = await save();
    await e.sites.create({ pattern: 'localhost:3000', private: true });
    expect((await value('paths.open', { ids: [a.id], base: LOCAL })).opened).toBe(1);
    expect(await e.db.pages.count()).toBe(0);
  });

  it.each([
    ['none', { ids: [], base: LOCAL }],
    ['more than twenty', { ids: Array.from({ length: 21 }, (_, i) => `p${i}`), base: LOCAL }],
    ['a base that is not an address', { ids: ['a'], base: 'javascript:1' }],
    ['a base with a path', { ids: ['a'], base: `${LOCAL}/x` }],
  ])('refuses %s', async (_name, args) => {
    expect((await call('paths.open', args)).ok).toBe(false);
  });

  describe('as a test user', () => {
    const runProfile = vi.fn();
    const handlers = () =>
      createPathsHandlers({
        bad: () => new Error('bad'),
        requirePage: () => undefined,
        notPrivately: async () => undefined,
        tagPage: async () => undefined,
        runProfile,
        // The page finishes loading while we wait.
        sleep: async () => {
          for (const t of await e.api.tabs.query({})) e.api.fake.completeLoad(t.id);
        },
      });
    const open = async (ids: string[], place: 'page' | 'dialog' = 'page') =>
      handlers()['paths.open'](
        { ids, base: LOCAL },
        { api: e.api, db: e.db, now: e.now, isPrivate: () => false },
        { place }
      );
    beforeEach(() => {
      runProfile.mockReset().mockResolvedValue({ outcome: 'applied', summary: 'ok' });
    });

    it('waits for the page, applies it, and loads the page again', async () => {
      const user = await admin();
      const { id } = await save({ profileId: user.id });
      const r = await open([id]);
      expect(r.summary).toBe('Opened 1 page as Admin.');
      expect(runProfile.mock.calls[0]?.[2]).toMatchObject({ status: 'complete' });
      expect(e.api.fake.log.filter((x) => x.op === 'tabs.reload')).toHaveLength(1);
    });

    it('says why it was not used, and does not load the page again', async () => {
      runProfile.mockResolvedValue({ outcome: 'denied', summary: 'Tagged needs permission.' });
      const user = await admin();
      const { id } = await save({ profileId: user.id });
      expect((await open([id])).summary).toBe('Opened 1 page. Tagged needs permission.');
      expect(e.api.fake.log.filter((x) => x.op === 'tabs.reload')).toEqual([]);
    });

    it('never from the dialog, and a deleted one is named', async () => {
      const { id } = await save({ profileId: 'gone' });
      expect((await open([id], 'dialog')).summary).toMatch(/full page or the toolbar popup/);
      expect((await open([id])).summary).toMatch(/The test user of Dashboard is gone/);
      expect(runProfile).not.toHaveBeenCalled();
    });
  });
});

describe('comparing', () => {
  const both = { path: '/a?b=c#d', first: LOCAL, second: 'https://staging.test' };
  it('opens the same page on both addresses, using one that is open already', async () => {
    const there = await e.api.tabs.create({ url: `${LOCAL}/a?b=c#d` });
    e.api.fake.completeLoad(there.id);
    const { summary } = await value('paths.compare', both);
    expect(summary).toMatch(/^localhost:3000 and staging\.test/);
    const urls = (await e.api.tabs.query({})).map((t) => t.pendingUrl || t.url);
    expect(urls.filter((u) => u === `${LOCAL}/a?b=c#d`)).toHaveLength(1);
    expect(urls).toContain('https://staging.test/a?b=c#d');
  });

  it.each([
    ['the same address twice', { ...both, second: LOCAL }],
    ['another host in the path', { ...both, path: '//evil.com/' }],
    ['another host written with a backslash', { ...both, path: '/\\evil.com/' }],
  ])('refuses %s', async (_name, args) => {
    expect((await call('paths.compare', args)).ok).toBe(false);
  });
});

describe('links', () => {
  it('a pasted link becomes its path and options', () => {
    expect(readPath(' https://staging.test/a/b?x=1&y=#top ', LOCAL)).toEqual({
      origin: 'https://staging.test',
      path: '/a/b#top',
      params: { x: '1', y: '' },
    });
    expect(readPath('dashboard', LOCAL)?.path).toBe('/dashboard');
    for (const bad of ['javascript:alert(1)', 'https://me:pw@a.com/', 'http://'])
      expect(readPath(bad, LOCAL)).toBeUndefined();
  });

  it('a repeated option is kept, every one of it, in both directions', () => {
    const link = `${LOCAL}/list?tag=a&tag=b&view=1#x`;
    const read = readPath(link, LOCAL);
    expect(read?.params).toEqual({});
    expect(linkOf(read as never, LOCAL)).toBe(link);
    expect(linkOf({ path: '/list?tag=a&tag=b', params: { p: '1 2' } }, LOCAL)).toBe(
      `${LOCAL}/list?tag=a&tag=b&p=1+2`
    );
  });
});
