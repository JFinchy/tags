import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { releaseAllSites } from '../domain/calm/access';
import { PICKED_KEY, pauseExtensions } from '../domain/calm/extensions';
import { lightenPages } from '../domain/calm/pages';
import { createPerformanceRuntime } from '../domain/performance';
import { writeMeaningSettings } from '../domain/search/settings';
import { readPerformanceSettings, updatePerformanceSettings } from '../domain/settings';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { createSiteRegistry } from '../domain/sites';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 5, url: `${ORIGIN}/tagged.html` },
};
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };

let e: ShelfEnv;
let sites: ReturnType<typeof createSiteRegistry>;
let router: ReturnType<typeof createMessageRouter>;

beforeEach(async () => {
  e = makeShelfEnv();
  sites = createSiteRegistry({ api: e.api, db: e.db, locks: e.locks, now: e.deps.now });
  await sites.ready();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, locks: e.locks, now: e.deps.now, sites },
    { extensionId: ID, origin: ORIGIN }
  );
  await e.db.devEnvironments.put({
    id: 'env',
    label: 'local',
    origin: 'http://localhost:3000',
    createdAt: 1,
  });
});
// Written for the old interface, where the full page alone may do more.
beforeEach(() => e.api.storage.local.set({ [UI_NEXT_KEY]: false }));
afterEach(() => e.close());

const call = (op: string, args: unknown, sender: unknown = fullTab) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
const value = async (op: string, args: unknown) => {
  const r = await call(op, args);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as Record<string, any>;
};
const removals = () => e.api.fake.log.filter((x) => x.op === 'browsingData.remove');
const clear = { id: 'env', origin: 'http://localhost:3000', confirm: true };

describe('dev.clearSiteData', () => {
  it('clears that exact origin only, and never cookies', async () => {
    e.api.fake.setPermission('browsingData', true);
    expect(await value('dev.clearSiteData', clear)).toEqual({ status: 'cleared' });
    expect(removals()[0]?.detail).toEqual({
      options: { origins: ['http://localhost:3000'] },
      data: {
        cacheStorage: true,
        cache: true,
        fileSystems: true,
        indexedDB: true,
        localStorage: true,
        serviceWorkers: true,
      },
    });
    expect((await call('dev.clearSiteData', { ...clear, cookies: true })).ok).toBe(false);
    expect(removals()).toHaveLength(1);
  });

  it('needs the permission', async () => {
    expect(await value('dev.clearSiteData', clear)).toEqual({ status: 'denied' });
    expect(removals()).toEqual([]);
  });

  it.each([
    ['no confirmation', { ...clear, confirm: false }],
    ['a missing confirmation', { id: 'env', origin: clear.origin }],
    ['an extra field', { ...clear, since: 0 }],
  ])('refuses %s', async (_name, args) => {
    e.api.fake.setPermission('browsingData', true);
    expect((await call('dev.clearSiteData', args)).ok).toBe(false);
    expect(removals()).toEqual([]);
  });

  it.each([
    ['another origin', { ...clear, origin: 'https://example.com' }],
    ['an unknown environment', { ...clear, id: 'nope' }],
  ])('clears nothing for %s', async (_name, args) => {
    e.api.fake.setPermission('browsingData', true);
    expect(await value('dev.clearSiteData', args)).toEqual({ status: 'changed' });
    expect(removals()).toEqual([]);
  });

  it('is only for the Tagged tab', async () => {
    e.api.fake.setPermission('browsingData', true);
    // With access and something to pick, so only the sender policy can refuse.
    e.api.fake.setPermission('management', true);
    e.api.fake.setExtensions([{ id: 'heavy' }, { id: 'tagged.test' }]);
    expect((await call('dev.clearSiteData', clear, popup)).ok).toBe(false);
    expect((await call('calm.pick', { ids: [] }, popup)).ok).toBe(false);
    expect((await call('calm.extensions', {}, popup)).ok).toBe(false);
    expect((await call('calm.pick', { ids: ['heavy'] }, popup)).ok).toBe(false);
    expect(await e.api.storage.local.get(PICKED_KEY)).toEqual({});
    expect(removals()).toEqual([]);
  });
});

