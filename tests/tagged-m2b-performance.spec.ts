import { expect, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/**
 * Tagged M2b-3 acceptance: memory and tab load (§7.12), the no-extra-access half of low power mode
 * (§7.14) and the Performance panel, in real Chromium against the `--mode e2e` build.
 *
 * The memory reading and the CPU counters are injected through the harness hooks (behind the e2e
 * guard): a real machine cannot be made to run out of memory on demand. Everything else is real
 * Chrome — `tabs.discard`, `tabs.update({ muted })`, `system.memory`/`system.cpu`, the offscreen
 * document — and every Tagged action goes through the message API, never `worker.evaluate`.
 */
test.describe.configure({ mode: 'serial' });

const GB = 1024 ** 3;
/** Below the default 15% threshold: 6% free. */
const PRESSURED = { capacity: 8 * GB, availableCapacity: 0.5 * GB };
/** Plenty free: 50%. */
const COMFY = { capacity: 8 * GB, availableCapacity: 4 * GB };

let site: LocalSite;
let launched: LaunchedExtension;
let harness: Harness;
let harnessWindowId: number;

test.beforeAll(async () => {
  site = await startLocalSite();
  // No viewport emulation: Chrome 143 crashes when `tabs.discard` swaps an emulated page.
  launched = await launchExtension(TAGGED_EXTENSION, '', {
    noViewportEmulation: true,
    audio: true,
  });
  try {
    harness = await openHarness(launched.context, launched.extensionId);
    harnessWindowId = await harness.page.evaluate(
      async () => (await chrome.tabs.getCurrent())?.windowId as number
    );
  } catch (error) {
    await launched.close();
    throw error;
  }
});
test.afterAll(async () => {
  await launched?.close();
  await site?.close();
});

const a = (path: string) => `${site.origin}${path}`;

interface TabInfo {
  id: number;
  windowId: number;
  url: string;
  title: string;
  active: boolean;
  pinned: boolean;
  discarded: boolean;
  muted: boolean;
  audible: boolean;
  lastAccessed: number;
}
const allTabs = (): Promise<TabInfo[]> =>
  harness.page.evaluate(async () =>
    (await chrome.tabs.query({})).map((t) => ({
      id: t.id as number,
      windowId: t.windowId,
      url: t.url || t.pendingUrl || '',
      title: t.title || '',
      active: t.active,
      pinned: t.pinned === true,
      discarded: t.discarded === true,
      muted: t.mutedInfo?.muted === true,
      audible: t.audible === true,
      lastAccessed: t.lastAccessed ?? 0,
    }))
  );

/** Puts the tab in front and leaves it there: `active` is an exemption and a mute skip. */
async function activate(id: number) {
  await harness.page.evaluate(async (i) => {
    await chrome.tabs.update(i as number, { active: true });
  }, id);
  await expect
    .poll(() => harness.page.evaluate(async (i) => (await chrome.tabs.get(i)).active, id))
    .toBe(true);
}

/** Opens a background tab and waits until it is loaded (a `loading` tab is an exemption). */
async function openTab(url: string, props: { active?: boolean; pinned?: boolean } = {}) {
  const id = await harness.page.evaluate(
    async ([u, p]) =>
      (
        await chrome.tabs.create({
          url: u as string,
          active: (p as { active?: boolean }).active ?? false,
          pinned: (p as { pinned?: boolean }).pinned ?? false,
        })
      ).id as number,
    [url, props] as const
  );
  await expect
    .poll(() => harness.page.evaluate(async (i) => (await chrome.tabs.get(i)).status, id))
    .toBe('complete');
  return id;
}

/** Opens `n` background tabs on the local server and returns their ids, oldest first. */
async function openMany(n: number, prefix: string) {
  const ids: number[] = [];
  for (let i = 0; i < n; i += 1) {
    ids.push(await openTab(a(`/${prefix}-${i}`), { active: false }));
  }
  return ids;
}

type PerfPatch = Parameters<Harness['request']>[1] extends { patch: infer P } ? P : never;
const setPerf = (patch: PerfPatch) => harness.request('performance.set', { patch });

/**
 * Every tab except the harness's goes; settings and flags back to the product defaults. The memory
 * reading is overridden to "plenty free" and low power is forced off first: a heavily loaded host
 * can report real memory pressure, which would otherwise linger through the hysteresis and colour
 * the next test's reasons.
 */
async function reset() {
  await harness.page.evaluate(async (keep) => {
    for (const w of await chrome.windows.getAll()) {
      if (w.id !== keep) await chrome.windows.remove(w.id as number).catch(() => undefined);
    }
    const mine = await chrome.tabs.getCurrent();
    for (const t of await chrome.tabs.query({ windowId: keep })) {
      if (t.id !== mine?.id) await chrome.tabs.remove(t.id as number).catch(() => undefined);
    }
  }, harnessWindowId);
  await setPerf({
    memory: { freeThreshold: 'off', action: 'flag', tabBudget: 'off' },
    lowPower: { mode: 'off', cpuThreshold: 'off', battery: 'off', suspendIdleMin: 15 },
  });
  await harness.perfMemory(COMFY);
  // CPU samples live in storage.session and outlive a test: a run injected by one test would turn
  // the next one's low power on behind its back. Drop them, and any battery reading with them.
  await harness.page.evaluate(async () => {
    await chrome.storage.session.remove(['tagged.perf.cpu', 'tagged.lowpower.battery']);
  });
  await harness.perfCheck('manual');
  expect((await harness.perfState()).lowPower.on).toBe(false);
  await setPerf({
    memory: { freeThreshold: 0.15, action: 'flag', tabBudget: 'off' },
    lowPower: { mode: 'auto', cpuThreshold: 0.7, battery: 0.2, suspendIdleMin: 15 },
  });
  await harness.perfCheck('manual');
  await harness.page.bringToFront();
}
test.beforeEach(reset);

// ---- §7.12 memory and tab load ---------------------------------------------------------------

test('flag mode: the oldest idle non-exempt tabs are flagged, is:flagged finds them, nothing changes', async () => {
  const pinned = await openTab(a('/flag-pinned'), { pinned: true });
  const fresh = await openTab(a('/flag-fresh'), { active: false });
  const old = await openMany(4, 'flag-old');
  // Make the active tab the harness page's window neighbour so `fresh` is simply newer than `old`.
  await harness.page.bringToFront();
  await harness.perfMemory(PRESSURED);
  const r = await harness.perfCheck('memory-alarm');
  expect(r.memory?.pressure).toBe(true);
  // Step is 5: the four oldest idle plus one more candidate (the newer `fresh` is last in order).
  expect(r.memory?.flagged).toBeGreaterThanOrEqual(4);
  const flagged = (await harness.perfState()).flags.flags;
  const flaggedIds = Object.keys(flagged).map(Number);
  for (const id of old) expect(flaggedIds).toContain(id);
  expect(flaggedIds).not.toContain(pinned);
  // Nothing in the tab strip changed.
  const tabs = await allTabs();
  expect(tabs.filter((t) => t.discarded)).toHaveLength(0);
  expect(tabs.find((t) => t.id === pinned)?.pinned).toBe(true);
  expect(tabs.find((t) => t.id === fresh)?.discarded).toBe(false);
  // The palette finds them with is:flagged.
  await expect
    .poll(async () => {
      const q = await harness.request('palette.query', { input: 'is:flagged' });
      return q.results.flatMap((x) => (x.kind === 'tab' ? [x.tab.id] : [])).sort((x, y) => x - y);
    })
    .toEqual([...flaggedIds].sort((x, y) => x - y));
  // And the Performance view counts them.
  const view = await harness.request('performance.get', {});
  expect(view.view.flagged.length).toBe(flaggedIds.length);
  expect(view.view.memory?.pressure).toBe(true);
  // The trigger clearing clears the flags.
  await harness.perfMemory(COMFY);
  await harness.perfCheck('memory-alarm');
  expect(Object.keys((await harness.perfState()).flags.flags)).toHaveLength(0);
  // `fresh` is unused but was never the oldest: it may or may not have been inside the step of 5.
  expect(fresh).toBeGreaterThan(0);
});

test('suspend mode: the oldest idle non-exempt tabs really discard, pinned and active stay', async () => {
  await setPerf({ memory: { action: 'suspend' } });
  await openTab(a('/susp-pinned'), { pinned: true });
  const old = await openMany(4, 'susp-old');
  // The active tab must still be active at check time: the harness page itself is a chrome-extension
  // page (an exemption), so if it holds focus no real tab is "active".
  const active = await openTab(a('/susp-active'), { active: true });
  await activate(active);
  await harness.perfMemory(PRESSURED);
  const r = await harness.perfCheck('memory-alarm');
  expect(r.memory?.suspended).toBeGreaterThanOrEqual(1);
  // A discard can swap the WebContents (and the tab id), so assert by URL, which is stable.
  const oldUrls = old.map((_, i) => a(`/susp-old-${i}`));
  await expect
    .poll(async () => {
      const tabs = await allTabs();
      return oldUrls.filter((u) => tabs.find((t) => t.url === u)?.discarded).length;
    })
    .toBe(oldUrls.length);
  const tabs = await allTabs();
  const byUrl = (u: string) => tabs.find((t) => t.url === u);
  for (const u of oldUrls) {
    expect(byUrl(u)?.discarded, `${u} should be discarded`).toBe(true);
  }
  expect(byUrl(a('/susp-pinned'))?.discarded).toBe(false);
  expect(byUrl(a('/susp-pinned'))?.pinned).toBe(true);
  expect(byUrl(a('/susp-active'))?.discarded).toBe(false);
  expect(byUrl(a('/susp-active'))?.active).toBe(true);
  // Real Chrome agrees they are suspended (by the live ids).
  const liveIds = oldUrls.map((u) => byUrl(u)?.id as number);
  const realDiscarded = await harness.page.evaluate(async (ids) => {
    const out: Record<string, boolean> = {};
    for (const id of ids)
      out[String(id)] = (await chrome.tabs.get(id as number)).discarded === true;
    return out;
  }, liveIds);
  for (const id of liveIds) expect(realDiscarded[String(id)]).toBe(true);
});

test('tab budget: a window holding budget+3 loaded tabs flags exactly the excess', async () => {
  await setPerf({ memory: { action: 'flag', tabBudget: 25 } });
  // Open the window on the first tab: a `windows.create` starter tab would count toward the budget
  // like any other loaded tab and make the excess 4 instead of 3.
  const w = await harness.page.evaluate(async (u) => {
    const win = await chrome.windows.create({ focused: false, url: u as string });
    return win.id as number;
  }, a('/budget-0'));
  // Create them all in one round trip, then wait for the loads together: 28 sequential
  // create-and-wait would eat the whole test timeout under load.
  const ids = await harness.page.evaluate(
    async ([win, origin, n]) => {
      const existing = await chrome.tabs.query({ windowId: win as number });
      const out: number[] = existing.map((t) => t.id as number);
      for (let i = out.length; i < (n as number); i += 1) {
        const t = await chrome.tabs.create({
          windowId: win as number,
          url: `${origin as string}/budget-${i}`,
          active: false,
        });
        out.push(t.id as number);
      }
      return out;
    },
    [w, site.origin, 28] as const
  );
  await expect
    .poll(async () => {
      const t = await allTabs();
      return t.filter(
        (x) => x.windowId === w && !x.discarded && x.url.startsWith(`${site.origin}/budget-`)
      ).length;
    })
    .toBe(28);
  const r = await harness.perfCheck('tab-created');
  expect(r.memory?.overBudget.map((x) => x.excess)).toEqual([3]);
  const flagged = Object.keys((await harness.perfState()).flags.flags).map(Number);
  expect(flagged).toHaveLength(3);
  for (const id of flagged) expect(ids).toContain(id);
  // Exactly the excess: no more, no fewer.
  expect(r.memory?.flagged).toBe(3);
});

// ---- §7.14 low power -------------------------------------------------------------------------

/**
 * Samples the CPU at ~100% in 30 s steps until the 2-minute verdict is provable.
 *
 * Two margins matter. The first sample sits 30 s after the worker's clock because `sampleCpu`
 * ignores an ask within 20 s of the last one, and a real reading from startup would otherwise
 * swallow it. And the run takes two steps MORE than the bare minimum: each sample lands a
 * message round-trip after its `setNow`, so the timestamps drift apart by that latency and a
 * bare 5-sample run can span 119.98 s and fail `>= 120_000`.
 */
async function driveCpuHot(minutes: number) {
  // Start from the worker's own clock: jumping to a base an hour out would make every freshly
  // opened tab look idle past `suspendIdleMin`, and the action under test would suspend, not mute.
  const base = (await harness.status()).now;
  const steps = minutes * 2 + 3;
  for (let step = 1; step <= steps; step += 1) {
    await harness.setNow(base + step * 30_000);
    await harness.perfAdvanceCpu(30_000, 0);
    await harness.perfCheck('cpu-watch');
  }
}

test('low power: sustained CPU turns it on', async () => {
  await setPerf({
    memory: { freeThreshold: 'off', action: 'flag', tabBudget: 'off' },
    lowPower: { mode: 'auto', cpuThreshold: 0.7, battery: 'off', suspendIdleMin: 30 },
  });
  await harness.perfCheck('manual');
  expect((await harness.perfState()).lowPower.on).toBe(false);
  await driveCpuHot(2);
  const state = await harness.perfState();
  expect(state.lowPower.on).toBe(true);
  expect(state.lowPower.reasons).toContain('cpu');
  expect(state.alarms.cpuWatch).toBe(0.5);
  // The manual switch is not what turned it on.
  expect(state.lowPower.manual).toBe(false);
});

test('low power: background tabs mute, the active one does not, and turning it off unmutes only ours', async () => {
  await setPerf({
    memory: { freeThreshold: 'off', action: 'flag', tabBudget: 'off' },
    // No auto trigger: the manual switch is the only thing that can turn it on or off here.
    lowPower: { mode: 'auto', cpuThreshold: 'off', battery: 'off', suspendIdleMin: 30 },
  });
  await harness.perfCheck('manual');
  const bg = await openMany(3, 'lp-bg');
  // One tab the person muted themselves, before low power ever ran.
  const userMuted = await openTab(a('/lp-user-muted'), { active: false });
  await harness.page.evaluate(async (id) => {
    await chrome.tabs.update(id as number, { muted: true });
  }, userMuted);
  // Leave the real active tab in front, or the harness page (an exemption) would hold focus.
  const active = await openTab(a('/lp-active'), { active: true });
  await activate(active);

  await harness.request('performance.lowPower', { on: true });
  expect((await harness.perfState()).lowPower.on).toBe(true);
  await expect
    .poll(async () => {
      const tabs = await allTabs();
      return bg.filter((id) => tabs.find((t) => t.id === id)?.muted).length;
    })
    .toBe(bg.length);
  const tabs = await allTabs();
  expect(tabs.find((t) => t.id === active)?.muted).toBe(false);
  expect(tabs.find((t) => t.id === userMuted)?.muted).toBe(true);
  // Tagged claims only the tabs it muted.
  expect((await harness.perfState()).mutedByUs.slice().sort()).toEqual(bg.slice().sort());

  // Turning it off unmutes only what Tagged muted: the person's mute stays.
  const off = await harness.request('performance.lowPower', { on: false });
  expect(off.state.on).toBe(false);
  expect(off.summary).toMatch(/unmuted/i);
  await expect
    .poll(async () => {
      const now = await allTabs();
      return bg.filter((id) => now.find((t) => t.id === id)?.muted).length;
    })
    .toBe(0);
  const after = await allTabs();
  expect(after.find((t) => t.id === userMuted)?.muted).toBe(true);
  expect(after.find((t) => t.id === active)?.muted).toBe(false);
  expect((await harness.perfState()).mutedByUs).toEqual([]);
});

test('low power: >low power turns the manual switch on until it is turned off', async () => {
  await setPerf({
    memory: { freeThreshold: 'off', action: 'flag', tabBudget: 'off' },
    lowPower: { mode: 'auto', cpuThreshold: 'off', battery: 'off', suspendIdleMin: 30 },
  });
  await harness.perfCheck('manual');
  expect((await harness.perfState()).lowPower.on).toBe(false);
  const on = await harness.request('commands.run', { id: 'low-power' });
  expect(on.summary).toMatch(/Low power is on/);
  expect((await harness.perfState()).lowPower.on).toBe(true);
  expect((await harness.perfState()).lowPower.manual).toBe(true);
  // Policy: the manual switch lasts until it is turned off (no 1-hour expiry).
  const off = await harness.request('commands.run', { id: 'low-power' });
  expect(off.summary).toMatch(/Low power off|unmuted/i);
  expect((await harness.perfState()).lowPower.on).toBe(false);
  expect((await harness.perfState()).lowPower.manual).toBe(false);
});

test('low power leaves a tab that just played sound, and one that changed in the background', async () => {
  await setPerf({
    memory: { freeThreshold: 'off', action: 'flag', tabBudget: 'off' },
    lowPower: { mode: 'auto', cpuThreshold: 'off', battery: 'off', suspendIdleMin: 15 },
  });
  await harness.perfCheck('manual');
  const sound = await openTab(a('/audible-mem'));
  const chatty = await openTab(a('/chatty-mem'));
  await openTab(a('/quiet-mem'));
  const pageFor = (path: string) => {
    const page = launched.context.pages().find((p) => p.url() === a(path));
    if (!page) throw new Error(`no page for ${path}`);
    return page;
  };
  await pageFor('/audible-mem').locator('#play').click();
  const audible = () =>
    harness.page.evaluate(
      async (i) => (await chrome.tabs.get(i as number)).audible === true,
      sound
    );
  const heard = await expect
    .poll(audible, { timeout: 15_000 })
    .toBe(true)
    .then(
      () => true,
      () => false
    );
  // The title-change half still runs on a host with no audio device.
  expect(
    heard || process.env.E2E_NO_AUDIO === '1',
    'Chromium never reported audible; set E2E_NO_AUDIO=1 on hosts without an audio device'
  ).toBe(true);
  await harness.page.bringToFront();

  // Twenty minutes on, every one of them is idle past the 15-minute limit...
  const later = (await harness.status()).now + 20 * 60_000;
  await harness.setNow(later);
  // ...and then the call falls silent and the chat tab says something.
  if (heard) {
    await pageFor('/audible-mem').evaluate(() =>
      (window as unknown as { __stop(): Promise<void> }).__stop()
    );
    await expect.poll(audible, { timeout: 15_000 }).toBe(false);
  }
  await pageFor('/chatty-mem').evaluate(() => {
    document.title = '(1) New message';
  });
  await expect
    .poll(() =>
      harness.page.evaluate(
        async ([s, c, t]) => {
          const got = await chrome.storage.session.get('tagged.tabs.activity');
          const log = (got['tagged.tabs.activity'] ?? {}) as Record<
            string,
            { sound?: number; changed?: number }
          >;
          return {
            sound: (log[String(s)]?.sound ?? 0) >= (t as number),
            changed: (log[String(c)]?.changed ?? 0) >= (t as number),
          };
        },
        [sound, chatty, later] as const
      )
    )
    .toEqual({ sound: heard, changed: true });

  await harness.request('performance.lowPower', { on: true });
  const discarded = async (path: string) =>
    (await allTabs()).find((t) => t.url === a(path))?.discarded;
  await expect.poll(() => discarded('/quiet-mem')).toBe(true);
  expect(await discarded('/chatty-mem')).toBe(false);
  if (heard) expect(await discarded('/audible-mem')).toBe(false);

  // Half an hour later the signs have worn off: the same tabs are suspended after all.
  await harness.setNow(later + 31 * 60_000);
  await harness.perfCheck('manual');
  await expect.poll(() => discarded('/chatty-mem')).toBe(true);
  await expect.poll(() => discarded('/audible-mem')).toBe(true);
  // The later tests share this worker: give it the real time back.
  await harness.setNow(Date.now());
});

// ---- the offscreen battery document -----------------------------------------------------------

test('the offscreen battery document exists for Auto + a battery trigger, and closes when it is off', async () => {
  await setPerf({
    memory: { freeThreshold: 'off', action: 'flag', tabBudget: 'off' },
    lowPower: { mode: 'auto', cpuThreshold: 'off', battery: 0.2, suspendIdleMin: 30 },
  });
  await harness.perfCheck('manual');
  await expect.poll(async () => (await harness.perfState()).offscreen).toBe(true);
  expect((await harness.perfState()).offscreenReasons).toContain('BATTERY_STATUS');
  // The real page's own report gets past the sender policy (Chrome sends no frameId with it).
  await expect.poll(async () => (await harness.perfState()).battery).toBeDefined();
  // One document only: `runtime.getContexts` sees at most one offscreen document.
  const contexts = await harness.page.evaluate(
    async () =>
      (await chrome.runtime.getContexts({})).filter((c) => c.documentUrl?.includes('offscreen'))
        .length
  );
  expect(contexts).toBeLessThanOrEqual(1);

  await setPerf({ lowPower: { battery: 'off' } });
  await expect.poll(async () => (await harness.perfState()).offscreen).toBe(false);
  await expect
    .poll(async () =>
      harness.page.evaluate(
        async () =>
          (await chrome.runtime.getContexts({})).filter((c) => c.documentUrl?.includes('offscreen'))
            .length
      )
    )
    .toBe(0);
});

test('a battery reading the offscreen page reports is stored and can turn low power on', async () => {
  await setPerf({
    memory: { freeThreshold: 'off', action: 'flag', tabBudget: 'off' },
    lowPower: { mode: 'auto', cpuThreshold: 'off', battery: 'unplugged', suspendIdleMin: 30 },
  });
  await harness.perfCheck('manual');
  await harness.perfBattery({ supported: true, level: 0.9, charging: false });
  const state = await harness.perfState();
  expect(state.lowPower.on).toBe(true);
  expect(state.lowPower.reasons).toContain('battery');
  expect(state.battery).toMatchObject({ supported: true, charging: false });
  // On the charger it is not power-limited. The state keeps its latched reasons through the
  // 10-minute hysteresis (unit-tested in low-power.test.ts), but the reading is the current truth.
  await harness.perfBattery({ supported: true, level: 0.9, charging: true });
  expect((await harness.perfState()).battery).toMatchObject({ supported: true, charging: true });
  // A desktop with no battery is treated as "no battery trigger", not as a dead one.
  await harness.perfBattery({ supported: false });
  expect((await harness.perfState()).battery).toMatchObject({ supported: false });
});

// ---- the real Chrome readings (a contract test) -----------------------------------------------

test('the real system.memory and system.cpu readings come back sane', async () => {
  // Drop the test override so the view reads the real adapter, not the injected COMFY reading.
  await harness.perfMemory(null);
  const memory = await harness.page.evaluate(async () => chrome.system.memory.getInfo());
  expect(memory.capacity).toBeGreaterThan(0);
  expect(memory.availableCapacity).toBeGreaterThanOrEqual(0);
  expect(memory.availableCapacity).toBeLessThanOrEqual(memory.capacity);
  const cpu = await harness.page.evaluate(async () => chrome.system.cpu.getInfo());
  expect(cpu.processors.length).toBeGreaterThan(0);
  for (const p of cpu.processors) {
    expect(p.usage.total).toBeGreaterThanOrEqual(0);
    expect(p.usage.idle).toBeGreaterThanOrEqual(0);
    expect(p.usage.idle).toBeLessThanOrEqual(p.usage.total);
  }
  // And the view shows the reading.
  const view = await harness.request('performance.get', {});
  expect(view.view.memory?.capacity).toBe(memory.capacity);
  expect(view.view.settings.memory.freeThreshold).toBe(0.15);
});

// ---- the Performance panel -------------------------------------------------------------------

test('the Performance panel shows what Tagged can see and the three flagged actions work', async () => {
  await setPerf({ memory: { freeThreshold: 0.15, action: 'flag', tabBudget: 25 } });
  await harness.perfMemory(PRESSURED);
  await openMany(3, 'panel');
  await harness.perfCheck('memory-alarm');
  const view = (await harness.request('performance.get', {})).view;
  expect(view.memory?.free).toBeLessThan(0.15);
  expect(view.memory?.pressure).toBe(true);
  expect(view.settings.lowPower.mode).toBe('auto');
  expect(view.flagged.length).toBeGreaterThan(0);
  expect(view.idleOverDay).toEqual([]);
  expect(view.duplicates).toBe(0);
  expect(view.overBudget).toEqual([]);

  // Suspend these.
  const susp = await harness.request('performance.flagged', { action: 'suspend' });
  expect(susp.suspended).toBeGreaterThan(0);
  expect((await allTabs()).some((t) => t.discarded)).toBe(true);
  // Nothing is left flagged after a suspend.
  expect(Object.keys((await harness.perfState()).flags.flags)).toHaveLength(0);

  // Shelve the untagged ones: new flags, then the Shelf close path.
  await openMany(2, 'panel-shelf');
  await harness.perfMemory(PRESSURED);
  await harness.perfCheck('memory-alarm');
  const before = (await allTabs()).length;
  const shelve = await harness.request('performance.flagged', { action: 'shelve-untagged' });
  expect(shelve.summary).toMatch(/[Ss]helve|Nothing is flagged|never closed/);
  expect((await allTabs()).length).toBeLessThanOrEqual(before);

  // Dismiss: the flags go and stay gone while the trigger lasts.
  await harness.perfMemory(PRESSURED);
  await harness.perfCheck('memory-alarm');
  await harness.request('performance.flagged', { action: 'dismiss' });
  expect(Object.keys((await harness.perfState()).flags.flags)).toHaveLength(0);
  await harness.perfCheck('memory-alarm');
  expect(Object.keys((await harness.perfState()).flags.flags)).toHaveLength(0);
  // The dismissed list is dropped once every trigger clears.
  await harness.perfMemory(COMFY);
  await harness.perfCheck('memory-alarm');
  expect((await harness.perfState()).flags.dismissed).toEqual([]);
});
