import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { SETTINGS_KEY } from '../settings';
import { readSettings } from '../settings/portable';
import { purgePrivateState } from '../sites/purge';
import { buildExport, importExport, parseExport, resetData } from './index';

let e: Env;
beforeEach(async () => {
  e = makeEnv();
  await e.sites.ready();
});
afterEach(() => e.close());

const deps = () => ({ api: e.api, db: e.db, locks: e.locks, now: e.now, sites: e.sites });
const exported = async () =>
  JSON.parse(
    (await buildExport(e.api, e.db, { now: () => 1, appVersion: '1', sites: e.sites })).json
  );
const file = (extra: object) =>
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
    ...extra,
  });
const load = async (text: string, includeSettings = true) => {
  const r = await importExport(deps(), text, { includeSettings });
  if (!r.ok) throw new Error(r.error);
  return r;
};
const P = 'https://docs.example/a';

describe('an export made before the UI-0 fields', () => {
  it('still imports, everything in it', async () => {
    const old = readFileSync(
      join(__dirname, '../../test-support/fixtures/export-before-ui0.json'),
      'utf8'
    );
    const report = await load(old);
    expect(report).toMatchObject({ tagsAdded: 2, pagesAdded: 1, groupsAdded: 1, sitesAdded: 1 });
    expect(Object.values(report.rejected).every((n) => n === 0)).toBe(true);
    expect(await e.db.pages.get(P)).toMatchObject({ note: 'n' });
    expect(await e.db.reading.get(P)).toMatchObject({ status: 'reading', progress: 0.5 });
    expect((await e.db.workspaces.toArray())[0]).toMatchObject({ name: 'Client' });
    expect(await e.db.stashedGroups.count()).toBe(1);
  });
});

describe('a file with unknown or broken new fields', () => {
  it('keeps the good rows and drops only the broken field', async () => {
    const report = await load(
      file({
        surprise: [1],
        tags: [
          { id: 'a', name: 'a', color: 'red', emoji: 'x'.repeat(100), about: 7, slot: 99 },
          { id: 'b', name: 'b', color: 'red', emoji: '🌴', about: 'y'.repeat(501), slot: 3 },
          { id: 'c', name: 'c', color: 'red', emoji: '<b>\n', about: 'ok', slot: 3, later: true },
        ],
        pages: [{ url: P, title: 't', tags: [], name: { toString: 'x' }, later: 1 }],
        reading: [{ key: P, status: 'unread', addedAt: 1, keptAt: 'yesterday' }],
        workspaces: [
          { name: 'w', color: 'red', include: [], exclude: [], emoji: 5, note: 'n'.repeat(5001) },
        ],
        look: 1,
        settings: { look: { theme: '<script>', tint: 'yes', sort: 'zzz', layout: 'grid' } },
      })
    );
    expect(report).toMatchObject({ tagsAdded: 3, pagesAdded: 1, workspacesAdded: 1 });
    const tags = Object.fromEntries((await e.db.tags.toArray()).map((t) => [t.name, t]));
    expect(tags.a).not.toHaveProperty('emoji');
    expect(tags.a).not.toHaveProperty('about');
    expect(tags.a).not.toHaveProperty('slot');
    expect(tags.b).toMatchObject({ emoji: '🌴', slot: 3 });
    expect(tags.b).not.toHaveProperty('about');
    expect(tags.c).toMatchObject({ about: 'ok' });
    expect(tags.c).not.toHaveProperty('emoji');
    // One key holds one tag: the first keeps it.
    expect(tags.c).not.toHaveProperty('slot');
    expect(tags.c).not.toHaveProperty('later');
    expect(await e.db.pages.get(P)).not.toHaveProperty('name');
    expect(await e.db.pages.get(P)).not.toHaveProperty('later');
    expect(await e.db.reading.get(P)).not.toHaveProperty('keptAt');
    const [w] = await e.db.workspaces.toArray();
    expect(w).not.toHaveProperty('emoji');
    expect(w).not.toHaveProperty('note');
    const stored = (await e.api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    expect(stored).toMatchObject({ look: { layout: 'grid' } });
    expect((stored as { look: object }).look).not.toHaveProperty('theme', '<script>');
  });

  it('rejects broken addresses, paths and refusals, counts them and keeps the rest', async () => {
    const env = { id: 'e', label: 'ok', origin: 'https://ok.example', site: 'ok.example' };
    const path = { id: 'p', site: 'ok.example', name: 'ok', path: '/a', params: {}, tags: [] };
    const report = await load(
      file({
        environments: [
          env,
          { ...env, id: 'e2', label: 'bad', origin: 'javascript:alert(1)' },
          { ...env, id: 'e3', label: 'x'.repeat(65) },
          { ...env, id: 'e4', label: 'y', site: 'not a host/' },
          { ...env, id: 'e5', label: 'z', origin: 'https://u:pw@ok.example' },
          null,
        ],
        savedPaths: [
          path,
          { ...path, id: 'p2', path: '//evil.example' },
          { ...path, id: 'p3', params: { a: 5 } },
          { ...path, id: 'p4', origin: 'file:///etc' },
          { ...path, id: 'p5', tags: 'x' },
          { ...path, id: '', name: 'n' },
        ],
        refusals: [{ key: P, at: 1 }, { key: 'file:///x', at: 1 }, { key: 7 }, 'x'],
      })
    );
    expect(report.rejected).toMatchObject({ environments: 5, savedPaths: 5, refusals: 3 });
    expect((await e.db.devEnvironments.toArray()).map((x) => x.label)).toEqual(['ok']);
    expect((await e.db.savedPaths.toArray()).map((x) => x.id)).toEqual(['p']);
    expect((await e.db.refusals.toArray()).map((x) => x.key)).toEqual([P]);
  });

  it('reads a list that is not a list as nothing, not as a damaged file', async () => {
    const report = await load(file({ environments: 'x', savedPaths: {}, refusals: 4 }));
    expect(report.rejected).toMatchObject({ environments: 1, savedPaths: 1, refusals: 1 });
  });

  it('caps the counts', () => {
    const many = (n: number, f: (i: number) => object) => Array.from({ length: n }, (_, i) => f(i));
    const parsed = parseExport(
      file({
        environments: many(501, (i) => ({ id: `${i}`, label: `l${i}`, origin: 'http://x.test' })),
        savedPaths: many(2001, (i) => ({
          id: `${i}`,
          site: 'x.test',
          name: 'n',
          path: '/',
          params: {},
          tags: [],
        })),
      }),
      () => 'grey'
    );
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.data.environments).toHaveLength(500);
    expect(parsed.data.savedPaths).toHaveLength(2000);
  });

  it('never reads a switch that needs access, or a broken value', () => {
    const s = readSettings({
      shelf: { enabled: true },
      duplicates: { action: 'close-old', match: 'exact' },
      memory: { action: 'shelve-untagged', tabBudget: 25 },
      lowPower: { lightenPages: true, pauseExtensions: true, mode: 'on' },
      developer: { prefixes: ['<x>'], providers: { nope: true }, autoTags: false },
      groups: [],
    });
    expect(s).toEqual({
      shelf: { enabled: true },
      duplicates: { action: 'close-old', match: 'exact' },
      memory: { action: 'shelve-untagged', tabBudget: 25 },
      lowPower: { mode: 'on' },
      developer: { autoTags: false },
    });
  });
});

