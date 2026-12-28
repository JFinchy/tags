import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../test-support/env';
import { fakeGithub } from '../../test-support/github-fake';
import type { SnoozeUntil } from '../db';
import { GITHUB_ORIGIN } from '../github/client';
import { createGithubService, MIN_BATCH_GAP_MS } from '../github/service';
import { createSiteRegistry, type SiteRegistry } from '../sites';
import { setCommitPolls } from '../snapshots';
import { writePresentingState } from '../visibility/filter';
import { saveWorkspace } from '../workspaces/store';
import { ACTIVE_WORKSPACE_KEY } from '../workspaces/switch';
import {
  checkWaits,
  createSnooze,
  registerSnooze,
  SNOOZE_ALARM,
  type SnoozeDeps,
  UNTIL_LIMIT_MS,
  wakeDueSnoozes,
} from './index';
import { purgePrivateSnoozes } from './purge';
import { noteWorkspaceOpened, RESTORE_GRACE_MS } from './until';

setCommitPolls(0);

const PR = 'https://github.com/acme/tags/pull/1';
const KEY = 'acme/tags#1';
const PAGE = 'https://docs.example.com/a';
const pr: SnoozeUntil = { kind: 'pr', key: KEY, url: PR, number: 1 };
const site: SnoozeUntil = { kind: 'site', site: 'example.com' };

let env: ReturnType<typeof makeEnv>;
let sites: SiteRegistry;
let deps: SnoozeDeps;
let clock: number;
let stops: Array<() => void>;
beforeEach(async () => {
  env = makeEnv();
  clock = 1_800_000_000_000;
  const now = () => clock;
  sites = createSiteRegistry({ api: env.api, db: env.db, locks: env.locks, now });
  await sites.ready();
  deps = { api: env.api, db: env.db, locks: env.locks, now, sites };
  stops = [];
});
afterEach(() => {
  for (const stop of stops) stop();
  env.close();
});

const add = (url: string, windowId?: number) => {
  const t = env.api.fake.addTab({ url, title: url, active: false, windowId });
  env.api.fake.completeLoad(t.id);
  return t;
};
const urls = async () => (await env.api.tabs.query({})).map((t) => t.url || t.pendingUrl);
const isBack = async (url = PAGE) => (await urls()).includes(url);
const wait = async (until: SnoozeUntil, url = PAGE) => {
  const t = add(url);
  const r = await createSnooze(deps, { tabIds: [t.id], wakeAt: clock + UNTIL_LIMIT_MS, until });
  if (r.status !== 'snoozed') throw new Error(r.error);
  return r.id;
};
const row = (id: string) => env.db.snoozes.get(id);
const register = async () => {
  const s = registerSnooze(deps);
  stops.push(s.stop);
  await s.ready;
  return s;
};
const space = async (name = 'Trip') => {
  await saveWorkspace(env.db, { name, color: 'blue', include: ['x'], exclude: [] }, clock);
  return (await env.db.workspaces.toArray()).find((w) => w.name === name)?.id as string;
};
const switchTo = (id: string, windowId?: number) =>
  env.api.storage.session.set({
    [ACTIVE_WORKSPACE_KEY]: { id, name: 'n', color: 'blue', windowId },
  });
const cache = (state: 'open' | 'merged' | 'closed') =>
  env.db.githubItems.put({
    key: KEY,
    url: PR,
    repo: 'acme/tags',
    number: 1,
    kind: 'pr',
    state,
    fetchedAt: clock,
  });
/** Everything an event started has run: the look, and the wake after it. */
const settle = async (s: Awaited<ReturnType<typeof register>>) => {
  await s.check();
  await s.check();
};

describe('the limit', () => {
  it.each([
    ['pr'],
    ['workspace'],
    ['site'],
  ])('brings a page back when the %s never happens', async (kind) => {
    await cache('open');
    const until =
      kind === 'pr'
        ? pr
        : kind === 'site'
          ? site
          : { kind: 'workspace' as const, id: await space() };
    await wait(until);
    expect((await env.api.alarms.get(SNOOZE_ALARM))?.scheduledTime).toBe(clock + UNTIL_LIMIT_MS);
    // GitHub disconnected, the workspace deleted.
    await env.db.githubItems.clear();
    await env.db.workspaces.clear();
    clock += UNTIL_LIMIT_MS - 1;
    await register();
    expect(await isBack()).toBe(false);
    clock += 1;
    await register();
    expect(await isBack()).toBe(true);
  });
});

