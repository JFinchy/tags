import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { resetData } from '../data/reset';
import { createPerformanceRuntime, type PerformanceRuntime } from '../performance/runtime';
import { readPerformanceSettings, updatePerformanceSettings } from '../settings';
import { PAUSED_KEY, PICKED_KEY, readPaused } from './extensions';
import { createCalm } from './index';
import { CALM_OFF_MESSAGE, LIGHTEN_CSS, lightenPage } from './inject';
import { LIGHTENED_KEY, restorePages } from './pages';
import { RECENT_MS } from './recent';

let e: Env;
let runtime: PerformanceRuntime;
let clock: number;
const COMFY = { capacity: 8e9, availableCapacity: 4e9 };

const make = () =>
  createPerformanceRuntime({
    api: e.api,
    db: e.db,
    mru: e.mru,
    locks: e.locks,
    sites: e.sites,
    now: () => {
      clock += 1;
      return clock;
    },
  });

beforeEach(async () => {
  e = makeEnv();
  clock = 1_000_000;
  e.api.fake.setMemory(COMFY);
  e.api.fake.setExtensions([
    { id: 'heavy' },
    { id: 'other' },
    { id: 'off', enabled: false },
    { id: 'policy', installType: 'admin' },
    { id: 'locked', mayDisable: false },
    { id: 'theme', type: 'theme' },
    { id: 'tagged.test' },
  ]);
  await e.sites.ready();
  runtime = make();
});
afterEach(() => e.close());

const settings = (lowPower: Record<string, unknown>) =>
  updatePerformanceSettings(e.api, { lowPower: lowPower as never });
const grantAll = () => e.api.fake.setPermission('<all_urls>', true);
const grantManagement = () => e.api.fake.setPermission('management', true);
const pick = (ids: string[]) => e.api.storage.local.set({ [PICKED_KEY]: ids });
const turn = (on: boolean) => runtime.setManual(on);
const tab = (url: string, active = false) => e.api.fake.addTab({ url, active });
/** The mode the page function was last run with: 'media' (video paused too), 'css' or 'off'. */
const mediaOn = (tabId: number) =>
  e.api.fake.scriptingCalls
    .filter((c) => c.tabId === tabId && c.func === (lightenPage as never))
    .at(-1)?.args?.[0];
const enabled = (id: string) => e.api.fake.extensionEnabled(id);

