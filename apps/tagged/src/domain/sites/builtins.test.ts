import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import { createInMemoryLockManager } from '../../platform/locks';
import { TaggedDb } from '../db';
import { AUTO_TAGS_RULE_ID, BUILTIN_SITE_RULE, isBuiltinSiteRule } from './builtins';
import { createSiteRegistry } from './registry';
import { DEFAULT_SITE_SETTINGS } from './settings';

/**
 * The built-in Sites rule pack (§7.17 auto-tags, §7.10 "editable like any rule"). Decision:
 * the pack is VISIBLE and EDITABLE but NOT DELETABLE — one built-in rule, `*.*`, whose
 * `autoTags: true` switches work-object auto-tags on for every dotted host; the recogniser
 * decides the actual tags per URL. Edits persist as a normal `site:<id>` rule and win over the
 * code default; a delete request is refused, so the pack can never quietly disappear.
 */

let seq = 0;
async function freshRegistry() {
  const api = createFakeChromeApi();
  const db = new TaggedDb(`b${++seq}`, { indexedDB: new IDBFactory(), IDBKeyRange });
  const sites = createSiteRegistry({
    api,
    db,
    locks: createInMemoryLockManager(),
    now: () => 1000,
  });
  await sites.ready();
  return { api, db, sites };
}

describe('the built-in auto-tags rule pack', () => {
  it('is present in an empty store with autoTags on', async () => {
    const { db, sites } = await freshRegistry();
    const rule = sites.rules().find((r) => r.id === AUTO_TAGS_RULE_ID);
    expect(rule).toMatchObject({
      id: AUTO_TAGS_RULE_ID,
      pattern: '*.*',
      autoTags: true,
      createdAt: 0,
    });
    expect(isBuiltinSiteRule(AUTO_TAGS_RULE_ID)).toBe(true);
    expect(isBuiltinSiteRule('some-user-rule')).toBe(false);
    expect(BUILTIN_SITE_RULE.id).toBe(AUTO_TAGS_RULE_ID);
    db.close();
  });

  it('gives provider hosts the pack’s explicit true; single-label hosts keep the default on', async () => {
    const { db, sites } = await freshRegistry();
    expect(sites.resolve('https://github.com/a/b/pull/1').fields.autoTags).toBe(true);
    expect(sites.resolve('https://gitlab.com/g/p/-/merge_requests/1').fields.autoTags).toBe(true);
    // §7.9 defaults auto-tags ON, so a first-run stash works even where `*.*` does not match
    // (localhost has no dot): the default carries it, and the Developer toggle is the master.
    expect(sites.resolve('http://localhost:3000/invoices/482').fields.autoTags).toBe(true);
    // Editing the pack off opts out every dotted host — and only those; that is what `*.*` is.
    await sites.update(AUTO_TAGS_RULE_ID, { pattern: '*.*', autoTags: false });
    expect(sites.resolve('https://github.com/a/b/pull/1').fields.autoTags).toBe(false);
    expect(sites.resolve('http://localhost:3000/invoices/482').fields.autoTags).toBe(true);
    db.close();
  });

  it('is visible but not deletable', async () => {
    const { api, db, sites } = await freshRegistry();
    expect(await sites.remove(AUTO_TAGS_RULE_ID)).toBe(false);
    expect(sites.rules().find((r) => r.id === AUTO_TAGS_RULE_ID)).toBeDefined();
    expect(await api.storage.sync.get()).toEqual({}); // nothing was written either
    db.close();
  });

  it('is editable like any rule, and the edit is honoured', async () => {
    const { api, db, sites } = await freshRegistry();
    const updated = await sites.update(AUTO_TAGS_RULE_ID, {
      pattern: '*.*',
      name: 'My auto-tags',
      autoTags: false,
    });
    expect(updated?.rule).toMatchObject({ name: 'My auto-tags', autoTags: false });
    expect(updated?.synced).toBe(true);
    expect(sites.resolve('https://github.com/a/b/pull/1').fields.autoTags).toBe(false);
    expect(
      (await api.storage.sync.get('site:builtin-auto-tags'))['site:builtin-auto-tags']
    ).toMatchObject({
      autoTags: false,
      name: 'My auto-tags',
    });
    db.close();
  });

  it('the edit survives a reload (a stored rule beats the code default)', async () => {
    const { api, db, sites } = await freshRegistry();
    await sites.update(AUTO_TAGS_RULE_ID, { pattern: '*.*', autoTags: false });
    db.close();
    const db2 = new TaggedDb(`b${++seq}`, { indexedDB: new IDBFactory(), IDBKeyRange });
    const second = createSiteRegistry({
      api,
      db: db2,
      locks: createInMemoryLockManager(),
      now: () => 1000,
    });
    await second.ready();
    expect(second.resolve('https://github.com/a/b/pull/1').fields.autoTags).toBe(false);
    db2.close();
  });

  it('a user rule that is more specific can still opt a site out', async () => {
    const { db, sites } = await freshRegistry();
    await sites.create({ pattern: 'github.com/ledger', autoTags: false });
    expect(sites.resolve('https://github.com/ledger/ledger/pull/1').fields.autoTags).toBe(false);
    expect(sites.resolve('https://github.com/other/repo/pull/1').fields.autoTags).toBe(true);
    db.close();
  });

  it('the pack is the source of defaultTags only through autoTags: a plain rule is untouched', async () => {
    const { db, sites } = await freshRegistry();
    const resolution = sites.resolve('https://example.com/page', DEFAULT_SITE_SETTINGS);
    expect(resolution.fields.defaultTags).toEqual([]);
    expect(resolution.fields.autoTags).toBe(true); // dotted host, pack on
    db.close();
  });

  it('a removal from another device cannot lose the pack: the next load re-injects it', async () => {
    const { api, db, sites } = await freshRegistry();
    await sites.update(AUTO_TAGS_RULE_ID, { pattern: '*.*', autoTags: false });
    // Wipe the settings wholesale, the way a reset or an older build would.
    await api.storage.sync.remove('site:builtin-auto-tags');
    sites.invalidate();
    await sites.ready();
    const rule = sites.rules().find((r) => r.id === AUTO_TAGS_RULE_ID);
    expect(rule?.autoTags).toBe(true);
    db.close();
  });
});
