import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import { createInMemoryLockManager } from '../../platform/locks';
import { TaggedDb } from '../db';
import { createSiteRegistry } from './registry';
import {
  deleteSiteRule,
  LOCAL_ONLY_KEY,
  loadSiteRules,
  MIRROR_KEY,
  retryLocalOnly,
  saveSiteRule,
} from './store';
import {
  InvalidSiteRuleError,
  MAX_RULE_BYTES,
  ruleItemBytes,
  type SiteRule,
  validateSiteRuleInput,
} from './types';

const rule = (id: string, pattern: string, extra: Partial<SiteRule> = {}): SiteRule => ({
  id,
  pattern,
  createdAt: 1,
  updatedAt: 1,
  ...extra,
});

describe('site rule storage: one item per rule in storage.sync', () => {
  it('writes each rule under site:<id> and reads them back', async () => {
    const api = createFakeChromeApi();
    await saveSiteRule(api, rule('a', 'a.com', { private: true }));
    await saveSiteRule(api, rule('b', 'b.com', { name: 'B' }));
    const all = await api.storage.sync.get();
    expect(Object.keys(all).sort()).toEqual(['site:a', 'site:b']);
    const loaded = await loadSiteRules(api);
    expect(loaded.rules.map((r) => r.id)).toEqual(['a', 'b']);
    expect(loaded.syncOk).toBe(true);
    expect(loaded.localOnly).toEqual([]);
  });

  it('does not touch other settings keys, and ignores them when reading', async () => {
    const api = createFakeChromeApi();
    await api.storage.sync.set({ 'tagged.settings': { shelf: { enabled: true } } });
    await saveSiteRule(api, rule('a', 'a.com'));
    expect((await api.storage.sync.get('tagged.settings'))['tagged.settings']).toEqual({
      shelf: { enabled: true },
    });
    expect((await loadSiteRules(api)).rules).toHaveLength(1);
  });

  it('validates each field on its own and keeps unknown keys', async () => {
    const api = createFakeChromeApi();
    await api.storage.sync.set({
      'site:a': {
        id: 'a',
        pattern: 'a.com',
        shelf: 'bogus',
        memory: 'keep-loaded',
        private: 'yes',
        defaultTags: ['ok', 7, ''],
        duplicates: { action: 'explode', match: 'exact' },
        createdAt: 'x',
        futureField: { n: 1 },
      },
      'site:bad': { id: 'bad', pattern: '' },
      'site:worse': 'nope',
    });
    const { rules, invalid } = await loadSiteRules(api);
    expect(invalid).toBe(2);
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      id: 'a',
      memory: 'keep-loaded',
      defaultTags: ['ok'],
      duplicates: { match: 'exact' },
      createdAt: 0,
      extra: { futureField: { n: 1 } },
    });
    expect(rules[0]?.shelf).toBeUndefined();
    expect(rules[0]?.private).toBeUndefined();
    // Writing it back keeps the unknown key.
    await saveSiteRule(api, { ...(rules[0] as SiteRule), name: 'A' });
    expect((await api.storage.sync.get('site:a'))['site:a']).toMatchObject({
      futureField: { n: 1 },
      name: 'A',
    });
  });

  it('round-trips the autoTags field and drops a corrupt one', async () => {
    const api = createFakeChromeApi();
    await api.storage.sync.set({
      'site:on': { id: 'on', pattern: 'github.com', autoTags: true, createdAt: 1, updatedAt: 1 },
      'site:bad': {
        id: 'bad',
        pattern: 'gitlab.com',
        autoTags: 'yes',
        createdAt: 1,
        updatedAt: 1,
      },
    });
    const { rules } = await loadSiteRules(api);
    expect(rules.find((r) => r.id === 'on')?.autoTags).toBe(true);
    expect(rules.find((r) => r.id === 'bad')?.autoTags).toBeUndefined();
    // Written back by the store, it survives (an edit to the built-in pack is a normal rule write).
    await saveSiteRule(api, { ...(rules.find((r) => r.id === 'on') as SiteRule), autoTags: false });
    expect(((await api.storage.sync.get('site:on'))['site:on'] as SiteRule).autoTags).toBe(false);
  });

  it('validates the autoTags field strictly on the way in', () => {
    expect(validateSiteRuleInput({ pattern: 'github.com', autoTags: true }).autoTags).toBe(true);
    expect(validateSiteRuleInput({ pattern: 'github.com' }).autoTags).toBeUndefined();
    for (const bad of ['yes', 1, null]) {
      expect(() => validateSiteRuleInput({ pattern: 'github.com', autoTags: bad })).toThrow(
        InvalidSiteRuleError
      );
    }
  });

  it('keeps a malformed rule that says private as a private-only rule, and drops an unusable pattern', async () => {
    const api = createFakeChromeApi();
    await api.storage.sync.set({
      // A bad id, but a usable pattern and private: true -> kept, private-only.
      'site:bad id!': {
        id: 'bad id!',
        pattern: 'secret.example',
        private: true,
        name: 'x'.repeat(500),
      },
      // A bad id and not private: nothing to protect, dropped and counted.
      'site:also bad!': { id: 'also bad!', pattern: 'meh.example', private: false },
      // A pattern past the caps (it came over sync): still enforced, matched linearly.
      'site:long': { id: 'long', pattern: `${'a*'.repeat(40)}b.example`, private: true },
      // An unusable pattern: dropped and counted.
      'site:nopat': { id: 'nopat', pattern: 'a b c', private: true },
    });
    const { rules, invalid } = await loadSiteRules(api);
    expect(invalid).toBe(2);
    expect(rules.map((r) => r.id).sort()).toEqual(['bad-badid', 'long']);
    const kept = rules.find((r) => r.id === 'bad-badid');
    expect(kept).toMatchObject({ pattern: 'secret.example', private: true });
    expect(kept?.name).toBeUndefined();
  });

  it('refuses a rule over the item size, writing nothing', async () => {
    const api = createFakeChromeApi();
    const huge = rule('a', 'a.com', {
      extra: { blob: 'x'.repeat(MAX_RULE_BYTES + 100) },
    });
    expect(ruleItemBytes(huge)).toBeGreaterThan(MAX_RULE_BYTES);
    await expect(saveSiteRule(api, huge)).rejects.toBeInstanceOf(InvalidSiteRuleError);
    expect(await api.storage.sync.get()).toEqual({});
  });

  it('a quota failure keeps the rule on this device and says it is not synced', async () => {
    const api = createFakeChromeApi();
    api.fake.failNext('storage.sync.set', 'Resource::kQuotaBytes quota exceeded');
    const saved = await saveSiteRule(api, rule('a', 'a.com', { private: true }));
    expect(saved).toEqual({ synced: false, error: expect.stringContaining('quota') });
    expect(await api.storage.sync.get()).toEqual({});
    const loaded = await loadSiteRules(api);
    expect(loaded.rules.map((r) => r.id)).toEqual(['a']);
    expect(loaded.rules[0]?.private).toBe(true);
    expect(loaded.localOnly).toEqual(['a']);
    // Retried later, it syncs and stops being local-only.
    expect(await retryLocalOnly(api)).toBe(0);
    expect(Object.keys(await api.storage.sync.get())).toEqual(['site:a']);
    expect((await loadSiteRules(api)).localOnly).toEqual([]);
    expect(await api.storage.local.get(LOCAL_ONLY_KEY)).toEqual({});
  });

  it('really hits the 512-item cap of the (fake) sync area and keeps the 513th local', async () => {
    const api = createFakeChromeApi();
    const results: boolean[] = [];
    for (let i = 0; i < 520; i += 1) {
      results.push((await saveSiteRule(api, rule(`r${i}`, `h${i}.example.com`))).synced);
    }
    expect(results.filter((s) => s).length).toBeLessThan(520);
    expect((await loadSiteRules(api)).rules).toHaveLength(520);
  });

  it('a local-only rule beats an older synced copy; a newer synced copy beats a stale local one', async () => {
    const api = createFakeChromeApi();
    await saveSiteRule(api, rule('a', 'a.com', { updatedAt: 5, name: 'synced' }));
    await api.storage.local.set({
      [LOCAL_ONLY_KEY]: { a: { ...rule('a', 'a.com', { updatedAt: 9, name: 'local' }) } },
    });
    expect((await loadSiteRules(api)).rules[0]?.name).toBe('local');
    await api.storage.local.set({
      [LOCAL_ONLY_KEY]: { a: { ...rule('a', 'a.com', { updatedAt: 2, name: 'stale' }) } },
    });
    expect((await loadSiteRules(api)).rules[0]?.name).toBe('synced');
  });

  it('a storage.sync read failure falls back to the mirror, so private rules stay in force', async () => {
    const api = createFakeChromeApi();
    await saveSiteRule(api, rule('a', 'a.com', { private: true }));
    await loadSiteRules(api); // writes the mirror
    expect(Object.keys(await api.storage.local.get(MIRROR_KEY))).toEqual([MIRROR_KEY]);
    api.fake.failNext('storage.sync.get', 'sync unavailable');
    const loaded = await loadSiteRules(api);
    expect(loaded.syncOk).toBe(false);
    expect(loaded.rules.map((r) => [r.id, r.private])).toEqual([['a', true]]);
  });

  it('deleting removes the synced and the local copy, and rejects (keeping the rule) on a sync failure', async () => {
    const api = createFakeChromeApi();
    await saveSiteRule(api, rule('a', 'a.com'));
    api.fake.failNext('storage.sync.remove', 'offline');
    await expect(deleteSiteRule(api, 'a')).rejects.toThrow('offline');
    expect((await loadSiteRules(api)).rules).toHaveLength(1);
    await deleteSiteRule(api, 'a');
    expect((await loadSiteRules(api)).rules).toHaveLength(0);
  });
});