describe('lighter pages', () => {
  beforeEach(async () => {
    await settings({ lightenPages: true });
    grantAll();
  });

  it('adds the fixed stylesheet to open pages and media to background ones, then removes both', async () => {
    const front = tab('https://a.test/', true);
    const back = tab('https://b.test/');
    await turn(true);
    expect(e.api.fake.insertedCss(front.id)).toEqual([LIGHTEN_CSS]);
    expect(e.api.fake.insertedCss(back.id)).toEqual([LIGHTEN_CSS]);
    expect(mediaOn(back.id)).toBe('media');
    expect(mediaOn(front.id)).toBe('css');
    await turn(false);
    expect(e.api.fake.insertedCss(front.id)).toEqual([]);
    expect(e.api.fake.insertedCss(back.id)).toEqual([]);
    expect(mediaOn(back.id)).toBe('off');
  });

  it('never private sites, incognito, or the media of the active, audible or keep-loaded tab', async () => {
    await e.sites.create({ pattern: 'secret.test', private: true });
    await e.sites.create({ pattern: 'keep.test', memory: 'keep-loaded' });
    const secret = tab('https://secret.test/');
    const incognito = tab('https://i.test/');
    e.api.fake.setIncognito(incognito.id, true);
    const kept = tab('https://keep.test/');
    const loud = tab('https://loud.test/');
    e.api.fake.setAudible(loud.id, true);
    await turn(true);
    for (const t of [secret, incognito]) {
      expect(e.api.fake.insertedCss(t.id)).toEqual([]);
      expect(e.api.fake.scriptingCalls.filter((c) => c.tabId === t.id)).toEqual([]);
    }
    expect(mediaOn(kept.id)).toBe('css');
    expect(mediaOn(loud.id)).toBe('css');
  });

  it('gives a tab its media back when you switch to it, and takes it 5 minutes after you leave', async () => {
    const front = tab('https://a.test/', true);
    const back = tab('https://b.test/');
    runtime.register();
    await turn(true);
    clock += RECENT_MS;
    await e.api.tabs.update(back.id, { active: true });
    await vi.waitFor(() => expect(mediaOn(back.id)).toBe('css'));
    await runtime.sync();
    expect(mediaOn(front.id)).toBe('css');
    clock += RECENT_MS;
    await runtime.sync();
    expect(mediaOn(front.id)).toBe('media');
  });

  it('tries again when giving a video back failed, so it does not stay paused', async () => {
    tab('https://a.test/', true);
    const back = tab('https://b.test/');
    await turn(true);
    expect(mediaOn(back.id)).toBe('media');
    const real = e.api.scripting.executeScript;
    let failed = false;
    e.api.scripting.executeScript = ((details: Parameters<typeof real>[0]) => {
      if (failed || details.target.tabId !== back.id) return real(details);
      failed = true;
      return Promise.reject(new Error('the page is between documents'));
    }) as typeof real;
    await e.api.tabs.update(back.id, { active: true });
    await runtime.sync();
    expect([failed, mediaOn(back.id)]).toEqual([true, 'media']);
    await runtime.sync();
    expect(mediaOn(back.id)).toBe('css');
  });

  it('remembers across a worker restart that a tab was just looked at', async () => {
    const front = tab('https://a.test/', true);
    const back = tab('https://b.test/');
    runtime.register();
    await runtime.sync();
    await e.api.tabs.update(back.id, { active: true });
    await vi.waitFor(async () =>
      expect(await e.api.storage.session.get('tagged.calm.active')).toHaveProperty([
        'tagged.calm.active',
        'left',
        String(front.id),
      ])
    );
    runtime = make();
    await turn(true);
    expect(mediaOn(front.id)).toBe('css');
  });

  it('takes a tab seen for the first time by when Chrome says it was last used', async () => {
    tab('https://a.test/', true);
    const used = tab('https://b.test/');
    const idle = tab('https://c.test/');
    e.api.fake.setLastAccessed(used.id, clock - 1_000);
    e.api.fake.setLastAccessed(idle.id, clock - RECENT_MS);
    await turn(true);
    expect(mediaOn(used.id)).toBe('css');
    expect(mediaOn(idle.id)).toBe('media');
  });

  it('resumes one that becomes audible, and leaves a split pane beside the active tab', async () => {
    const front = tab('https://a.test/', true);
    const pane = tab('https://p.test/');
    const back = tab('https://b.test/');
    e.api.fake.setSplitView([front.id, pane.id]);
    await turn(true);
    expect(mediaOn(pane.id)).toBe('css');
    expect(mediaOn(back.id)).toBe('media');
    e.api.fake.setAudible(back.id, true);
    await runtime.sync();
    expect(mediaOn(back.id)).toBe('css');
  });

  it('needs all sites, not just some hosts', async () => {
    e.api.fake.setPermission('<all_urls>', false);
    e.api.fake.setPermission('http://localhost/*', true);
    const local = tab('http://localhost/x');
    await turn(true);
    expect(e.api.fake.insertedCss(local.id)).toEqual([]);
  });

  it('when access is revoked in Chrome, asks open pages to undo, and switches itself off', async () => {
    const back = tab('https://b.test/');
    runtime.register();
    await turn(true);
    e.api.fake.setPermission('<all_urls>', false);
    await vi.waitFor(async () =>
      expect(await e.api.storage.local.get('tagged.calm.lightened')).toEqual({})
    );
    expect(e.api.fake.log.filter((x) => x.op === 'tabs.sendMessage')[0]?.detail).toEqual({
      tabId: back.id,
      message: { type: CALM_OFF_MESSAGE },
    });
    expect((await readPerformanceSettings(e.api)).settings.lowPower.lightenPages).toBe(false);
    // Access given later for something else starts nothing.
    grantAll();
    e.api.fake.clearLog();
    await runtime.sync();
    expect(e.api.fake.ops()).not.toContain('scripting.insertCSS');
  });

  it('keeps the record of a page it could not reach, and undoes it when access returns', async () => {
    const back = tab('https://b.test/');
    await turn(true);
    e.api.fake.setPermission('<all_urls>', false);
    e.api.fake.failNext('tabs.sendMessage');
    await turn(false);
    expect(
      (await e.api.storage.local.get('tagged.calm.lightened'))['tagged.calm.lightened']
    ).toHaveProperty(String(back.id));
    grantAll();
    await runtime.sync();
    expect(e.api.fake.insertedCss(back.id)).toEqual([]);
    expect(await e.api.storage.local.get('tagged.calm.lightened')).toEqual({});
  });

  it.each([
    'scripting.executeScript',
    'scripting.removeCSS',
  ] as const)('does not record a take-out as done when %s fails', async (method) => {
    const back = tab('https://b.test/');
    await turn(true);
    e.api.fake.failNext(method);
    await restorePages(e.api);
    expect((await e.api.storage.local.get(LIGHTENED_KEY))[LIGHTENED_KEY]).toHaveProperty(
      String(back.id)
    );
    await restorePages(e.api);
    expect(await e.api.storage.local.get(LIGHTENED_KEY)).toEqual({});
  });

  it('puts it back after a reload, once', async () => {
    const back = tab('https://b.test/');
    const calm = createCalm({
      api: e.api,
      locks: e.locks,
      sites: e.sites,
      now: () => clock,
    });
    calm.register();
    await turn(true);
    e.api.fake.clearLog();
    e.api.fake.pushStateUrl(back.id, 'https://b.test/2');
    await vi.waitFor(() =>
      expect(e.api.fake.ops().filter((o) => o === 'scripting.insertCSS')).toHaveLength(1)
    );
    expect(e.api.fake.insertedCss(back.id)).toEqual([LIGHTEN_CSS]);
  });

  it('is undone at the next worker start when low power ended while no worker ran', async () => {
    const back = tab('https://b.test/');
    await turn(true);
    await e.api.storage.session.remove('tagged.lowpower.state');
    await settings({ cpuThreshold: 'off', battery: 'off' });
    await make().start();
    expect(e.api.fake.insertedCss(back.id)).toEqual([]);
    expect(mediaOn(back.id)).toBe('off');
  });

  it('is undone when its own toggle goes off, and needs the grant', async () => {
    const back = tab('https://b.test/');
    await turn(true);
    await settings({ lightenPages: false });
    await runtime.sync();
    expect(e.api.fake.insertedCss(back.id)).toEqual([]);
    e.api.fake.setPermission('<all_urls>', false);
    await settings({ lightenPages: true });
    e.api.fake.clearLog();
    await runtime.sync();
    expect(e.api.fake.ops()).not.toContain('scripting.insertCSS');
  });

  it('writes down a tab before touching it', async () => {
    const back = tab('https://b.test/');
    e.api.fake.failNext('scripting.insertCSS');
    let recorded: unknown;
    e.api.fake.beforeCall('scripting.insertCSS', async () => {
      recorded = (await e.api.storage.local.get('tagged.calm.lightened'))['tagged.calm.lightened'];
    });
    await turn(true);
    expect(recorded).toHaveProperty(String(back.id));
  });
});

