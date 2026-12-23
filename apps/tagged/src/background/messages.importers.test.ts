import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

const ID = 'tagged.test';
const ORIGIN = `chrome-extension://${ID}`;
let e: ReturnType<typeof makeEnv>;
beforeEach(() => {
  e = makeEnv();
});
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

describe('importers.*', () => {
  const good = { text: 'https://a.test/ | A', mapping: 'tag' };

  it('previews, starts, steps and undoes from the full page', async () => {
    expect(await call('importers.preview', good)).toMatchObject({
      ok: true,
      value: { ok: true, newPages: 1 },
    });
    const started = (await call('importers.start', good)) as { value: { state: { id: string } } };
    const id = started.value.state.id;
    expect(await call('importers.step', { id })).toMatchObject({
      value: { state: { status: 'done' } },
    });
    expect(await call('importers.undo', { id })).toMatchObject({ value: { status: 'undone' } });
    expect(await e.db.pages.count()).toBe(0);
  });

  it('refuses the toolbar popup and bad arguments, writing nothing', async () => {
    const refused = { ok: false, error: 'bad-request' };
    expect(await call('importers.start', good, '/popup.html')).toEqual(refused);
    for (const args of [
      { ...good, mapping: 'folder' },
      { ...good, format: 'other' },
      { ...good, extra: 1 },
      { text: 5, mapping: 'tag' },
    ]) {
      expect(await call('importers.start', args), JSON.stringify(args)).toEqual(refused);
    }
    expect(await call('importers.step', { id: '' })).toEqual(refused);
    expect(await e.db.pages.count()).toBe(0);
  });
});
