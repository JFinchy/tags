import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import {
  addTicketPrefix,
  DEFAULT_DEVELOPER_SETTINGS,
  learnTicketPrefix,
  listTicketPrefixes,
  MAX_TICKET_PREFIXES,
  parseDeveloperSettings,
  readDeveloperSettings,
  removeTicketPrefix,
  subscribeDeveloperSettings,
  updateDeveloperSettings,
  validateDeveloperPatch,
} from './developer-settings';
import { InvalidSettingsError, SETTINGS_KEY, updateShelfSettings } from './index';

/**
 * The Developer section (§7.9, §7.17 settings): master switch, providers, ticket prefixes,
 * sub-pages-as-one and auto-tags — all defaulting ON. The UI lands in M3-3; this module is the
 * keys, defaults and the prefix store hook it writes through.
 */

describe('developer settings', () => {
  it('default to on with no prefixes and every provider recognised', () => {
    expect(DEFAULT_DEVELOPER_SETTINGS).toEqual({
      enabled: true,
      autoTags: true,
      subPagesAsOne: true,
      prefixes: [],
      providers: {
        github: true,
        gitlab: true,
        bitbucket: true,
        jira: true,
        linear: true,
        shortcut: true,
        asana: true,
        sentry: true,
        vercel: true,
        netlify: true,
        custom: true,
      },
    });
    expect(parseDeveloperSettings(undefined)).toEqual(DEFAULT_DEVELOPER_SETTINGS);
    expect(parseDeveloperSettings({})).toEqual(DEFAULT_DEVELOPER_SETTINGS);
  });

  it('reads each field on its own', () => {
    const parsed = parseDeveloperSettings({
      developer: {
        enabled: 'yes', // corrupt: falls back to on
        autoTags: false,
        subPagesAsOne: false,
        prefixes: ['eng', 5, 'OPS', 'eng'],
        providers: { github: false, bogus: true },
      },
    });
    expect(parsed.enabled).toBe(true);
    expect(parsed.autoTags).toBe(false);
    expect(parsed.subPagesAsOne).toBe(false);
    expect(parsed.prefixes).toEqual(['ENG', 'OPS']); // normalised, junk dropped, de-duplicated
    expect(parsed.providers.github).toBe(false);
    expect(Object.hasOwn(parsed.providers, 'bogus')).toBe(false);
    expect(parsed.providers.gitlab).toBe(true); // absent = on
  });

  it('caps the prefix list and rejects an unusable stored prefix', () => {
    const many = Array.from({ length: MAX_TICKET_PREFIXES + 10 }, (_, i) => `P${i}`);
    const parsed = parseDeveloperSettings({ developer: { prefixes: [...many, 'EN G'] } });
    expect(parsed.prefixes).toHaveLength(MAX_TICKET_PREFIXES);
    expect(parsed.prefixes[0]).toBe('P0');
    expect(parsed.prefixes).not.toContain('EN G');
  });

  it('a failing storage.sync reads as the defaults', async () => {
    const api = createFakeChromeApi();
    api.fake.failNext('storage.sync.get', 'offline');
    expect(await readDeveloperSettings(api)).toEqual({
      settings: DEFAULT_DEVELOPER_SETTINGS,
      ok: false,
    });
  });

  it('rejects an invalid patch strictly', () => {
    expect(validateDeveloperPatch({ autoTags: false })).toEqual({ autoTags: false });
    expect(validateDeveloperPatch({ prefixes: ['eng'] })).toEqual({ prefixes: ['ENG'] });
    expect(validateDeveloperPatch({ providers: { github: false } })).toEqual({
      providers: { github: false },
    });
    for (const bad of [
      { enabled: 'on' },
      { autoTags: 1 },
      { subPagesAsOne: null },
      { prefixes: 'ENG' },
      { prefixes: ['EN G'] },
      { prefixes: [5] },
      { providers: { bogus: false } },
      { providers: { github: 'no' } },
      { connectToken: 'x' },
      [],
      null,
      'x',
    ]) {
      expect(() => validateDeveloperPatch(bad)).toThrow(InvalidSettingsError);
    }
  });

  it('a write keeps other sections and unknown developer keys', async () => {
    const api = createFakeChromeApi();
    await api.storage.sync.set({
      [SETTINGS_KEY]: { future: 1, developer: { futureFlag: true }, shelf: { enabled: true } },
    });
    await updateDeveloperSettings(api, { autoTags: false });
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY] as Record<
      string,
      unknown
    >;
    expect(stored).toMatchObject({
      future: 1,
      shelf: { enabled: true },
      developer: { futureFlag: true, autoTags: false, enabled: true },
    });
    await updateShelfSettings(api, { enabled: false });
    const after = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY] as Record<
      string,
      unknown
    >;
    expect((after.developer as Record<string, unknown>).autoTags).toBe(false);
    expect((after.shelf as Record<string, unknown>).enabled).toBe(false);
  });

  it('a partial providers patch keeps the other provider switches', async () => {
    const api = createFakeChromeApi();
    await updateDeveloperSettings(api, { providers: { github: false } });
    await updateDeveloperSettings(api, { providers: { gitlab: false } });
    const { settings } = await readDeveloperSettings(api);
    expect(settings.providers.github).toBe(false); // the first patch must not be lost
    expect(settings.providers.gitlab).toBe(false);
    expect(settings.providers.bitbucket).toBe(true);
    // A non-providers patch leaves the record alone too.
    await updateDeveloperSettings(api, { autoTags: false });
    const after = await readDeveloperSettings(api);
    expect(after.settings.providers.github).toBe(false);
    expect(after.settings.autoTags).toBe(false);
  });

  it('delivers a change made on another device', async () => {
    const api = createFakeChromeApi();
    const seen: boolean[] = [];
    subscribeDeveloperSettings(api, (s) => seen.push(s.enabled));
    await updateDeveloperSettings(api, { enabled: false });
    expect(seen).toEqual([false]);
  });
});