describe('importing addresses', () => {
  const file1 = file({
    environments: [{ id: 'e', label: 'staging', origin: 'https://s.example', createdAt: 1 }],
  });

  it('needs "Import settings", like other things that change where Tagged goes', async () => {
    await load(file1, false);
    expect(await e.db.devEnvironments.count()).toBe(0);
  });

  it('keeps the local one of the same name in the same site, and is idempotent', async () => {
    await load(file1);
    await load(file1);
    await load(
      file({
        environments: [
          { id: 'e2', label: 'STAGING', origin: 'https://other.example', createdAt: 1 },
          { id: 'e3', label: 'staging', site: 'a.test', origin: 'https://a.test', createdAt: 1 },
        ],
      })
    );
    expect((await e.db.devEnvironments.toArray()).map((x) => x.origin).sort()).toEqual([
      'https://a.test',
      'https://s.example',
    ]);
  });
});

async function seedPrivate() {
  const S = 'https://secret.example/x';
  await e.db.refusals.bulkAdd([
    { key: S, at: 1 },
    { key: P, at: 1 },
  ]);
  await e.db.history.bulkAdd([
    { id: 'h1', at: 1, tabs: [{ url: S }] } as never,
    { id: 'h2', at: 2, tabs: [{ url: P }] } as never,
    { id: 'h3', at: 3, byKey: { [S]: 1 } } as never,
  ]);
  await e.db.savedPaths.bulkAdd([
    { id: 'a', site: 'secret.example', name: 'n', path: '/', params: {}, tags: [], createdAt: 1 },
    {
      id: 'b',
      site: 'ok.example',
      name: 'n',
      path: '/',
      origin: 'https://secret.example',
      params: {},
      tags: [],
      createdAt: 1,
    },
    { id: 'c', site: 'ok.example', name: 'm', path: '/', params: {}, tags: [], createdAt: 1 },
    // Private only on one of its site's addresses.
    { id: 'd', site: 'two.example', name: 'n', path: '/', params: {}, tags: [], createdAt: 1 },
  ]);
  await e.db.devEnvironments.bulkAdd([
    { id: 's', label: 'a', origin: 'https://secret.example', createdAt: 1 },
    { id: 'o', label: 'b', origin: 'https://ok.example', createdAt: 1 },
    { id: 't', label: 'c', site: 'two.example', origin: 'https://secret.example', createdAt: 1 },
  ]);
  await e.sites.create({ pattern: 'secret.example', private: true });
}

describe('private sites', () => {
  it('are left out of the export', async () => {
    await seedPrivate();
    const out = await exported();
    delete out.sites;
    expect(JSON.stringify(out)).not.toContain('secret');
    expect(out.environments.map((x: { id: string }) => x.id)).toEqual(['o']);
    expect(out.savedPaths.map((x: { id: string }) => x.id)).toEqual(['c']);
  });

  it('lose refusals and History entries; what the person typed stays', async () => {
    await seedPrivate();
    await purgePrivateState({
      api: e.api,
      sites: e.sites,
      mru: e.mru,
      db: e.db,
      locks: e.locks,
    });
    expect((await e.db.refusals.toArray()).map((r) => r.key)).toEqual([P]);
    expect((await e.db.history.toArray()).map((r) => r.id)).toEqual(['h2']);
    expect(await e.db.savedPaths.count()).toBe(4);
    expect(await e.db.devEnvironments.count()).toBe(3);
  });
});

describe('reset', () => {
  it('clears the new tables and the look settings', async () => {
    await seedPrivate();
    await e.api.storage.sync.set({ [SETTINGS_KEY]: { look: { theme: 'porcelain' } } });
    await resetData({ api: e.api, db: e.db, locks: e.locks, now: e.now });
    for (const t of ['refusals', 'history', 'savedPaths', 'devEnvironments']) {
      expect(await e.db.table(t).count(), t).toBe(0);
    }
    expect(await e.api.storage.sync.get(SETTINGS_KEY)).toEqual({});
  });
});
