import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import { InvalidSettingsError, SETTINGS_KEY, updateShelfSettings } from './index';
import {
  DEFAULT_PERFORMANCE_SETTINGS,
  parsePerformanceSettings,
  readPerformanceSettings,
  subscribePerformanceSettings,
  updatePerformanceSettings,
  validatePerformancePatch,
} from './performance-settings';

describe('performance settings', () => {
  it('default to flag (never close), no budget, free-memory 15%, low power auto', () => {
    expect(DEFAULT_PERFORMANCE_SETTINGS).toEqual({
      memory: { freeThreshold: 0.15, action: 'flag', tabBudget: 'off' },
      lowPower: {
        mode: 'auto',
        cpuThreshold: 0.7,
        battery: 0.2,
        suspendIdleMin: 15,
        lightenPages: false,
        pauseExtensions: false,
      },
    });
    expect(parsePerformanceSettings(undefined)).toEqual(DEFAULT_PERFORMANCE_SETTINGS);
    expect(parsePerformanceSettings({ memory: 'nope', lowPower: [] })).toEqual(
      DEFAULT_PERFORMANCE_SETTINGS
    );
  });

  it('reads each field on its own: a corrupt one does not reset its neighbours', () => {
    expect(
      parsePerformanceSettings({
        memory: { freeThreshold: 0.1, action: 'explode', tabBudget: 50 },
        lowPower: { mode: 'on', cpuThreshold: 0.5, battery: 'unplugged', suspendIdleMin: 30 },
      })
    ).toEqual({
      memory: { freeThreshold: 0.1, action: 'flag', tabBudget: 50 },
      lowPower: {
        mode: 'on',
        cpuThreshold: 0.7,
        battery: 'unplugged',
        suspendIdleMin: 30,
        lightenPages: false,
        pauseExtensions: false,
      },
    });
  });

  it.each([
    ['freeThreshold', 'off', true],
    ['freeThreshold', 0.25, true],
    ['freeThreshold', 0.2, false],
    ['freeThreshold', '0.15', false],
    ['action', 'shelve-untagged', true],
    ['action', 'close', false],
    ['tabBudget', 25, true],
    ['tabBudget', 26, false],
    ['tabBudget', 0, false],
  ] as const)('memory.%s = %j is %s', (key, value, ok) => {
    const run = () => validatePerformancePatch({ memory: { [key]: value } });
    if (ok) expect(run()).toEqual({ memory: { [key]: value } });
    else expect(run).toThrow(InvalidSettingsError);
  });

  it.each([
    ['mode', 'auto', true],
    ['mode', true, false],
    ['cpuThreshold', 0.85, true],
    ['cpuThreshold', 0.5, false],
    ['battery', 'unplugged', true],
    ['battery', 0.2, true],
    ['battery', 0.1, false],
    ['suspendIdleMin', 5, true],
    ['suspendIdleMin', 10, false],
  ] as const)('lowPower.%s = %j is %s', (key, value, ok) => {
    const run = () => validatePerformancePatch({ lowPower: { [key]: value } });
    if (ok) expect(run()).toEqual({ lowPower: { [key]: value } });
    else expect(run).toThrow(InvalidSettingsError);
  });

  it('rejects unknown keys, unknown sections and non-objects', () => {
    for (const bad of [
      { memory: { other: 1 } },
      { lowPower: { other: 1 } },
      { shelf: {} },
      { memory: [] },
      { memory: null },
      [],
      null,
      'x',
      { memory: Object.create({ action: 'flag' }) },
    ]) {
      expect(() => validatePerformancePatch(bad)).toThrow(InvalidSettingsError);
    }
    // __proto__ cannot be smuggled in as a key.
    expect(() => validatePerformancePatch(JSON.parse('{"memory":{"__proto__":{"x":1}}}'))).toThrow(
      InvalidSettingsError
    );
  });

  it('a failing storage.sync reads as the defaults, flagged not ok', async () => {
    const api = createFakeChromeApi();
    api.fake.failNext('storage.sync.get', 'offline');
    expect(await readPerformanceSettings(api)).toEqual({
      settings: DEFAULT_PERFORMANCE_SETTINGS,
      ok: false,
    });
  });

  it('writing keeps the other sections and unknown keys, and other writers keep these', async () => {
    const api = createFakeChromeApi();
    await api.storage.sync.set({ [SETTINGS_KEY]: { future: 1, memory: { extra: true } } });
    await updatePerformanceSettings(api, { memory: { action: 'suspend' } });
    await updateShelfSettings(api, { enabled: true });
    await updatePerformanceSettings(api, { lowPower: { mode: 'off' } });
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    expect(stored).toMatchObject({
      future: 1,
      shelf: { enabled: true },
      memory: { extra: true, action: 'suspend', freeThreshold: 0.15, tabBudget: 'off' },
      lowPower: { mode: 'off', cpuThreshold: 0.7 },
    });
    expect((await readPerformanceSettings(api)).settings.memory.action).toBe('suspend');
  });

  it('notifies on a sync change with the parsed settings', async () => {
    const api = createFakeChromeApi();
    const seen: unknown[] = [];
    const off = subscribePerformanceSettings(api, (s) => seen.push(s));
    await updatePerformanceSettings(api, { memory: { tabBudget: 25 } });
    off();
    await updatePerformanceSettings(api, { memory: { tabBudget: 50 } });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ memory: { tabBudget: 25 } });
  });
});
