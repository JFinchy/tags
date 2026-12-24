import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { splitIdOf } from '../domain/layouts/panes';
import { tagPage } from '../domain/tags';
import type { Tab } from '../platform/chrome-api';
import { type Env, makeEnv } from '../test-support/env';
import { fakePages } from '../test-support/pages';
import { handleCommand } from './commands';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
const SAVED = 'https://saved.example/page';

let e: Env;
let router: ReturnType<typeof createMessageRouter>;
let current: Tab;
beforeEach(() => {
  e = makeEnv();
  fakePages(e);
  e.api.fake.setCreateSplit('ok');
  e.api.fake.enableSplitView(true);
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.now },
    { extensionId: ID, origin: ORIGIN }
  );
  current = e.api.fake.addTab({ url: 'https://current.example/', active: true });
});
afterEach(() => e.close());

const call = (op: string, args: unknown) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, popup as never) as Promise<MessageResponse>;
const value = async (op: string, args: unknown) => {
  const r = await call(op, args);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as { done: boolean; summary: string } & Record<string, unknown>;
};
const splitWith = async (url: string) => {
  const tabs = await e.api.tabs.query({});
  const mine = splitIdOf(await e.api.tabs.get(current.id));
  return (
    mine !== undefined && tabs.some((t) => (t.url || t.pendingUrl) === url && splitIdOf(t) === mine)
  );
};
const save = () => tagPage(e.db, { url: SAVED, title: 'Saved' }, ['x'], { now: e.now });
const key = async () => (await e.db.pages.toArray())[0]?.key as string;

describe('layouts.openBeside', () => {
  it('splits an open tab next to the current one', async () => {
    const other = e.api.fake.addTab({ url: 'https://other.example/', active: false });
    expect(await value('layouts.openBeside', { tabId: other.id })).toMatchObject({ done: true });
    expect(await splitWith('https://other.example/')).toBe(true);
    expect(await value('layouts.state', {})).toEqual({
      canSplit: true,
      canReplace: true,
      // The split brought the other tab forward: it is the current one now.
      currentTabId: other.id,
      currentWindowId: other.windowId,
    });
  });

  it('opens a saved page as the other pane, and replaces it', async () => {
    await save();
    expect(await value('layouts.openBeside', { key: await key() })).toMatchObject({ done: true });
    expect(await splitWith(SAVED)).toBe(true);
    const third = e.api.fake.addTab({ url: 'https://third.example/', active: false });
    await e.api.tabs.update(current.id, { active: true });
    await value('layouts.openBeside', { tabId: third.id, replace: true });
    expect(await splitWith('https://third.example/')).toBe(true);
  });

  it('puts an already open saved page beside without opening it twice', async () => {
    await save();
    e.api.fake.addTab({ url: SAVED, active: false });
    const before = (await e.api.tabs.query({})).length;
    await value('layouts.openBeside', { key: await key() });
    expect(await splitWith(SAVED)).toBe(true);
    expect(await e.api.tabs.query({})).toHaveLength(before);
  });

  it('gives the reason when refused, and opens nothing', async () => {
    await save();
    await e.api.tabs.update(current.id, { pinned: true });
    const before = (await e.api.tabs.query({})).length;
    expect(await value('layouts.openBeside', { key: await key() })).toMatchObject({
      done: false,
      summary: expect.stringMatching(/Pinned/),
    });
    expect(await e.api.tabs.query({})).toHaveLength(before);
  });

  it.each([
    {},
    { tabId: 1, key: 'k' },
    { tabId: 'x' },
    { tabId: 1, replace: 'yes' },
  ])('rejects %j', async (args) => {
    expect(await call('layouts.openBeside', args)).toEqual({ ok: false, error: 'bad-request' });
  });

  it('lists the layout commands, swap only for a split, and runs them', async () => {
    const list = async () =>
      ((await value('commands.list', { filter: 'window' })).commands as Array<{ id: string }>).map(
        (c) => c.id
      );
    expect(await list()).toContain('tile-halves');
    expect(await list()).not.toContain('swap-panes');
    const other = e.api.fake.addTab({ url: 'https://other.example/', active: false });
    await value('layouts.openBeside', { tabId: other.id });
    await e.api.tabs.update(current.id, { active: true });
    expect(await list()).toContain('swap-panes');
    expect((await value('commands.run', { id: 'swap-panes' })).summary).toMatch(/Swapped/);
    expect((await value('commands.run', { id: 'tile-left' })).summary).toMatch(/left half/);
  });

  it('runs a keyboard command', async () => {
    const r = await handleCommand('tile-right', {
      api: e.api,
      db: e.db,
      mru: e.mru,
      locks: e.locks,
      now: e.now,
      sites: e.sites,
      runtimeUrl: e.runtimeUrl,
    });
    expect(r).toMatchObject({ status: 'layout', summary: expect.stringMatching(/right half/) });
  });
});

describe('who may ask', () => {
  it.each([
    [
      'a web page',
      { id: ID, origin: 'https://evil.example', url: 'https://evil.example/', frameId: 0 },
    ],
    ['another extension', { ...popup, id: 'ponmlkjihgfedcbaponmlkjihgfedcba' }],
  ])('refuses %s', async (_n, sender) => {
    const other = e.api.fake.addTab({ url: 'https://other.example/', active: false });
    for (const op of ['layouts.state', 'layouts.openBeside']) {
      const message = { type: MESSAGE_TYPE, op, args: { tabId: other.id } };
      expect(await router.handle(message, sender as never)).toEqual({
        ok: false,
        error: 'rejected',
      });
    }
    expect(await splitWith('https://other.example/')).toBe(false);
  });
});
