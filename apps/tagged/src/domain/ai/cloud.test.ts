// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAiEnv } from '../../test-support/ai-env';
import { type FakeModelServer, startFakeModelServer } from '../../test-support/fake-model-server';
import { isCloudName } from './cloud';
import { AI_KEY, readAiSettings, writeAiSettings } from './settings';
import { tagTask } from './tasks';

let server: FakeModelServer;
let e: ReturnType<typeof makeAiEnv>;
beforeAll(async () => {
  server = await startFakeModelServer();
});
afterAll(() => server.close());
beforeEach(() => {
  server.mode = 'ok';
  server.refusesOrigin = false;
  server.seen.length = 0;
  server.models = ['fake-small', 'gpt-oss:120b-cloud', 'kimi:cloud', 'renamed', 'shown'];
  server.ollama = { renamed: { inTags: true }, shown: { inShow: true } };
  e = makeAiEnv(server);
});

const task = tagTask({ title: 't', url: 'https://a.example/' }, []);
const connect = async (model: string, kind: 'ollama' | 'custom' = 'ollama') => {
  e.api.fake.setPermission('http://127.0.0.1/*', true);
  await writeAiSettings(e.api, { server: kind, url: server.url, model });
};
const run = async () => e.ai.local.complete(await readAiSettings(e.api), task);
const chats = () => server.seen.filter((s) => s.path.endsWith('/chat/completions'));

describe('models that run elsewhere', () => {
  it('are known by name', () => {
    for (const id of ['gpt-oss:120b-cloud', 'kimi:cloud', 'a-CLOUD', 'x-cloud:latest']) {
      expect(isCloudName(id), id).toBe(true);
    }
    for (const id of ['cloud', 'cloudy:7b', 'mycloud', 'llama3:latest']) {
      expect(isCloudName(id), id).toBe(false);
    }
  });

  it.each(['ollama', 'custom'] as const)('are never listed (%s)', async (kind) => {
    await connect('', kind);
    expect(await e.ai.models()).toEqual({ models: ['fake-small'], hidden: 4 });
    // Asking Ollama about a cloud-named model would itself leave the computer.
    expect(server.seen.filter((s) => s.path === '/api/show').map((s) => s.body)).not.toContain(
      JSON.stringify({ model: 'kimi:cloud' })
    );
  });

  it.each(['renamed', 'shown'])('are never called: %s', async (model) => {
    await connect(model);
    await expect(run()).rejects.toMatchObject({ code: 'cloud-model' });
    expect(chats()).toHaveLength(0);
  });

  it('cannot be chosen or kept by a cloud name', async () => {
    await connect('fake-small');
    await expect(writeAiSettings(e.api, { model: 'kimi:cloud' })).rejects.toThrow('model');
    await e.api.storage.local.set({
      [AI_KEY]: { server: 'ollama', url: server.url, model: 'kimi:cloud' },
    });
    expect((await readAiSettings(e.api)).model).toBe('');
    await expect(
      e.ai.local.complete({ server: 'custom', url: server.url, model: 'kimi:cloud' }, task)
    ).rejects.toMatchObject({ code: 'cloud-model' });
    expect(chats()).toHaveLength(0);
  });

  it('are looked for again once the list is over five minutes old', async () => {
    await connect('fake-small');
    server.replies.tags = { tags: ['ok'] };
    expect(await run()).toEqual(['ok']);
    server.ollama = { 'fake-small': { inTags: true } };
    e.advance(4 * 60_000);
    await run();
    e.advance(2 * 60_000);
    await expect(run()).rejects.toMatchObject({ code: 'cloud-model' });
    expect(chats()).toHaveLength(2);
  });

  it('are refused when an Ollama server will not say what it has', async () => {
    await connect('fake-small');
    server.ollama = null;
    expect(await e.ai.models()).toEqual({ models: [], hidden: 0, problem: 'bad-reply' });
    await expect(run()).rejects.toMatchObject({ code: 'bad-reply' });
    expect(chats()).toHaveLength(0);
  });

  it.each([
    'ollama',
    'custom',
  ] as const)('an Ollama that refuses Tagged is said to refuse, not to be empty (%s)', async (kind) => {
    await connect('fake-small', kind);
    server.refusesOrigin = true;
    expect(await e.ai.models()).toEqual({ models: [], hidden: 0, problem: 'forbidden-origin' });
    await expect(run()).rejects.toMatchObject({ code: 'forbidden-origin' });
    expect(chats()).toHaveLength(0);
    // Started again with the setting, it works at once.
    server.refusesOrigin = false;
    expect((await e.ai.models()).models).toEqual(['fake-small']);
  });

  it('a model the server does not have is not called', async () => {
    await connect('gone');
    await expect(run()).rejects.toMatchObject({ code: 'no-model' });
    expect(chats()).toHaveLength(0);
    await vi.waitFor(() => expect(server.seen.length).toBeGreaterThan(0));
  });
});
