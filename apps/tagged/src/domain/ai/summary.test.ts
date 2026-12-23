// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeAiEnv } from '../../test-support/ai-env';
import { type FakeModelServer, startFakeModelServer } from '../../test-support/fake-model-server';

let server: FakeModelServer;
let e: ReturnType<typeof makeAiEnv>;
beforeAll(async () => {
  server = await startFakeModelServer();
});
afterAll(() => server.close());
beforeEach(() => {
  server.mode = 'ok';
  server.seen.length = 0;
  server.replies.summary = { summary: 'First line.\nSecond\r\n\tline.' };
  e = makeAiEnv(server);
});

const url = 'https://db.example/guide';

describe('a summary', () => {
  it('may come on several lines, and says which model made it, also later', async () => {
    await e.connect();
    await e.saved(url, 'Guide', [], 'Vacuum often.');
    const made = {
      available: true,
      text: 'First line. Second line.',
      source: 'local',
      model: 'fake-small',
    };
    expect(await e.ai.summarise(url)).toEqual(made);
    expect(await e.ai.summary(url)).toEqual(made);
  });

  it('is hidden once the saved text changes, and can be made again', async () => {
    await e.connect();
    const key = await e.saved(url, 'Guide', [], 'Vacuum often.');
    await e.ai.summarise(url);
    await e.db.excerpts.put({ key, text: 'Now about something else.', capturedAt: 2 });
    expect(await e.ai.summary(url)).toEqual({ available: true, stale: true });
    server.replies.summary = { summary: 'New.' };
    expect((await e.ai.summarise(url)).text).toBe('New.');
    expect((await e.ai.summary(url)).text).toBe('New.');
  });

  it('stored before it carried its text is not shown', async () => {
    await e.connect();
    const key = await e.saved(url, 'Guide', [], 'Vacuum often.');
    await e.db.summaries.put({ key, text: 'Old.', createdAt: 1 } as never);
    expect(await e.ai.summary(url)).toEqual({ available: true, stale: true });
  });

  it('names the built-in model when that made it', async () => {
    e = makeAiEnv(server, {
      Summarizer: {
        availability: async () => 'available',
        create: async () => ({ summarize: async () => 'Short.' }),
      },
    });
    await e.saved(url, 'Guide', [], 'Vacuum often.');
    expect(await e.ai.summarise(url)).toEqual({
      available: true,
      text: 'Short.',
      source: 'builtin',
    });
  });
});
