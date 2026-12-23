import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import {
  DAY_MS,
  DEFAULT_SHELF_SETTINGS,
  grandfatherShelfGroups,
  groupsNoticePending,
  HOUR_MS,
  InvalidSettingsError,
  parseShelfSettings,
  readShelfSettings,
  SETTINGS_KEY,
  subscribeShelfSettings,
  updateShelfSettings,
  validateShelfPatch,
} from './index';

const D = DEFAULT_SHELF_SETTINGS;

describe('Shelf settings defaults and parsing', () => {
  it('defaults: off, 24h untagged, 7d tagged, 2h warning, 30 min sweep', () => {
    expect(D).toEqual({
      enabled: false,
      untaggedIdleMs: 24 * HOUR_MS,
      taggedIdleMs: 7 * DAY_MS,
      warnLeadMs: 2 * HOUR_MS,
      sweepIntervalMin: 30,
      groups: 'unit',
    });
    expect(parseShelfSettings(undefined)).toEqual(D);
    expect(parseShelfSettings(null)).toEqual(D);
    expect(parseShelfSettings('nope')).toEqual(D);
    expect(parseShelfSettings([])).toEqual(D);
    expect(parseShelfSettings({ shelf: 'x' })).toEqual(D);
  });

  it('accepts every allowed choice, including tagged never (null)', () => {
    const parsed = parseShelfSettings({
      shelf: {
        enabled: true,
        untaggedIdleMs: 12 * HOUR_MS,
        taggedIdleMs: null,
        warnLeadMs: 6 * HOUR_MS,
        sweepIntervalMin: 60,
        groups: 'tab',
      },
    });
    expect(parsed).toEqual({
      enabled: true,
      untaggedIdleMs: 12 * HOUR_MS,
      taggedIdleMs: null,
      warnLeadMs: 6 * HOUR_MS,
      sweepIntervalMin: 60,
      groups: 'tab',
    });
    expect(parseShelfSettings({ shelf: { untaggedIdleMs: 3 * DAY_MS } }).untaggedIdleMs).toBe(
      3 * DAY_MS
    );
    expect(parseShelfSettings({ shelf: { taggedIdleMs: 30 * DAY_MS } }).taggedIdleMs).toBe(
      30 * DAY_MS
    );
  });

  it('each corrupt or out-of-range field falls back on its own, leaving the others alone', () => {
    const parsed = parseShelfSettings({
      shelf: {
        enabled: true,
        untaggedIdleMs: 5, // not a choice
        taggedIdleMs: '7d', // wrong type
        warnLeadMs: -1,
        sweepIntervalMin: 1, // below the 30 minute floor
      },
    });
    expect(parsed).toEqual({ ...D, enabled: true, groups: 'never' });
    expect(
      parseShelfSettings({ shelf: { warnLeadMs: 6 * HOUR_MS, untaggedIdleMs: Number.NaN } })
    ).toEqual({ ...D, warnLeadMs: 6 * HOUR_MS });
  });

  it('enabled must be exactly true (a truthy string does not turn Shelf on)', () => {
    for (const enabled of ['true', 1, {}, 'yes', null]) {
      expect(parseShelfSettings({ shelf: { enabled } }).enabled).toBe(false);
    }
    expect(parseShelfSettings({ shelf: { enabled: true } }).enabled).toBe(true);
  });

  it('a missing taggedIdleMs is the 7d default, but an explicit null is never', () => {
    expect(parseShelfSettings({ shelf: {} }).taggedIdleMs).toBe(7 * DAY_MS);
    expect(parseShelfSettings({ shelf: { taggedIdleMs: null } }).taggedIdleMs).toBeNull();
  });
});

