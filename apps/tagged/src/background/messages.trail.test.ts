import { afterEach, beforeEach, expect, it } from 'vitest';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { normalisedKey } from '../domain/url-key';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE } from './messages';

const ORIGIN = 'chrome-extension://test-ext';
const PAGE = 'https://a.example/one';
let env: Env;
let send: (op: string, args?: unknown) => Promise<{ ok: boolean; value?: unknown } | undefined>;

beforeEach(async () => {
  env = makeEnv();
  await env.api.storage.local.set({ [UI_NEXT_KEY]: true });
  const own = env.api.fake.addTab({ url: `${ORIGIN}/tagged.html`, active: true });
  const router = createMessageRouter(
    { api: env.api, db: env.db, mru: env.mru, locks: env.locks, now: env.now, sites: env.sites },
    { extensionId: 'test-ext', origin: ORIGIN }
  );
  const sender = { id: 'test-ext', url: `${ORIGIN}/tagged.html`, frameId: 0, tab: own };
  send = (op, args = {}) =>
    router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as never;
});
afterEach(() => env.close());

it('opens only a page of a trail, and goes to it when it is open', async () => {
  const key = normalisedKey(PAGE);
  expect(await send('trail.open', { key })).toMatchObject({ ok: false });
  await env.db.openings.put({
    key: 'https://b.example/',
    url: 'https://b.example/',
    entries: [{ at: 1, openerUrl: PAGE, openerKey: key }],
  });
  const first = await send('trail.open', { key });
  expect(first).toMatchObject({ ok: true });
  expect(await send('trail.open', { key })).toEqual(first);
  expect(
    (await env.api.tabs.query({})).filter((t) => (t.pendingUrl || t.url) === PAGE)
  ).toHaveLength(1);
});

it('is not answered while presenting', async () => {
  expect(await send('trail.get', { url: PAGE })).toMatchObject({ ok: true });
  await send('presenting.set', { on: true, mode: 'except', hideIds: [] });
  expect(await send('trail.get', { url: PAGE })).toMatchObject({ ok: false });
});
