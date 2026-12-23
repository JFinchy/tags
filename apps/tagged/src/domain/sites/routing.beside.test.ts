/** A site with both "Open in" and "Open beside": a new tab gets exactly one, beside first. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { createOpenMarkers } from '../duplicates/opened';
import { registerBesideRule } from '../layouts/beside-rule';
import { LAYOUT_LOCK } from '../layouts/split';
import { registerRouting } from './routing';

let e: Env;
let clock: number;
let opener: number;
let routing: ReturnType<typeof registerRouting>;
let beside: ReturnType<typeof registerBesideRule>;

beforeEach(async () => {
  e = makeEnv();
  e.api.fake.setCreateSplit('ok');
  e.api.fake.enableSplitView(true);
  clock = 1_000_000;
  await e.sites.ready();
  opener = e.api.fake.addTab({ url: 'https://app.test/', active: true }).id;
  await e.sites.create({ pattern: 'docs.test', openBeside: true, openIn: 'group:work' });
});
afterEach(() => {
  routing?.stop();
  beside?.();
  e.close();
});

/** In the order the worker registers them. */
const start = () => {
  const now = () => {
    clock += 1;
    return clock;
  };
  beside = registerBesideRule({ api: e.api, locks: e.locks, sites: e.sites });
  routing = registerRouting({
    api: e.api,
    db: e.db,
    locks: e.locks,
    now,
    sites: e.sites,
    markers: createOpenMarkers({ api: e.api, now }),
    besideTook: beside.took,
    settleMs: 5,
  });
};
const open = async (props: Record<string, unknown> = {}) => {
  const { id } = e.api.fake.addTab({ url: 'https://docs.test/a', active: false, ...props });
  await routing.idle();
  return e.api.tabs.get(id);
};

describe('a new tab on a site with both rules', () => {
  it('is split beside its opener and not grouped', async () => {
    start();
    const tab = await open({ openerTabId: opener, active: true });
    expect(tab.splitViewId).toBeGreaterThan(-1);
    expect(tab.splitViewId).toBe((await e.api.tabs.get(opener)).splitViewId);
    expect(tab.groupId ?? -1).toBe(-1);
    expect(await e.api.tabGroups.query({})).toEqual([]);
  });

  it('waits for a slow split instead of grouping the tab meanwhile', async () => {
    start();
    let release = () => {};
    const busy = e.locks.request(
      LAYOUT_LOCK,
      () =>
        new Promise<void>((done) => {
          release = done;
        })
    );
    const { id } = e.api.fake.addTab({
      url: 'https://docs.test/a',
      active: true,
      openerTabId: opener,
    });
    await new Promise((done) => setTimeout(done, 40));
    expect((await e.api.tabs.get(id)).groupId ?? -1).toBe(-1);
    release();
    await busy;
    await routing.idle();
    const tab = await e.api.tabs.get(id);
    expect(tab.splitViewId).toBeGreaterThan(-1);
    expect(tab.groupId ?? -1).toBe(-1);
  });

  const routed = async (props: Record<string, unknown>) => {
    const tab = await open(props);
    expect(tab.splitViewId ?? -1).toBe(-1);
    expect((await e.api.tabGroups.get(tab.groupId as number)).title).toBe('work');
  };

  it('is routed when nothing opened it, so there is nothing to split with', async () => {
    start();
    await routed({});
  });

  it('is routed where the browser cannot split', async () => {
    e.api.fake.setCreateSplit('absent');
    start();
    await routed({ openerTabId: opener, active: true });
  });

  it('is routed when its opener is already in a split', async () => {
    const other = e.api.fake.addTab({ url: 'https://x.test/', active: false }).id;
    e.api.fake.setSplitView([opener, other]);
    start();
    const tab = await open({ openerTabId: opener, active: true });
    expect((await e.api.tabGroups.get(tab.groupId as number)).title).toBe('work');
  });

  it('is routed when openBeside refuses: its opener is pinned', async () => {
    await e.api.tabs.update(opener, { pinned: true });
    start();
    await routed({ openerTabId: opener, active: true });
  });
});
