import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { fakeGithub } from '../../test-support/github-fake';
import { buildExport, resetData } from '../data';
import { writeLowPowerState } from '../performance/low-power';
import { updateDeveloperSettings } from '../settings/developer-settings';
import { purgePrivateState } from '../sites/purge';
import { tagPage } from '../tags';
import { GITHUB_ORIGIN } from './client';
import { createGithubService, MIN_BATCH_GAP_MS } from './service';
import { updateGithubSettings } from './settings';
import { GITHUB_ALARM, GITHUB_LOCK, GITHUB_STATE_KEY, GITHUB_TOKEN_KEY } from './store';
import { liveChip, readGithubView } from './view';

const TOKEN = `github_pat_${'Zz9_'.repeat(10)}`;
const PR = 'https://github.com/acme/tags/pull/1';
const KEY = 'acme/tags#1';
const MINUTE = 60_000;

let e: Env;
let gh: ReturnType<typeof fakeGithub>;
let clock: number;
const now = () => clock;
const later = (ms: number) => {
  clock += ms;
};

const make = () =>
  createGithubService({
    api: e.api,
    db: e.db,
    locks: e.locks,
    now,
    sites: e.sites,
    fetch: gh.fetch,
  });
let github: ReturnType<typeof make>;

beforeEach(async () => {
  e = makeEnv();
  gh = fakeGithub();
  clock = 1_800_000_000_000;
  github = make();
  await e.sites.ready();
  await e.api.permissions.request({ origins: [GITHUB_ORIGIN] });
  gh.set(KEY, { checks: 'SUCCESS' });
});
afterEach(() => e.close());

const open = (url = PR, active = false) => e.api.fake.addTab({ url, title: 't', active });
const connect = () => github.connect(TOKEN);
const row = (key = KEY) => e.db.githubItems.get(key);
const state = async () =>
  (await e.api.storage.local.get(GITHUB_STATE_KEY))[GITHUB_STATE_KEY] as Record<string, unknown>;
const stored = async () => (await e.api.storage.local.get(GITHUB_TOKEN_KEY))[GITHUB_TOKEN_KEY];
const items = () => gh.requests.filter((r) => r.asked.length > 0);
const chip = async (key = KEY) => {
  const view = await readGithubView({
    api: e.api,
    db: e.db,
    isPrivate: (u) => e.sites.isPrivateUrl(u),
  });
  const item = view?.items.get(key);
  return item && view ? liveChip(item, now(), view.unreachable) : undefined;
};
const privately = (pattern: string) => e.sites.create({ pattern, private: true });

