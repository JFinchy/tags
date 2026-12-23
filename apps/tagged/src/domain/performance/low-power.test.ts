import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import { DEFAULT_PERFORMANCE_SETTINGS, type PerformanceSettings } from '../settings';
import type { CpuRaw } from './cpu';
import {
  type BatteryReading,
  evaluateLowPower,
  INITIAL_LOW_POWER,
  LOW_POWER_HYSTERESIS_MS,
  LOW_POWER_LOG_MAX,
  type LowPowerState,
  parseBattery,
  parseLowPowerState,
  readTransitions,
  recordTransition,
  transitioned,
} from './low-power';

const MIN = 60_000;
const S = 1000;
const GB = 1024 ** 3;
const settings = (
  lowPower: Partial<PerformanceSettings['lowPower']> = {},
  memory: Partial<PerformanceSettings['memory']> = {}
): PerformanceSettings => ({
  memory: { ...DEFAULT_PERFORMANCE_SETTINGS.memory, ...memory },
  lowPower: { ...DEFAULT_PERFORMANCE_SETTINGS.lowPower, ...lowPower },
});
const plenty = { capacity: 16 * GB, availableCapacity: 8 * GB };
const starved = { capacity: 16 * GB, availableCapacity: 1 * GB };
const unplugged = (level: number, at = 0): BatteryReading => ({
  supported: true,
  level,
  charging: false,
  at,
});
const plugged = (level: number): BatteryReading => ({
  supported: true,
  level,
  charging: true,
  at: 0,
});
const NO_BATTERY: BatteryReading = { supported: false, at: 0 };

/** 5 samples 30 s apart ending at `end`, each interval `busy` of 1000 ticks busy. */
function busyRun(end: number, busy: number): CpuRaw[] {
  return Array.from({ length: 5 }, (_v, i) => ({
    at: end - (4 - i) * 30 * S,
    total: i * 1000,
    idle: i * (1000 - busy),
    processors: 4,
  }));
}
const evalAt = (
  now: number,
  prev: LowPowerState,
  o: {
    samples?: CpuRaw[];
    memory?: typeof plenty;
    battery?: BatteryReading;
    settings?: PerformanceSettings;
  } = {}
) =>
  evaluateLowPower(
    o.samples ?? [],
    o.memory ?? plenty,
    o.battery,
    o.settings ?? settings(),
    prev,
    now
  );

describe('evaluateLowPower: turning on', () => {
  it('stays off with nothing wrong', () => {
    expect(evalAt(1000, INITIAL_LOW_POWER)).toEqual(INITIAL_LOW_POWER);
  });

  it('turns on for sustained cpu', () => {
    const now = 10 * MIN;
    const s = evalAt(now, INITIAL_LOW_POWER, { samples: busyRun(now, 900) });
    expect(s).toMatchObject({ on: true, since: now, reasons: ['cpu'] });
  });

  it('does not turn on for a cpu spike shorter than 2 minutes', () => {
    const now = 10 * MIN;
    const spike = busyRun(now, 900).slice(-4);
    expect(evalAt(now, INITIAL_LOW_POWER, { samples: spike }).on).toBe(false);
  });

  it('cpu off ignores a pegged cpu', () => {
    const now = 10 * MIN;
    const st = evalAt(now, INITIAL_LOW_POWER, {
      samples: busyRun(now, 1000),
      settings: settings({ cpuThreshold: 'off' }),
    });
    expect(st.on).toBe(false);
  });

  it('turns on for low free memory, and not at exactly the threshold', () => {
    expect(evalAt(5, INITIAL_LOW_POWER, { memory: starved })).toMatchObject({
      on: true,
      reasons: ['memory'],
    });
    const edge = { capacity: 100, availableCapacity: 15 };
    expect(evalAt(5, INITIAL_LOW_POWER, { memory: edge }).on).toBe(false);
    expect(
      evalAt(5, INITIAL_LOW_POWER, {
        memory: starved,
        settings: settings({}, { freeThreshold: 'off' }),
      }).on
    ).toBe(false);
  });

  it.each([
    ['unplugged trigger, on battery at 90%', 'unplugged', unplugged(0.9), true],
    ['unplugged trigger, on the charger', 'unplugged', plugged(0.9), false],
    ['20% trigger, on battery at 19%', 0.2, unplugged(0.19), true],
    ['20% trigger, on battery at exactly 20%', 0.2, unplugged(0.2), false],
    ['20% trigger, on battery at 80%', 0.2, unplugged(0.8), false],
    ['20% trigger, charging at 5%', 0.2, plugged(0.05), false],
    ['battery off, on battery at 1%', 'off', unplugged(0.01), false],
    ['no battery at all (a desktop)', 'unplugged', NO_BATTERY, false],
    ['no reading yet', 'unplugged', undefined, false],
  ] as const)('battery: %s -> %s', (_name, trigger, reading, expected) => {
    const st = evalAt(0, INITIAL_LOW_POWER, {
      battery: reading,
      settings: settings({ battery: trigger }),
    });
    expect(st.on).toBe(expected);
    if (expected) expect(st.reasons).toEqual(['battery']);
  });

  it('collects every reason that applies, in a fixed order', () => {
    const now = 10 * MIN;
    const st = evalAt(
      now,
      { ...INITIAL_LOW_POWER, manual: true },
      {
        samples: busyRun(now, 900),
        memory: starved,
        battery: unplugged(0.1),
      }
    );
    expect(st.reasons).toEqual(['cpu', 'memory', 'battery', 'manual']);
  });
});

