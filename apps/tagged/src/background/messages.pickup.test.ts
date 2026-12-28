import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildExport, importExport } from '../domain/data';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { purgePrivateState } from '../domain/sites/purge';
import { whenLeft } from '../domain/workspaces/left';
import { SWITCH_WARNED_KEY } from '../domain/workspaces/switch';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE } from './messages';
import type { PickupView } from './messages.pickup';

const ORIGIN = 'chrome-extension://test-ext';
const A = 'https://work.example/a';
const B = 'https://work.example/b';
const TRIP = 'https://trip.example/';
let env: Env;
let win: number;
let router: ReturnType<typeof createMessageRouter>;
let ids: { work: string; trip: string };
let sender: never;

async function ask<T = Record<string, unknown>>(op: string, args: unknown = {}): Promise<T> {
  const reply = await router.handle({ type: MESSAGE_TYPE, op, args }, sender);
  if (!reply?.ok) throw new Error(`${op}: ${reply?.error}`);
  return reply.value as T;
}
const pickup = () => ask<PickupView>('workspaces.pickup');
const go = async (id: string) => {
  const done = await ask<{ status: string; historyId: string }>('workspaces.switch', { id });
  for (const t of await env.api.tabs.query({})) if (t.pendingUrl) env.api.fake.completeLoad(t.id);
  return done;
};
const tabAt = async (url: string) =>
  (await env.api.tabs.query({})).find((t) => (t.url || t.pendingUrl) === url);
const activeUrl = async () =>
  (await env.api.tabs.query({ windowId: win, active: true })).map((t) => t.url || t.pendingUrl)[0];
const show = async (url: string) =>
  env.api.tabs.update((await tabAt(url))?.id as number, { active: true });

beforeEach(async () => {
  env = makeEnv();
  await env.sites.ready();
  await env.api.storage.local.set({ [UI_NEXT_KEY]: true, [SWITCH_WARNED_KEY]: true });
  win = env.api.fake.addWindow({ focused: true }).id;
  const tab = env.api.fake.addTab({ windowId: win, url: `${ORIGIN}/tagged.html`, active: true });
  sender = { id: 'test-ext', url: `${ORIGIN}/tagged.html`, frameId: 0, tab } as never;
  router = createMessageRouter(
    { api: env.api, db: env.db, mru: env.mru, locks: env.locks, now: env.now, sites: env.sites },
    { extensionId: 'test-ext', origin: ORIGIN }
  );
  for (const [url, tag] of [
    [A, 'work'],
    [B, 'work'],
    [TRIP, 'trip'],
  ]) {
    await ask('tags.tagPage', { url, title: `Title ${url}`, tags: [tag] });
  }
  const make = (name: string, tag: string) =>
    ask<{ id: string }>('workspaces.save', { name, color: 'blue', include: [tag], exclude: [] });
  ids = { work: (await make('Work', 'work')).id, trip: (await make('Trip', 'trip')).id };
});
afterEach(() => env.close());

