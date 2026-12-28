import { afterEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../test-support/env';
import { normalisedKey } from '../url-key';
import { buildTabList } from './list';
import { openSmallWindow, smallWindowIds } from './small-window';

const envs: Array<ReturnType<typeof makeEnv>> = [];
afterEach(() => {
  for (const env of envs.splice(0)) env.close();
});

async function setup() {
  const env = makeEnv();
  envs.push(env);
  await env.sites.ready();
  const start = await env.api.tabs.query({});
  const home = start[0]!;
  const tag = (name: string) => ({ id: `t-${name}`, name, key: name, color: 'blue', createdAt: 1 });
  await env.db.tags.bulkPut([tag('work'), tag('auth'), tag('food')] as never);
  const page = (url: string, ...names: string[]) => ({
    key: normalisedKey(url),
    url,
    title: url,
    tagIds: names.map((n) => `t-${n}`),
    createdAt: 1,
    updatedAt: 1,
  });
  await env.db.pages.bulkPut([
    page('https://a.example/', 'work', 'auth'),
    page('https://b.example/', 'food'),
    page('https://saved.example/', 'work'),
  ] as never);
  await env.db.workspaces.put({
    id: 'w1',
    name: 'Client',
    key: 'client',
    color: 'blue',
    include: ['work', 'later'],
    exclude: [],
    createdAt: 1,
    updatedAt: 1,
  });
  const a = env.api.fake.addTab({ url: 'https://a.example/', active: false });
  const b = env.api.fake.addTab({ url: 'https://b.example/', active: true });
  const deps = {
    api: env.api,
    db: env.db,
    mru: env.mru,
    now: env.now,
    sites: env.sites,
    isPrivate: (url: string) => env.sites.isPrivateUrl(url),
  };
  return { env, deps, home, a, b };
}

describe('the page in front', () => {
  it('is there whatever the filter, also when only saved pages are asked for', async () => {
    const { deps, b } = await setup();
    const saved = await buildTabList(deps, { filter: 'saved' });
    expect(saved.open).toEqual([]);
    expect(saved.front?.tabId).toBe(b.id);
  });

  it('stays the page behind a small window, which is listed nowhere', async () => {
    const { env, deps, b } = await setup();
    const before = await buildTabList(deps);
    await openSmallWindow(env.api, 'https://a.example/');
    const after = await buildTabList(deps);
    expect(after.front?.tabId).toBe(b.id);
    expect(after.counts).toEqual(before.counts);
    expect(after.windows).toEqual(before.windows);
  });

  it('never closes a window, and forgets a number that is no small window now', async () => {
    const { env, home } = await setup();
    const first = await openSmallWindow(env.api, 'https://a.example/');
    // Something may have been typed there.
    const second = await openSmallWindow(env.api, 'https://b.example/');
    expect(await smallWindowIds(env.api)).toEqual([first, second]);
    const open = (await env.api.windows.getAll()).map((w) => w.id);
    expect(open).toEqual(expect.arrayContaining([first, second]));
    await env.api.storage.session.set({ 'tagged:small-windows': [home.windowId, 9999] });
    const third = await openSmallWindow(env.api, 'https://a.example/');
    expect(await smallWindowIds(env.api)).toEqual([third]);
    expect((await env.api.windows.getAll()).some((w) => w.id === home.windowId)).toBe(true);
  });
});

describe('in a workspace', () => {
  it('shows and counts its own pages and the one in front, and offers its tags', async () => {
    const { deps, b } = await setup();
    const r = await buildTabList(deps, { inWorkspace: 'w1', onlyWorkspace: true });
    expect([...r.open, ...r.saved].map((i) => i.url).sort()).toEqual([
      'https://a.example/',
      'https://b.example/',
      'https://saved.example/',
    ]);
    expect(r.front?.tabId).toBe(b.id);
    expect(r.counts).toMatchObject({ all: 3, open: 2, saved: 1 });
    expect(r.offeredTags?.sort()).toEqual(['auth', 'later', 'work']);
  });

  it('shows everything on request, with the same tags, and ignores one that is gone', async () => {
    const { deps } = await setup();
    const all = await buildTabList(deps);
    const every = await buildTabList(deps, { inWorkspace: 'w1' });
    expect(every.counts).toEqual(all.counts);
    expect(every.offeredTags).toContain('work');
    const gone = await buildTabList(deps, { inWorkspace: 'nope', onlyWorkspace: true });
    expect(gone.counts).toEqual(all.counts);
    expect(gone.offeredTags).toBeUndefined();
  });
});
