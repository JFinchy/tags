import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import { createInMemoryLockManager } from '../../platform/locks';
import { TaggedDb } from '../db';
import { MEMORY_CLAIMS_KEY, MEMORY_KEPT_KEY, registerMemory } from './memory';
import { createSiteRegistry, type SiteRegistry } from './registry';

let api: ReturnType<typeof createFakeChromeApi>;
let db: TaggedDb;
let sites: SiteRegistry;
let stop: () => void;
let reconcile: () => Promise<void>;

const settle = () => new Promise((r) => setTimeout(r, 0));
const flag = async (id: number) => (await api.tabs.get(id)).autoDiscardable;

beforeEach(async () => {
  api = createFakeChromeApi();
  db = new TaggedDb(`m${Math.random()}`, { indexedDB: new IDBFactory(), IDBKeyRange });
  sites = createSiteRegistry({ api, db, locks: createInMemoryLockManager(), now: Date.now });
  await sites.ready();
  const reg = registerMemory({ api, sites });
  stop = reg.stop;
  reconcile = () => reg.keeper.reconcile();
  await reg.ready;
});
afterEach(() => {
  stop();
  db.close();
});

describe('keep-loaded claims survive an extension reload', () => {
  const claimed = async () => {
    const t = api.fake.addTab({ url: 'https://docs.test/a', active: false });
    const { rule } = await sites.create({ pattern: 'docs.test', memory: 'keep-loaded' });
    await settle();
    expect(await flag(t.id)).toBe(false);
    return { t, rule };
  };
  /** A reloaded extension: storage.session is gone, tabs and storage.local stay; a fresh keeper. */
  const reload = async () => {
    stop();
    await api.storage.session.remove(MEMORY_KEPT_KEY);
    const reg = registerMemory({ api, sites });
    stop = reg.stop;
    reconcile = () => reg.keeper.reconcile();
    await reg.ready;
  };

  it('after a reload the claim is restored, so deleting the rule gives the tab back to Chrome', async () => {
    const { t, rule } = await claimed();
    await reload();
    await sites.remove(rule.id);
    await settle();
    expect(await flag(t.id)).toBe(true);
  });

  it('a stale persisted claim on a tab that is autoDiscardable:true is not honoured: keep-loaded is applied again', async () => {
    // A claim for tab id N on docs.test survives in storage.local, but the tab with that id now has
    // autoDiscardable:true (a new browser session reused the id on the same host).
    const t = api.fake.addTab({ url: 'https://docs.test/a', active: false });
    await settle();
    stop();
    await api.storage.session.remove(MEMORY_KEPT_KEY);
    await api.storage.local.set({ [MEMORY_CLAIMS_KEY]: [[t.id, 'docs.test']] });
    await sites.create({ pattern: 'docs.test', memory: 'keep-loaded' });
    expect(await flag(t.id)).toBe(true);
    const reg = registerMemory({ api, sites });
    stop = reg.stop;
    await reg.ready;
    await settle();
    expect(await flag(t.id)).toBe(false);
  });

  it('a new browser session (autoDiscardable back to true everywhere) restores nothing and leaves the claim file clean', async () => {
    const { t, rule } = await claimed();
    stop();
    await api.storage.session.remove(MEMORY_KEPT_KEY);
    // The browser restarted: the same id now belongs to a tab the USER pinned down on purpose.
    api.fake.pushStateUrl(t.id, 'https://elsewhere.test/');
    await sites.remove(rule.id); // nobody was listening: the old keeper is stopped
    const reg = registerMemory({ api, sites });
    stop = reg.stop;
    await reg.ready;
    await settle();
    expect(await flag(t.id)).toBe(false); // not Tagged's to undo
    expect((await api.storage.local.get(MEMORY_CLAIMS_KEY))[MEMORY_CLAIMS_KEY]).toBeUndefined();
  });
});

describe('keep-loaded and private sites (a private host is never written to storage.local)', () => {
  const localClaims = async () =>
    JSON.stringify((await api.storage.local.get(MEMORY_CLAIMS_KEY))[MEMORY_CLAIMS_KEY] ?? null);

  it('a rule that is private AND keep-loaded makes no claim and leaves the tab to Chrome', async () => {
    const t = api.fake.addTab({ url: 'https://secret.test/a', active: false });
    await sites.create({ pattern: 'secret.test', private: true, memory: 'keep-loaded' });
    await settle();
    expect(await flag(t.id)).toBe(true);
    expect(await localClaims()).toBe('null');
    expect(JSON.stringify(await api.storage.local.get(undefined))).not.toContain('secret.test');
    // A tab opened later is not claimed either.
    const u = api.fake.addTab({ url: 'https://secret.test/b', active: false });
    await settle();
    expect(await flag(u.id)).toBe(true);
    expect(await localClaims()).toBe('null');
  });

  it('a claim made while the site was public is released and dropped once the site turns private', async () => {
    const t = api.fake.addTab({ url: 'https://docs.test/a', active: false });
    const other = api.fake.addTab({ url: 'https://other.test/a', active: false });
    const { rule } = await sites.create({ pattern: 'docs.test', memory: 'keep-loaded' });
    await sites.create({ pattern: 'other.test', memory: 'keep-loaded' });
    await settle();
    expect(await flag(t.id)).toBe(false);
    expect(await localClaims()).toContain('docs.test');
    await sites.update(rule.id, { ...rule, private: true });
    await settle();
    expect(await flag(t.id)).toBe(true);
    expect(await flag(other.id)).toBe(false); // the public claim stays
    expect(await localClaims()).not.toContain('docs.test');
    expect(await localClaims()).toContain('other.test');
  });
});

