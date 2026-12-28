// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { makeAiEnv } from '../test-support/ai-env';
import { type FakeModelServer, startFakeModelServer } from '../test-support/fake-model-server';
import { createMessageRouter, MESSAGE_TYPE } from './messages';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };

let server: FakeModelServer;
let e: ReturnType<typeof makeAiEnv>;
let router: ReturnType<typeof createMessageRouter>;
let fullTab: object;
beforeAll(async () => {
  server = await startFakeModelServer();
});
afterAll(() => server.close());
beforeEach(() => {
  server.mode = 'ok';
  server.seen.length = 0;
  e = makeAiEnv(server);
  router = createMessageRouter(
    {
      api: e.api,
      db: e.db,
      mru: e.mru,
      locks: e.locks,
      now: e.now,
      sites: e.sites,
      meaning: e.service,
      ai: e.ai,
    },
    { extensionId: ID, origin: ORIGIN }
  );
  const tab = e.api.fake.addTab({ url: `${ORIGIN}/tagged.html` });
  fullTab = { id: ID, url: tab.url, frameId: 0, tab: { id: tab.id, url: tab.url } };
});
// Written for the old interface, where the full page alone may do more.
beforeEach(() => e.api.storage.local.set({ [UI_NEXT_KEY]: false }));

const send = async (op: string, args: unknown, sender: object = fullTab) =>
  (await router.handle({ type: MESSAGE_TYPE, op, args }, sender)) as {
    ok: boolean;
    value?: unknown;
    error?: string;
  };

describe('ai.* and tidy.* messages', () => {
  it('settings and Tidy are for the full tab only', async () => {
    for (const [op, args] of [
      ['ai.status', {}],
      ['ai.set', { server: 'ollama' }],
      ['ai.models', {}],
      ['tidy.plan', {}],
      ['tidy.apply', { windowId: 1, mode: 'stash', groups: [] }],
      ['tidy.undo', { id: 'x' }],
    ] as const) {
      expect((await send(op, args, popup)).ok, op).toBe(false);
      expect((await send(op, args, { ...popup, url: 'https://evil.example/' })).ok, op).toBe(false);
    }
  });

  it('never sends the API key back, or logs it', async () => {
    const logs = ['log', 'info', 'warn', 'error'].map((k) =>
      vi.spyOn(console, k as 'log').mockImplementation(() => undefined)
    );
    e.api.fake.setPermission('http://127.0.0.1/*', true);
    const replies = [
      await send('ai.set', { server: 'custom', url: server.url, apiKey: 'sk-local-secret' }),
      await send('ai.set', { model: 'fake-small' }),
      await send('ai.status', {}),
      await send('ai.models', {}),
      await send('ai.set', { url: 'http://evil.example', apiKey: 'sk-local-secret' }),
      await send('ai.set', { apiKey: 'sk-local-secret\n' }),
    ];
    server.mode = 401;
    replies.push(await send('ai.models', {}));
    expect(replies[2]?.value).toMatchObject({ hasKey: true, granted: true });
    expect(JSON.stringify(replies)).not.toContain('secret');
    expect(replies[4]?.value).toMatchObject({ error: 'address' });
    expect(replies[5]?.value).toMatchObject({ error: 'key' });
    expect(JSON.stringify(logs.flatMap((l) => l.mock.calls))).not.toContain('secret');
    for (const l of logs) l.mockRestore();
  });

  it('gives a popover in a private window nothing', async () => {
    e.api.fake.setPermission('http://127.0.0.1/*', true);
    await e.connect();
    const tab = e.api.fake.addTab({ url: 'https://a.example/' });
    e.api.fake.setIncognito(tab.id, true);
    const sender = { ...(fullTab as object), tab: { id: tab.id } };
    const args = { url: 'https://other.example/', title: 't', kind: 'model' };
    expect((await send('ai.suggestTags', args, sender)).value).toEqual({ tags: [] });
    expect(server.seen).toHaveLength(0);
    expect((await send('ai.suggestTags', args)).value).toMatchObject({ tags: ['from-model'] });
  });

  it('gives a popover in a private window no summary, stored or new', async () => {
    await e.connect();
    await e.saved('https://a.example/', 'A', [], 'Vacuum often.');
    const tab = e.api.fake.addTab({ url: 'https://other.example/' });
    e.api.fake.setIncognito(tab.id, true);
    const sender = { ...(fullTab as object), tab: { id: tab.id } };
    const args = { url: 'https://a.example/' };
    for (const op of ['ai.summarise', 'ai.summary']) {
      expect((await send(op, args, sender)).value, op).toEqual({ available: false });
    }
    expect(server.seen).toHaveLength(0);
    expect((await send('ai.summarise', args)).value).toMatchObject({ available: true });
  });

  it('refuses malformed Tidy choices', async () => {
    const bad = [
      { windowId: 1, mode: 'delete', groups: [] },
      { windowId: 'x', mode: 'group', groups: [] },
      {
        windowId: 1,
        mode: 'group',
        groups: [
          {
            name: 'a',
            tabs: [
              { tabId: 1, url: 'u' },
              { tabId: 1, url: 'u' },
            ],
          },
        ],
      },
    ];
    for (const args of bad) expect((await send('tidy.apply', args)).error).toBe('bad-request');
  });
});