describe('evaluateLowPower: modes and manual', () => {
  it('mode on is always on, with the manual reason', () => {
    const st = evalAt(100, INITIAL_LOW_POWER, { settings: settings({ mode: 'on' }) });
    expect(st).toMatchObject({ on: true, since: 100, reasons: ['manual'] });
    // And it keeps its start time.
    expect(evalAt(900, st, { settings: settings({ mode: 'on' }) }).since).toBe(100);
  });

  it('mode off is never on, ignores every trigger and the manual switch, and clears it', () => {
    const now = 10 * MIN;
    const st = evalAt(
      now,
      { on: true, since: 1, reasons: ['manual'], manual: true },
      {
        samples: busyRun(now, 1000),
        memory: starved,
        battery: unplugged(0.01),
        settings: settings({ mode: 'off' }),
      }
    );
    expect(st).toEqual({ on: false, since: now, reasons: [], manual: false });
  });

  it('manual on turns auto on and manual off lets the hysteresis run it down', () => {
    const on = evalAt(0, { ...INITIAL_LOW_POWER, manual: true });
    expect(on).toMatchObject({ on: true, reasons: ['manual'] });
    const released = evalAt(5 * MIN, { ...on, manual: false });
    // Below every threshold from now: it lingers, then goes off after the hysteresis.
    expect(released).toMatchObject({ on: true, belowSince: 5 * MIN });
    expect(evalAt(5 * MIN + LOW_POWER_HYSTERESIS_MS, released).on).toBe(false);
  });
});

