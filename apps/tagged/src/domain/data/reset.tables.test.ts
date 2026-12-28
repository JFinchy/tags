import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { UNDO_META_KEY } from '../bulk/close';
import { CRASH_KEY } from '../context/crash';
import { MERGE_UNDO_KEY, readMergeUndos } from '../context/duplicates';
import { readTagOffers, writeTagOffers } from '../context/group-watch';
import { recordCorrection } from '../context/learned';
import { GROUP_UNDO_META_KEY } from '../groups/arrange';
import { LAYOUT_UNDO_KEY } from '../layouts/tile';
import { ROUTE_STATE_KEY } from '../sites/routing';
import { RESET_CLEARED, RESET_KEPT, resetData } from './reset';

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.close());

const reset = () => resetData({ api: e.api, db: e.db, locks: e.locks, now: e.now });

describe('reset and the database tables', () => {
  it('every table is listed as cleared or kept, never both', async () => {
    await e.db.open();
    expect([...RESET_CLEARED, ...RESET_KEPT].sort()).toEqual(e.db.tables.map((t) => t.name).sort());
  });

  it('clears profiles (with their tokens), environments and presets', async () => {
    await e.db.authProfiles.put({
      id: 'p',
      name: 'admin',
      pattern: 'http://localhost/*',
      localStorage: { token: 'secret' },
      createdAt: 1,
    });
    await e.db.devEnvironments.put({ id: 'e', label: 'l', origin: 'http://x', createdAt: 1 });
    await e.db.queryPresets.put({ id: 'q', name: 'd', params: { a: '1' }, createdAt: 1 });
    await resetData({ api: e.api, db: e.db, locks: e.locks, now: e.now });
    for (const name of RESET_CLEARED) expect(await e.db.table(name).count(), name).toBe(0);
    expect(RESET_CLEARED).toEqual(
      expect.arrayContaining(['authProfiles', 'devEnvironments', 'queryPresets'])
    );
  });

  it('gives back the hosts added for profiles, and keeps the loopback ones', async () => {
    const asked = ['https://staging.example.com/*', 'http://localhost/*'];
    await e.api.permissions.request({ origins: asked });
    await e.db.authProfiles.put({
      id: 'p',
      name: 'admin',
      pattern: 'https://staging.example.com/app/*',
      createdAt: 1,
    });
    await e.db.authProfiles.put({
      id: 'l',
      name: 'local',
      pattern: 'http://localhost/*',
      createdAt: 1,
    });
    await resetData({ api: e.api, db: e.db, locks: e.locks, now: e.now });
    expect(await e.api.permissions.contains({ origins: [asked[0] as string] })).toBe(false);
    expect(await e.api.permissions.contains({ origins: [asked[1] as string] })).toBe(true);
  });

  it('forgets learned rules', async () => {
    await recordCorrection(e.db, { kind: 'tag', url: 'https://a.example/', value: 'x' }, 1);
    await reset();
    expect(await e.db.learned.count()).toBe(0);
  });

  it('forgets the merge Undo history, which holds page addresses', async () => {
    await e.db.meta.put({ key: MERGE_UNDO_KEY, value: [{ id: 'u' }] });
    await reset();
    expect(await readMergeUndos(e.db)).toEqual([]);
  });

  it.each([UNDO_META_KEY, GROUP_UNDO_META_KEY])('forgets the Undo record %s', async (key) => {
    await e.db.meta.put({ key, value: { tabs: [{ url: 'https://a.example/', title: 'A' }] } });
    await reset();
    expect(await e.db.meta.get(key)).toBeUndefined();
  });

  it('forgets the folder tag run, which holds page addresses', async () => {
    for (const key of ['folderTags.job', 'folderTags.items', 'folderTags.batch.0']) {
      await e.db.meta.put({ key, value: [{ url: 'https://a.example/' }] });
    }
    await reset();
    expect(await e.db.meta.where('key').startsWith('folderTags.').count()).toBe(0);
  });

  it('forgets the crash state', async () => {
    await e.api.storage.local.set({ [CRASH_KEY]: { session: 's', count: 3, at: 1 } });
    await reset();
    expect((await e.api.storage.local.get(CRASH_KEY))[CRASH_KEY]).toBeUndefined();
  });

  it('forgets which interface this device chose', async () => {
    await e.api.storage.local.set({ 'ui.next': false });
    await reset();
    expect(await e.api.storage.local.get('ui.next')).toEqual({});
  });

  it('forgets tag offers', async () => {
    const offer = { tabId: 1, url: 'https://a.example/', title: 'A', workspace: 'W', tags: ['x'] };
    await writeTagOffers(e.api, [offer]);
    await reset();
    expect(await readTagOffers(e.api)).toEqual([]);
  });
});

describe('reset and the layout and routing records', () => {
  it('forgets the last layout Undo and the addresses routing remembers', async () => {
    await e.api.storage.session.set({
      [LAYOUT_UNDO_KEY]: { groups: ['My plans'] },
      [ROUTE_STATE_KEY]: { open: {}, closed: ['abc'] },
    });
    await reset();
    expect(await e.api.storage.session.get([LAYOUT_UNDO_KEY, ROUTE_STATE_KEY])).toEqual({});
  });
});