describe('reading and writing through storage.sync', () => {
  it('reads defaults from an empty store, and what was written back', async () => {
    const api = createFakeChromeApi();
    expect(await readShelfSettings(api)).toEqual({ settings: D, ok: true });
    await updateShelfSettings(api, { enabled: true, taggedIdleMs: null });
    expect((await readShelfSettings(api)).settings).toEqual({
      ...D,
      enabled: true,
      taggedIdleMs: null,
    });
  });

  it('keeps unknown keys, at the top level and inside shelf, and repairs corrupt known fields', async () => {
    const api = createFakeChromeApi();
    await api.storage.sync.set({
      [SETTINGS_KEY]: {
        theme: 'dark',
        shelf: { enabled: true, warnLeadMs: 'bad', futureFlag: { a: 1 } },
      },
    });
    await updateShelfSettings(api, { sweepIntervalMin: 60 });
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY] as {
      theme: string;
      shelf: Record<string, unknown>;
    };
    expect(stored.theme).toBe('dark');
    expect(stored.shelf.futureFlag).toEqual({ a: 1 });
    expect(stored.shelf).toMatchObject({
      enabled: true,
      warnLeadMs: 2 * HOUR_MS,
      sweepIntervalMin: 60,
    });
  });

  it('a storage.sync read failure reads as the defaults (Shelf off), without throwing', async () => {
    const api = createFakeChromeApi();
    await updateShelfSettings(api, { enabled: true });
    api.fake.failNext('storage.sync.get', 'sync unavailable');
    expect(await readShelfSettings(api)).toEqual({ settings: D, ok: false });
  });

  it('a write that hits the quota rejects and leaves the previous settings', async () => {
    const api = createFakeChromeApi();
    await updateShelfSettings(api, { enabled: true });
    api.fake.failNext('storage.sync.set', 'Resource::kQuotaBytesPerItem quota exceeded');
    await expect(updateShelfSettings(api, { enabled: false })).rejects.toThrow(/quota/);
    expect((await readShelfSettings(api)).settings.enabled).toBe(true);
  });

  it('an oversized unknown key makes the write fail with the real quota error, not corrupt data', async () => {
    const api = createFakeChromeApi();
    await api.storage.sync.set({ [SETTINGS_KEY]: { shelf: {}, blob: 'x'.repeat(8100) } });
    await expect(updateShelfSettings(api, { enabled: true })).rejects.toThrow(/kQuotaBytesPerItem/);
    expect((await readShelfSettings(api)).settings.enabled).toBe(false);
  });

  it('the stored settings stay far below the 8 KB per-item limit', async () => {
    const api = createFakeChromeApi();
    await updateShelfSettings(api, { enabled: true, taggedIdleMs: null });
    const raw = JSON.stringify((await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY]);
    expect(raw.length).toBeLessThan(400);
  });
});

describe('validateShelfPatch rejects anything that is not a listed choice', () => {
  it('accepts valid patches', () => {
    expect(validateShelfPatch({ enabled: true, taggedIdleMs: null })).toEqual({
      enabled: true,
      taggedIdleMs: null,
    });
    expect(validateShelfPatch({})).toEqual({});
  });

  for (const [name, patch] of [
    ['an unknown key', { nope: 1 }],
    ['a non-choice idle time', { untaggedIdleMs: 13 * HOUR_MS }],
    ['a tagged value of 0', { taggedIdleMs: 0 }],
    ['a string for enabled', { enabled: 'true' }],
    ['a sweep below 30', { sweepIntervalMin: 5 }],
    ['an array', []],
    ['null', null],
    ['a class instance', new (class {})()],
  ] as const) {
    it(`rejects ${name}`, () => {
      expect(() => validateShelfPatch(patch)).toThrow(InvalidSettingsError);
    });
  }
});

