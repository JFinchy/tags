/** The AI service over the fake browser and database, with a real fake model server. */
import type { BuiltinGlobals } from '../domain/ai/builtin';
import { createAiService } from '../domain/ai/service';
import { writeAiSettings } from '../domain/ai/settings';
import { tagPage } from '../domain/tags';
import { normalisedKey } from '../domain/url-key';
import type { FakeModelServer } from './fake-model-server';
import { makeMeaningEnv } from './meaning-env';

export function makeAiEnv(server: FakeModelServer, builtin: BuiltinGlobals = {}) {
  const e = makeMeaningEnv();
  const urls: string[] = [];
  const inits: RequestInit[] = [];
  let offset = 0;
  const now = () => e.now() + offset;
  const ai = createAiService({
    api: e.api,
    db: e.db,
    sites: e.sites,
    now,
    fetch: (url, init) => {
      urls.push(url);
      inits.push(init);
      return fetch(url, init);
    },
    builtin,
    meaning: e.service,
    timeouts: { listTimeoutMs: 300, chatTimeoutMs: 300 },
  });
  return {
    ...e,
    ai,
    urls,
    inits,
    advance: (ms: number) => {
      offset += ms;
    },
    async connect(patch: { model?: string; apiKey?: string } = {}) {
      e.api.fake.setPermission('http://127.0.0.1/*', true);
      await writeAiSettings(e.api, {
        server: 'custom',
        url: server.url,
        model: 'fake-small',
        ...patch,
      });
    },
    async saved(url: string, title: string, tags: string[] = [], text?: string) {
      const key = normalisedKey(url);
      await e.addPage(url, title);
      if (tags.length) await tagPage(e.db, { url, title }, tags, { now: e.now });
      if (text) await e.db.excerpts.put({ key, text, capturedAt: 1 });
      return key;
    },
    /** A site rule that makes `pattern` private. */
    async makePrivate(pattern: string) {
      await e.sites.create({ pattern, private: true });
    },
  };
}
