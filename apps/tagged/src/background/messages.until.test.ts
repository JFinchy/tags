import { afterEach, beforeEach, expect, it } from 'vitest';
import { GITHUB_ORIGIN } from '../domain/github/client';
import { createGithubService } from '../domain/github/service';
import { setCommitPolls } from '../domain/snapshots';
import { checkWaits, UNTIL_LIMIT_MS, wakeDueSnoozes } from '../domain/snooze';
import { buildTabList } from '../domain/tabs/list';
import { writePresentingState } from '../domain/visibility/filter';
import { saveWorkspace } from '../domain/workspaces/store';
import { ACTIVE_WORKSPACE_KEY } from '../domain/workspaces/switch';
import { type Env, makeEnv } from '../test-support/env';
import { fakeGithub } from '../test-support/github-fake';
import { createMessageRouter, MESSAGE_TYPE } from './messages';

setCommitPolls(0);
const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const page = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 999, url: `${ORIGIN}/tagged.html` },
};
const NOW = 1_800_000_000_000;
const PR = 'https://github.com/acme/tags/pull/7';

let e: Env;
let gh: ReturnType<typeof fakeGithub>;
let github: ReturnType<typeof createGithubService>;
let router: ReturnType<typeof createMessageRouter>;
let clock: number;
beforeEach(async () => {
  e = makeEnv();
  clock = NOW;
  gh = fakeGithub();
  gh.set('acme/tags#7');
  const base = { api: e.api, db: e.db, sites: e.sites, locks: e.locks, now: () => clock };
  github = createGithubService({ ...base, fetch: gh.fetch });
  router = createMessageRouter(
    { ...base, mru: e.mru, github },
    { extensionId: ID, origin: ORIGIN }
  );
  await e.sites.ready();
});
afterEach(() => e.close());

const call = (op: string, args: unknown) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, page as never);
async function value<T = Record<string, never>>(op: string, args: unknown): Promise<T> {
  const r = await call(op, args);
  if (!r?.ok) throw new Error(`${op}: ${r?.error}`);
  return r.value as T;
}
const add = (url: string, title = 'T') => {
  const t = e.api.fake.addTab({ url, title, active: false });
  e.api.fake.completeLoad(t.id);
  return t.id;
};
const connect = async () => {
  await e.api.permissions.request({ origins: [GITHUB_ORIGIN] });
  await github.connect(`github_pat_${'Zz9_'.repeat(10)}`);
};
const space = async (name: string) => {
  await saveWorkspace(e.db, { name, color: 'blue', include: ['x'], exclude: [] }, clock);
  return (await e.db.workspaces.toArray()).find((w) => w.name === name)?.id as string;
};
type Waits = { choices: Array<{ label: string; until: object }>; github: boolean };
const labels = async (tabIds: number[]) =>
  (await value<Waits>('snooze.waits', { tabIds })).choices.map((c) => c.label);
const until = (tabId: number, what: object) =>
  value<{ summary: string }>('snooze.create', { tabIds: [tabId], until: what });
const news = async () =>
  (await value<{ item: { text: string } | null }>('news.get', {})).item?.text;

it('offers an open pull request, the other workspaces, and a site with more pages', async () => {
  const id = add('https://docs.example.com/a');
  const a = await space('Here');
  await space('There');
  await e.api.storage.session.set({
    [ACTIVE_WORKSPACE_KEY]: { id: a, name: 'Here', color: 'blue' },
  });
  add(PR);
  expect(await value('snooze.waits', { tabIds: [id] })).toMatchObject({ github: false });
  expect(await labels([id])).toEqual(['I switch to There']);
  add('https://example.com/b');
  await connect();
  expect(await labels([id])).toEqual([
    'Pull request 7 is merged or closed',
    'I switch to There',
    'I open example.com again',
  ]);
  // Private: neither offered nor named.
  await e.sites.create({ pattern: 'example.com', private: true });
  await e.sites.create({ pattern: 'github.com', private: true });
  expect(await labels([id])).toEqual(['I switch to There']);
});