describe('the ticket-prefix store hook (learning is M3-3, the store is here)', () => {
  it('adds a manual prefix, normalised and de-duplicated', async () => {
    const api = createFakeChromeApi();
    expect(await addTicketPrefix(api, ' eng ')).toBe('ENG');
    expect(await addTicketPrefix(api, 'ENG')).toBe('ENG');
    expect(await listTicketPrefixes(api)).toEqual(['ENG']);
  });

  it('refuses a prefix that cannot be one', async () => {
    const api = createFakeChromeApi();
    for (const bad of ['', 'EN G', '1ENG', 'ENG-1']) {
      await expect(addTicketPrefix(api, bad)).rejects.toThrow(InvalidSettingsError);
    }
    expect(await listTicketPrefixes(api)).toEqual([]);
  });

  it('learns a prefix from a recognised key, once, and says it stored it', async () => {
    const api = createFakeChromeApi();
    expect(await learnTicketPrefix(api, 'OPS-7')).toEqual({ prefix: 'OPS', stored: true });
    expect(await learnTicketPrefix(api, 'ops-12')).toEqual({ prefix: 'OPS', stored: true });
    expect(await listTicketPrefixes(api)).toEqual(['OPS']);
  });

  it('a full list reports stored:false instead of pretending the prefix was learned (review #11)', async () => {
    const api = createFakeChromeApi();
    for (let i = 0; i < MAX_TICKET_PREFIXES; i++) await addTicketPrefix(api, `K${i}`);
    expect(await learnTicketPrefix(api, 'OPS-7')).toEqual({ prefix: 'OPS', stored: false });
    const stored = await listTicketPrefixes(api);
    expect(stored).toHaveLength(MAX_TICKET_PREFIXES);
    expect(stored).not.toContain('OPS');
    // A prefix already on the list still answers stored: true, full list or not.
    expect(await learnTicketPrefix(api, 'K0-1')).toEqual({ prefix: 'K0', stored: true });
  });

  it('learning only takes a whole key-shaped string', async () => {
    // `UTF-8` IS key-shaped: learning is only ever handed keys Tagged already recognised (a Jira
    // URL, an allowlisted title), so the shape is the whole contract. Guarding extraction
    // against `UTF-8` is the allowlist's job (packages/url table tests), not this hook's.
    const api = createFakeChromeApi();
    expect(await learnTicketPrefix(api, 'no-dash')).toBeUndefined();
    expect(await learnTicketPrefix(api, 'ENG-')).toBeUndefined();
    expect(await learnTicketPrefix(api, '')).toBeUndefined();
    expect(await learnTicketPrefix(api, 'two words')).toBeUndefined();
    expect(await listTicketPrefixes(api)).toEqual([]);
  });

  it('removes a prefix (and tolerates one that is not there)', async () => {
    const api = createFakeChromeApi();
    await addTicketPrefix(api, 'ENG');
    await addTicketPrefix(api, 'OPS');
    await removeTicketPrefix(api, 'eng');
    expect(await listTicketPrefixes(api)).toEqual(['OPS']);
    await removeTicketPrefix(api, 'ENG');
    expect(await listTicketPrefixes(api)).toEqual(['OPS']);
  });

  it('keeps the learned list under the same settings key as everything else', async () => {
    const api = createFakeChromeApi();
    await learnTicketPrefix(api, 'ENG-142');
    const root = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY] as Record<
      string,
      unknown
    >;
    expect(root.developer).toMatchObject({ prefixes: ['ENG'], enabled: true });
  });
});
