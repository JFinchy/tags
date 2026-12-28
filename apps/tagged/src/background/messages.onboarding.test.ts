import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { makeEnv } from '../test-support/env';
import { handleCommand } from './commands';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

const ID = 'tagged.test';
const ORIGIN = `chrome-extension://${ID}`;
let e: ReturnType<typeof makeEnv>;
beforeEach(() => {
  e = makeEnv();
});
// Written for the old interface, where the full page alone may do more.
beforeEach(() => e.api.storage.local.set({ [UI_NEXT_KEY]: false }));
afterEach(() => e.close());

const call = async (op: string, args: unknown, page = '/tagged.html') => {
  const router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.now },
    { extensionId: ID, origin: ORIGIN, allowedPages: ['/tagged.html', '/popup.html'] }
  );
  const url = `${ORIGIN}${page}`;
  const sender =
    page === '/popup.html' ? { id: ID, url } : { id: ID, url, frameId: 0, tab: { id: 6 } };
  return (await router.handle(
    { type: MESSAGE_TYPE, op, args },
    sender as never
  )) as MessageResponse;
};

describe('setup messages', () => {
  it('counts from the full page only', async () => {
    expect(await call('setup.counts', {})).toMatchObject({ ok: true, value: { tabs: 1 } });
    expect(await call('setup.counts', {}, '/popup.html')).toEqual({
      ok: false,
      error: 'bad-request',
    });
  });

  it('refuses bad folder tag arguments and writes nothing', async () => {
    const refused = { ok: false, error: 'bad-request' };
    for (const args of [
      {},
      { choices: 'x' },
      { choices: [{ folderId: 1, tag: 'x' }] },
      { choices: [{ folderId: '1', tag: 'x', extra: 1 }] },
      { choices: Array.from({ length: 100_001 }, () => ({ folderId: '1', tag: 'x' })) },
    ]) {
      expect(await call('folderTags.start', args)).toEqual(refused);
    }
    expect(await call('folderTags.step', { id: '' })).toEqual(refused);
    expect(await call('folderTags.undo', { id: 'x' }, '/popup.html')).toEqual(refused);
    expect(await call('folderTags.preview', {})).toEqual({ ok: true, value: { folders: [] } });
    expect(await e.db.meta.where('key').startsWith('folderTags.').count()).toBe(0);
  });

  it('saves the step, keeps what it was not told to change, and refuses junk', async () => {
    expect(await call('setup.state', {})).toEqual({
      ok: true,
      value: { step: 0, status: 'new' },
    });
    const tidy = { id: 'u1', summary: 'Grouped 2 tabs' };
    await call('setup.save', { step: 2, status: 'active', tidy });
    expect(await call('setup.save', { step: 3 })).toEqual({
      ok: true,
      value: { step: 3, status: 'active', tidy },
    });
    expect(await call('setup.save', { tidy: null })).toEqual({
      ok: true,
      value: { step: 3, status: 'active' },
    });
    for (const args of [{ step: 7 }, { step: 1.5 }, { status: 'x' }, { tidy: {} }, { other: 1 }]) {
      expect(await call('setup.save', args)).toEqual({ ok: false, error: 'bad-request' });
    }
  });

  it('running setup again resets nothing but the step', async () => {
    await call('setup.save', { step: 6, status: 'done' });
    await e.db.tags.add({ id: 't', name: 'k', key: 'k', color: 'blue', createdAt: 1 });
    await call('setup.save', { step: 0, status: 'active' });
    expect(await e.db.tags.count()).toBe(1);
  });

  it('reports the palette shortcut, a press of it, and opens the shortcuts page', async () => {
    expect(await call('setup.shortcut', {})).toEqual({
      ok: true,
      value: { shortcut: '', pressedAt: 0 },
    });
    e.api.fake.setShortcut('open-palette', 'Alt+K');
    await handleCommand('open-palette', { ...e, report: () => undefined });
    expect(await call('setup.shortcut', {})).toMatchObject({
      value: { shortcut: 'Alt+K', pressedAt: expect.any(Number) },
    });
    expect(
      ((await call('setup.shortcut', {})) as { value: { pressedAt: number } }).value.pressedAt
    ).toBeGreaterThan(0);
    await call('setup.openShortcuts', {});
    const urls = (await e.api.tabs.query({})).map((t) => t.pendingUrl || t.url);
    expect(urls).toContain('chrome://extensions/shortcuts');
    expect(await call('setup.openShortcuts', { url: 'https://x.test/' })).toEqual({
      ok: false,
      error: 'bad-request',
    });
  });
});
