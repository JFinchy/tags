/** What "yours wins" leaves out of a file is counted, and stray saved paths are dropped aloud. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { importExport } from './index';

let e: Env;
beforeEach(async () => {
  e = makeEnv();
  await e.sites.ready();
});
afterEach(() => e.close());

const deps = () => ({ api: e.api, db: e.db, locks: e.locks, now: e.now, sites: e.sites });
const load = async (extra: object, includeSettings = true) => {
  const text = JSON.stringify({
    format: 'tagged-export',
    version: 1,
    tags: [],
    pages: [],
    stashedGroups: [],
    ...extra,
  });
  const r = await importExport(deps(), text, { includeSettings });
  if (!r.ok) throw new Error(r.error);
  return r;
};

const P = 'https://docs.example/a';
const tag = { id: 't', name: 'work', color: 'red', colorSet: true, createdAt: 1 };
const page = { url: P, title: 'A', tags: [], createdAt: 1, updatedAt: 1 };
const environment = { id: 'e', label: 'staging', site: 'a.test', origin: 'https://s.a.test' };
const preset = { id: 'q', name: 'debug', params: { debug: '1', v: '2' } };
const path = {
  id: 's',
  site: 'a.test',
  name: 'Dash',
  path: '/dash',
  params: {},
  tags: [],
};
const mine = {
  tags: [{ ...tag, emoji: '🌴' }],
  pages: [{ ...page, note: 'mine', name: 'Mine' }],
  reading: [{ key: P, status: 'unread', addedAt: 1 }],
  environments: [environment],
  queryPresets: [preset],
  savedPaths: [path],
};

describe('what was here already', () => {
  it('counts nothing when the file says the same', async () => {
    await load(mine);
    const again = await load({
      ...mine,
      queryPresets: [{ ...preset, params: { v: '2', debug: '1' } }],
    });
    expect(again.keptYours).toBeUndefined();
  });

  it('counts each thing of the file that yours won over', async () => {
    await load(mine);
    const report = await load({
      tags: [{ ...tag, color: 'blue', emoji: '🌴' }],
      pages: [{ ...page, note: 'theirs' }],
      reading: [{ key: P, status: 'finished', addedAt: 1 }],
      environments: [{ ...environment, id: 'e2', origin: 'https://other.a.test' }],
      queryPresets: [{ ...preset, params: { debug: '2' } }],
      savedPaths: [{ ...path, id: 's2', path: '/other' }],
    });
    expect(report.keptYours).toEqual({
      tags: 1,
      pages: 1,
      reading: 1,
      environments: 1,
      presets: 1,
      savedPaths: 1,
    });
  });

  it('counts a number key another tag already holds', async () => {
    await load({ tags: [{ ...tag, slot: 3 }] });
    const report = await load({ tags: [{ ...tag, id: 'u', name: 'play', slot: 3 }] });
    expect(report.keptYours).toEqual({ tags: 1 });
  });

  it('counts a site description that yours won over', async () => {
    await load({ sites: [{ pattern: 'a.test', description: 'mine' }] });
    const report = await load({ sites: [{ pattern: 'a.test', description: 'theirs' }] });
    expect(report.sitesKept).toBe(1);
  });
});

describe('a saved path pointing away from its site', () => {
  it('is dropped and counted; the site itself and its addresses are kept', async () => {
    const report = await load({
      environments: [environment],
      savedPaths: [
        { ...path, id: '1', name: 'own', origin: 'https://a.test' },
        { ...path, id: '2', name: 'staging', origin: 'https://s.a.test' },
        { ...path, id: '3', name: 'elsewhere', origin: 'https://evil.example' },
      ],
    });
    expect((await e.db.savedPaths.toArray()).map((p) => p.name)).toEqual(['own', 'staging']);
    expect(report).toMatchObject({ savedPathsAdded: 2, savedPathsElsewhere: 1 });
  });

  it('counts an address of another site as elsewhere', async () => {
    const report = await load({
      environments: [{ ...environment, site: 'b.test' }],
      savedPaths: [{ ...path, origin: 'https://s.a.test' }],
    });
    expect(report.savedPathsElsewhere).toBe(1);
  });
});