describe('the registry', () => {
  function setup() {
    const api = createFakeChromeApi();
    const db = new TaggedDb(`t${Math.random()}`, { indexedDB: new IDBFactory(), IDBKeyRange });
    let n = 0;
    const registry = createSiteRegistry({
      api,
      db,
      locks: createInMemoryLockManager(),
      now: () => 1000 + n++,
      newId: () => `id${n++}`,
    });
    return { api, db, registry };
  }

  it('fails closed before the rules were read, and answers properly after', async () => {
    const { registry, api } = setup();
    await saveSiteRule(api, rule('p', 'secret.example', { private: true }));
    expect(registry.isPrivateUrl('https://anything.test/')).toBe(true); // not loaded: closed
    expect(registry.isPrivateUrl('chrome://settings')).toBe(false);
    await registry.ready();
    expect(registry.isPrivateUrl('https://secret.example/a')).toBe(true);
    expect(registry.isPrivateUrl('https://anything.test/')).toBe(false);
    expect(registry.isPrivateUrl(undefined)).toBe(false);
  });

  it('a private rule applies however long the URL is', async () => {
    const { registry } = setup();
    await registry.ready();
    await registry.create({ pattern: 'bank.example', private: true });
    const long = `?SAMLRequest=${'a'.repeat(20_000)}`;
    expect(registry.isPrivateUrl(`https://bank.example/sso${long}`)).toBe(true);
    expect(registry.isPrivateUrl(`https://public.example/sso${long}`)).toBe(false);
  });

  it('an http(s) URL that cannot be parsed counts as private; other schemes do not', async () => {
    const { registry } = setup();
    await registry.ready();
    for (const url of ['https://[bad', 'http://a b/', ' HTTPS://[bad', 'ht\ntp://[bad', 'https://'])
      expect(registry.isPrivateUrl(url), url).toBe(true);
    expect(registry.isPrivateUrl('file://[bad')).toBe(false);
    expect(registry.isPrivateUrl('not a url')).toBe(false);
  });

  it('create and update take effect at once and survive in sync storage', async () => {
    const { registry, api } = setup();
    await registry.ready();
    const created = await registry.create({ pattern: 'bank.example', private: true });
    expect(created.synced).toBe(true);
    expect(registry.isPrivateUrl('https://bank.example/login')).toBe(true);
    await registry.update(created.rule.id, { pattern: 'bank.example', private: false });
    expect(registry.isPrivateUrl('https://bank.example/login')).toBe(false);
    expect(Object.keys(await api.storage.sync.get())).toEqual([`site:${created.rule.id}`]);
  });

  it('a change from another device is applied before the next guard call', async () => {
    const { registry, api } = setup();
    await registry.ready();
    const seen = vi.fn();
    registry.subscribe();
    registry.onChange(seen);
    expect(registry.isPrivateUrl('https://other.example/')).toBe(false);
    // Another device writes a rule (the fake delivers storage.onChanged synchronously).
    await api.storage.sync.set({
      'site:r': { id: 'r', pattern: 'other.example', private: true, createdAt: 1, updatedAt: 1 },
    });
    expect(registry.isPrivateUrl('https://other.example/')).toBe(true);
    expect(seen).toHaveBeenCalledWith(['r']);
    await api.storage.sync.remove('site:r');
    expect(registry.isPrivateUrl('https://other.example/')).toBe(false);
  });

  it('a malformed private rule arriving from another device is kept; an unusable one is counted', async () => {
    const { registry, api } = setup();
    await registry.ready();
    registry.subscribe();
    await api.storage.sync.set({
      'site:bad id': { id: 'bad id', pattern: 'secret.example', private: true },
    });
    expect(registry.isPrivateUrl('https://secret.example/')).toBe(true);
    expect(registry.invalid()).toBe(0);
    await api.storage.sync.set({ 'site:junk': { id: 'junk', pattern: 'a b c', private: true } });
    expect(registry.invalid()).toBe(1);
    await api.storage.sync.remove('site:junk');
    expect(registry.invalid()).toBe(0);
  });

  it('a stored private rule past the pattern caps (from sync) is still enforced, without hanging', async () => {
    const { registry, api } = setup();
    await api.storage.sync.set({
      'site:long': {
        id: 'long',
        pattern: `${'a*'.repeat(40)}secret.example`,
        private: true,
        createdAt: 1,
        updatedAt: 1,
      },
    });
    await registry.ready();
    const start = performance.now();
    expect(registry.isPrivateUrl(`https://${'a'.repeat(50)}secret.example/`)).toBe(true);
    expect(registry.isPrivateUrl(`https://${'a'.repeat(200)}.example/`)).toBe(false);
    expect(performance.now() - start).toBeLessThan(100);
  });

  it('keeps a quota-failed rule enforced and reports it as local-only', async () => {
    const { registry, api } = setup();
    await registry.ready();
    api.fake.failNext('storage.sync.set', 'MAX_ITEMS quota exceeded');
    const created = await registry.create({ pattern: 'quota.example', private: true });
    expect(created.synced).toBe(false);
    expect(registry.localOnly()).toEqual([created.rule.id]);
    expect(registry.isPrivateUrl('https://quota.example/')).toBe(true);
    await registry.ready();
    expect(registry.isPrivateUrl('https://quota.example/')).toBe(true);
  });

  it('notes live in IndexedDB and are removed with the rule', async () => {
    const { registry, db } = setup();
    await registry.ready();
    const { rule: created } = await registry.create({ pattern: 'a.example' });
    await registry.setNote(created.id, 'why this rule exists');
    expect(await registry.getNote(created.id)).toBe('why this rule exists');
    expect(await registry.remove(created.id)).toBe(true);
    expect(await db.siteNotes.count()).toBe(0);
    expect(await registry.remove(created.id)).toBe(false);
  });

  it('update replaces editable fields and keeps unknown keys', async () => {
    const { registry, api } = setup();
    await api.storage.sync.set({
      'site:r': {
        id: 'r',
        pattern: 'a.example',
        name: 'old',
        shelf: 'fast',
        createdAt: 1,
        updatedAt: 1,
        future: 1,
      },
    });
    await registry.ready();
    await registry.update('r', { pattern: 'a.example', name: 'new' });
    const stored = (await api.storage.sync.get('site:r'))['site:r'] as Record<string, unknown>;
    expect(stored).toMatchObject({ name: 'new', future: 1 });
    expect(stored.shelf).toBeUndefined();
  });
});
