import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { SETTINGS_KEY } from '../settings';
import { buildExport, importExport } from './index';

let e: Env;
beforeEach(async () => {
  e = makeEnv();
  await e.sites.ready();
});
afterEach(() => e.close());

const deps = () => ({ api: e.api, db: e.db, locks: e.locks, now: e.now, sites: e.sites });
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
const stored = async () =>
  (await e.api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY] as Record<
    string,
    Record<string, unknown>
  >;

describe('a workspace that is already here', () => {
  const workspace = { name: 'Client', color: 'red', include: ['a'], exclude: [] };

  it('takes the emoji and note it lacks from the file, keeping its own tags', async () => {
    await load(file({ workspaces: [workspace] }));
    await load(
      file({ workspaces: [{ ...workspace, include: ['b'], emoji: '🏗️', note: 'left here' }] })
    );
    expect((await e.db.workspaces.toArray())[0]).toMatchObject({
      include: ['a'],
      emoji: '🏗️',
      note: 'left here',
    });
  });

  it('keeps its own note', async () => {
    await load(file({ workspaces: [{ ...workspace, note: 'mine' }] }));
    await load(file({ workspaces: [{ ...workspace, note: 'theirs' }] }));
    expect((await e.db.workspaces.toArray())[0]?.note).toBe('mine');
  });
});

describe('query presets', () => {
  const preset = { id: 'q', name: 'debug', params: { debug: '1' }, createdAt: 5 };

  it('go into the export and come back, once', async () => {
    await e.db.queryPresets.add(preset);
    const { json } = await buildExport(e.api, e.db, {
      now: () => 1,
      appVersion: '1',
      sites: e.sites,
    });
    expect(JSON.parse(json).queryPresets).toEqual([preset]);
    await e.db.queryPresets.clear();
    expect(await load(json)).toMatchObject({ presetsAdded: 1 });
    await load(json);
    expect(await e.db.queryPresets.toArray()).toEqual([preset]);
  });

  it('keeps the local one of the same name, and reads each row on its own', async () => {
    await e.db.queryPresets.add(preset);
    const report = await load(
      file({
        queryPresets: [
          { id: 'other', name: 'DEBUG', params: { debug: '2' }, createdAt: 1 },
          { id: 'bad', name: 'x', params: { a: 1 }, createdAt: 1 },
          7,
          { id: 'ok', name: 'trace', params: { t: '1' }, createdAt: 1, later: true },
        ],
      })
    );
    expect(report.rejected.queryPresets).toBe(2);
    const rows = await e.db.queryPresets.toArray();
    expect(rows.map((r) => r.id).sort()).toEqual(['ok', 'q']);
    expect(rows.find((r) => r.id === 'ok')).not.toHaveProperty('later');
  });
});

describe('developer setup in a file, without "Also import settings"', () => {
  it('is left out and counted, never dropped without a word', async () => {
    const report = await load(
      file({
        environments: [{ id: 'e', label: 'local', origin: 'http://localhost:3000', createdAt: 1 }],
        queryPresets: [{ id: 'q', name: 'debug', params: { debug: '1' }, createdAt: 1 }],
      }),
      false
    );
    expect(report).toMatchObject({ environmentsSkipped: 1, presetsSkipped: 1 });
    expect(await e.db.devEnvironments.count()).toBe(0);
    expect(await e.db.queryPresets.count()).toBe(0);
  });
});

describe('settings that close tabs', () => {
  it.each(['jump', 'close-old'])('a file never sets the duplicate action %s', async (action) => {
    await load(file({ settings: { duplicates: { action } } }));
    expect((await stored())?.duplicates?.action ?? 'flag').toBe('flag');
  });

  it.each([
    'unit',
    'tab',
  ])('a file does not let a Shelf that is on start closing grouped tabs (%s)', async (groups) => {
    await e.api.storage.sync.set({ [SETTINGS_KEY]: { shelf: { enabled: true, groups: 'never' } } });
    await load(file({ settings: { shelf: { groups, sweepIntervalMin: 60 } } }));
    expect((await stored()).shelf).toMatchObject({ groups: 'never', sweepIntervalMin: 60 });
  });

  it('restores the group choice while the Shelf is off', async () => {
    await load(file({ settings: { shelf: { groups: 'tab' } } }));
    expect((await stored()).shelf?.groups).toBe('tab');
  });
});
