// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAiEnv } from '../../test-support/ai-env';
import { type FakeModelServer, startFakeModelServer } from '../../test-support/fake-model-server';
import { buildExport } from '../data/export';
import { resetData } from '../data/reset';
import { bumpGeneration } from '../search/store';
import { normalisedKey } from '../url-key';
import { AI_KEY } from './settings';

let server: FakeModelServer;
let e: ReturnType<typeof makeAiEnv>;
beforeAll(async () => {
  server = await startFakeModelServer();
});
afterAll(() => server.close());
beforeEach(async () => {
  server.mode = 'ok';
  server.seen.length = 0;
  server.replies.tags = { tags: ['from-model', 'cooking'] };
  e = makeAiEnv(server);
});

const URL_A = 'https://food.example/banana?session=s3cret#top';
const builtinSummariser = (text: string) => ({
  Summarizer: {
    availability: async () => 'available',
    create: async () => ({ summarize: async () => text }),
  },
});

describe('tag suggestions', () => {
  it('asks the model with no query or hash, and offers only tags the page lacks', async () => {
    await e.connect();
    await e.saved(URL_A, 'Banana bread', ['cooking']);
    const r = await e.ai.suggestTags(URL_A, 'Banana bread', 'model');
    expect(r).toEqual({ tags: ['from-model'], source: 'local', model: 'fake-small' });
    const sent = server.chats()[0]?.body ?? '';
    expect(sent).toContain('https://food.example/banana');
    expect(sent).not.toContain('s3cret');
    expect(sent).not.toContain('#top');
  });

  it('sends nothing for a private site or a page open in a private window', async () => {
    await e.connect();
    await e.makePrivate('bank.example');
    expect(await e.ai.suggestTags('https://bank.example/a', 'Account', 'model')).toEqual({
      tags: [],
    });
    const tab = e.api.fake.addTab({ url: 'https://secret.example/x', title: 'x' });
    e.api.fake.setIncognito(tab.id, true);
    expect(await e.ai.suggestTags('https://secret.example/x', 'x', 'model')).toEqual({ tags: [] });
    expect(server.seen).toHaveLength(0);
  });

  it('leaves tags used only on private pages out of the vocabulary', async () => {
    await e.connect();
    await e.saved('https://bank.example/a', 'Account', ['overdraft']);
    await e.saved('https://food.example/b', 'Bread', ['cooking']);
    await e.makePrivate('bank.example');
    await e.ai.suggestTags('https://food.example/c', 'Cake', 'model');
    expect(server.chats()[0]?.body).toContain('cooking');
    expect(server.chats()[0]?.body).not.toContain('overdraft');
  });

  it('suggests tags of the nearest saved pages with no model at all', async () => {
    await e.saved('https://db.example/guide', 'PostgreSQL vacuum tuning', ['databases']);
    await e.saved('https://food.example/bread', 'Grandma banana bread recipe', ['cooking']);
    await e.on();
    const r = await e.ai.suggestTags('https://x.example/', 'database bloat cleanup', 'similar');
    expect(r).toEqual({ tags: ['databases'], source: 'similar' });
    expect(e.urls).toHaveLength(0);
  });

  it('falls back to the built-in model, and still says what went wrong', async () => {
    e = makeAiEnv(server, {
      LanguageModel: {
        availability: async () => 'available',
        create: async () => ({ prompt: async () => '{"tags":["builtin-tag"]}' }),
      },
    });
    await e.connect();
    server.mode = 500;
    expect(await e.ai.suggestTags(URL_A, 'x', 'model')).toEqual({
      tags: ['builtin-tag'],
      source: 'builtin',
      problem: 'bad-reply',
    });
    expect(e.urls.every((u) => u.startsWith('http://127.0.0.1:'))).toBe(true);
  });

  it('does not wait for a built-in model that never says whether it is there', async () => {
    const never = () => new Promise<string>(() => undefined);
    e = makeAiEnv(server, {
      LanguageModel: { availability: never, create: vi.fn() },
      Summarizer: { availability: never, create: vi.fn() },
    });
    await e.connect();
    expect(await e.ai.status()).toMatchObject({ builtin: { prompt: false, summary: false } });
  }, 6000);

  it('never starts a built-in model download', async () => {
    const create = vi.fn();
    e = makeAiEnv(server, {
      LanguageModel: { availability: async () => 'downloadable', create },
    });
    expect(await e.ai.suggestTags(URL_A, 'x', 'model')).toEqual({ tags: [] });
    expect(create).not.toHaveBeenCalled();
  });

  it('changes no tag, tab or bookmark', async () => {
    await e.connect();
    await e.saved('https://food.example/b', 'Bread', ['cooking']);
    const before = [await e.db.tags.toArray(), await e.db.pages.toArray()];
    const calls = e.api.fake.log.length;
    await e.ai.suggestTags('https://food.example/b', 'Bread', 'model');
    expect([await e.db.tags.toArray(), await e.db.pages.toArray()]).toEqual(before);
    expect(e.api.fake.log.slice(calls).filter((l) => /create|remove|update/.test(l.op))).toEqual(
      []
    );
  });
});