describe('calm.*', () => {
  beforeEach(() => {
    e.api.fake.setExtensions([
      { id: 'heavy', name: 'Heavy' },
      { id: 'policy', installType: 'admin' },
      { id: 'tagged.test' },
    ]);
  });

  it('lists nothing without access', async () => {
    expect(await value('calm.extensions', {})).toEqual({
      granted: false,
      extensions: [],
      paused: 0,
    });
  });

  it('lists and keeps only extensions that may be paused', async () => {
    e.api.fake.setPermission('management', true);
    expect(await value('calm.pick', { ids: ['heavy', 'policy', 'tagged.test', 'gone'] })).toEqual({
      picked: ['heavy'],
    });
    expect((await e.api.storage.local.get(PICKED_KEY))[PICKED_KEY]).toEqual(['heavy']);
    expect((await value('calm.extensions', {})).extensions).toEqual([
      { id: 'heavy', name: 'Heavy', enabled: true, picked: true, paused: false },
    ]);
  });
});

describe('calm.resume', () => {
  beforeEach(async () => {
    e.api.fake.setExtensions([{ id: 'heavy' }, { id: 'tagged.test' }]);
    e.api.fake.setPermission('management', true);
    await updatePerformanceSettings(e.api, { lowPower: { pauseExtensions: true } });
    await value('calm.pick', { ids: ['heavy'] });
    await pauseExtensions(e.api);
  });

  it('turns paused extensions on now, and they stay on for the rest of low power', async () => {
    expect(e.api.fake.extensionEnabled('heavy')).toBe(false);
    expect(await value('calm.resume', {})).toEqual({ paused: 0 });
    await pauseExtensions(e.api);
    expect(e.api.fake.extensionEnabled('heavy')).toBe(true);
  });

  it('reports what it could not turn on', async () => {
    e.api.fake.failNext('management.setEnabled');
    expect(await value('calm.resume', {})).toEqual({ paused: 1 });
  });

  it('is only for the Tagged tab', async () => {
    expect((await call('calm.resume', {}, popup)).ok).toBe(false);
    expect(e.api.fake.extensionEnabled('heavy')).toBe(false);
  });
});

describe('access.removeAllSites', () => {
  const held = () => e.api.permissions.contains({ origins: ['<all_urls>'] });
  const lightened = async () => {
    const tab = e.api.fake.addTab({ url: 'https://b.test/', active: false });
    e.api.fake.setPermission('<all_urls>', true);
    await updatePerformanceSettings(e.api, { lowPower: { lightenPages: true } });
    await lightenPages({ api: e.api, sites, now: e.deps.now }, new Set());
    return tab;
  };

  it('turns off the features that use it, undoes pages first, then removes it', async () => {
    const tab = await lightened();
    let cssAtRemoval: string[] | undefined;
    const remove = e.api.permissions.remove;
    vi.spyOn(e.api.permissions, 'remove').mockImplementation((request) => {
      cssAtRemoval = e.api.fake.insertedCss(tab.id);
      return remove(request);
    });
    expect(await value('access.removeAllSites', {})).toEqual({ removed: true });
    expect(cssAtRemoval).toEqual([]);
    expect(await held()).toBe(false);
    expect((await readPerformanceSettings(e.api)).settings.lowPower.lightenPages).toBe(false);
  });

  it('switching lightening off gives the access back, after undoing pages', async () => {
    const tab = await lightened();
    router = createMessageRouter(
      {
        api: e.api,
        db: e.db,
        mru: e.mru,
        locks: e.locks,
        now: e.deps.now,
        sites,
        performance: createPerformanceRuntime({
          api: e.api,
          db: e.db,
          mru: e.mru,
          locks: e.locks,
          sites,
          now: e.deps.now,
        }),
      },
      { extensionId: ID, origin: ORIGIN }
    );
    await value('performance.set', { patch: { lowPower: { lightenPages: false } } });
    expect(e.api.fake.insertedCss(tab.id)).toEqual([]);
    expect(await held()).toBe(false);
  });

  it('keeps the access when lightening goes off while page indexing still uses it', async () => {
    await lightened();
    await writeMeaningSettings(e.api, { enabled: true, indexAll: true });
    await updatePerformanceSettings(e.api, { lowPower: { lightenPages: false } });
    expect(await releaseAllSites({ api: e.api, locks: e.locks })).toBe(false);
    expect(await held()).toBe(true);
  });

  it('is only for the Tagged tab', async () => {
    await lightened();
    expect((await call('access.removeAllSites', {}, popup)).ok).toBe(false);
    expect(await held()).toBe(true);
  });
});

