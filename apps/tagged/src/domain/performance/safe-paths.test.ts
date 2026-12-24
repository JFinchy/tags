import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from '../../background/messages';
import { DAY_MS, HOUR_MS, makeShelfEnv, type ShelfEnv } from '../../test-support/shelf-env';
import { DEFAULT_PERFORMANCE_SETTINGS, readShelfSettings } from '../settings';
import { evaluateTabs } from '../shelf/evaluate';
import { ACTIVITY_KEY, suspendTabs } from '../suspend';
import type { PerformanceDeps } from './candidates';
import { lightenBackground } from './low-power-actions';
import { applyMemoryPolicy } from './memory-actions';

/** Paths that discard or close a tab nobody picked, beyond the ones in `safe-suspend.test.ts`. */

let e: ShelfEnv;
beforeEach(() => {
  e = makeShelfEnv();
});
afterEach(() => e.close());

const GB = 1024 ** 3;
const free = (fraction: number) => ({ capacity: 16 * GB, availableCapacity: fraction * 16 * GB });
const MEET = 'https://meet.google.com/abc-defg-hij';
const SLACK = 'https://app.slack.com/client/T1/C1';
const PLAIN = 'https://example.com/plain';

const deps = (): PerformanceDeps => ({
  api: e.api,
  db: e.db,
  mru: e.mru,
  locks: e.locks,
  now: e.deps.now,
  sites: e.sites,
});
const loaded = async () =>
  (await e.api.tabs.query({}))
    .filter((t) => !t.discarded && !t.active && t.url?.startsWith('https:'))
    .map((t) => t.url as string)
    .sort();
const sounded = (id: number) =>
  e.api.storage.session.set({ [ACTIVITY_KEY]: { [String(id)]: { sound: e.clock.t - 60_000 } } });
const addPlain = () => e.idleTab(PLAIN, 3 * HOUR_MS);

describe("Shelf's own sweep closes no tab that may be in a call or busy", () => {
  async function due(url: string, title?: string) {
    await e.enable();
    await e.pastGrace();
    const tab = e.idleTab(url, 0, title ? { title } : {});
    await e.seen();
    // A `fast` site rule would close after 2 hours; a day is past every default.
    e.clock.t += 25 * HOUR_MS;
    return tab;
  }

  it('control: a quiet page idle for a day is closed', async () => {
    await due(PLAIN);
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 1 });
  });

  it('a tab that just made sound stays', async () => {
    const tab = await due(PLAIN);
    await sounded(tab.id);
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 0 });
  });

  it('a title that keeps changing does not keep a page unused for a day', async () => {
    const tab = await due(PLAIN);
    await e.api.storage.session.set({
      [ACTIVITY_KEY]: { [String(tab.id)]: { changed: e.clock.t - 60_000 } },
    });
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 1 });
  });

  it('a silent Meet tab on a site set to shelve fast stays', async () => {
    await e.sites.create({ pattern: 'meet.google.com', shelf: 'fast' });
    await e.enable();
    await e.pastGrace();
    e.idleTab(MEET, 0);
    await e.seen();
    e.clock.t += 3 * HOUR_MS;
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 0 });
  });

  it('a chat or meeting tab nobody has looked at for a day still shelves', async () => {
    await due(MEET);
    e.idleTab(SLACK, 25 * HOUR_MS);
    await e.sweep();
    e.clock.t += 25 * HOUR_MS;
    await e.sweep();
    expect(await loaded()).toEqual([]);
  });

  it('a call that starts while the sweep is closing others is still left', async () => {
    await e.enable();
    await e.pastGrace();
    e.idleTab(PLAIN, 0);
    const later = e.idleTab('https://example.com/later', 0);
    await e.seen();
    e.clock.t += 25 * HOUR_MS;
    startsDuringBookmarks(later.id);
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 1 });
    expect(await loaded()).toEqual([later.url]);
  });

  it('a call that starts while a group is being bookmarked keeps the group', async () => {
    await e.enable();
    await e.pastGrace();
    const a = e.idleTab(PLAIN, 0);
    const b = e.idleTab('https://example.com/b', 0);
    await e.api.tabs.group({ tabIds: [a.id, b.id] });
    await e.seen();
    e.clock.t += 25 * HOUR_MS;
    startsDuringBookmarks(b.id);
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 0 });
  });

  it.each(['alone', 'in a group'])('the list says a busy tab %s is kept', async (where) => {
    const { settings } = await readShelfSettings(e.api);
    const tab = e.idleTab(PLAIN, 25 * HOUR_MS);
    if (where === 'in a group') await e.api.tabs.group({ tabIds: [tab.id] });
    await sounded(tab.id);
    const read = await evaluateTabs(
      e.api,
      e.db,
      e.mru,
      's',
      settings,
      e.clock.t,
      e.sites,
      undefined
    );
    expect(read.tabs.find((t) => t.tab.id === tab.id)?.decision.reason).toBe('busy');
  });

  /** The tab makes sound just as the first bookmark is written. */
  function startsDuringBookmarks(id: number) {
    const create = e.api.bookmarks.create.bind(e.api.bookmarks);
    e.api.bookmarks.create = async (node) => {
      if (node.url) await sounded(id);
      return create(node);
    };
  }

  it('a group with a busy tab stays whole', async () => {
    await e.enable();
    await e.pastGrace();
    const a = e.idleTab(PLAIN, 0);
    const b = e.idleTab('https://example.com/b', 0);
    await e.api.tabs.group({ tabIds: [a.id, b.id] });
    await e.seen();
    e.clock.t += 25 * HOUR_MS;
    await sounded(b.id);
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 0 });
  });
});

