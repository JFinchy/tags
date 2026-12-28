import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import {
  DEFAULT_SEARCH_SETTINGS,
  DEFAULT_SHELF_SETTINGS,
  DEFAULT_TAGS_SETTINGS,
  HOUR_MS,
  InvalidSettingsError,
  parseSearchSettings,
  parseShelfSettings,
  parseTagsSettings,
  readSection,
  readShelfSettings,
  SETTINGS_KEY,
  updateSection,
  updateShelfSettings,
  validateSectionPatch,
} from './index';

const stored = async (api: ReturnType<typeof createFakeChromeApi>) =>
  (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];

describe('tags and search settings: defaults and per-field fallback', () => {
  it('default to on, whatever is stored', () => {
    for (const junk of [undefined, null, 'x', 7, [], {}, { tags: 'x' }, { search: [] }]) {
      expect(parseTagsSettings(junk)).toEqual(DEFAULT_TAGS_SETTINGS);
      expect(parseSearchSettings(junk)).toEqual(DEFAULT_SEARCH_SETTINGS);
    }
    expect(DEFAULT_TAGS_SETTINGS.domainSuggestions).toBe(true);
    expect(DEFAULT_TAGS_SETTINGS.titleTags).toBe(false);
    expect(DEFAULT_SEARCH_SETTINGS.retrievalCounter).toBe(true);
  });

  it('only a boolean counts; a corrupt field falls back on its own', () => {
    expect(parseTagsSettings({ tags: { domainSuggestions: false } })).toEqual({
      domainSuggestions: false,
      titleTags: false,
    });
    expect(parseTagsSettings({ tags: { titleTags: true } })).toEqual({
      domainSuggestions: true,
      titleTags: true,
    });
    for (const bad of ['false', 0, null, {}, [], 'no']) {
      expect(parseTagsSettings({ tags: { domainSuggestions: bad } }).domainSuggestions).toBe(true);
      // The off-by-default one must not be switched on by a truthy-looking value.
      expect(parseTagsSettings({ tags: { titleTags: bad } }).titleTags).toBe(false);
      expect(parseSearchSettings({ search: { retrievalCounter: bad } }).retrievalCounter).toBe(
        true
      );
    }
    // One section's corruption never reaches the other.
    const mixed = { tags: { domainSuggestions: false }, search: { retrievalCounter: 'junk' } };
    expect(parseTagsSettings(mixed).domainSuggestions).toBe(false);
    expect(parseSearchSettings(mixed).retrievalCounter).toBe(true);
  });
});

describe('validateSectionPatch', () => {
  it('accepts booleans for known fields and rejects everything else', () => {
    expect(validateSectionPatch('tags', { domainSuggestions: false })).toEqual({
      domainSuggestions: false,
    });
    expect(validateSectionPatch('tags', { titleTags: true })).toEqual({ titleTags: true });
    expect(validateSectionPatch('search', {})).toEqual({});
    for (const bad of [
      { domainSuggestions: 'yes' },
      { domainSuggestions: 1 },
      { other: true },
      { retrievalCounter: true }, // belongs to `search`
      [],
      null,
      'x',
      Object.create({ domainSuggestions: true }),
    ]) {
      expect(() => validateSectionPatch('tags', bad), JSON.stringify(bad)).toThrow(
        InvalidSettingsError
      );
    }
    expect(() => validateSectionPatch('search', { domainSuggestions: true })).toThrow(
      InvalidSettingsError
    );
  });
});

describe('writing one section never clobbers another', () => {
  it('Shelf, tags and search writes leave each other, and unknown keys, intact', async () => {
    const api = createFakeChromeApi();
    await api.storage.sync.set({
      [SETTINGS_KEY]: {
        futureTopLevel: { keep: 1 },
        shelf: { enabled: true, untaggedIdleMs: 12 * HOUR_MS, futureShelfKey: 'x' },
        tags: { futureTagsKey: 2 },
      },
    });
    await updateSection(api, 'tags', { domainSuggestions: false });
    await updateSection(api, 'search', { retrievalCounter: false });
    expect((await readShelfSettings(api)).settings).toMatchObject({
      enabled: true,
      untaggedIdleMs: 12 * HOUR_MS,
    });
    await updateShelfSettings(api, { warnLeadMs: 6 * HOUR_MS });

    expect(await readSection(api, 'tags')).toEqual({ domainSuggestions: false, titleTags: false });
    expect(await readSection(api, 'search')).toEqual({
      retrievalCounter: false,
      weekLine: true,
      keyTips: true,
    });
    expect(await stored(api)).toEqual({
      futureTopLevel: { keep: 1 },
      shelf: {
        ...DEFAULT_SHELF_SETTINGS,
        enabled: true,
        groups: 'never', // Shelf was on before `groups` existed: grandfathered
        groupsGrandfathered: true,
        untaggedIdleMs: 12 * HOUR_MS,
        warnLeadMs: 6 * HOUR_MS,
        futureShelfKey: 'x',
      },
      tags: { futureTagsKey: 2, domainSuggestions: false, titleTags: false },
      search: { retrievalCounter: false, weekLine: true, keyTips: true },
    });
  });

  it('writing the tags section repairs only that section and keeps a corrupt shelf as-is', async () => {
    const api = createFakeChromeApi();
    await api.storage.sync.set({
      [SETTINGS_KEY]: { shelf: { enabled: 'yes' }, tags: { domainSuggestions: 'junk' } },
    });
    await updateSection(api, 'tags', {});
    expect(await stored(api)).toEqual({
      shelf: { enabled: 'yes' },
      tags: { domainSuggestions: true, titleTags: false },
    });
    expect(parseShelfSettings(await stored(api)).enabled).toBe(false);
  });

  it('a storage failure reads as the defaults and a failed write rejects', async () => {
    const api = createFakeChromeApi();
    api.fake.failNext('storage.sync.get', 'offline');
    expect(await readSection(api, 'search')).toEqual(DEFAULT_SEARCH_SETTINGS);
    api.fake.failNext('storage.sync.set', 'quota');
    await expect(updateSection(api, 'tags', { domainSuggestions: false })).rejects.toThrow('quota');
    expect(await readSection(api, 'tags')).toEqual(DEFAULT_TAGS_SETTINGS);
  });
});
