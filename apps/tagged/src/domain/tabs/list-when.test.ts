import { afterEach, describe, expect, it } from 'vitest';
import { createOmniboxHandlers } from '../../background/omnibox';
import { makeEnv } from '../../test-support/env';
import type { SnapshotTab } from '../db';
import { searchLikeDialog } from '../omnibox/tab-list';
import { writePresentingState } from '../visibility/filter';
import { buildTabList } from './list';

const envs: Array<ReturnType<typeof makeEnv>> = [];
afterEach(() => {
  for (const env of envs.splice(0)) env.close();
});
const NOW = new Date(2026, 11, 24, 14).getTime();
const day = (back: number, hour = 12) => new Date(2026, 11, 24 - back, hour).getTime();

async function setup() {
  const env = makeEnv();
  envs.push(env);
  await env.sites.ready();
  for (const t of await env.api.tabs.query({})) await env.api.tabs.remove(t.id);
  const deps = {
    api: env.api,
    db: env.db,
    mru: env.mru,
    sites: env.sites,
    now: () => NOW,
    isPrivate: (u: string) => env.sites.isPrivateUrl(u) || u.includes('secret'),
  };
  const page = (name: string, at: number, title = name) =>
    env.db.pages.put({
      key: `https://${name}.example`,
      url: `https://${name}.example/`,
      title,
      tagIds: [],
      createdAt: at,
      updatedAt: at,
      retrievals: 0,
    });
  const session = (id: string, takenAt: number, urls: string[]) =>
    env.db.snapshots.put({
      id,
      takenAt,
      reason: 'manual',
      windows: [
        {
          windowId: 7,
          focused: true,
          groups: [],
          tabs: urls.map(
            (url) => ({ url, title: `Title ${url}`, pinned: false }) as unknown as SnapshotTab
          ),
        },
      ],
      tabCount: urls.length,
      hash: id,
      bytes: 1,
      seq: takenAt,
      restorable: urls.length,
    } as never);
  const find = async (query: string, more = {}) => {
    const r = await buildTabList(deps, { query, ...more });
    return {
      rows: [...r.open, ...r.saved].map((i) => i.title).sort(),
      seen: (r.seen ?? []).map((s) => s.key),
      when: r.when,
    };
  };
  return { env, deps, page, session, find };
}

describe('search by when', () => {
  it('finds what was used or saved that day, with the other words', async () => {
    const { env, page, find } = await setup();
    await page('early', day(1, 0));
    await page('late', new Date(2026, 11, 23, 23, 59, 59, 999).getTime());
    await page('midnight', day(0, 0));
    // Opened yesterday, and again today: it still belongs to yesterday.
    await page('often', day(0));
    await env.db.openings.put({
      key: 'https://often.example',
      url: 'https://often.example/',
      entries: [{ at: day(1) }, { at: day(0) }],
    });
    const tab = env.api.fake.addTab({ url: 'https://tab.example/', title: 'tab', active: false });
    env.api.fake.setLastAccessed(tab.id, day(1));
    expect(await find('yesterday')).toEqual({
      rows: ['early', 'late', 'often', 'tab'],
      seen: [],
      when: { word: 'yesterday', label: 'Wednesday, Dec 23' },
    });
    expect((await find('late yesterday')).rows).toEqual(['late']);
    expect((await find('from yesterday -late -tab')).rows).toEqual(['early', 'often']);
  });

  it('a month is a word, and so is a date between quotes', async () => {
    const { page, find } = await setup();
    await page('a', day(1), 'Flights in March');
    await page('b', day(40), 'USA Today news');
    await page('c', day(0), 'Something else');
    expect(await find('march')).toMatchObject({ rows: ['Flights in March'], when: undefined });
    expect(await find('"today"')).toMatchObject({ rows: ['USA Today news'], when: undefined });
    expect((await find('"usa today"')).rows).toEqual(['USA Today news']);
    expect((await find('"today usa"')).rows).toEqual([]);
    expect((await find('today')).rows).toEqual(['Something else']);
  });

  it('adds what was open then and is neither open nor saved, once, newest first', async () => {
    const { env, page, session, find } = await setup();
    await page('saved', day(9));
    env.api.fake.addTab({ url: 'https://open.example/', title: 'open', active: false });
    await session('s1', day(1, 9), ['https://metro.example/', 'https://old.example/']);
    await session('s2', day(1, 17), [
      'https://saved.example/',
      'https://open.example/',
      'chrome://settings/',
      'https://secret.example/',
      'https://metro.example/',
    ]);
    await session('s3', day(0, 0), ['https://later.example/']);
    expect((await find('yesterday')).seen).toEqual([
      'https://metro.example',
      'https://old.example',
    ]);
    expect((await find('metro yesterday')).seen).toEqual(['https://metro.example']);
    // They have no tags, workspace or state, so asking for one leaves them out.
    for (const more of [{ tag: 'x' }, { workspaceId: 'x' }, { filter: 'saved' }]) {
      expect((await find('yesterday', more)).seen).toEqual([]);
    }
    for (const q of ['is:saved yesterday', '#x yesterday', '-metro -old yesterday']) {
      expect((await find(q)).seen).toEqual([]);
    }
  });

  it('shows none of them while presenting', async () => {
    const { env, session, find } = await setup();
    await session('s1', day(1), ['https://metro.example/']);
    await writePresentingState(env.api, { on: true, mode: 'only', hideIds: [] });
    expect((await find('yesterday')).seen).toEqual([]);
  });

  it('works the same in the address bar, where Enter opens one of them', async () => {
    const { env, deps, page, session } = await setup();
    await page('saved', day(1), 'Saved one');
    await session('s1', day(1), ['https://metro.example/', 'https://secret.example/']);
    const bar = createOmniboxHandlers({
      ...deps,
      runtimeUrl: env.runtimeUrl,
      debounceMs: 0,
      search: (text) => searchLikeDialog(deps as never, text),
    });
    const rows = await bar.query('yesterday');
    expect(rows.map((r) => r.content)).toEqual(['page:https://saved.example', 'seen:s1:7:0']);
    expect(rows[1]?.description).toContain('Not saved');
    const opened = await bar.onInputEntered('seen:s1:7:0', 'newForegroundTab');
    expect(opened).toMatchObject({ action: 'opened' });
    expect((await env.api.tabs.query({})).map((t) => t.url || t.pendingUrl)).toContain(
      'https://metro.example/'
    );
    // Already open now: the same row goes to it.
    expect(await bar.onInputEntered('seen:s1:7:0', 'newForegroundTab')).toMatchObject({
      action: 'jumped',
    });
    // A private page is not opened, whatever the token says.
    expect((await bar.onInputEntered('seen:s1:7:1', 'newForegroundTab')).action).toBe('find');
  });
});
