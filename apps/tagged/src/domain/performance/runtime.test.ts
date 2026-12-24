import { describe, expect, it, vi } from 'vitest';
import { makeEnv } from '../../test-support/env';
import { updatePerformanceSettings, updateShelfSettings } from '../settings';
import { exemptionContext } from './candidates';
import { muteTabs, readClaims } from './mute';
import {
  CPU_WATCH_ALARM,
  CPU_WATCH_PERIOD_MIN,
  createPerformanceRuntime,
  MEMORY_CHECK_ALARM,
  MEMORY_CHECK_PERIOD_MIN,
} from './runtime';

/**
 * The runtime's wiring (§7.12, §7.14): which alarms exist when, when the offscreen battery document
 * is open, and that the rate limit really is one memory step per check. The decisions themselves
 * are unit-tested elsewhere; these are the switches around them.
 */

const GB = 1024 ** 3;
const PRESSURED = { capacity: 8 * GB, availableCapacity: 0.5 * GB };
const COMFY = { capacity: 8 * GB, availableCapacity: 4 * GB };

function setup() {
  const e = makeEnv();
  let now = 1_000_000;
  const api = e.api;
  api.fake.setMemory(COMFY);
  const runtime = createPerformanceRuntime({
    api,
    db: e.db,
    mru: e.mru,
    locks: e.locks,
    sites: e.sites,
    now: () => {
      now += 1;
      return now;
    },
  });
  return {
    e,
    api,
    runtime,
    setMemory: (info: { capacity: number; availableCapacity: number }) => api.fake.setMemory(info),
    advanceCpu: (busyMs: number, idleMs: number) => api.fake.advanceCpu(busyMs, idleMs),
    tick: (ms: number) => {
      now += ms;
    },
    now: () => now,
    alarm: async (name: string) => api.alarms.get(name),
  };
}

describe('alarm lifecycle', () => {
  it('with a memory feature on and Shelf off, memory-check runs every 5 minutes', async () => {
    const t = setup();
    try {
      await updatePerformanceSettings(t.api, {
        memory: { freeThreshold: 0.15, action: 'flag', tabBudget: 'off' },
      });
      await t.runtime.check('manual');
      expect(await t.alarm(MEMORY_CHECK_ALARM)).toMatchObject({
        periodInMinutes: MEMORY_CHECK_PERIOD_MIN,
      });
    } finally {
      t.e.close();
    }
  });

  it('with Shelf on it stands down: the sweep alarm is the cadence', async () => {
    const t = setup();
    try {
      await updateShelfSettings(t.api, { enabled: true });
      await updatePerformanceSettings(t.api, {
        memory: { freeThreshold: 0.15, action: 'flag', tabBudget: 'off' },
      });
      await t.runtime.check('manual');
      expect(await t.alarm(MEMORY_CHECK_ALARM)).toBeUndefined();
    } finally {
      t.e.close();
    }
  });

  it('with every feature off there is no alarm at all', async () => {
    const t = setup();
    try {
      await updatePerformanceSettings(t.api, {
        memory: { freeThreshold: 'off', action: 'flag', tabBudget: 'off' },
        lowPower: { mode: 'off', cpuThreshold: 'off', battery: 'off', suspendIdleMin: 15 },
      });
      await t.runtime.check('manual');
      expect(await t.alarm(MEMORY_CHECK_ALARM)).toBeUndefined();
    } finally {
      t.e.close();
    }
  });

  it('turning the feature off clears the alarm it had created', async () => {
    const t = setup();
    try {
      await updatePerformanceSettings(t.api, {
        memory: { freeThreshold: 0.15, action: 'flag', tabBudget: 'off' },
      });
      await t.runtime.check('manual');
      expect(await t.alarm(MEMORY_CHECK_ALARM)).toBeDefined();
      await updatePerformanceSettings(t.api, {
        memory: { freeThreshold: 'off' },
        lowPower: { mode: 'off', cpuThreshold: 'off', battery: 'off' },
      });
      await t.runtime.check('manual');
      expect(await t.alarm(MEMORY_CHECK_ALARM)).toBeUndefined();
    } finally {
      t.e.close();
    }
  });

  it('cpu-watch is scheduled only while the newest reading is above the threshold', async () => {
    const t = setup();
    try {
      await updatePerformanceSettings(t.api, {
        memory: { freeThreshold: 'off', action: 'flag', tabBudget: 'off' },
        lowPower: { mode: 'auto', cpuThreshold: 0.7, battery: 'off', suspendIdleMin: 30 },
      });
      // First sample alone proves nothing: one sample is not a reading, so no watch.
      t.advanceCpu(30_000, 0);
      await t.runtime.check('cpu-watch');
      expect(await t.alarm(CPU_WATCH_ALARM)).toBeUndefined();
      // A second sample a gap later gives a 100%-busy reading: the watch starts.
      t.tick(30_000);
      t.advanceCpu(30_000, 0);
      await t.runtime.check('cpu-watch');
      expect(await t.alarm(CPU_WATCH_ALARM)).toMatchObject({
        periodInMinutes: CPU_WATCH_PERIOD_MIN,
      });
      // An idle gap drops the reading back under the threshold: the watch stops.
      t.tick(30_000);
      t.advanceCpu(0, 30_000);
      await t.runtime.check('cpu-watch');
      expect(await t.alarm(CPU_WATCH_ALARM)).toBeUndefined();
    } finally {
      t.e.close();
    }
  });
});

