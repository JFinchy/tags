import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { TaggedDb } from '../db';
import { createSiteRegistry } from '../sites';
import { loadSiteRules } from '../sites/store';
import { buildExport, importExport, parseExport } from './index';

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.close());

const deps = () => ({ api: e.api, db: e.db, locks: e.locks, now: e.now, sites: e.sites });
const exportJson = async () =>
  (
    await buildExport(e.api, e.db, {
      now: () => 1_700_000_000_000,
      appVersion: '0.0.1',
      sites: e.sites,
    })
  ).json;
const registry = () => createSiteRegistry({ api: e.api, db: e.db, locks: e.locks, now: e.now });
const fileWith = (sites: unknown) =>
  JSON.stringify({
    format: 'tagged-export',
    version: 1,
    exportedAt: 1,
    app: { version: '0' },
    settings: {},
    tags: [],
    pages: [],
    stashedGroups: [],
    retrievalWeeks: {},
    sites,
  });

describe('export and import of site rules', () => {
  it('carries where a rule opens, its home address and open beside', async () => {
    const r = registry();
    await r.ready();
    await r.create({
      pattern: 'mail.test',
      openIn: 'group:read',
      homeUrl: '/inbox',
      openBeside: true,
    });
    const json = await exportJson();
    const other = makeEnv();
    try {
      await importExport(
        { api: other.api, db: other.db, locks: other.locks, now: other.now, sites: other.sites },
        json,
        { includeSettings: true }
      );
      const [got] = other.sites.rules().filter((x) => x.pattern === 'mail.test');
      expect(got).toMatchObject({ openIn: 'group:read', homeUrl: '/inbox', openBeside: true });
    } finally {
      other.close();
    }
  });

  it('round-trips rules and descriptions through a second, empty world (settings ticked)', async () => {
    const r = registry();
    await r.ready();
    const a = await r.create({
      pattern: 'docs.test/guide',
      name: 'Docs',
      defaultTags: ['docs'],
      duplicates: { action: 'jump', match: 'exact' },
      shelf: 'slow',
      memory: 'keep-loaded',
    });
    await r.setNote(a.rule.id, 'Reference material');
    await r.create({ pattern: 'secret.test', private: true });
    const json = await exportJson();
    expect(JSON.parse(json).version).toBe(1); // additive: the version did not need to change

    const other = makeEnv();
    const report = await importExport(
      { api: other.api, db: other.db, locks: other.locks, now: other.now, sites: other.sites },
      json,
      { includeSettings: true }
    );
    // `jump` closes a tab, so no file brings it (`closers.test.ts`).
    expect(report).toMatchObject({ ok: true, sitesAdded: 2, rulesLimited: 1 });
    const { rules } = await loadSiteRules(other.api);
    const docs = rules.find((x) => x.pattern === 'docs.test/guide');
    expect(docs).toMatchObject({
      name: 'Docs',
      defaultTags: ['docs'],
      duplicates: { match: 'exact' },
      shelf: 'slow',
      memory: 'keep-loaded',
    });
    expect(docs?.duplicates?.action).toBeUndefined();
    expect(docs?.id).not.toBe(a.rule.id); // ids are regenerated
    expect((await other.db.siteNotes.get(docs?.id ?? ''))?.description).toBe('Reference material');
    expect(rules.find((x) => x.pattern === 'secret.test')?.private).toBe(true);
    other.close();
  });

  it('without "import settings", only private rules come in, stripped to the privacy flag', async () => {
    const r = registry();
    await r.ready();
    await r.create({ pattern: 'docs.test', shelf: 'never', defaultTags: ['x'] });
    await r.create({ pattern: 'secret.test', name: 'S', private: true, shelf: 'fast' });
    const other = makeEnv();
    const report = await importExport(
      { api: other.api, db: other.db, locks: other.locks, now: other.now, sites: other.sites },
      await exportJson(),
      { includeSettings: false }
    );
    expect(report).toMatchObject({ ok: true, sitesAdded: 1 });
    const { rules } = await loadSiteRules(other.api);
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ pattern: 'secret.test', name: 'S', private: true });
    expect(rules[0]?.shelf).toBeUndefined();
    other.close();
  });

  it('a v1 file with no sites field imports exactly as before', async () => {
    const report = await importExport(deps(), fileWith(undefined), { includeSettings: true });
    expect(report).toMatchObject({ ok: true, sitesAdded: 0 });
    expect(JSON.parse(fileWith(undefined)).sites).toBeUndefined();
  });

  it('a rule whose pattern exists here is kept as it is; invalid rows are counted and skipped', async () => {
    const r = registry();
    await r.ready();
    await r.create({ pattern: 'docs.test', shelf: 'never' });
    const report = await importExport(
      deps(),
      fileWith([
        { pattern: 'docs.test', shelf: 'fast' },
        { pattern: '', shelf: 'fast' },
        { pattern: 'ok.test', shelf: 'bogus' },
        'junk',
        { pattern: 'ok.test', shelf: 'fast' },
        { pattern: 'ok.test', shelf: 'slow' },
        { pattern: 'big.test', description: 'x'.repeat(6000) },
      ]),
      { includeSettings: true }
    );
    expect(report).toMatchObject({ ok: true, sitesAdded: 1 });
    if (!report.ok) return;
    expect(report.rejected.sites).toBe(5);
    const { rules } = await loadSiteRules(e.api);
    expect(rules.find((x) => x.pattern === 'docs.test')?.shelf).toBe('never');
    expect(rules.find((x) => x.pattern === 'ok.test')?.shelf).toBe('fast');
  });

  it('parseExport rejects a non-array sites field without failing the whole file', () => {
    const parsed = parseExport(fileWith({ not: 'an array' }), () => 'blue');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.data.rejected.sites).toBe(1);
  });

  it('an empty database exports no sites key', async () => {
    const db = new TaggedDb(`t-${Math.random()}`, { indexedDB: new IDBFactory(), IDBKeyRange });
    const out = await buildExport(e.api, db, { now: () => 1, appVersion: '0', sites: e.sites });
    expect(JSON.parse(out.json).sites).toBeUndefined();
    db.close();
  });

  const pageRow = (url: string, extra: object = {}) => ({
    key: url,
    url,
    title: url,
    tagIds: [] as string[],
    note: 'my note',
    createdAt: 1,
    updatedAt: 1,
    retrievals: 0,
    ...extra,
  });

  it('export leaves out pages and group entries of private sites, but keeps the rows and the rules', async () => {
    await e.sites.ready();
    await e.db.pages.bulkPut([
      pageRow('https://secret.test/inbox'),
      pageRow('https://public.test/a'),
    ]);
    await e.db.stashedGroups.bulkPut([
      {
        id: 'g1',
        title: 'Mixed',
        color: 'blue',
        pageKeys: ['https://secret.test/inbox', 'https://public.test/a'],
        stashedAt: 1,
      },
      {
        id: 'g2',
        title: 'Only secret',
        color: 'blue',
        pageKeys: ['https://secret.test/inbox'],
        stashedAt: 1,
      },
    ]);
    // The site became private AFTER the pages were saved: they stay, hidden, and leave the export.
    await e.sites.create({ pattern: 'secret.test', private: true });
    const out = await buildExport(e.api, e.db, { now: () => 1, appVersion: '0', sites: e.sites });
    expect(out.json).not.toContain('secret.test/inbox');
    expect(out.json).toContain('public.test/a');
    const file = JSON.parse(out.json);
    expect(file.stashedGroups).toEqual([
      expect.objectContaining({ id: 'g1', pageKeys: ['https://public.test/a'] }),
    ]);
    expect(file.sites).toEqual([
      expect.objectContaining({ pattern: 'secret.test', private: true }),
    ]);
    expect(out.counts).toMatchObject({ pages: 1, stashedGroups: 1 });
    expect(await e.db.pages.get('https://secret.test/inbox')).toBeDefined(); // not deleted
  });

  it('a sync failure during import leaves the private rule enforced at once, and rules go in before pages', async () => {
    const other = makeEnv();
    try {
      const json = JSON.stringify({
        format: 'tagged-export',
        version: 1,
        exportedAt: 1,
        app: { version: '0' },
        settings: {},
        tags: [],
        pages: [],
        stashedGroups: [],
        retrievalWeeks: {},
        sites: [
          { pattern: 'secret.test', private: true, createdAt: 1, updatedAt: 1 },
          { pattern: `${'a*'.repeat(20)}.test`, private: true, createdAt: 1, updatedAt: 1 },
        ],
      });
      await other.sites.ready();
      other.api.fake.failNext('storage.sync.set', 'MAX_ITEMS quota exceeded');
      // The pages step blows up: the rules must already be in force.
      vi.spyOn(other.db, 'transaction').mockRejectedValue(new Error('disk full'));
      await expect(
        importExport(
          { api: other.api, db: other.db, locks: other.locks, now: other.now, sites: other.sites },
          json,
          { includeSettings: false }
        )
      ).rejects.toThrow('disk full');
      expect(other.sites.isPrivateUrl('https://secret.test/x')).toBe(true);
      expect(other.sites.localOnly()).toHaveLength(1);
    } finally {
      vi.restoreAllMocks();
      other.close();
    }
  });

  it('rejects a site pattern over the caps at import and counts it', () => {
    const parsed = parseExport(
      fileWith([
        { pattern: 'ok.test', createdAt: 1, updatedAt: 1 },
        { pattern: `${'a*'.repeat(40)}.test`, createdAt: 1, updatedAt: 1 },
        { pattern: `${'a'.repeat(600)}.test`, createdAt: 1, updatedAt: 1 },
      ]),
      () => 'blue'
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.sites).toHaveLength(1);
      expect(parsed.data.rejected.sites).toBe(2);
    }
  });
});