describe('it already happened', () => {
  it.each([
    'merged',
    'closed',
  ] as const)('a pull request that is %s: nothing closes', async (state) => {
    await cache(state);
    await expect(wait(pr)).rejects.toThrow(`already ${state}`);
    expect(await isBack()).toBe(true);
    expect(await env.db.snoozes.count()).toBe(0);
  });

  it('the workspace is the active one, or gone: nothing closes', async () => {
    const id = await space();
    await switchTo(id);
    await expect(wait({ kind: 'workspace', id })).rejects.toThrow('in Trip already');
    await expect(wait({ kind: 'workspace', id: 'gone' })).rejects.toThrow('no longer');
    expect(await env.db.snoozes.count()).toBe(0);
  });

  it('never waits for a private site', async () => {
    await sites.create({ pattern: 'example.com', private: true });
    await expect(wait(site, 'https://other.test/a')).rejects.toThrow('private');
  });
});

describe('a pull request', () => {
  it.each(['merged', 'closed'] as const)('%s while the worker was not running', async (state) => {
    await cache('open');
    const id = await wait(pr);
    await register();
    expect(await isBack()).toBe(false);
    await cache(state);
    await register();
    expect(await isBack()).toBe(true);
    expect((await row(id))?.happened?.as).toBe(state);
  });

  it('goes first in the check, with 40 other GitHub tabs open and its own page closed', async () => {
    await env.api.permissions.request({ origins: [GITHUB_ORIGIN] });
    const gh = fakeGithub();
    const first = add(PR);
    gh.set(KEY);
    const s = await register();
    const github = createGithubService({ ...deps, fetch: gh.fetch, onItems: () => void s.check() });
    await github.connect(`github_pat_${'Zz9_'.repeat(10)}`);
    const made = await createSnooze(deps, {
      tabIds: [first.id],
      wakeAt: clock + UNTIL_LIMIT_MS,
      until: pr,
    });
    expect(made.status).toBe('snoozed');
    // Its saved bookmark has no page row, so nothing else keeps it in the check.
    await env.db.pages.clear();
    for (let i = 100; i < 140; i += 1) {
      gh.set(`acme/tags#${i}`);
      add(`https://github.com/acme/tags/pull/${i}`);
    }
    clock += MIN_BATCH_GAP_MS;
    await github.sweep();
    expect(gh.requests.at(-1)?.asked[0]).toBe(KEY);
    expect(gh.requests.at(-1)?.asked).toHaveLength(40);
    expect(await env.db.githubItems.get(KEY)).toBeDefined();
    gh.set(KEY, { state: 'MERGED', mergedAt: new Date(clock).toISOString() });
    clock += MIN_BATCH_GAP_MS;
    await github.sweep();
    await settle(s);
    expect(await isBack(PR)).toBe(true);
  });
});

describe('a workspace', () => {
  it('comes back with it, and another one does not wake it', async () => {
    const [a, b] = [await space('A'), await space('B')];
    const other = env.api.fake.addWindow({ focused: false });
    await wait({ kind: 'workspace', id: b });
    const s = await register();
    await switchTo(a);
    await settle(s);
    expect(await isBack()).toBe(false);
    await switchTo(b, other.id);
    await settle(s);
    const back = (await env.api.tabs.query({})).find((t) => (t.url || t.pendingUrl) === PAGE);
    expect(back?.windowId).toBe(other.id);
  });

  it('opening it counts, but not an opening from before', async () => {
    const id = await space();
    await noteWorkspaceOpened(env.api, id, clock - 1);
    await wait({ kind: 'workspace', id });
    const s = await register();
    expect(await isBack()).toBe(false);
    await noteWorkspaceOpened(env.api, id, clock);
    await settle(s);
    expect(await isBack()).toBe(true);
  });

  it('switched to right before the worker died', async () => {
    const id = await space();
    await wait({ kind: 'workspace', id });
    await switchTo(id);
    await register();
    expect(await isBack()).toBe(true);
  });
});

