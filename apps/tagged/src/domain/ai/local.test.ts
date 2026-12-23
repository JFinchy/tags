// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAiEnv } from '../../test-support/ai-env';
import { type FakeModelServer, startFakeModelServer } from '../../test-support/fake-model-server';
import { AI_KEY, readAiSettings, writeAiSettings } from './settings';
import { tagTask } from './tasks';

let server: FakeModelServer;
let e: ReturnType<typeof makeAiEnv>;
beforeAll(async () => {
  server = await startFakeModelServer();
});
afterAll(() => server.close());
beforeEach(async () => {
  server.mode = 'ok';
  server.thinking = false;
  server.replies.tags = { tags: ['from-model'] };
  server.rejectsEffort = false;
  server.seen.length = 0;
  e = makeAiEnv(server);
  await e.connect({ apiKey: 'sk-local-secret' });
});

const task = tagTask({ title: 't', url: 'https://a.example/' }, []);
const complete = async (signal?: AbortSignal) =>
  e.ai.local.complete(await readAiSettings(e.api), task, signal);

describe('the local connector', () => {
  it('lists models and completes, with the key as a bearer token and no cookies', async () => {
    expect(await e.ai.models()).toEqual({ models: ['fake-big', 'fake-small'], hidden: 0 });
    expect(await complete()).toEqual(['from-model']);
    expect(server.chats()[0]?.headers.authorization).toBe('Bearer sk-local-secret');
    // Node's fetch has no cookie jar, so what is asked of the browser is what counts.
    expect(e.inits.length).toBeGreaterThan(1);
    for (const init of e.inits) {
      expect(init).toMatchObject({ credentials: 'omit', redirect: 'manual', cache: 'no-store' });
    }
    expect(JSON.parse(server.chats()[0]?.body ?? '')).toMatchObject({
      model: 'fake-small',
      stream: true,
      response_format: { type: 'json_schema' },
    });
  });

  it('puts a streamed reply back together, however it is cut up', async () => {
    server.replies.tags = { tags: ['caf\u00e9 \u2615', 'b'.repeat(30)] };
    expect(await complete()).toEqual(['caf\u00e9 \u2615', 'b'.repeat(30)]);
    server.mode = 'plain';
    expect(await complete()).toEqual(['caf\u00e9 \u2615', 'b'.repeat(30)]);
  });

  it('gives a reply that keeps coming only so long', async () => {
    server.mode = 'trickle';
    await expect(complete()).rejects.toMatchObject({ code: 'timeout' });
  });

  it('sends nothing once the host permission is gone', async () => {
    e.api.fake.setPermission('http://127.0.0.1/*', false);
    await expect(complete()).rejects.toMatchObject({ code: 'reconnect' });
    expect(await e.ai.models()).toEqual({ models: [], hidden: 0, problem: 'reconnect' });
    expect(server.seen).toHaveLength(0);
    expect(e.urls).toHaveLength(0);
    expect((await e.ai.status()).granted).toBe(false);
  });

  it('never calls an address that is not loopback, even if it is stored', async () => {
    e.api.fake.setPermission('<all_urls>', true);
    await e.api.storage.local.set({
      [AI_KEY]: { server: 'custom', url: 'http://evil.example/v1', model: 'm' },
    });
    expect(await e.ai.models()).toEqual({ models: [], hidden: 0, problem: 'off' });
    await expect(
      e.ai.local.complete({ server: 'custom', url: 'http://evil.example/v1', model: 'm' }, task)
    ).rejects.toMatchObject({ code: 'off' });
    expect(e.urls).toHaveLength(0);
  });

  it.each([
    ['redirect', 'redirect'],
    ['cut', 'unreachable'],
    ['unfinished', 'bad-reply'],
    ['hang', 'timeout'],
    ['huge', 'too-large'],
    ['garbage', 'bad-reply'],
    [401, 'unauthorized'],
    [403, 'forbidden-origin'],
    [500, 'bad-reply'],
  ] as const)('%s fails with %s, and the key stays out of the error', async (mode, code) => {
    server.mode = mode;
    const error = await complete().catch((x: unknown) => x);
    expect(error).toMatchObject({ code });
    expect(`${error}${JSON.stringify(error)}`).not.toContain('secret');
    expect(server.chats().map((s) => s.path)).toEqual(['/v1/chat/completions']);
  });

  it('can be cancelled', async () => {
    server.mode = 'hang';
    const abort = new AbortController();
    const running = complete(abort.signal);
    await vi.waitFor(() => expect(server.chats()).toHaveLength(1));
    abort.abort();
    await expect(running).rejects.toMatchObject({ code: 'cancelled' });
  });
});