describe('connecting', () => {
  it('is off until a token is accepted, and asks GitHub nothing', async () => {
    open();
    expect(await github.sweep()).toBe('off');
    expect(await github.refresh([PR])).toBe('off');
    expect(await github.status()).toEqual({ connected: false, off: false });
    expect(gh.requests).toEqual([]);
  });

  it('checks the token before saving it, then reads once', async () => {
    open();
    const reply = await connect();
    expect(reply).toEqual({ connected: true, message: 'Connected as octo.' });
    expect(await stored()).toBe(TOKEN);
    expect(gh.requests.map((r) => r.query.split(/[ ({]/)[1])).toEqual([
      'TaggedViewer',
      'TaggedBatch',
    ]);
    expect(await e.api.alarms.get(GITHUB_ALARM)).toMatchObject({ periodInMinutes: 30 });
  });

  it.each([
    [{ status: 401, body: { message: 'Bad credentials' } }],
    ['offline' as const],
    ['redirect' as const],
  ])('saves nothing and gives the host back when the check fails: %o', async (failure) => {
    gh.plan(failure);
    expect((await connect()).connected).toBe(false);
    expect(await stored()).toBeUndefined();
    expect(await e.api.permissions.contains({ origins: [GITHUB_ORIGIN] })).toBe(false);
  });

  it('sends nothing without the permission, to a classic token, or with github.com private', async () => {
    await e.api.permissions.remove({ origins: [GITHUB_ORIGIN] });
    expect((await connect()).connected).toBe(false);
    await e.api.permissions.request({ origins: [GITHUB_ORIGIN] });
    expect((await github.connect(`ghp_${'a'.repeat(36)}`)).connected).toBe(false);
    await privately('github.com');
    expect((await connect()).connected).toBe(false);
    expect(gh.requests).toEqual([]);
  });
});

describe('the token', () => {
  it('is only in storage.local and the authorization header', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {})
    );
    open();
    await tagPage(e.db, { url: PR, title: 'PR' }, ['work'], { now });
    const replies = [await connect()];
    github.register();
    gh.plan('offline', { status: 401, body: { message: TOKEN } });
    later(MIN_BATCH_GAP_MS);
    await github.sweep();
    later(2 * 60 * MINUTE);
    await github.sweep();
    const elsewhere = JSON.stringify([
      replies,
      await github.status(),
      await e.api.storage.sync.get(),
      await e.api.storage.session.get(),
      await state(),
      await Promise.all(e.db.tables.map((t) => t.toArray())),
      await buildExport(e.api, e.db, { now, appVersion: '1', sites: e.sites }),
      spies.flatMap((s) => s.mock.calls),
    ]);
    expect(elsewhere).not.toContain(TOKEN);
    expect(elsewhere).not.toContain('github_pat_');
    for (const r of gh.requests) {
      expect(r.url).toBe('https://api.github.com/graphql');
      expect(r.init.redirect).toBe('error');
      expect(r.query).toMatch(/^query /);
      expect(String(r.init.body)).not.toContain(TOKEN);
    }
    for (const s of spies) s.mockRestore();
  });

  it('leaves the export without any of the connected data', async () => {
    open();
    await connect();
    const out = JSON.stringify(
      await buildExport(e.api, e.db, { now, appVersion: '1', sites: e.sites })
    );
    expect(out).not.toContain('acme');
    expect(out).not.toContain('octo');
  });

  const gone = async () => {
    expect(await stored()).toBeUndefined();
    expect(await state()).toBeUndefined();
    expect(await e.db.githubItems.count()).toBe(0);
    expect(await e.api.alarms.get(GITHUB_ALARM)).toBeUndefined();
    expect(await e.api.permissions.contains({ origins: [GITHUB_ORIGIN] })).toBe(false);
  };

  it('goes with Disconnect, and the cache and host with it', async () => {
    open();
    await connect();
    await github.disconnect();
    await gone();
  });

  it('goes with Reset', async () => {
    open();
    await connect();
    await resetData({ api: e.api, db: e.db, locks: e.locks, now });
    await gone();
  });

  it('keeps the host when all-sites access or a developer profile wants it', async () => {
    await e.api.permissions.request({ origins: ['<all_urls>'] });
    const removing = vi.spyOn(e.api.permissions, 'remove');
    await connect();
    await github.disconnect();
    expect(removing).not.toHaveBeenCalled();
    expect(await e.api.permissions.contains({ origins: [GITHUB_ORIGIN] })).toBe(true);
    await e.api.permissions.remove({ origins: ['<all_urls>'] });
    await e.api.permissions.request({ origins: [GITHUB_ORIGIN] });
    await e.db.authProfiles.put({
      id: 'p',
      name: 'api',
      pattern: 'https://api.github.com/*',
      createdAt: 1,
    });
    await connect();
    await github.disconnect();
    expect(await e.api.permissions.contains({ origins: [GITHUB_ORIGIN] })).toBe(true);
  });

  it('a Disconnect while GitHub is answering leaves nothing behind', async () => {
    open();
    await connect();
    later(MIN_BATCH_GAP_MS);
    const release = gh.block();
    const sweeping = github.sweep();
    await vi.waitFor(() => expect(items()).toHaveLength(2));
    await github.disconnect();
    release();
    expect(await sweeping).toBe('off');
    expect(await e.db.githubItems.count()).toBe(0);
    expect(await state()).toBeUndefined();
  });
});

describe('a connection that ends', () => {
  const OTHER = `github_pat_${'Yy8_'.repeat(10)}`;
  const sent = (from: number) =>
    gh.requests.slice(from).map((r) => (r.init.headers as Record<string, string>).authorization);
  beforeEach(async () => {
    open();
    await connect();
    later(MIN_BATCH_GAP_MS);
  });
  const inFlight = async (deaf = false, start = () => github.sweep()) => {
    const release = gh.block(deaf);
    const before = gh.requests.length;
    const sweeping = start();
    await vi.waitFor(() => expect(gh.requests.length).toBe(before + 1));
    return { release, sweeping, signal: gh.requests.at(-1)?.init.signal as AbortSignal };
  };

  it.each([
    ['Disconnect', () => github.disconnect()],
    ['Reset', () => resetData({ api: e.api, db: e.db, locks: e.locks, now })],
  ])('%s aborts the request on the way', async (_name, end) => {
    const { sweeping, signal } = await inFlight();
    await end();
    expect(signal.aborted).toBe(true);
    expect(await sweeping).toBe('off');
    expect(await state()).toBeUndefined();
  });

  it('a new token aborts the old one’s request and reads with its own', async () => {
    const { sweeping, signal } = await inFlight();
    const before = gh.requests.length;
    gh.pass();
    expect((await github.connect(OTHER)).connected).toBe(true);
    expect(signal.aborted).toBe(true);
    expect(await sweeping).toBe('off');
    expect(new Set(sent(before))).toEqual(new Set([`Bearer ${OTHER}`]));
    expect((await github.status()).problem).toBeUndefined();
  });

  it('drops an answer from before, even if the same token is back', async () => {
    const { release, sweeping } = await inFlight(true);
    await github.disconnect();
    await e.api.storage.local.set({ [GITHUB_TOKEN_KEY]: TOKEN });
    release();
    expect(await sweeping).toBe('off');
    expect(await e.db.githubItems.count()).toBe(0);
    expect(await state()).toBeUndefined();
  });

  it('sends nothing with a token removed while the batch was being put together', async () => {
    const query = e.api.tabs.query.bind(e.api.tabs);
    e.api.tabs.query = async (q) => {
      e.api.tabs.query = query;
      await github.disconnect();
      return query(q);
    };
    const before = gh.requests.length;
    expect(await github.sweep()).toBe('off');
    expect(gh.requests).toHaveLength(before);
  });

  it('aborts a request that started while Disconnect was waiting its turn', async () => {
    let free = () => {};
    let held = false;
    const busy = e.locks.request(GITHUB_LOCK, () => {
      held = true;
      return new Promise<void>((r) => {
        free = r;
      });
    });
    await vi.waitFor(() => expect(held).toBe(true));
    const leaving = github.disconnect();
    // A click's refresh: it has nothing to write first, so it can send while the lock is taken.
    const { sweeping, signal } = await inFlight(false, () => github.refresh([PR], false));
    free();
    await Promise.all([busy, leaving]);
    expect(signal.aborted).toBe(true);
    expect(await sweeping).toBe('off');
  });

  it('a Disconnect while a new token is being checked saves nothing', async () => {
    const release = gh.block(true);
    const before = gh.requests.length;
    const connecting = github.connect(OTHER);
    await vi.waitFor(() => expect(gh.requests.length).toBe(before + 1));
    const leaving = github.disconnect();
    release();
    expect((await connecting).connected).toBe(false);
    await leaving;
    expect(await stored()).toBeUndefined();
  });
});