describe('importing the built-in rule', () => {
  const builtin = async () => e.sites.rules().find((r) => r.pattern === '*.*');
  const file = () =>
    fileWith([
      { pattern: '*.*', autoTags: true, shelf: 'slow', description: 'from file', updatedAt: 5 },
    ]);

  it('untouched here: takes the file’s edits only with "Import settings"', async () => {
    await e.sites.ready();
    const off = await importExport(deps(), file(), { includeSettings: false });
    expect(off).toMatchObject({ ok: true, sitesKept: 0 });
    expect((await builtin())?.shelf).toBeUndefined();
    await importExport(deps(), fileWith([{ pattern: '*.*', autoTags: false }]), {
      includeSettings: false,
    });
    expect((await builtin())?.autoTags).toBe(true);
    const on = await importExport(deps(), file(), { includeSettings: true });
    expect(on).toMatchObject({ ok: true, sitesKept: 0, sitesAdded: 0 });
    expect(await builtin()).toMatchObject({ shelf: 'slow', autoTags: true });
    expect((await e.db.siteNotes.get('builtin-auto-tags'))?.description).toBe('from file');
  });

  it('an unchanged one in the file does not mark ours as edited', async () => {
    await e.sites.ready();
    await importExport(deps(), fileWith([{ pattern: '*.*', autoTags: true }]), {
      includeSettings: true,
    });
    expect((await builtin())?.updatedAt ?? 0).toBe(0);
  });

  it('edited here: never overwritten, and counted as kept', async () => {
    await e.sites.ready();
    await e.sites.update('builtin-auto-tags', { pattern: '*.*', autoTags: true, shelf: 'fast' });
    for (const includeSettings of [true, false]) {
      const out = await importExport(deps(), file(), { includeSettings });
      expect(out).toMatchObject({ ok: true, sitesKept: 1 });
    }
    expect((await builtin())?.shelf).toBe('fast');
  });
});
