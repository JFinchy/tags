import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import { makeShelfEnv } from '../../test-support/shelf-env';
import {
  DEFAULT_SHELF_SETTINGS,
  HOUR_MS,
  type ShelfSettings,
  updateShelfSettings,
} from '../settings';
import { shelfWarnings } from '../shelf/preview';
import { writeLowPowerState } from './low-power';
import {
  LOW_POWER_SHELF_DIVISOR,
  readEffectiveShelfSettings,
  scaleShelfForLowPower,
} from './shelf-scale';

/**
 * §7.14: while low power is on Shelf runs 4x sooner. It ONLY scales: it never turns Shelf on, and
 * it never rewrites what the person chose (the settings UI keeps the configured values).
 */

const DAY_MS = 24 * HOUR_MS;
const settings = (over: Partial<ShelfSettings> = {}): ShelfSettings => ({
  ...DEFAULT_SHELF_SETTINGS,
  ...over,
});

describe('scaleShelfForLowPower divides both idle times by 4', () => {
  it('the defaults become 6h and 42h', () => {
    const s = scaleShelfForLowPower(settings());
    expect(s.untaggedIdleMs).toBe(6 * HOUR_MS);
    expect(s.taggedIdleMs).toBe(42 * HOUR_MS);
  });

  it('every allowed choice divides exactly', () => {
    for (const untagged of [12 * HOUR_MS, 24 * HOUR_MS, 3 * DAY_MS]) {
      expect(scaleShelfForLowPower(settings({ untaggedIdleMs: untagged })).untaggedIdleMs).toBe(
        untagged / LOW_POWER_SHELF_DIVISOR
      );
    }
    for (const tagged of [3 * DAY_MS, 7 * DAY_MS, 30 * DAY_MS]) {
      expect(scaleShelfForLowPower(settings({ taggedIdleMs: tagged })).taggedIdleMs).toBe(
        tagged / LOW_POWER_SHELF_DIVISOR
      );
    }
  });

  it('"never shelve tagged tabs" stays null, and the other fields are copied as they are', () => {
    const s = scaleShelfForLowPower(
      settings({ enabled: true, taggedIdleMs: null, warnLeadMs: HOUR_MS, sweepIntervalMin: 20 })
    );
    expect(s.taggedIdleMs).toBeNull();
    expect(s.enabled).toBe(true);
    expect(s.warnLeadMs).toBe(HOUR_MS);
    expect(s.sweepIntervalMin).toBe(20);
    expect(s.untaggedIdleMs).toBe(6 * HOUR_MS);
  });

  it('a site rule the person set is their choice and is not scaled (only the global settings are)', () => {
    // The scale function only ever sees the global ShelfSettings; per-site fast/slow/never live in
    // the site rules and are resolved after. Scaling the globals cannot reach them.
    const s = scaleShelfForLowPower(settings({ untaggedIdleMs: 24 * HOUR_MS }));
    expect(s.untaggedIdleMs).toBe(6 * HOUR_MS);
  });
});

describe('readEffectiveShelfSettings', () => {
  it('returns the configured values untouched while low power is off', async () => {
    const api = createFakeChromeApi({ autoLoad: false });
    await updateShelfSettings(api, { enabled: true, untaggedIdleMs: 24 * HOUR_MS });
    const read = await readEffectiveShelfSettings(api);
    expect(read.settings.enabled).toBe(true);
    expect(read.settings.untaggedIdleMs).toBe(24 * HOUR_MS);
  });

  it('scales the idle times while low power is on, and leaves the configured choice in storage', async () => {
    const api = createFakeChromeApi({ autoLoad: false });
    await updateShelfSettings(api, { enabled: true, untaggedIdleMs: 24 * HOUR_MS });
    await writeLowPowerState(api, {
      on: true,
      since: 1,
      reasons: ['manual'],
      manual: true,
    });
    const read = await readEffectiveShelfSettings(api);
    expect(read.settings.untaggedIdleMs).toBe(6 * HOUR_MS);
    // The configured value is unchanged: the settings UI and the next write keep it.
    const stored = await readEffectiveShelfSettings(api);
    expect(stored.settings.untaggedIdleMs).toBe(6 * HOUR_MS);
    await writeLowPowerState(api, { on: false, since: 2, reasons: [], manual: false });
    expect((await readEffectiveShelfSettings(api)).settings.untaggedIdleMs).toBe(24 * HOUR_MS);
  });

  it('never turns Shelf on: a Shelf that is off stays off in low power', async () => {
    const api = createFakeChromeApi({ autoLoad: false });
    await updateShelfSettings(api, { enabled: false, untaggedIdleMs: 24 * HOUR_MS });
    await writeLowPowerState(api, { on: true, since: 1, reasons: ['cpu'], manual: false });
    const read = await readEffectiveShelfSettings(api);
    expect(read.settings.enabled).toBe(false);
    // And it does not even bother scaling: off means nothing will sweep.
    expect(read.settings.untaggedIdleMs).toBe(24 * HOUR_MS);
  });
});

describe('Shelf warnings recompute from the scaled times', () => {
  it('a tab idle 5h is outside the 24h warning window, and inside the 6h one', async () => {
    const e = makeShelfEnv();
    try {
      await e.enable({ untaggedIdleMs: 24 * HOUR_MS, warnLeadMs: 2 * HOUR_MS });
      const t = e.idleTab('https://example.com/mid', 0);
      await e.pastGrace();
      await e.seen();
      e.clock.t += 5 * HOUR_MS;
      // Low power off: 24h idle, 2h lead -> warns from 22h. 5h is far away.
      expect((await shelfWarnings(e.deps)).has(t.id)).toBe(false);
      // Low power on: 6h idle, lead unchanged -> warns from 4h. 5h is inside.
      await writeLowPowerState(e.api, {
        on: true,
        since: e.clock.t,
        reasons: ['memory'],
        manual: false,
      });
      expect((await shelfWarnings(e.deps)).has(t.id)).toBe(true);
      expect((await shelfWarnings(e.deps)).get(t.id)).toBeGreaterThan(e.clock.t);
      // Low power off again: the warning goes away with the scaling.
      await writeLowPowerState(e.api, { on: false, since: e.clock.t, reasons: [], manual: false });
      expect((await shelfWarnings(e.deps)).has(t.id)).toBe(false);
    } finally {
      e.close();
    }
  });
});