describe('a website', () => {
  it('its open tabs do not count; a new one brings the page back beside it', async () => {
    const open = add('https://www.example.com/x');
    await wait(site);
    const s = await register();
    await env.api.tabs.update(open.id, { url: 'https://www.example.com/y' });
    env.api.fake.completeLoad(open.id);
    await settle(s);
    expect(await isBack()).toBe(false);
    const fresh = add('https://example.com/new');
    await settle(s);
    const tabs = await env.api.tabs.query({});
    const back = tabs.find((t) => (t.url || t.pendingUrl) === PAGE);
    expect(back?.index).toBe((await env.api.tabs.get(fresh.id)).index + 1);
  });

  it('a tab that left the site and returns counts', async () => {
    const open = add('https://example.com/x');
    await wait(site);
    const s = await register();
    for (const url of ['https://else.test/', 'https://example.com/x']) {
      await env.api.tabs.update(open.id, { url });
      env.api.fake.completeLoad(open.id);
      await settle(s);
    }
    expect(await isBack()).toBe(true);
  });

  it('a private window does not count', async () => {
    await wait(site);
    const s = await register();
    const t = env.api.fake.addTab({ url: 'https://else.test/', active: false });
    env.api.fake.setIncognito(t.id, true);
    await env.api.tabs.update(t.id, { url: 'https://example.com/secret' });
    env.api.fake.completeLoad(t.id);
    await settle(s);
    expect(await isBack()).toBe(false);
  });

  it('a tab id that Chrome replaced is the same tab', async () => {
    const open = add('https://example.com/x');
    const id = await wait(site);
    const fresh = add('https://example.com/x');
    await env.api.tabs.remove(open.id);
    expect(await checkWaits(deps, new Map([[fresh.id, open.id]]))).toBe(0);
    expect((await row(id))?.happened).toBeUndefined();
    expect((await row(id))?.seen?.tabIds).toEqual([fresh.id]);
    // Twice between two looks.
    const last = add('https://example.com/x');
    await env.api.tabs.remove(fresh.id);
    const twice = new Map([
      [last.id, 9_999],
      [9_999, fresh.id],
    ]);
    expect(await checkWaits(deps, twice)).toBe(0);
  });

  it('a page another snooze brings back does not count', async () => {
    const timed = add('https://example.com/timed');
    await createSnooze(deps, { tabIds: [timed.id], wakeAt: clock + 1_000 });
    await wait(site);
    const s = await register();
    clock += 2_000;
    await wakeDueSnoozes(deps);
    await settle(s);
    expect(await isBack('https://example.com/timed')).toBe(true);
    expect(await isBack()).toBe(false);
  });

  it('tabs restored when Chrome starts do not count, those opened later do', async () => {
    const id = await wait(site);
    await env.db.snoozes.update(id, { seen: { sessionId: 'before', tabIds: [1] } });
    add('https://example.com/restored');
    const s = await register();
    clock += 1_000;
    add('https://example.com/restored-late');
    await settle(s);
    expect(await isBack()).toBe(false);
    clock += RESTORE_GRACE_MS;
    await settle(s);
    expect(await isBack()).toBe(false);
    add('https://example.com/by-hand');
    await settle(s);
    expect(await isBack()).toBe(true);
  });
});

describe('never lost, never by itself while presenting', () => {
  it('waits while presenting, and comes back after', async () => {
    const id = await space();
    await wait({ kind: 'workspace', id });
    const s = await register();
    const state = { on: true, mode: 'except', keepId: null, hideIds: [] } as never;
    await writePresentingState(env.api, state);
    await switchTo(id);
    await settle(s);
    expect(await isBack()).toBe(false);
    // Left again meanwhile: it did happen.
    await env.api.storage.session.remove(ACTIVE_WORKSPACE_KEY);
    await writePresentingState(env.api, { ...(state as object), on: false } as never);
    await expect.poll(() => isBack()).toBe(true);
  });

  it('the worker dies between noticing and opening', async () => {
    const id = await space();
    await wait({ kind: 'workspace', id });
    await switchTo(id);
    expect(await checkWaits(deps)).toBe(1);
    await env.api.storage.session.remove(ACTIVE_WORKSPACE_KEY);
    expect(await isBack()).toBe(false);
    await register();
    expect(await isBack()).toBe(true);
  });

  it('a site turned private is no longer waited for or named, and the page comes back at the limit', async () => {
    const id = await wait(site, 'https://other.test/a');
    await purgePrivateSnoozes(env.db, (u) => u.includes('example.com'));
    expect(JSON.stringify(await row(id))).not.toContain('example.com');
    expect(await row(id)).toMatchObject({ status: 'sleeping', wakeAt: clock + UNTIL_LIMIT_MS });
  });
});