describe('pick up where you left off (tags-qza8)', () => {
  it('comes back to the page you were on, without a note', async () => {
    await go(ids.work);
    await show(B);
    await go(ids.trip);
    expect(await tabAt(B)).toBeUndefined();
    await go(ids.work);
    expect(await activeUrl()).toBe(B);
    // Nothing was written and nothing happened: no card.
    expect((await pickup()).back).toBeUndefined();
  });

  it('knows the page when you leave from Tagged’s own page', async () => {
    await go(ids.work);
    const [a, b] = [await tabAt(A), await tabAt(B)];
    env.api.fake.setLastAccessed(a?.id as number, 100);
    env.api.fake.setLastAccessed(b?.id as number, 200);
    await env.api.tabs.update((await tabAt(`${ORIGIN}/tagged.html`))?.id as number, {
      active: true,
    });
    await go(ids.trip);
    await go(ids.work);
    expect(await activeUrl()).toBe(B);
  });

  it('asks on leaving, and shows the note on return, until it is done with', async () => {
    await go(ids.work);
    expect(await pickup()).toEqual({});
    await go(ids.trip);
    expect(await pickup()).toEqual({ ask: { id: ids.work, name: 'Work' } });
    const saved = await ask<{ summary: string; step: string }>('workspaces.note', {
      id: ids.work,
      note: '  Try <b>cookies</b>  ',
      card: 'ask',
    });
    expect(saved.summary).toBe('Saved. You will see it when you come back to Work.');
    expect(await pickup()).toEqual({});
    await go(ids.work);
    expect((await pickup()).back).toMatchObject({ name: 'Work', note: 'Try <b>cookies</b>' });
    // The note already there is offered for the next time.
    await go(ids.trip);
    expect((await pickup()).ask?.note).toBe('Try <b>cookies</b>');
    await go(ids.work);
    await ask('workspaces.note', { id: ids.work, note: '', card: 'back' });
    const { back, ask: asked } = await pickup();
    expect(back).toBeUndefined();
    // The other card was about the other workspace.
    expect(asked?.name).toBe('Trip');
  });

  it('leaving without going elsewhere asks too, and skipping keeps the old note', async () => {
    await go(ids.work);
    await ask('workspaces.note', { id: ids.work, note: 'Old', card: 'ask' });
    await ask('workspaces.leave');
    expect((await pickup()).ask).toMatchObject({ name: 'Work', note: 'Old' });
    await ask('workspaces.pickupHide', { card: 'ask' });
    expect(await pickup()).toEqual({});
    expect((await env.db.workspaces.get(ids.work))?.note).toBe('Old');
    await go(ids.work);
    expect((await pickup()).back?.note).toBe('Old');
  });

  it('says what happened to its pages in between, and nothing from before or after', async () => {
    await go(ids.work);
    const pr = (n: number, extra: object) => ({
      key: `acme/app#${n}`,
      url: `https://github.com/acme/app/pull/${n}`,
      repo: 'acme/app',
      number: n,
      kind: 'pr' as const,
      fetchedAt: 1,
      ...extra,
    });
    for (const n of [1, 2, 3]) {
      await ask('tags.tagPage', {
        url: `https://github.com/acme/app/pull/${n}`,
        tags: ['work'],
      });
    }
    await env.db.githubItems.bulkPut([pr(1, { state: 'merged', mergedAt: env.now() })]);
    await go(ids.trip);
    await env.db.githubItems.bulkPut([
      pr(2, { state: 'merged', mergedAt: env.now() }),
      pr(3, { state: 'closed', closedAt: env.now() }),
      pr(9, { state: 'merged', mergedAt: env.now() }),
    ]);
    await ask('tags.tagPage', { url: 'https://work.example/new', tags: ['work'] });
    await go(ids.work);
    await ask('tags.tagPage', { url: 'https://work.example/later', tags: ['work'] });
    expect((await pickup()).back?.news).toEqual([
      'pull request 2 was merged',
      'pull request 3 was closed',
      '1 page was added',
    ]);
  });

  it('never stands in the way of a switch', async () => {
    await go(ids.work);
    vi.spyOn(env.db.workspaceLeft, 'put').mockRejectedValue(new Error('full'));
    vi.spyOn(env.db.workspaceLeft, 'get').mockRejectedValue(new Error('broken'));
    expect((await go(ids.trip)).status).toBe('switched');
    expect((await go(ids.work)).status).toBe('switched');
    expect(await ask('workspaces.leave')).toEqual({});
    expect(await ask('workspaces.active')).toEqual({});
  });

  it('a page that no longer belongs, or is gone, leads to another one of the workspace', async () => {
    await go(ids.work);
    await show(B);
    await go(ids.trip);
    await env.db.pages.delete(B);
    await go(ids.work);
    expect(await activeUrl()).toBe(A);
  });

  it('undoing the switch takes its cards away', async () => {
    await go(ids.work);
    const { historyId } = await go(ids.trip);
    await ask('history.undo', { id: historyId });
    expect(await pickup()).toEqual({});
    expect(await ask('workspaces.active')).toMatchObject({ active: { name: 'Work' } });
  });

  it('a note can be undone, but not over a newer one', async () => {
    const note = (text: string) =>
      ask<{ step: string }>('workspaces.note', { id: ids.work, note: text, card: 'ask' });
    const first = await note('One');
    await ask('history.undo', { id: first.step });
    expect(await env.db.workspaces.get(ids.work)).not.toHaveProperty('note');
    const second = await note('Two');
    await note('Three');
    await ask('history.undo', { id: second.step });
    expect((await env.db.workspaces.get(ids.work))?.note).toBe('Three');
    // The words themselves are in no list.
    expect(JSON.stringify(await ask('history.list'))).not.toContain('Three');
  });

  it('forgets the page of a site made private, and never notes one', async () => {
    await go(ids.work);
    await show(B);
    await go(ids.trip);
    expect(JSON.stringify(await env.db.workspaceLeft.toArray())).toContain(B);
    await env.sites.create({ pattern: 'work.example', private: true });
    await purgePrivateState({ ...env, sites: env.sites });
    const row = await env.db.workspaceLeft.get(ids.work);
    expect(row).toEqual({ id: ids.work, at: expect.any(Number) });

    // Private from the start: only the time.
    await env.sites.create({ pattern: 'trip.example', private: true });
    await go(ids.work);
    expect(JSON.stringify(await env.db.workspaceLeft.toArray())).not.toContain('trip.example');
  });

  it('travels in a backup without the page of a private site', async () => {
    const out = () =>
      buildExport(env.api, env.db, { now: env.now, sites: env.sites, appVersion: '1' });
    await go(ids.work);
    await show(B);
    await go(ids.trip);
    const { json } = await out();
    const to = makeEnv();
    try {
      await to.sites.ready();
      await importExport(
        { api: to.api, db: to.db, locks: to.locks, now: to.now, sites: to.sites },
        json,
        { includeSettings: false }
      );
      const ws = (await to.db.workspaces.toArray()).find((w) => w.name === 'Work');
      expect(await to.db.workspaceLeft.get(ws?.id as string)).toMatchObject({ url: B });
    } finally {
      to.close();
    }
    await env.sites.create({ pattern: 'work.example', private: true });
    expect((await out()).json).not.toContain('work.example/b');
  });

  it('refuses what is not a card or a note', async () => {
    for (const args of [
      { id: ids.work, note: 'x' },
      { id: ids.work, note: 5, card: 'ask' },
      { id: ids.work, note: 'x'.repeat(5_001), card: 'ask' },
    ]) {
      await expect(ask('workspaces.note', args)).rejects.toThrow('bad-request');
    }
    await expect(ask('workspaces.pickupHide', { card: 'both' })).rejects.toThrow('bad-request');
  });
});

describe('when you were last there', () => {
  const at = (day: number, hour = 17, month = 11) => new Date(2026, month, day, hour, 40).getTime();
  it.each([
    [at(24, 9), 'earlier today'],
    [at(23), 'yesterday at 5:40 PM'],
    [at(21), 'on Monday'],
    [at(3), 'on December 3'],
    [new Date(2025, 11, 3).getTime(), 'on December 3, 2025'],
    // A clock that was set back.
    [at(24, 23), 'earlier today'],
  ])('%s', (then, words) => {
    expect(whenLeft(then, at(24, 18))).toBe(words);
  });
});
