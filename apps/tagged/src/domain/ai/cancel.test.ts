// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAiEnv } from '../../test-support/ai-env';
import { type FakeModelServer, startFakeModelServer } from '../../test-support/fake-model-server';
import { planTidy } from './tidy';

let server: FakeModelServer;
let e: ReturnType<typeof makeAiEnv>;
beforeAll(async () => {
  server = await startFakeModelServer();
});
afterAll(() => server.close());
beforeEach(() => {
  server.mode = 'ok';
  server.seen.length = 0;
  e = makeAiEnv(server);
});

const url = 'https://db.example/guide';

describe('Cancel, from the first moment', () => {
  it('stops a summary that has not reached the model yet', async () => {
    await e.connect();
    await e.saved(url, 'Guide', [], 'Vacuum often.');
    const running = e.ai.summarise(url, 'r1');
    e.ai.cancel('r1');
    expect(await running).toEqual({ available: true, problem: 'cancelled' });
    expect(server.chats()).toHaveLength(0);
  });

  it('counts even when it arrives before the request itself', async () => {
    await e.connect();
    e.ai.cancel('early');
    expect(await e.ai.suggestTags(url, 'Guide', 'model', 'early')).toMatchObject({
      tags: [],
      problem: 'cancelled',
    });
    expect(server.chats()).toHaveLength(0);
  });

  it('pressed while Tidy is still grouping, means no model is asked', async () => {
    await e.connect();
    for (const n of [1, 2]) e.api.fake.addTab({ url: `https://s.example/${n}`, title: 'x' });
    const windowId = (await e.api.windows.getAll())[0]?.id as number;
    const vectors = vi.fn(async () => {
      e.ai.cancel('tidy');
      return undefined;
    });
    const plan = await planTidy(
      {
        api: e.api,
        db: e.db,
        locks: e.locks,
        now: e.now,
        sites: e.sites,
        ai: e.ai,
        meaning: { vectors },
      },
      windowId,
      'tidy'
    );
    expect(plan).toMatchObject({ status: 'ok', problem: 'cancelled' });
    expect(server.chats()).toHaveLength(0);
  });

  it('does not fall back to the built-in model', async () => {
    const create = vi.fn(async () => ({ prompt: async () => '{"tags":["builtin"]}' }));
    e = makeAiEnv(server, { LanguageModel: { availability: async () => 'available', create } });
    await e.connect();
    server.mode = 'hang';
    const running = e.ai.suggestTags(url, 'Guide', 'model', 'r');
    await vi.waitFor(() => expect(server.chats()).toHaveLength(1));
    e.ai.cancel('r');
    expect(await running).toEqual({ tags: [], problem: 'cancelled' });
    expect(create).not.toHaveBeenCalled();
    // Nor is it asked when Cancel came before anything was sent.
    e.ai.cancel('r2');
    await e.ai.suggestTags(url, 'Guide', 'model', 'r2');
    expect(create).not.toHaveBeenCalled();
  });
});