describe('the offscreen battery document', () => {
  it('opens only for Auto with a battery trigger', async () => {
    const t = setup();
    try {
      await updatePerformanceSettings(t.api, {
        lowPower: { mode: 'auto', cpuThreshold: 'off', battery: 0.2, suspendIdleMin: 30 },
      });
      await t.runtime.check('manual');
      expect(t.api.fake.offscreenDocument?.reasons).toContain('BATTERY_STATUS');

      await updatePerformanceSettings(t.api, { lowPower: { battery: 'off' } });
      await t.runtime.check('manual');
      expect(t.api.fake.offscreenDocument).toBeUndefined();

      await updatePerformanceSettings(t.api, { lowPower: { battery: 0.2, mode: 'off' } });
      await t.runtime.check('manual');
      expect(t.api.fake.offscreenDocument).toBeUndefined();

      await updatePerformanceSettings(t.api, { lowPower: { mode: 'on', battery: 0.2 } });
      await t.runtime.check('manual');
      // `on` is "always on": it needs no trigger, so it needs no battery watch either.
      expect(t.api.fake.offscreenDocument).toBeUndefined();
    } finally {
      t.e.close();
    }
  });

  it('a check that is only about the budget does not open it', async () => {
    const t = setup();
    try {
      await updatePerformanceSettings(t.api, {
        memory: { freeThreshold: 'off', action: 'flag', tabBudget: 25 },
        lowPower: { mode: 'off', cpuThreshold: 'off', battery: 'off', suspendIdleMin: 30 },
      });
      await t.runtime.check('tab-created');
      expect(t.api.fake.offscreenDocument).toBeUndefined();
    } finally {
      t.e.close();
    }
  });
});

describe('the step-0 rate limit', () => {
  it('a tab-created check flags the budget excess but takes no memory step', async () => {
    const t = setup();
    try {
      // The budget choices are 25/50/100/off. Load a window well over 25 and check the rate limit:
      // the excess is flagged, but the memory pressure takes NO step on `tab-created`.
      await updatePerformanceSettings(t.api, {
        memory: { freeThreshold: 0.15, action: 'flag', tabBudget: 25 },
      });
      for (let i = 0; i < 30; i += 1) {
        t.api.fake.addTab({ url: `https://example.com/${i}`, active: false });
      }
      t.setMemory(PRESSURED);
      const r = await t.runtime.check('tab-created');
      expect(r.memory?.pressure).toBe(true);
      const excess = r.memory?.overBudget.map((w) => w.excess).reduce((a, b) => a + b, 0) ?? 0;
      expect(excess).toBeGreaterThan(0);
      // Exactly the budget excess: the memory step is 0 on this source, so it adds nothing.
      // Exactly the budget excess, never more: the memory step is 0 on this source, so pressure
      // alone would have added MEMORY_STEP more on top.
      expect(r.memory?.flagged).toBe(excess);
    } finally {
      t.e.close();
    }
  });

  it('a memory-alarm check does take the step, so the flags grow', async () => {
    const t = setup();
    try {
      await updatePerformanceSettings(t.api, {
        memory: { freeThreshold: 0.15, action: 'flag', tabBudget: 'off' },
      });
      for (let i = 0; i < 8; i += 1) {
        t.api.fake.addTab({ url: `https://example.com/${i}`, active: false });
      }
      t.setMemory(PRESSURED);
      const r = await t.runtime.check('memory-alarm');
      expect(r.memory?.pressure).toBe(true);
      expect(r.memory?.flagged).toBe(5); // MEMORY_STEP
    } finally {
      t.e.close();
    }
  });

  it('a step of 0 keeps the flags a previous check already set', async () => {
    const t = setup();
    try {
      await updatePerformanceSettings(t.api, {
        memory: { freeThreshold: 0.15, action: 'flag', tabBudget: 'off' },
      });
      for (let i = 0; i < 8; i += 1) {
        t.api.fake.addTab({ url: `https://example.com/${i}`, active: false });
      }
      t.setMemory(PRESSURED);
      await t.runtime.check('memory-alarm');
      const afterStep = await t.runtime.status();
      expect(afterStep.flagged).toBe(5);
      t.tick(1_000);
      await t.runtime.check('tab-created');
      expect((await t.runtime.status()).flagged).toBe(5);
    } finally {
      t.e.close();
    }
  });
});

describe('isLowPower', () => {
  it('is a synchronous cached gate that follows the state', async () => {
    const t = setup();
    try {
      await updatePerformanceSettings(t.api, {
        memory: { freeThreshold: 'off', action: 'flag', tabBudget: 'off' },
        lowPower: { mode: 'off', cpuThreshold: 'off', battery: 'off', suspendIdleMin: 30 },
      });
      await t.runtime.check('manual');
      expect(t.runtime.isLowPower()).toBe(false);
      await updatePerformanceSettings(t.api, { lowPower: { mode: 'on' } });
      await t.runtime.check('manual');
      expect(t.runtime.isLowPower()).toBe(true);
    } finally {
      t.e.close();
    }
  });
});