describe('what is looked up', () => {
  it('never private sites, private windows, other hosts or other pages', async () => {
    await privately('github.com/secret');
    open('https://github.com/secret/plans/pull/3');
    const incognito = open('https://github.com/acme/hidden/pull/4');
    e.api.fake.setIncognito(incognito.id, true);
    open('https://github.example.com/acme/tags/pull/5');
    open('https://github.com.evil.example/acme/tags/pull/6');
    open('http://github.com/acme/tags/pull/7');
    open('https://github.com/acme/tags');
    await tagPage(e.db, { url: 'https://github.com/secret/plans/pull/9', title: 's' }, ['a'], {
      now,
    });
    open();
    const query = e.api.tabs.query.bind(e.api.tabs);
    e.api.tabs.query = (q) => query({ ...q, includePrivate: true });
    await connect();
    expect(items().flatMap((r) => r.asked)).toEqual([KEY]);
    expect(await github.refresh(['https://github.com/secret/plans/pull/3'])).toBe('off');
    expect(JSON.stringify(gh.requests.map((r) => r.variables))).not.toContain('secret');
  });

  it('drops what a site turned private had cached, and stays off for github.com', async () => {
    open();
    gh.queue.push({ repo: 'secret/plans', number: 2, title: 'secret thing' });
    await connect();
    expect(await row('secret/plans#2')).toBeDefined();
    await privately('github.com/secret');
    await purgePrivateState({
      api: e.api,
      db: e.db,
      locks: e.locks,
      mru: e.mru,
      sites: e.sites,
    });
    expect(await row('secret/plans#2')).toBeUndefined();
    expect(await row()).toBeDefined();
    await privately('github.com');
    expect(
      await readGithubView({ api: e.api, db: e.db, isPrivate: (u) => e.sites.isPrivateUrl(u) })
    ).toBeUndefined();
    later(MIN_BATCH_GAP_MS);
    expect(await github.sweep()).toBe('off');
    expect((await github.status()).off).toBe(true);
  });

  it('a rule added while the request is out wins over the answer', async () => {
    await connect();
    open();
    later(MIN_BATCH_GAP_MS);
    const release = gh.block();
    const sweeping = github.sweep();
    await vi.waitFor(() => expect(items()).toHaveLength(1));
    await privately('github.com/acme');
    release();
    await sweeping;
    expect(await row()).toBeUndefined();
  });

  it('a private rule for one sub-page, or for the path behind www, is enough', async () => {
    await privately('github.com/acme/tags/pull/1/files');
    await privately('github.com/private-org');
    open(`${PR}/files`);
    open('https://www.github.com/private-org/x/pull/2');
    await connect();
    expect(items()).toEqual([]);
  });

  it('a private repo stays private however its owner and name are capitalised', async () => {
    await privately('github.com/Acme/Secret');
    await privately('github.com/other/*/pull');
    open('https://github.com/acme/secret/pull/2');
    open('https://www.github.com/Other/Thing/pull/3');
    gh.queue.push({ repo: 'ACME/SECRET', number: 4, title: 'hush' });
    await connect();
    expect(items().flatMap((r) => r.asked)).toEqual([]);
    expect(JSON.stringify(await e.db.githubItems.toArray())).not.toContain('hush');
    expect(e.sites.isPrivateUrl('https://github.com/acme/SECRET')).toBe(true);
    // Only GitHub's owner and repo are folded: other hosts and deeper paths stay exact.
    await privately('example.com/Docs');
    expect(e.sites.isPrivateUrl('https://example.com/docs')).toBe(false);
    await privately('github.com/a/b/blob/main/README');
    expect(e.sites.isPrivateUrl('https://github.com/A/B/blob/main/readme')).toBe(false);
  });

  it('neither stores nor shows a new name that is private', async () => {
    await privately('github.com/acme/hidden');
    open();
    await connect();
    gh.set(KEY, { movedTo: 'Acme/Hidden' });
    later(MIN_BATCH_GAP_MS);
    await github.sweep();
    expect(JSON.stringify(await e.db.githubItems.toArray())).not.toMatch(/hidden/i);
    expect(await chip()).toBeUndefined();
    expect((await row())?.state).toBeUndefined();
  });

  it('hides, then drops, a moved row whose new name turns private', async () => {
    open();
    gh.set(KEY, { movedTo: 'acme/hidden' });
    await connect();
    expect((await chip())?.text).toBe('moved to acme/hidden');
    await privately('github.com/acme/hidden');
    expect(await chip()).toBeUndefined();
    await purgePrivateState({ api: e.api, db: e.db, locks: e.locks, mru: e.mru, sites: e.sites });
    expect(await row()).toBeUndefined();
  });

  it('keeps no preview on a private site', async () => {
    await privately('secret.vercel.app');
    gh.set(KEY, {
      previews: [{ state: 'SUCCESS', environmentUrl: 'https://secret.vercel.app/' }],
    });
    open();
    await connect();
    expect(await row()).toBeDefined();
    expect((await row())?.preview).toBeUndefined();
  });

  it('keeps no queue row for a private repo', async () => {
    await privately('github.com/secret');
    gh.queue.push({ repo: 'secret/plans', number: 2, title: 'hush' });
    await connect();
    expect(await row('secret/plans#2')).toBeUndefined();
  });

  it('hides a cached row once its site is private, before any purge', async () => {
    open();
    await connect();
    await privately('github.com/acme');
    expect(await chip()).toBeUndefined();
    expect(await row()).toBeDefined();
  });

  it('keeps nothing of the previous account’s cache', async () => {
    gh.queue.push({ repo: 'acme/other', number: 9, title: 'Theirs' });
    await connect();
    gh.queue.length = 0;
    await updateGithubSettings(e, { reviewQueue: false });
    later(MIN_BATCH_GAP_MS);
    gh.plan({ body: { data: { viewer: { login: 'someone-else' } } } }, 'offline');
    await github.connect(`github_pat_${'Yy8_'.repeat(10)}`);
    expect(await row('acme/other#9')).toBeUndefined();
    expect((await github.status()).login).toBe('someone-else');
  });

  it('stores nothing if GitHub is switched off while it is answering', async () => {
    await connect();
    open();
    later(MIN_BATCH_GAP_MS);
    const release = gh.block();
    const sweeping = github.sweep();
    await vi.waitFor(() => expect(items()).toHaveLength(1));
    await updateDeveloperSettings(e.api, { enabled: false });
    release();
    expect(await sweeping).toBe('off');
    expect(await e.db.githubItems.count()).toBe(0);
  });

  it('stops with the Developer switch or the GitHub provider off', async () => {
    open();
    await connect();
    const before = gh.requests.length;
    await updateDeveloperSettings(e.api, { providers: { github: false } });
    later(MIN_BATCH_GAP_MS);
    expect(await github.sweep()).toBe('off');
    await updateDeveloperSettings(e.api, { providers: { github: true }, enabled: false });
    expect(await github.sweep()).toBe('off');
    expect(await github.refresh([PR])).toBe('off');
    expect(gh.requests).toHaveLength(before);
  });
});