it('says what it waits for, everywhere, with the workspace’s present name', async () => {
  const id = await space('Trip');
  const { summary } = await until(add('https://a.test/1', 'Cookies'), { kind: 'workspace', id });
  expect(summary).toBe('Snoozed “Cookies” until you switch to Trip');
  await e.db.workspaces.update(id, { name: 'Lisbon' });
  const list = () =>
    value<{ snoozes: Array<{ until?: string; wakeAt: number }> }>('snooze.list', {});
  expect((await list()).snoozes[0]).toMatchObject({
    until: 'you switch to Lisbon',
    wakeAt: NOW + UNTIL_LIMIT_MS,
  });
  const inTabs = async () => {
    const r = await buildTabList({
      api: e.api,
      db: e.db,
      now: () => clock,
      mru: e.mru,
      sites: e.sites,
      isPrivate: () => false,
    } as never);
    return r.saved.find((i) => i.snooze)?.snooze?.until;
  };
  expect(await inTabs()).toBe('you switch to Lisbon');
  await writePresentingState(e.api, {
    on: true,
    mode: 'except',
    keepId: null,
    hideIds: [],
  } as never);
  expect(await inTabs()).toBeUndefined();
  expect(await call('snooze.waits', { tabIds: [1] })).toMatchObject({ ok: false });
  await writePresentingState(e.api, {
    on: false,
    mode: 'except',
    keepId: null,
    hideIds: [],
  } as never);
  await e.db.workspaces.delete(id);
  expect((await list()).snoozes[0]?.until).toBeUndefined();
});

it('merged while it was being snoozed: noticed at once, and the news says why it is back', async () => {
  const id = add('https://a.test/1', 'Cookies');
  add(PR);
  await connect();
  gh.set('acme/tags#7', { state: 'MERGED', mergedAt: new Date(NOW).toISOString() });
  clock += 2 * 60_000;
  await until(id, { kind: 'pr', key: 'acme/tags#7' });
  await expect.poll(async () => (await e.db.githubItems.get('acme/tags#7'))?.state).toBe('merged');
  const deps = { api: e.api, db: e.db, locks: e.locks, now: () => clock, sites: e.sites };
  await checkWaits(deps);
  await wakeDueSnoozes(deps);
  expect(await news()).toBe('Pull request 7 was merged. “Cookies” is back, as you asked.');
  // Another one back since then: only how many.
  const timed = add('https://a.test/2');
  await value('snooze.create', { tabIds: [timed], wakeAt: clock + 1 });
  clock += 2;
  await wakeDueSnoozes(deps);
  expect(await news()).toBe('2 tabs are back from snooze.');
});

it('Undo brings it back, and Redo waits anew', async () => {
  const ws = await space('Trip');
  const tab = add('https://a.test/1');
  await until(tab, { kind: 'workspace', id: ws });
  const [row] = await e.db.snoozes.toArray();
  await e.db.snoozes.update(row?.id as string, { wakeAt: clock, happened: { at: clock } });
  await value('history.undo', { id: row?.id });
  for (const t of await e.api.tabs.query({})) e.api.fake.completeLoad(t.id);
  expect(await e.db.snoozes.get(row?.id as string)).toMatchObject({ status: 'cancelled' });
  await value('history.redo', { id: row?.id });
  const again = await e.db.snoozes.get(row?.id as string);
  expect(again).toMatchObject({ status: 'sleeping', wakeAt: NOW + UNTIL_LIMIT_MS });
  expect(again?.happened).toBeUndefined();
});

it.each([
  [{ kind: 'pr', key: 'no/such#1' }],
  [{ kind: 'site', site: 'https://example.com/path' }],
  [{ kind: 'site', site: 'www.example.com' }],
  [{ kind: 'workspace' }],
  ['workspace'],
])('refuses %o, and closes nothing', async (what) => {
  const id = add('https://a.test/1');
  expect(await call('snooze.create', { tabIds: [id], until: what })).toMatchObject({
    error: 'bad-request',
  });
  expect(await e.db.snoozes.count()).toBe(0);
});

it('takes a time or something that happens, not both and not neither', async () => {
  const id = add('https://a.test/1');
  const ws = await space('Trip');
  const both = { tabIds: [id], wakeAt: clock + 1, until: { kind: 'workspace', id: ws } };
  expect(await call('snooze.create', both)).toMatchObject({ error: 'bad-request' });
  expect(await call('snooze.create', { tabIds: [id] })).toMatchObject({ error: 'bad-request' });
});

it('the news does not name a page whose site turned private meanwhile', async () => {
  const id = add('https://bank.test/1', 'My account');
  add(PR);
  await connect();
  await until(id, { kind: 'pr', key: 'acme/tags#7' });
  await e.sites.create({ pattern: 'bank.test', private: true });
  await e.db.githubItems.update('acme/tags#7', { state: 'merged' });
  const deps = { api: e.api, db: e.db, locks: e.locks, now: () => clock, sites: e.sites };
  await checkWaits(deps);
  await wakeDueSnoozes(deps);
  expect(await news()).toBe('1 tab is back from snooze.');
});