describe('a tab on its way to a keep-loaded site in low power', () => {
  it('is neither muted nor a candidate', async () => {
    const t = setup();
    try {
      await t.e.sites.create({ pattern: 'keep.test', memory: 'keep-loaded' });
      const tab = t.api.fake.addTab({ url: 'https://public.test/a', active: false });
      const moving = { ...tab, pendingUrl: 'https://keep.test/b' };
      const none = new Set<string>();
      expect(exemptionContext(t.e, moving, none, 's', new Set(), () => undefined).keepLoaded).toBe(
        true
      );
      await t.api.tabs.update(tab.id, { url: 'https://keep.test/b' });
      await updatePerformanceSettings(t.api, { lowPower: { mode: 'on' } });
      await t.runtime.check('manual');
      expect((await t.api.tabs.get(tab.id)).muted).not.toBe(true);
    } finally {
      t.e.close();
    }
  });
});

describe('a meeting tab that starts playing in low power', () => {
  it('is not muted', async () => {
    const t = setup();
    const off = t.runtime.register();
    try {
      await updatePerformanceSettings(t.api, { lowPower: { mode: 'on' } });
      await t.runtime.check('manual');
      const call = t.api.fake.addTab({ url: 'https://meet.google.com/abc', active: false });
      const noise = t.api.fake.addTab({ url: 'https://public.test/a', active: false });
      t.api.fake.setAudible(call.id, true);
      t.api.fake.setAudible(noise.id, true);
      await vi.waitFor(async () => expect((await t.api.tabs.get(noise.id)).muted).toBe(true));
      expect((await t.api.tabs.get(call.id)).muted).not.toBe(true);
    } finally {
      off();
      t.e.close();
    }
  });
});

describe('a private tab that starts playing in low power', () => {
  it('is not muted, so its id is never recorded', async () => {
    const t = setup();
    const off = t.runtime.register();
    try {
      await updatePerformanceSettings(t.api, { lowPower: { mode: 'on' } });
      await t.runtime.check('manual');
      const normal = t.api.fake.addTab({ url: 'https://public.test/a', active: false });
      const secret = t.api.fake.addTab({ url: 'https://hidden.test/a', active: false });
      t.api.fake.setIncognito(secret.id, true);
      t.api.fake.setAudible(secret.id, true);
      t.api.fake.setAudible(normal.id, true);
      await vi.waitFor(async () => expect((await t.api.tabs.get(normal.id)).muted).toBe(true));
      expect((await t.api.tabs.get(secret.id)).muted).not.toBe(true);
      expect(await readClaims(t.api)).toEqual([normal.id]);
    } finally {
      off();
      t.e.close();
    }
  });
});

describe('switching to a split Tagged muted', () => {
  it('unmutes both panes, since both are on screen, and nothing else', async () => {
    const t = setup();
    try {
      const [a, b, c] = ['a', 'b', 'c'].map((n) =>
        t.api.fake.addTab({ url: `https://example.com/${n}`, active: false })
      );
      t.api.fake.addTab({ url: 'https://example.com/front', active: true });
      t.api.fake.setSplitView([a!.id, b!.id]);
      await muteTabs(t.api, [a!, b!, c!]);
      const off = t.runtime.register();
      await t.api.tabs.update(a!.id, { active: true });
      await vi.waitFor(async () => {
        expect((await t.api.tabs.get(b!.id)).muted).toBe(false);
      });
      expect((await t.api.tabs.get(a!.id)).muted).toBe(false);
      expect((await t.api.tabs.get(c!.id)).muted).toBe(true);
      expect(await readClaims(t.api)).toEqual([c!.id]);
      off();
    } finally {
      t.e.close();
    }
  });
});

describe('low power ending by itself', () => {
  it('a check after the triggers clear gives the sound back', async () => {
    const t = setup();
    try {
      await updatePerformanceSettings(t.api, {
        memory: { freeThreshold: 0.15, action: 'flag', tabBudget: 'off' },
        lowPower: { mode: 'auto', cpuThreshold: 'off', battery: 'off', suspendIdleMin: 30 },
      });
      const a = t.api.fake.addTab({ url: 'https://example.com/a', active: false });
      t.api.fake.addTab({ url: 'https://example.com/front', active: true });
      t.setMemory(PRESSURED);
      expect((await t.runtime.check('manual')).lowPower.on).toBe(true);
      expect((await t.api.tabs.get(a.id)).muted).toBe(true);
      t.setMemory(COMFY);
      // The first quiet check starts the off timer; the one after it ends low power.
      await t.runtime.check('manual');
      t.tick(11 * 60_000);
      expect((await t.runtime.check('manual')).lowPower.on).toBe(false);
      expect((await t.api.tabs.get(a.id)).muted).toBe(false);
      expect(await readClaims(t.api)).toEqual([]);
    } finally {
      t.e.close();
    }
  });
});