describe('the polling budget', () => {
  beforeEach(async () => {
    open();
    await connect();
    gh.requests.length = 0;
  });

  it('is one batch a sweep, however often the worker wakes', async () => {
    for (let i = 0; i < 5; i += 1) {
      expect(await make().sweep()).toBe('too-soon');
      later(MINUTE);
    }
    later(MIN_BATCH_GAP_MS);
    await Promise.all([make().sweep(), make().sweep()]);
    expect(gh.requests).toHaveLength(1);
  });

  it('runs from the alarm, after a restart too', async () => {
    const registered = make().register();
    await registered.ready;
    later(MIN_BATCH_GAP_MS);
    e.api.fake.fireAlarm(GITHUB_ALARM);
    await vi.waitFor(() => expect(gh.requests).toHaveLength(1));
    registered.stop();
  });

  it('does not burst when the clock jumps back or forward', async () => {
    later(-24 * 60 * MINUTE);
    expect(await github.sweep()).toBe('too-soon');
    expect(await github.sweep()).toBe('too-soon');
    later(MIN_BATCH_GAP_MS);
    expect(await github.sweep()).toBe('sent');
    later(7 * 24 * 60 * MINUTE);
    await github.sweep();
    await github.sweep();
    expect(gh.requests).toHaveLength(2);
  });

  it('waits out a rate limit across restarts, and no longer than an hour or so', async () => {
    gh.plan({ status: 403, body: {}, headers: { 'retry-after': '3000' } });
    later(MIN_BATCH_GAP_MS);
    expect(await github.sweep()).toBe('failed');
    later(MIN_BATCH_GAP_MS);
    expect(await make().sweep()).toBe('blocked');
    expect(await make().refresh([PR])).toBe('blocked');
    later(MIN_BATCH_GAP_MS);
    expect(await make().sweep()).toBe('sent');
    gh.plan({ status: 403, body: {}, headers: { 'retry-after': '600' } });
    later(MIN_BATCH_GAP_MS);
    await github.sweep();
    later(-30 * 24 * 60 * MINUTE);
    expect(await github.sweep()).toBe('blocked');
    // The wait ends within the cap, then the gap between batches is counted from the new time.
    later(66 * MINUTE);
    expect(await github.sweep()).toBe('too-soon');
    later(MIN_BATCH_GAP_MS);
    expect(await github.sweep()).toBe('sent');
  });

  it('backs off further after each failure', async () => {
    const waits: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      gh.plan('offline');
      later(2 * 60 * MINUTE);
      await github.sweep();
      waits.push(((await state()).blockedUntil as number) - now());
    }
    expect(waits.slice(0, 4)).toEqual([MINUTE, 2 * MINUTE, 4 * MINUTE, 8 * MINUTE]);
    expect(waits.at(-1)).toBe(65 * MINUTE);
    later(2 * 60 * MINUTE);
    await github.sweep();
    expect((await state()).failures).toBe(0);
  });

  it('stops altogether on a rejected token until it is connected again', async () => {
    gh.plan({ status: 401, body: {} });
    later(MIN_BATCH_GAP_MS);
    await github.sweep();
    for (let i = 0; i < 3; i += 1) {
      later(24 * 60 * MINUTE);
      expect(await github.sweep()).toBe('blocked');
      expect(await github.refresh([PR])).toBe('blocked');
    }
    expect(gh.requests).toHaveLength(1);
    expect((await github.status()).problem).toBe('auth');
    await connect();
    expect((await github.status()).problem).toBeUndefined();
  });

  it('pauses in low power and when the permission is gone', async () => {
    later(MIN_BATCH_GAP_MS);
    await writeLowPowerState(e.api, { on: true, since: 0, reasons: ['manual'], manual: true });
    expect(await github.sweep()).toBe('low-power');
    expect(await github.refresh([PR])).toBe('low-power');
    await writeLowPowerState(e.api, { on: false, since: 0, reasons: [], manual: false });
    await e.api.permissions.remove({ origins: [GITHUB_ORIGIN] });
    expect(await github.sweep()).toBe('blocked');
    expect((await github.status()).problem).toBe('permission');
    expect(gh.requests).toEqual([]);
  });

  it('asks about the open pull request at most once a minute', async () => {
    later(2 * MINUTE);
    expect(await github.refresh([PR])).toBe('sent');
    expect(await github.refresh([PR])).toBe('too-soon');
    later(30_000);
    expect(await make().refresh([PR])).toBe('too-soon');
    later(31_000);
    expect(await github.refresh([PR])).toBe('sent');
    expect(gh.requests).toHaveLength(2);
    expect(gh.requests[0]?.variables).not.toHaveProperty('queue');
  });

  it('spaces out requests for different pull requests too', async () => {
    gh.set('acme/tags#2');
    later(2 * MINUTE);
    await github.refresh([PR]);
    later(5_000);
    expect(await github.refresh(['https://github.com/acme/tags/pull/2'])).toBe('too-soon');
    later(10_000);
    expect(await github.refresh(['https://github.com/acme/tags/pull/2'])).toBe('sent');
  });

  it('leaves a merged saved page alone once it is read', async () => {
    gh.set('acme/tags#2', { state: 'MERGED', mergedAt: new Date(now()).toISOString() });
    await tagPage(e.db, { url: 'https://github.com/acme/tags/pull/2', title: 'x' }, ['a'], { now });
    later(MIN_BATCH_GAP_MS);
    await github.sweep();
    later(MIN_BATCH_GAP_MS);
    await github.sweep();
    expect(gh.requests.map((r) => r.asked.includes('acme/tags#2'))).toEqual([true, false]);
    expect(await row('acme/tags#2')).toMatchObject({ state: 'merged' });
  });

  it('keeps only what is open, saved or waiting on you, and caps a batch', async () => {
    for (let i = 2; i < 60; i += 1) open(`https://github.com/acme/tags/pull/${i}`);
    later(MIN_BATCH_GAP_MS);
    await github.sweep();
    expect(gh.requests[0]?.asked).toHaveLength(40);
    later(MIN_BATCH_GAP_MS);
    await github.sweep();
    // The ones left out last time go first.
    expect(gh.requests[1]?.asked).toContain('acme/tags#59');
    await e.api.tabs.remove((await e.api.tabs.query({})).map((t) => t.id));
    later(MIN_BATCH_GAP_MS);
    await github.sweep();
    expect(await e.db.githubItems.count()).toBe(0);
  });
});