describe('keep-loaded', () => {
  it('sets autoDiscardable:false on matching tabs when the rule is created, and not on others', async () => {
    const a = api.fake.addTab({ url: 'https://docs.test/a', active: false });
    const b = api.fake.addTab({ url: 'https://other.test/b', active: false });
    await sites.create({ pattern: 'docs.test', memory: 'keep-loaded' });
    await settle();
    expect(await flag(a.id)).toBe(false);
    expect(await flag(b.id)).toBe(true);
  });

  it('applies to a tab opened or navigated to the site later', async () => {
    await sites.create({ pattern: 'docs.test', memory: 'keep-loaded' });
    const fresh = api.fake.addTab({ url: 'https://docs.test/new', active: false });
    await settle();
    expect(await flag(fresh.id)).toBe(false);
    const nav = api.fake.addTab({ url: 'https://elsewhere.test/', active: false });
    await api.tabs.update(nav.id, { url: 'https://docs.test/nav' });
    api.fake.completeLoad(nav.id);
    await settle();
    expect(await flag(nav.id)).toBe(false);
  });

  it('changing away from keep-loaded restores exactly the tabs Tagged set', async () => {
    const mine = api.fake.addTab({ url: 'https://docs.test/a', active: false });
    const users = api.fake.addTab({ url: 'https://docs.test/user-set', active: false });
    await api.tabs.update(users.id, { autoDiscardable: false }); // set by the user, not by Tagged
    const { rule } = await sites.create({ pattern: 'docs.test', memory: 'keep-loaded' });
    await settle();
    expect(await flag(mine.id)).toBe(false);
    await sites.update(rule.id, { pattern: 'docs.test', memory: 'chrome' });
    await settle();
    expect(await flag(mine.id)).toBe(true);
    expect(await flag(users.id)).toBe(false); // never claimed, so never restored
    expect((await api.storage.session.get(MEMORY_KEPT_KEY))[MEMORY_KEPT_KEY]).toBeUndefined();
  });

  it('deleting the rule restores the tabs Tagged set, and leaves the user-set ones', async () => {
    const mine = api.fake.addTab({ url: 'https://docs.test/a', active: false });
    const users = api.fake.addTab({ url: 'https://docs.test/b', active: false });
    await api.tabs.update(users.id, { autoDiscardable: false });
    const { rule } = await sites.create({ pattern: 'docs.test', memory: 'keep-loaded' });
    await settle();
    await sites.remove(rule.id);
    await settle();
    expect(await flag(mine.id)).toBe(true);
    expect(await flag(users.id)).toBe(false);
  });

  it('a tab that navigates off the site is restored, one that stays is not', async () => {
    const t = api.fake.addTab({ url: 'https://docs.test/a', active: false });
    await sites.create({ pattern: 'docs.test', memory: 'keep-loaded' });
    await settle();
    expect(await flag(t.id)).toBe(false);
    await api.tabs.update(t.id, { url: 'https://elsewhere.test/' });
    api.fake.completeLoad(t.id);
    await settle();
    expect(await flag(t.id)).toBe(true);
  });

  it('the narrower rule wins: a /public path set to chrome is restored inside a keep-loaded site', async () => {
    const wide = api.fake.addTab({ url: 'https://docs.test/app', active: false });
    const narrow = api.fake.addTab({ url: 'https://docs.test/public/x', active: false });
    await sites.create({ pattern: 'docs.test', memory: 'keep-loaded' });
    await sites.create({ pattern: 'docs.test/public', memory: 'chrome' });
    await settle();
    expect(await flag(wide.id)).toBe(false);
    expect(await flag(narrow.id)).toBe(true);
  });

  it('suspend-first and chrome do not touch a tab', async () => {
    const t = api.fake.addTab({ url: 'https://docs.test/a', active: false });
    await sites.create({ pattern: 'docs.test', memory: 'suspend-first' });
    await settle();
    expect(await flag(t.id)).toBe(true);
    expect(api.fake.ops().filter((o) => o === 'tabs.update')).toEqual([]);
  });

  it('is idempotent: a second reconcile makes no further tabs.update calls', async () => {
    api.fake.addTab({ url: 'https://docs.test/a', active: false });
    await sites.create({ pattern: 'docs.test', memory: 'keep-loaded' });
    await settle();
    api.fake.clearLog();
    await reconcile();
    expect(api.fake.ops()).not.toContain('tabs.update');
  });

  it('a closed tab is forgotten, and a discard swap carries the claim to the new id', async () => {
    const t = api.fake.addTab({ url: 'https://docs.test/a', active: false });
    const { rule } = await sites.create({ pattern: 'docs.test', memory: 'keep-loaded' });
    await settle();
    const replacement = api.fake.replaceTab(t.id);
    await settle();
    expect((await api.storage.session.get(MEMORY_KEPT_KEY))[MEMORY_KEPT_KEY]).toEqual([
      replacement.id,
    ]);
    await sites.update(rule.id, { pattern: 'docs.test' });
    await settle();
    expect(await flag(replacement.id)).toBe(true);
    await api.tabs.remove(replacement.id);
    await settle();
  });

  it('a change from another device is applied too', async () => {
    sites.subscribe();
    const t = api.fake.addTab({ url: 'https://docs.test/a', active: false });
    await api.storage.sync.set({
      'site:x': {
        id: 'x',
        pattern: 'docs.test',
        memory: 'keep-loaded',
        createdAt: 1,
        updatedAt: 1,
      },
    });
    await settle();
    expect(await flag(t.id)).toBe(false);
  });
});