describe('evaluateLowPower: hysteresis', () => {
  const t0 = 100 * MIN;
  const on = evalAt(t0, INITIAL_LOW_POWER, { memory: starved });

  it('stays on for 10 minutes after every threshold is clear, then turns off', () => {
    const clear1 = evalAt(t0 + 1 * MIN, on);
    expect(clear1).toMatchObject({
      on: true,
      since: t0,
      reasons: ['memory'],
      belowSince: t0 + MIN,
    });
    const justBefore = evalAt(t0 + 1 * MIN + LOW_POWER_HYSTERESIS_MS - 1, clear1);
    expect(justBefore.on).toBe(true);
    const off = evalAt(t0 + 1 * MIN + LOW_POWER_HYSTERESIS_MS, clear1);
    expect(off).toMatchObject({
      on: false,
      reasons: [],
      since: t0 + 1 * MIN + LOW_POWER_HYSTERESIS_MS,
    });
    expect(off.belowSince).toBeUndefined();
  });

  it('a trigger firing again inside the window restarts the 10 minutes', () => {
    const clear = evalAt(t0 + 1 * MIN, on);
    const again = evalAt(t0 + 8 * MIN, clear, { memory: starved });
    expect(again).toMatchObject({ on: true, reasons: ['memory'] });
    expect(again.belowSince).toBeUndefined();
    const clear2 = evalAt(t0 + 9 * MIN, again);
    expect(evalAt(t0 + 9 * MIN + LOW_POWER_HYSTERESIS_MS - 1, clear2).on).toBe(true);
    expect(evalAt(t0 + 9 * MIN + LOW_POWER_HYSTERESIS_MS, clear2).on).toBe(false);
  });

  it('keeps its original start time through reason changes', () => {
    const swapped = evalAt(t0 + 2 * MIN, on, {
      battery: unplugged(0.5),
      settings: settings({ battery: 'unplugged' }),
    });
    expect(swapped).toMatchObject({ since: t0, reasons: ['battery'] });
  });

  it('is idempotent: re-evaluating with the same inputs and time changes nothing', () => {
    const inputs = [
      { prev: INITIAL_LOW_POWER, o: { memory: starved } },
      { prev: on, o: {} },
      { prev: evalAt(t0 + MIN, on), o: {} },
      { prev: { ...INITIAL_LOW_POWER, manual: true }, o: {} },
    ];
    for (const { prev, o } of inputs) {
      const once = evalAt(t0 + 3 * MIN, prev, o);
      expect(evalAt(t0 + 3 * MIN, once, o)).toEqual(once);
    }
  });

  it('a long gap in checks (a sleep) does not turn it off early or late: only elapsed time counts', () => {
    const clear = evalAt(t0 + 1 * MIN, on);
    // The machine slept for 3 hours; the next check finds it clear and long past the window.
    expect(evalAt(t0 + 3 * 60 * MIN, clear).on).toBe(false);
  });
});

describe('transitions and parsing', () => {
  it('transitioned: on/off flips and reason changes, not belowSince', () => {
    const a: LowPowerState = { on: true, since: 1, reasons: ['cpu'], manual: false };
    expect(transitioned(a, { ...a, belowSince: 5 })).toBe(false);
    expect(transitioned(a, { ...a, reasons: ['cpu', 'memory'] })).toBe(true);
    expect(transitioned(a, { ...a, on: false, reasons: [] })).toBe(true);
    expect(transitioned(INITIAL_LOW_POWER, INITIAL_LOW_POWER)).toBe(false);
  });

  it('keeps only the last 50 transitions', async () => {
    const api = createFakeChromeApi();
    for (let i = 0; i < LOW_POWER_LOG_MAX + 7; i += 1) {
      await recordTransition(api, { at: i, on: i % 2 === 0, reasons: ['cpu'] });
    }
    const log = await readTransitions(api);
    expect(log).toHaveLength(LOW_POWER_LOG_MAX);
    expect(log[0]?.at).toBe(7);
    expect(log.at(-1)?.at).toBe(LOW_POWER_LOG_MAX + 6);
  });

  it('never trusts stored state', () => {
    expect(parseLowPowerState(null)).toEqual(INITIAL_LOW_POWER);
    expect(
      parseLowPowerState({
        on: 1,
        since: 'x',
        reasons: ['cpu', 'bogus', 5],
        manual: 'y',
        belowSince: NaN,
      })
    ).toEqual({ on: false, since: 0, reasons: ['cpu'], manual: false });
    expect(parseBattery({ supported: true, level: 7, charging: false, at: 1 })).toEqual({
      supported: true,
      level: 1,
      charging: false,
      at: 1,
    });
    expect(parseBattery({ supported: true, level: 'x', charging: false, at: 1 })).toBeUndefined();
    expect(parseBattery({ supported: false, at: 3 })).toEqual({ supported: false, at: 3 });
    expect(parseBattery(undefined)).toBeUndefined();
  });
});