describe('what is shown', () => {
  beforeEach(() => {
    open();
  });
  const sweepAgain = async () => {
    later(2 * 60 * MINUTE);
    return github.sweep();
  };

  it('state, checks and draft', async () => {
    await connect();
    // Never "passing": a fine-grained token may not see every check.
    expect(await chip()).toEqual({
      text: 'open',
      tone: 'good',
      stale: false,
      checksOnGithub: true,
    });
    expect((await row())?.checks).toBeUndefined();
    gh.set(KEY, { checks: 'PENDING' });
    await sweepAgain();
    expect(await chip()).toEqual({ text: 'open · checks pending', tone: 'good', stale: false });
    gh.set(KEY, { isDraft: true, checks: 'FAILURE' });
    await sweepAgain();
    expect(await chip()).toMatchObject({ text: 'draft · checks failing', tone: 'bad' });
    gh.set(KEY, { state: 'MERGED', mergedAt: new Date(now() - 48 * 60 * MINUTE).toISOString() });
    await sweepAgain();
    expect((await chip())?.text).toBe('merged 2d ago');
  });

  it('labels old or unreachable state as what it was', async () => {
    gh.set(KEY, { checks: 'FAILURE' });
    await connect();
    later(50 * MINUTE);
    expect(await chip()).toEqual({
      text: 'was open · checks failing · checked 50m ago',
      tone: 'muted',
      stale: true,
    });
    later(-100 * MINUTE);
    expect((await chip())?.stale).toBe(true);
    later(100 * MINUTE);
    gh.plan('offline');
    await sweepAgain();
    expect((await chip())?.stale).toBe(true);
  });

  it('after a failure nothing cached reads as current, asked for or not', async () => {
    gh.set('acme/tags#2');
    open('https://github.com/acme/tags/pull/2');
    await connect();
    later(2 * MINUTE);
    gh.plan('offline');
    await github.refresh([PR]);
    expect((await chip('acme/tags#2'))?.stale).toBe(true);
  });

  it('a failed request is stale at once, and stays so for that item', async () => {
    await connect();
    gh.set('acme/tags#2');
    open('https://github.com/acme/tags/pull/2');
    later(2 * MINUTE);
    gh.plan('offline');
    await github.refresh([PR]);
    expect((await chip())?.stale).toBe(true);
    later(2 * MINUTE);
    await github.refresh(['https://github.com/acme/tags/pull/2']);
    expect((await chip('acme/tags#2'))?.stale).toBe(false);
    expect((await chip())?.stale).toBe(true);
  });

  it('a force-push drops the old commit’s checks and preview', async () => {
    gh.set(KEY, {
      headRefOid: 'new',
      commitOid: 'old',
      checks: 'SUCCESS',
      previews: [{ state: 'SUCCESS', environmentUrl: 'https://old.vercel.app/' }],
    });
    await connect();
    expect((await chip())?.text).toBe('open');
    expect((await row())?.preview).toBeUndefined();
  });

  it.each([
    ['moved to other/tags', () => gh.set(KEY, { movedTo: 'other/tags' })],
    ['no access or removed', () => gh.remove(KEY)],
    [
      'needs SSO',
      () => (gh.remove(KEY), gh.errors([{ type: 'FORBIDDEN', path: ['r0'], message: 'SAML' }])),
    ],
  ])('“%s” says how old it is once stale', async (text, arrange) => {
    arrange();
    await connect();
    expect(await chip()).toEqual({ text, tone: 'muted', stale: false });
    later(3 * 60 * MINUTE);
    expect(await chip()).toEqual({
      text: `${text} · checked 3h ago`,
      tone: 'muted',
      stale: true,
    });
  });

  it('a lost host permission keeps the token, and granting it again is enough', async () => {
    await connect();
    await e.api.permissions.remove({ origins: [GITHUB_ORIGIN] });
    later(MIN_BATCH_GAP_MS);
    expect(await github.sweep()).toBe('blocked');
    expect((await github.status()).problem).toBe('permission');
    expect(await stored()).toBe(TOKEN);
    expect((await chip())?.stale).toBe(true);
    await e.api.permissions.request({ origins: [GITHUB_ORIGIN] });
    expect((await github.status()).problem).toBeUndefined();
    expect(await github.sweep(true)).toBe('sent');
    expect((await chip())?.stale).toBe(false);
  });

  it('a transferred repo, lost access and SSO show no state at all', async () => {
    await connect();
    gh.set(KEY, { movedTo: 'other/tags', checks: 'SUCCESS' });
    await sweepAgain();
    expect((await chip())?.text).toBe('moved to other/tags');
    expect((await row())?.state).toBeUndefined();
    gh.remove(KEY);
    await sweepAgain();
    expect((await chip())?.text).toBe('no access or removed');
    expect((await row())?.state).toBeUndefined();
    gh.errors([{ type: 'FORBIDDEN', path: ['r0'], message: 'organization SAML enforcement' }]);
    await sweepAgain();
    expect((await chip())?.text).toBe('needs SSO');
  });

  it('an error for one item keeps its old state as stale', async () => {
    await connect();
    gh.remove(KEY);
    gh.plan({ body: { data: { r0: null }, errors: [{ type: 'INTERNAL', path: ['r0'] }] } });
    await sweepAgain();
    expect((await chip())?.text).toContain('was open');
  });

  it('an error that names no item fails the request: old state, marked stale, backed off', async () => {
    await connect();
    gh.plan({ body: { data: { r0: null }, errors: [{ message: 'Something went wrong' }] } });
    expect(await sweepAgain()).toBe('failed');
    expect(await row()).toMatchObject({ state: 'open', failed: true });
    expect((await row())?.unavailable).toBeUndefined();
    expect((await chip())?.text).toContain('was open');
    expect((await state()).blockedUntil).toBe(now() + MINUTE);
  });

  it('a pathless error under an SSO header says single sign-on', async () => {
    await connect();
    gh.plan({
      body: { data: {}, errors: [{ message: 'x' }] },
      headers: { 'x-github-sso': 'partial-results' },
    });
    expect(await sweepAgain()).toBe('failed');
    expect((await github.status()).problem).toBe('sso');
  });

  it.each([
    ['no error at all', []],
    ['an error for something else', [{ type: 'FORBIDDEN', path: ['queue'] }]],
    ['an error below the item', [{ type: 'FORBIDDEN', path: ['r0', 'item', 'title'] }]],
  ])('a missing item with %s is not called lost access', async (_name, errors) => {
    await connect();
    gh.plan({ body: { data: { r0: null }, errors } });
    await sweepAgain();
    expect(await row()).toMatchObject({ state: 'open', failed: true });
    expect((await row())?.unavailable).toBeUndefined();
  });

  it('checks the token may not read are left out, not guessed', async () => {
    gh.errors([
      {
        type: 'FORBIDDEN',
        path: ['r0', 'item', 'commits', 'nodes', 0, 'commit', 'statusCheckRollup'],
      },
    ]);
    await connect();
    expect((await chip())?.text).toBe('open');
  });

  it('keeps an https preview, ticket keys from the branch, and never the description', async () => {
    await updateDeveloperSettings(e.api, { prefixes: ['ENG', 'OPS'] });
    gh.set(KEY, {
      headRefName: 'jake/eng-142-fix-stash',
      body: 'Secret plan. Closes OPS-7. Not UTF-8.',
      previews: [
        { state: 'SUCCESS', environmentUrl: 'https://good.vercel.app/' },
        { state: 'SUCCESS', environmentUrl: 'javascript:alert(1)' },
        { state: 'FAILURE', environmentUrl: 'https://broken.vercel.app/' },
      ],
    });
    await connect();
    expect(await row()).toMatchObject({
      preview: 'https://good.vercel.app/',
      tickets: ['ENG-142', 'OPS-7'],
    });
    expect(JSON.stringify(await row())).not.toContain('Secret plan');
  });

  it('the review queue follows the setting and drops what is no longer asked', async () => {
    gh.queue.push({ repo: 'acme/other', number: 9, title: 'Please look' });
    await connect();
    expect(await row('acme/other#9')).toMatchObject({ queue: true, title: 'Please look' });
    gh.queue.length = 0;
    await sweepAgain();
    expect(await row('acme/other#9')).toBeUndefined();
    gh.queue.push({ repo: 'acme/tags', number: 1, title: 'Mine too' });
    await sweepAgain();
    expect((await chip())?.text).toContain('review requested');
    await updateGithubSettings(e, { reviewQueue: false });
    await sweepAgain();
    expect((await row())?.queue).toBe(false);
    expect(gh.requests.at(-1)?.variables).not.toHaveProperty('queue');
  });
});