describe('back-to-home', () => {
  it('is offered for a pinned tab away from home, and navigates it only when run', async () => {
    await value('sites.save', { rule: { pattern: 'mail.test', homeUrl: '/inbox' } });
    const tab = e.api.fake.addTab({ url: 'https://mail.test/x', pinned: true, active: true });
    const ids = async () =>
      (await value('commands.list', { filter: 'home' })).commands.map((c: { id: string }) => c.id);
    expect(await ids()).toContain('back-to-home');
    expect((await e.api.tabs.get(tab.id)).url).toBe('https://mail.test/x');
    await call('commands.run', { id: 'back-to-home' }, popup);
    const after = await e.api.tabs.get(tab.id);
    expect(after.pendingUrl ?? after.url).toBe('https://mail.test/inbox');
  });
});

describe('sites.clearData', () => {
  const ask = { origin: 'https://shop.test:8443', confirm: true };
  const labels = async () => (await e.db.history.toArray()).map((h) => h.label);

  it('clears any site’s exact address, and never cookies', async () => {
    e.api.fake.setPermission('browsingData', true);
    expect(await value('sites.clearData', ask)).toEqual({ status: 'cleared' });
    expect(removals()[0]?.detail).toEqual({
      options: { origins: ['https://shop.test:8443'] },
      data: {
        cacheStorage: true,
        cache: true,
        fileSystems: true,
        indexedDB: true,
        localStorage: true,
        serviceWorkers: true,
      },
    });
    expect(await labels()).toEqual(['Cleared the data of https://shop.test:8443']);
    expect((await call('sites.clearData', { ...ask, cookies: true })).ok).toBe(false);
    expect(removals()).toHaveLength(1);
  });

  it.each([
    ['a path', 'https://shop.test/x'],
    ['a slash at the end', 'https://shop.test/'],
    ['a whole domain', 'https://*.shop.test'],
    ['sign-in details', 'https://me:pw@shop.test'],
    ['no scheme', 'shop.test'],
    ['a file', 'file:///x'],
    ['one of Chrome’s own pages', 'chrome://settings'],
  ])('refuses %s', async (_name, origin) => {
    e.api.fake.setPermission('browsingData', true);
    expect((await call('sites.clearData', { origin, confirm: true })).ok).toBe(false);
    expect(removals()).toEqual([]);
  });

  it('needs the permission, the confirmation, and the full page', async () => {
    expect(await value('sites.clearData', ask)).toEqual({ status: 'denied' });
    e.api.fake.setPermission('browsingData', true);
    expect((await call('sites.clearData', { ...ask, confirm: false })).ok).toBe(false);
    expect((await call('sites.clearData', ask, popup)).ok).toBe(false);
    expect(removals()).toEqual([]);
  });

  it('never writes a private site’s name into History', async () => {
    e.api.fake.setPermission('browsingData', true);
    await sites.create({ pattern: 'shop.test', private: true });
    expect(await value('sites.clearData', ask)).toEqual({ status: 'cleared' });
    expect(JSON.stringify(await e.db.history.toArray())).not.toContain('shop.test');
  });
});