describe('bulk suspends asked for by name leave likely calls loaded', () => {
  const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
  const popup = {
    id: 'abcdefghijklmnopabcdefghijklmnop',
    origin: ORIGIN,
    url: `${ORIGIN}/popup.html`,
  };

  it('"Suspend other tabs" skips a meeting and a tab with sound, and says so', async () => {
    const router = createMessageRouter(
      { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.deps.now },
      { extensionId: popup.id, origin: ORIGIN }
    );
    e.api.fake.addTab({ url: 'https://example.com/front', active: true });
    e.idleTab(MEET, HOUR_MS);
    const quiet = e.idleTab('https://example.com/talk', HOUR_MS);
    await sounded(quiet.id);
    addPlain();
    const r = (await router.handle(
      { type: MESSAGE_TYPE, op: 'commands.run', args: { id: 'suspend-others' } },
      popup as never
    )) as MessageResponse;
    expect(await loaded()).toEqual([quiet.url, MEET].sort());
    expect(JSON.stringify(r)).toContain('on a meeting site');
  });
});

describe('check, then discard', () => {
  it('a tab switched to while the check runs is not discarded', async () => {
    const tab = addPlain();
    const get = e.api.tabs.get.bind(e.api.tabs);
    let switched = false;
    e.api.tabs.get = async (id) => {
      const read = await get(id);
      if (!switched) {
        switched = true;
        await e.api.tabs.update(tab.id, { active: true });
      }
      return read;
    };
    const r = await suspendTabs(e.api, [tab.id], {
      automatic: true,
      now: e.deps.now,
      sites: e.sites,
    });
    expect(switched).toBe(true);
    expect(r.suspended).toEqual([]);
    expect((await get(tab.id)).discarded).toBeFalsy();
  });
});

describe('"Suspend first" wins over guesses, not over a likely call', () => {
  it('low power takes a fresh chat tab set to it, but not a Meet set to it', async () => {
    await e.sites.create({ pattern: 'app.slack.com', memory: 'suspend-first' });
    await e.sites.create({ pattern: 'meet.google.com', memory: 'suspend-first' });
    e.idleTab(SLACK, HOUR_MS);
    e.idleTab(MEET, HOUR_MS);
    await lightenBackground(deps(), DEFAULT_PERFORMANCE_SETTINGS);
    expect(await loaded()).toEqual([MEET]);
  });

  it('but shelving never closes one for it', async () => {
    await e.sites.create({ pattern: 'app.slack.com', memory: 'suspend-first' });
    e.idleTab(SLACK, HOUR_MS);
    const r = await applyMemoryPolicy(
      deps(),
      { freeThreshold: 0.15, action: 'shelve-untagged', tabBudget: 'off' },
      free(0.05)
    );
    expect(r.shelved).toBe(0);
  });
});

describe('just left is not idle', () => {
  it('low power waits for the time since you left the tab, not since you opened it', async () => {
    const tab = e.idleTab(PLAIN, 3 * HOUR_MS);
    await e.api.storage.session.set({
      [ACTIVITY_KEY]: { [String(tab.id)]: { left: e.clock.t - 60_000 } },
    });
    await lightenBackground(deps(), DEFAULT_PERFORMANCE_SETTINGS);
    expect(await loaded()).toEqual([PLAIN]);
  });
});

describe('memory readings', () => {
  const settings = { freeThreshold: 0.15, action: 'suspend', tabBudget: 'off' } as const;

  async function stall() {
    for (let i = 0; i < 20; i += 1) e.idleTab(`https://example.com/n${i}`, DAY_MS);
    for (let i = 0; i < 3; i += 1) await applyMemoryPolicy(deps(), settings, free(0.05));
    expect((await applyMemoryPolicy(deps(), settings, free(0.05))).stalled).toBe(true);
  }

  it('a reading hovering just over the threshold does not start the steps again', async () => {
    await stall();
    await applyMemoryPolicy(deps(), settings, free(0.155));
    expect((await applyMemoryPolicy(deps(), settings, free(0.145))).stalled).toBe(true);
  });

  it('a real recovery does', async () => {
    await stall();
    await applyMemoryPolicy(deps(), settings, free(0.3));
    expect((await applyMemoryPolicy(deps(), settings, free(0.05))).stalled).toBe(false);
  });
});