describe('the review queue when GitHub answers only part of it', () => {
  const bad = [{ type: 'FORBIDDEN', path: ['queue', 'nodes', 0], message: 'no' }];
  const sweepAgain = () => {
    later(MIN_BATCH_GAP_MS);
    return github.sweep();
  };
  beforeEach(async () => {
    gh.set('acme/other#9');
    gh.queue.push({ repo: 'acme/other', number: 9, title: 'First' });
    await connect();
  });

  it('takes what it can read, and marks the rest as possibly gone', async () => {
    gh.queue.splice(0, 1, { repo: 'acme/other', number: 10, title: 'Second' });
    gh.errors(bad);
    expect(await sweepAgain()).toBe('sent');
    expect(await row('acme/other#10')).toMatchObject({ queue: true, title: 'Second' });
    expect((await row('acme/other#10'))?.queueUnsure).toBeFalsy();
    expect(await row('acme/other#9')).toMatchObject({ queue: true, queueUnsure: true });
    // Its state was read again, so it is current; that it is still wanted is not known.
    expect((await chip('acme/other#9'))?.text).toBe('open');
  });

  it.each([
    ['one bad row', bad],
    ['no answer at all', [{ type: 'INTERNAL', path: ['queue'] }]],
  ])('a merged pull request leaves at once, with %s', async (_name, errors) => {
    gh.queue.length = 0;
    gh.errors(errors);
    gh.set('acme/other#9', { state: 'MERGED', mergedAt: new Date(now()).toISOString() });
    await sweepAgain();
    await sweepAgain();
    expect((await row('acme/other#9'))?.queue ?? false).toBe(false);
  });

  it('a pull request found merged on demand leaves at once', async () => {
    gh.set('acme/other#9', { state: 'CLOSED' });
    later(2 * MINUTE);
    await github.refresh(['https://github.com/acme/other/pull/9']);
    expect((await row('acme/other#9'))?.queue ?? false).toBe(false);
  });

  it('a search result this batch read as merged is not queued', async () => {
    open('https://github.com/acme/other/pull/9');
    gh.set('acme/other#9', { state: 'MERGED' });
    await sweepAgain();
    expect((await row('acme/other#9'))?.queue).toBe(false);
  });

  it('a full answer clears the doubt', async () => {
    gh.errors(bad);
    gh.queue.length = 0;
    await sweepAgain();
    gh.errors([]);
    gh.queue.push({ repo: 'acme/other', number: 9, title: 'First' });
    await sweepAgain();
    expect((await row('acme/other#9'))?.queueUnsure).toBeFalsy();
    expect((await chip('acme/other#9'))?.text).toContain('review requested');
  });
});