describe('the two switches are this device’s own (never synced)', () => {
  const synced = async () =>
    ((await e.api.storage.sync.get('tagged.settings'))['tagged.settings'] as any)?.lowPower;

  it('keeps them in storage.local', async () => {
    await settings({ lightenPages: true, pauseExtensions: true, mode: 'auto' });
    expect(await synced()).toEqual(expect.not.objectContaining({ lightenPages: true }));
    expect(await synced()).not.toHaveProperty('lightenPages');
    expect(await synced()).not.toHaveProperty('pauseExtensions');
    expect((await e.api.storage.local.get('tagged.calm.switches'))['tagged.calm.switches']).toEqual(
      {
        lightenPages: true,
        pauseExtensions: true,
      }
    );
  });

  it('ignores and removes a synced value another device wrote', async () => {
    grantAll();
    grantManagement();
    await pick(['heavy']);
    const back = tab('https://b.test/');
    await e.api.storage.sync.set({
      'tagged.settings': {
        other: 1,
        lowPower: { mode: 'auto', lightenPages: true, pauseExtensions: true },
      },
    });
    expect((await readPerformanceSettings(e.api)).settings.lowPower).toMatchObject({
      lightenPages: false,
      pauseExtensions: false,
    });
    await turn(true);
    expect(e.api.fake.insertedCss(back.id)).toEqual([]);
    expect(enabled('heavy')).toBe(true);
    expect(await synced()).toEqual({ mode: 'auto' });
  });

  it('Reset forgets them', async () => {
    await settings({ lightenPages: true });
    await resetData({ api: e.api, db: e.db, locks: e.locks });
    expect(await e.api.storage.local.get('tagged.calm.switches')).toEqual({});
  });
});

