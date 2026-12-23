/** A meaning service over the fake browser, database and model. */
import { createFakeHost } from '../domain/search/fake-host';
import { createMeaningService, type MeaningService } from '../domain/search/service';
import { normalisedKey } from '../domain/url-key';
import { makeShelfEnv } from './shelf-env';

export function makeMeaningEnv() {
  const e = makeShelfEnv();
  const state = { lowPower: false, private: new Set<string>() };
  let service: MeaningService | undefined;
  const fake = createFakeHost(() => service);
  const embedded: string[] = [];
  const calls: string[] = [];
  let failAfter = Number.POSITIVE_INFINITY;
  const host = {
    ...fake,
    download: async () => {
      calls.push('download');
      await fake.download();
    },
    remove: async () => void calls.push('remove'),
    release: async () => void calls.push('release'),
    cancel: async () => void calls.push('cancel'),
    async embed(texts: string[]) {
      calls.push('embed');
      if (embedded.length + texts.length > failAfter) throw new Error('the worker died');
      embedded.push(...texts);
      return fake.embed(texts);
    },
  };
  const listeners = new Set<() => void>();
  const sites = {
    ready: async () => undefined,
    isPrivateUrl: (url: string) => [...state.private].some((p) => url.includes(p)),
    onChange: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  service = createMeaningService({
    api: e.api,
    db: e.db,
    host,
    locks: e.locks,
    sites,
    isLowPower: () => state.lowPower,
    now: e.now,
  });

  async function addPage(url: string, title: string, extra: { note?: string } = {}) {
    const key = normalisedKey(url);
    await e.db.pages.put({
      key,
      url,
      title,
      tagIds: [],
      bookmarkId: `b-${key}`,
      createdAt: 1,
      updatedAt: e.now(),
      retrievals: 0,
      ...extra,
    });
    return key;
  }

  return {
    ...e,
    service,
    host,
    calls,
    embedded,
    state,
    addPage,
    changeSites: () => {
      for (const l of listeners) l();
    },
    failAfter: (n: number) => {
      failAfter = n;
    },
    /** Turns the feature on and lets the fake download finish. */
    async on() {
      await service?.set({ enabled: true });
      await new Promise((done) => setTimeout(done, 5));
      await service?.runBackfill();
    },
  };
}