describe('a sweep that outlives its connection', () => {
  const gate = () => {
    let release = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    return { held, release: () => release() };
  };
  /** Holds `permissions.contains` once, where a sweep or refresh is about to write its state. */
  const paused = (allowed: boolean) => {
    const g = gate();
    let waiting = false;
    const real = e.api.permissions.contains;
    e.api.permissions.contains = (async () => {
      e.api.permissions.contains = real;
      waiting = true;
      await g.held;
      return allowed;
    }) as typeof real;
    return { ...g, reached: () => vi.waitFor(() => expect(waiting).toBe(true)) };
  };
  const ends: Array<[string, () => Promise<unknown>]> = [
    ['Disconnect', () => github.disconnect()],
    ['Reset', () => resetData({ api: e.api, db: e.db, locks: e.locks, now })],
  ];

  it.each(ends)('writes nothing after %s, permission gone or not', async (_name, end) => {
    open();
    await connect();
    for (const allowed of [false, true]) {
      await e.api.storage.local.set({ [GITHUB_TOKEN_KEY]: TOKEN });
      later(MIN_BATCH_GAP_MS);
      const at = paused(allowed);
      const sweeping = github.sweep();
      await at.reached();
      await end();
      at.release();
      await sweeping;
      expect(await state(), `allowed ${allowed}`).toBeUndefined();
    }
  });

  it.each(ends)('a refresh writes nothing after %s', async (_name, end) => {
    open();
    await connect();
    later(MIN_BATCH_GAP_MS);
    const at = paused(true);
    const refreshing = github.refresh([PR]);
    await at.reached();
    await end();
    at.release();
    await refreshing;
    expect(await state()).toBeUndefined();
  });

  /** Every poll state written from now on. */
  const written = () => {
    const out: Array<{ problem?: string }> = [];
    const set = e.api.storage.local.set;
    e.api.storage.local.set = ((items: Record<string, unknown>) => {
      const value = items[GITHUB_STATE_KEY];
      if (value) out.push(value as { problem?: string });
      return set(items);
    }) as typeof set;
    return out;
  };

  it('writes nothing over a connection made while it waited', async () => {
    open();
    await connect();
    later(MIN_BATCH_GAP_MS);
    const at = paused(false);
    const sweeping = github.sweep();
    await at.reached();
    const states = written();
    const next = connect();
    await vi.waitFor(async () => expect((await state())?.lastOkAt).toBeUndefined());
    at.release();
    await Promise.all([sweeping, next]);
    expect(states.filter((w) => w.problem)).toEqual([]);
  });

  it('a sweep that read the old token while a new one was being saved writes nothing', async () => {
    open();
    await connect();
    later(MIN_BATCH_GAP_MS);
    const clearing = gate();
    const clear = e.db.githubItems.clear.bind(e.db.githubItems);
    let inside = false;
    e.db.githubItems.clear = (() => {
      inside = true;
      return clearing.held.then(clear);
    }) as never;
    const states = written();
    const next = connect();
    await vi.waitFor(() => expect(inside).toBe(true));
    // Starts after the old session ended, while the old token is still the stored one.
    const at = paused(false);
    const sweeping = github.sweep();
    await at.reached();
    e.db.githubItems.clear = clear as never;
    clearing.release();
    await vi.waitFor(() => expect(states.length).toBeGreaterThan(0));
    at.release();
    await Promise.all([sweeping, next]);
    expect(states.filter((w) => w.problem)).toEqual([]);
  });
});