describe('a thinking model', () => {
  const efforts = () => server.chats().map((s) => JSON.parse(s.body).reasoning_effort);

  it.each(['ok', 'plain'] as const)('is told not to think (%s)', async (mode) => {
    server.mode = mode;
    server.thinking = 'silent';
    expect(await complete()).toEqual(['from-model']);
    expect(efforts()).toEqual(['none']);
  });

  it('is asked again without the field when the server rejects it, and that is remembered', async () => {
    server.rejectsEffort = true;
    expect(await complete()).toEqual(['from-model']);
    expect(await complete()).toEqual(['from-model']);
    expect(efforts()).toEqual(['none', undefined, undefined]);
    // Another model on the same server is asked afresh.
    await writeAiSettings(e.api, { model: 'fake-big' });
    await complete();
    expect(efforts().slice(3)).toEqual(['none', undefined]);
  });

  it('retries a 400 only once, and does not remember one the field did not cause', async () => {
    server.mode = 400;
    await expect(complete()).rejects.toMatchObject({ code: 'bad-reply' });
    expect(efforts()).toEqual(['none', undefined]);
    server.mode = 'ok';
    await complete();
    expect(efforts().slice(2)).toEqual(['none']);
  });

  it('does not retry other failures', async () => {
    server.mode = 500;
    await expect(complete()).rejects.toMatchObject({ code: 'bad-reply' });
    expect(server.chats()).toHaveLength(1);
  });

  it.each([
    ['ok', 'silent'],
    ['ok', 'cut-off'],
    ['plain', 'silent'],
    ['plain', 'cut-off'],
  ] as const)('that thinks anyway is named as such (%s, %s)', async (mode, thinking) => {
    server.mode = mode;
    server.thinking = thinking;
    server.rejectsEffort = true;
    const error = await complete().catch((x: unknown) => x);
    expect(error).toMatchObject({ code: 'thinking' });
    expect(`${error}${JSON.stringify(error)}`).not.toContain('SECRET');
  });

  it('never has its reasoning taken for the answer', async () => {
    server.thinking = 'silent';
    server.rejectsEffort = true;
    server.replies.tags = { tags: ['x'] };
    const out = await e.ai.suggestTags('https://a.example/', 't', 'model');
    expect(out).toMatchObject({ tags: [], problem: 'thinking' });
    expect(JSON.stringify(out)).not.toContain('SECRET');
  });
});

describe('the stored connection', () => {
  it('forgets the key and model when the address changes', async () => {
    await writeAiSettings(e.api, { url: 'http://localhost:9999/v1' });
    expect(await readAiSettings(e.api)).toEqual({
      server: 'custom',
      url: 'http://localhost:9999/v1',
      model: '',
    });
  });

  it('refuses a bad address or key without changing anything, and without echoing it', async () => {
    const before = await readAiSettings(e.api);
    await expect(writeAiSettings(e.api, { url: 'http://evil.example' })).rejects.toThrow('address');
    const error = await writeAiSettings(e.api, { apiKey: 'bad\nkey-secret' }).catch(String);
    expect(error).not.toContain('secret');
    expect(await readAiSettings(e.api)).toEqual(before);
  });

  it('uses the preset address, and Off forgets everything', async () => {
    await writeAiSettings(e.api, { server: 'ollama' });
    expect((await readAiSettings(e.api)).url).toBe('http://localhost:11434/v1');
    await writeAiSettings(e.api, { server: 'off' });
    expect(await e.api.storage.local.get(AI_KEY)).toEqual({});
  });
});