describe('paused extensions', () => {
  beforeEach(async () => {
    await settings({ pauseExtensions: true });
    grantManagement();
    await pick(['heavy', 'off', 'policy', 'locked', 'theme', 'tagged.test', 'missing']);
  });

  it('pauses only picked, enabled, user-controlled extensions and turns them back on', async () => {
    await turn(true);
    expect(enabled('heavy')).toBe(false);
    for (const id of ['other', 'policy', 'locked', 'theme', 'tagged.test']) {
      expect(enabled(id), id).toBe(true);
    }
    await turn(false);
    expect(enabled('heavy')).toBe(true);
    expect(enabled('off')).toBe(false);
    expect(await readPaused(e.api)).toEqual([]);
  });

  it('saves what it pauses before pausing it', async () => {
    let saved: unknown;
    e.api.fake.beforeCall('management.setEnabled', async () => {
      saved = await readPaused(e.api);
    });
    await turn(true);
    expect(saved).toEqual(['heavy']);
  });

  it('turns them back on at a browser start and at a worker start with low power off', async () => {
    await turn(true);
    await settings({ cpuThreshold: 'off', battery: 'off' });
    await e.api.storage.session.remove('tagged.lowpower.state');
    await make().start();
    expect(enabled('heavy')).toBe(true);

    await turn(true);
    expect(enabled('heavy')).toBe(false);
    e.api.fake.clearLog();
    // Still heavy after the restart: undone first, then paused again by the fresh decision.
    await runtime.browserStarted();
    expect(e.api.fake.log.filter((x) => x.op === 'management.setEnabled')[0]?.detail).toEqual({
      id: 'heavy',
      enabled: true,
    });
  });

  it('keeps one paused through a worker death while low power stays on', async () => {
    await turn(true);
    await make().start();
    expect(enabled('heavy')).toBe(false);
    expect(await readPaused(e.api)).toEqual(['heavy']);
  });

  it('leaves alone one the person turned back on, even if they turn it off again', async () => {
    runtime.register();
    await turn(true);
    e.api.fake.userSetExtension('heavy', 'on');
    await vi.waitFor(async () => expect(await readPaused(e.api)).toEqual([]));
    await runtime.sync();
    expect(enabled('heavy')).toBe(true);
    e.api.fake.userSetExtension('heavy', 'off');
    await turn(false);
    expect(enabled('heavy')).toBe(false);
  });

  it('notices a hand re-enable it got no event for, and does not pause it again', async () => {
    await turn(true);
    e.api.fake.userSetExtension('heavy', 'on');
    await runtime.sync();
    await runtime.sync();
    expect(enabled('heavy')).toBe(true);
    expect(await readPaused(e.api)).toEqual([]);
  });

  it('forgets one that was removed', async () => {
    await turn(true);
    e.api.fake.userSetExtension('heavy', 'removed');
    await turn(false);
    expect(await readPaused(e.api)).toEqual([]);
  });

  it('keeps the record when turning it on fails, and tries again', async () => {
    await turn(true);
    e.api.fake.failNext('management.setEnabled');
    await turn(false);
    expect(await readPaused(e.api)).toEqual(['heavy']);
    await runtime.sync();
    expect(enabled('heavy')).toBe(true);
  });

  it('keeps the record without access, and uses it when access returns', async () => {
    await turn(true);
    e.api.fake.setPermission('management', false);
    await turn(false);
    expect((await e.api.storage.local.get(PAUSED_KEY))[PAUSED_KEY]).toEqual(['heavy']);
    grantManagement();
    await runtime.sync();
    expect(enabled('heavy')).toBe(true);
  });

  it('turns them on when the toggle goes off or one is unpicked', async () => {
    await turn(true);
    await pick([]);
    await runtime.sync();
    expect(enabled('heavy')).toBe(true);
    await turn(false);
    await pick(['other']);
    await turn(true);
    await settings({ pauseExtensions: false });
    await runtime.sync();
    expect(enabled('other')).toBe(true);
  });

  it('Reset says how many it could not turn back on', async () => {
    await turn(true);
    e.api.fake.setPermission('management', false);
    expect(await resetData({ api: e.api, db: e.db, locks: e.locks })).toMatchObject({
      status: 'reset',
      extensionsStillOff: 1,
    });
  });

  it('Reset turns them on, takes the CSS out and forgets the picks', async () => {
    await settings({ lightenPages: true });
    grantAll();
    const back = tab('https://b.test/');
    await turn(true);
    await resetData({ api: e.api, db: e.db, locks: e.locks });
    expect(enabled('heavy')).toBe(true);
    expect(e.api.fake.insertedCss(back.id)).toEqual([]);
    expect((await e.api.storage.local.get(PICKED_KEY))[PICKED_KEY]).toBeUndefined();
  });
});

describe('the all-sites grant is shared', () => {
  it('Reset undoes lightening before search gives the grant back', async () => {
    await settings({ lightenPages: true });
    grantAll();
    const back = tab('https://b.test/');
    await turn(true);
    const meaning = {
      reset: async () => {
        await e.api.permissions.remove({ origins: ['<all_urls>'] });
      },
    };
    await resetData({ api: e.api, db: e.db, locks: e.locks, meaning });
    expect(e.api.fake.insertedCss(back.id)).toEqual([]);
  });
});