describe('subscribeShelfSettings', () => {
  it('reports sync changes to the settings key only, parsed, and stops after unsubscribe', async () => {
    const api = createFakeChromeApi();
    const seen: boolean[] = [];
    const off = subscribeShelfSettings(api, (s) => seen.push(s.enabled));
    await api.storage.local.set({ [SETTINGS_KEY]: { shelf: { enabled: true } } }); // wrong area
    await api.storage.sync.set({ other: 1 }); // wrong key
    expect(seen).toEqual([]);
    await updateShelfSettings(api, { enabled: true });
    expect(seen).toEqual([true]);
    await api.storage.sync.remove(SETTINGS_KEY); // removed on another device: defaults
    expect(seen).toEqual([true, false]);
    off();
    await updateShelfSettings(api, { enabled: true });
    expect(seen).toEqual([true, false]);
  });
});

describe('Shelf settings: groups mode (§7.9 grouped tabs and Shelf)', () => {
  it('defaults to unit, accepts unit / tab / never, and falls back per field on anything else', () => {
    expect(parseShelfSettings(undefined).groups).toBe('unit');
    for (const g of ['unit', 'tab', 'never'] as const) {
      expect(parseShelfSettings({ shelf: { groups: g } }).groups).toBe(g);
    }
    for (const bad of ['always', '', null, 1, true, ['unit'], {}]) {
      expect(parseShelfSettings({ shelf: { groups: bad, enabled: true } })).toMatchObject({
        groups: 'unit',
        enabled: true,
      });
    }
  });

  it('the patch validator accepts only the three modes', () => {
    expect(validateShelfPatch({ groups: 'never' })).toEqual({ groups: 'never' });
    expect(() => validateShelfPatch({ groups: 'all' })).toThrow();
    expect(() => validateShelfPatch({ groups: null })).toThrow();
  });
});

describe('Shelf settings: existing users keep M2 behaviour for tab groups (grandfather)', () => {
  const stored = (shelf: Record<string, unknown>) => ({ [SETTINGS_KEY]: { shelf } });

  it.each([
    ['Shelf already on, no groups field: never', { enabled: true }, 'never'],
    ['Shelf on with an explicit mode keeps it', { enabled: true, groups: 'unit' }, 'unit'],
    ['Shelf off, no groups field: the new default', { enabled: false }, 'unit'],
    ['nothing stored: the new default', undefined, 'unit'],
  ] as const)('%s', async (_n, shelf, expected) => {
    expect(parseShelfSettings(shelf === undefined ? undefined : { shelf }).groups).toBe(expected);
    const api = createFakeChromeApi();
    if (shelf !== undefined) await api.storage.sync.set(stored(shelf));
    expect((await readShelfSettings(api)).settings.groups).toBe(expected);
  });

  it('persists the choice and a marker, once; the notice is owed until the mode changes', async () => {
    const api = createFakeChromeApi();
    await api.storage.sync.set(stored({ enabled: true, untaggedIdleMs: 24 * HOUR_MS }));
    expect(await groupsNoticePending(api)).toBe(false);
    expect(await grandfatherShelfGroups(api)).toBe(true);
    expect(await grandfatherShelfGroups(api)).toBe(false);
    const got = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY] as { shelf: object };
    expect(got.shelf).toMatchObject({ enabled: true, groups: 'never', groupsGrandfathered: true });
    expect(await groupsNoticePending(api)).toBe(true);
    await updateShelfSettings(api, { groups: 'unit' });
    expect(await groupsNoticePending(api)).toBe(false);
  });

  it('a new install is never grandfathered and never owed the notice', async () => {
    const api = createFakeChromeApi();
    expect(await grandfatherShelfGroups(api)).toBe(false);
    await updateShelfSettings(api, { enabled: true });
    expect((await readShelfSettings(api)).settings.groups).toBe('unit');
    expect(await groupsNoticePending(api)).toBe(false);
  });

  it('another setting changed first still records the grandfather marker', async () => {
    const api = createFakeChromeApi();
    await api.storage.sync.set(stored({ enabled: true }));
    await updateShelfSettings(api, { warnLeadMs: 6 * HOUR_MS });
    expect((await readShelfSettings(api)).settings.groups).toBe('never');
    expect(await groupsNoticePending(api)).toBe(true);
  });
});