describe('summaries', () => {
  const url = 'https://db.example/guide?k=s3cret';

  it('are hidden without saved text or without anything that can summarise', async () => {
    await e.saved(url, 'Guide', [], 'Vacuum often.');
    expect(await e.ai.summary(url)).toEqual({ available: false });
    await e.connect();
    expect(await e.ai.summary(url)).toEqual({ available: true });
    await e.saved('https://db.example/other', 'Other');
    expect(await e.ai.summary('https://db.example/other')).toEqual({ available: false });
    expect(server.seen).toHaveLength(0);
  });

  it('are made on request, kept, and go when the page does', async () => {
    await e.connect();
    const key = await e.saved(url, 'Guide', [], 'Vacuum often.');
    expect(await e.ai.summarise(url)).toEqual({
      available: true,
      text: 'A fake summary of the page.',
      source: 'local',
      model: 'fake-small',
    });
    expect(server.chats()[0]?.body).toContain('Vacuum often.');
    expect(server.chats()[0]?.body).not.toContain('s3cret');
    expect((await e.db.summaries.get(key))?.text).toBe('A fake summary of the page.');
    await e.db.pages.delete(key);
    await vi.waitFor(async () => expect(await e.db.summaries.count()).toBe(0));
  });

  it('use the built-in summariser, and drop an over-long result', async () => {
    e = makeAiEnv(server, builtinSummariser('Short.'));
    await e.saved(url, 'Guide', [], 'Vacuum often.');
    expect((await e.ai.summarise(url)).text).toBe('Short.');
    e = makeAiEnv(server, builtinSummariser('x'.repeat(501)));
    await e.saved(url, 'Guide', [], 'Vacuum often.');
    expect(await e.ai.summarise(url)).toEqual({ available: true, problem: 'bad-reply' });
    expect(await e.db.summaries.count()).toBe(0);
  });

  it('send and keep nothing for a private site, even one made private meanwhile', async () => {
    await e.connect();
    await e.saved(url, 'Guide', [], 'Vacuum often.');
    server.mode = 'hang';
    const running = e.ai.summarise(url, 'r1');
    await vi.waitFor(() => expect(server.chats()).toHaveLength(1));
    e.ai.cancel('r1');
    expect(await running).toEqual({ available: true, problem: 'cancelled' });
    await e.makePrivate('db.example');
    expect(await e.ai.summarise(url)).toEqual({ available: false });
    expect(server.chats()).toHaveLength(1);
  });

  it('are not written if the derived data was cleared while the model was working', async () => {
    const env = makeAiEnv(server, {
      Summarizer: {
        availability: async () => 'available',
        create: async () => ({
          summarize: async () => {
            await bumpGeneration(env.db);
            return 'Short.';
          },
        }),
      },
    });
    await env.saved(url, 'Guide', [], 'Vacuum often.');
    await env.ai.summarise(url);
    expect(await env.db.summaries.count()).toBe(0);
  });

  it('are not written if the site turns private while the model is working', async () => {
    const env = makeAiEnv(server, {
      Summarizer: {
        availability: async () => 'available',
        create: async () => ({
          summarize: async () => {
            await env.makePrivate('db.example');
            return 'Short.';
          },
        }),
      },
    });
    await env.saved(url, 'Guide', [], 'Vacuum often.');
    await env.ai.summarise(url);
    expect(await env.db.summaries.count()).toBe(0);
  });
});

describe('the key and the derived text', () => {
  it('are in no export, and reset removes them', async () => {
    await e.connect({ apiKey: 'sk-local-secret' });
    const key = await e.saved('https://a.example/', 'A', ['t'], 'text');
    await e.db.summaries.put({ key, text: 'summary-words', hash: 'h', createdAt: 1 });
    const { json } = await buildExport(e.api, e.db, {
      now: () => 1,
      appVersion: '1',
      sites: e.sites,
    });
    expect(json).not.toContain('sk-local-secret');
    expect(json).not.toContain('summary-words');
    expect(json).toContain('https://a.example/');
    await resetData({ api: e.api, db: e.db, locks: e.locks });
    expect(await e.api.storage.local.get(AI_KEY)).toEqual({});
    expect(await e.db.summaries.count()).toBe(0);
    expect(normalisedKey('https://a.example/')).toBe(key);
  });

  it('a site turning private drops its summary', async () => {
    const key = await e.saved('https://a.example/', 'A');
    await e.db.summaries.put({ key, text: 's', hash: 'h', createdAt: 1 });
    await e.service.register();
    expect(await e.db.summaries.count()).toBe(1);
    e.state.private.add('a.example');
    e.changeSites();
    await vi.waitFor(async () => expect(await e.db.summaries.count()).toBe(0));
  });
});
