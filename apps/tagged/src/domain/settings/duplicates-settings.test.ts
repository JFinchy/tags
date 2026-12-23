import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import {
  DEFAULT_DUPLICATE_SETTINGS,
  parseDuplicateSettings,
  readDuplicateSettings,
  subscribeDuplicateSettings,
  updateDuplicateSettings,
  validateDuplicatePatch,
} from './duplicates-settings';
import { InvalidSettingsError, SETTINGS_KEY, updateShelfSettings } from './index';

describe('duplicates settings', () => {
  it('default to flag + ignore-hash: nothing is closed unless the user says so', () => {
    expect(DEFAULT_DUPLICATE_SETTINGS).toEqual({ action: 'flag', match: 'ignore-hash' });
    expect(parseDuplicateSettings(undefined)).toEqual(DEFAULT_DUPLICATE_SETTINGS);
  });

  it('reads each field on its own', () => {
    expect(parseDuplicateSettings({ duplicates: { action: 'jump', match: 'bogus' } })).toEqual({
      action: 'jump',
      match: 'ignore-hash',
    });
    expect(parseDuplicateSettings({ duplicates: { action: 7, match: 'exact' } })).toEqual({
      action: 'flag',
      match: 'exact',
    });
  });

  it('a failing storage.sync reads as the defaults', async () => {
    const api = createFakeChromeApi();
    api.fake.failNext('storage.sync.get', 'offline');
    expect(await readDuplicateSettings(api)).toEqual({
      settings: DEFAULT_DUPLICATE_SETTINGS,
      ok: false,
    });
  });

  it('rejects an invalid patch strictly', () => {
    expect(validateDuplicatePatch({ action: 'close-old' })).toEqual({ action: 'close-old' });
    for (const bad of [{ action: 'explode' }, { match: 'x' }, { other: 1 }, [], null, 'x']) {
      expect(() => validateDuplicatePatch(bad)).toThrow(InvalidSettingsError);
    }
  });

  it('writing keeps the shelf section and unknown keys, and a section write keeps duplicates', async () => {
    const api = createFakeChromeApi();
    await api.storage.sync.set({ [SETTINGS_KEY]: { future: 1, duplicates: { extra: true } } });
    await updateShelfSettings(api, { enabled: true });
    await updateDuplicateSettings(api, { action: 'jump' });
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY] as Record<
      string,
      unknown
    >;
    expect(stored).toMatchObject({
      future: 1,
      shelf: { enabled: true },
      duplicates: { extra: true, action: 'jump', match: 'ignore-hash' },
    });
    await updateShelfSettings(api, { enabled: false });
    expect((await readDuplicateSettings(api)).settings.action).toBe('jump');
  });

  it('delivers a change made on another device', async () => {
    const api = createFakeChromeApi();
    const seen: string[] = [];
    subscribeDuplicateSettings(api, (s) => seen.push(s.action));
    await updateDuplicateSettings(api, { action: 'close-old' });
    expect(seen).toEqual(['close-old']);
  });
});
