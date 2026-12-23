import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeMeaningEnv } from '../../test-support/meaning-env';
import { buildExport } from '../data/export';
import { resetData } from '../data/reset';
import { updatePerformanceSettings } from '../settings';
import { saveWorkspace } from '../workspaces/store';
import { backfill } from './backfill';
import { fakeEmbed } from './fake';
import { MODEL_ID } from './model';
import { BACKFILL_ALARM, BACKFILL_NEXT_ALARM, IDLE_ALARM } from './service';
import {
  MEANING_KEY,
  MODEL_STATUS_KEY,
  readMeaningSettings,
  readModelStatus,
  writeMeaningSettings,
  writeModelStatus,
} from './settings';
import {
  bumpGeneration,
  purgePrivateDerived,
  readFailures,
  readGeneration,
  writeFailures,
} from './store';
import { nearest } from './text';

let e: ReturnType<typeof makeMeaningEnv>;
beforeEach(() => {
  e = makeMeaningEnv();
});

const count = () => e.db.embeddings.count();
/** Only before asserting that nothing happens; a result to wait for gets `vi.waitFor`. */
const settle = () => new Promise((done) => setTimeout(done, 10));

describe('off by default', () => {
  it('never touches the model, the network or an alarm until the user turns it on', async () => {
    await e.addPage('https://a.example/', 'Postgres vacuum guide');
    await e.service.register();
    await e.service.runBackfill();
    expect(await e.service.similar('database bloat')).toEqual([]);
    expect(e.calls).toEqual([]);
    expect(await count()).toBe(0);
    expect(await e.api.alarms.get(BACKFILL_ALARM)).toBeUndefined();
    expect(await readMeaningSettings(e.api)).toEqual({ enabled: false, indexAll: false });
  });
});

describe('the model life', () => {
  it('turning it on downloads, then indexes', async () => {
    await e.addPage('https://a.example/', 'Postgres vacuum guide');
    await e.on();
    expect(e.calls.filter((c) => c === 'download')).toHaveLength(1);
    expect((await readModelStatus(e.api)).state).toBe('ready');
    expect((await e.service.status()).indexed).toBe(1);
  });

  it('turning it off cancels a download and ignores its late reports', async () => {
    e.host.download = async () => undefined;
    await e.service.set({ enabled: true });
    expect((await readModelStatus(e.api)).state).toBe('downloading');
    await e.service.set({ enabled: false });
    await e.service.onModelStatus({ state: 'ready', received: 1, total: 1 });
    expect((await readModelStatus(e.api)).state).toBe('absent');
    expect(e.calls).toContain('cancel');
  });

  it('shows a failed download and retries it', async () => {
    e.host.download = async () => {
      throw new Error('offline');
    };
    await e.service.set({ enabled: true });
    expect(await readModelStatus(e.api)).toMatchObject({ state: 'failed', error: 'offline' });
    expect(await e.service.similar('anything')).toEqual([]);
    e.host.download = async () => undefined;
    expect((await e.service.retry()).model.state).toBe('downloading');
  });

  it.each([
    ['no live download', async () => false],
    [
      'no document answering',
      async (): Promise<boolean> => {
        throw new Error('gone');
      },
    ],
  ])('says a download was interrupted when a worker finds %s', async (_name, probe) => {
    e.host.download = async () => void e.calls.push('download');
    await e.service.set({ enabled: true });
    e.host.isDownloading = probe;
    await e.service.register();
    expect(await readModelStatus(e.api)).toMatchObject({
      state: 'failed',
      error: 'Download interrupted, try again',
    });
    expect(e.calls.filter((c) => c === 'download')).toHaveLength(1);
  });

  it.each([
    ['indexing', () => e.service.runBackfill()],
    ['a search', () => e.service.similar('anything')],
  ])('a damaged model found by %s needs a download, never made by itself', async (_n, run) => {
    await e.on();
    await e.addPage('https://a.example/', 'A');
    e.host.embed = async () => {
      throw new Error('model file missing or damaged: onnx');
    };
    await run();
    await vi.waitFor(async () =>
      expect(await readModelStatus(e.api)).toMatchObject({
        state: 'absent',
        error: 'Needs download',
      })
    );
    await e.service.register();
    await e.service.runBackfill();
    expect(e.calls.filter((c) => c === 'download')).toHaveLength(1);
  });

  it('notices a damaged model that fails after the search gave up waiting', async () => {
    await e.on();
    let fail = (_: Error) => {};
    e.host.embed = () =>
      new Promise((_, reject) => {
        fail = reject;
      });
    expect(await e.service.similar('anything')).toEqual([]);
    fail(new Error('model file missing or damaged: onnx'));
    await vi.waitFor(async () => expect((await readModelStatus(e.api)).state).toBe('absent'));
  }, 10_000);

  it('remove deletes the model, the vectors and the captured text', async () => {
    const key = await e.addPage('https://a.example/', 'A');
    await e.db.excerpts.put({ key, text: 'secret', capturedAt: 1 });
    await e.on();
    const status = await e.service.remove();
    expect(status).toMatchObject({ enabled: false, indexed: 0, model: { state: 'absent' } });
    expect(await e.db.excerpts.count()).toBe(0);
    expect(e.calls).toContain('remove');
  });
});

describe('backfill', () => {
  it('is idempotent and re-embeds only what changed', async () => {
    const a = await e.addPage('https://a.example/', 'Alpha');
    await e.addPage('https://b.example/', 'Beta');
    await e.on();
    expect(e.embedded).toHaveLength(2);
    await e.service.runBackfill();
    expect(e.embedded).toHaveLength(2);
    await e.db.pages.update(a, { note: 'now with a note' });
    await e.service.runBackfill();
    expect(e.embedded).toHaveLength(3);
    // A retrieval bumps the record but not the text.
    await e.db.pages.update(a, { retrievals: 9, updatedAt: 99_999 });
    await e.service.runBackfill();
    expect(e.embedded).toHaveLength(3);
  });

  it('re-embeds vectors of another model', async () => {
    await e.addPage('https://a.example/', 'Alpha');
    await e.on();
    await e.db.embeddings.toCollection().modify({ model: 'older' });
    await e.service.runBackfill();
    expect((await e.db.embeddings.toArray())[0]?.model).toBe(MODEL_ID);
  });

  it('resumes after dying half-way, embedding only the rest', async () => {
    for (let i = 0; i < 20; i += 1) await e.addPage(`https://a.example/${i}`, `Page ${i}`);
    e.failAfter(8);
    await e.on();
    expect(await count()).toBe(8);
    e.failAfter(Number.POSITIVE_INFINITY);
    await e.service.runBackfill();
    expect(await count()).toBe(20);
    expect(e.embedded).toHaveLength(20);
  });

  it('pauses in low power and carries on afterwards', async () => {
    e.state.lowPower = true;
    await e.addPage('https://a.example/', 'Alpha');
    await e.on();
    await e.api.alarms.clear(BACKFILL_NEXT_ALARM);
    await e.service.runBackfill();
    expect(await count()).toBe(0);
    expect(await e.api.alarms.get(BACKFILL_NEXT_ALARM)).toBeUndefined();
    e.state.lowPower = false;
    await e.service.runBackfill();
    expect(await count()).toBe(1);
  });

  it('runs from its alarm', async () => {
    await e.service.register();
    await e.on();
    await e.addPage('https://a.example/', 'Alpha');
    e.api.fake.fireAlarm(BACKFILL_ALARM);
    await vi.waitFor(async () => expect(await count()).toBe(1));
  });
});

describe('privacy and purging', () => {
  it('never embeds a private page', async () => {
    e.state.private.add('secret.example');
    await e.addPage('https://secret.example/', 'Payroll');
    await e.on();
    expect(await count()).toBe(0);
    expect(e.embedded).toEqual([]);
  });

  it('gives no vector to a page made private while the model ran', async () => {
    await e.addPage('https://a.example/', 'Alpha');
    await backfill({
      db: e.db,
      embed: async (texts) => {
        e.state.private.add('a.example');
        return texts.map(fakeEmbed);
      },
      isPrivate: (url) => e.state.private.has('a.example') && url.includes('a.example'),
      isLowPower: () => false,
      isOn: async () => true,
      now: e.now,
    });
    expect(await count()).toBe(0);
  });

  it.each([
    ['delete', (key: string) => e.db.pages.delete(key)],
    ['bulkDelete', (key: string) => e.db.pages.bulkDelete([key])],
    ['clear', () => e.db.pages.clear()],
  ])('pages.%s takes the vector and the text with it', async (_name, run) => {
    const key = await e.addPage('https://a.example/', 'Alpha');
    await e.db.excerpts.put({ key, text: 'x', capturedAt: 1 });
    await e.on();
    await run(key);
    await vi.waitFor(async () => {
      expect(await count()).toBe(0);
      expect(await e.db.excerpts.count()).toBe(0);
    });
  });

  it('purges when a site turns private', async () => {
    const key = await e.addPage('https://a.example/', 'Alpha');
    await e.addPage('https://b.example/', 'Beta');
    await e.db.excerpts.put({ key, text: 'x', capturedAt: 1 });
    await e.service.register();
    await e.on();
    e.state.private.add('a.example');
    e.changeSites();
    await e.service.purged();
    expect(await count()).toBe(1);
    expect(await e.db.excerpts.count()).toBe(0);
  });

  it('is left out of the export and cleared by reset', async () => {
    const key = await e.addPage('https://a.example/', 'Alpha');
    await e.db.excerpts.put({ key, text: 'UNIQUE-EXCERPT', capturedAt: 1 });
    await e.on();
    const file = JSON.stringify(
      await buildExport(e.api, e.db, { now: e.now, appVersion: '1', sites: e.sites })
    );
    expect(file).not.toContain('UNIQUE-EXCERPT');
    expect(file).not.toContain('vector');
    await resetData({ api: e.api, db: e.db, locks: e.locks, now: e.now });
    expect(await count()).toBe(0);
    expect(await e.db.excerpts.count()).toBe(0);
    expect((await e.api.storage.local.get(MEANING_KEY))[MEANING_KEY]).toBeUndefined();
  });
});

describe('search speed', () => {
  it('ranks 10k vectors quickly', () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => ({
      key: `k${i}`,
      vector: Float32Array.from({ length: 384 }, (_, j) => Math.sin(i + j) / 14),
    }));
    const query = rows[0]?.vector as Float32Array;
    const started = performance.now();
    const out = nearest(query, rows, 0.25);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(out.length).toBeGreaterThan(0);
  });
});

/** 20 pages and a backfill stopped inside its first embed; `go` lets it carry on. */
async function running() {
  for (let i = 0; i < 20; i += 1) await e.addPage(`https://a.example/${i}`, `Page ${i}`);
  await writeMeaningSettings(e.api, { enabled: true, indexAll: false });
  await writeModelStatus(e.api, { state: 'ready', received: 1, total: 1 });
  let go = () => {};
  const gate = new Promise<void>((done) => {
    go = done;
  });
  let started = () => {};
  const first = new Promise<void>((done) => {
    started = done;
  });
  const embed = e.host.embed;
  let asked = 0;
  e.host.embed = async (texts) => {
    asked += 1;
    started();
    await gate;
    return embed(texts);
  };
  const run = e.service.runBackfill();
  await first;
  return {
    asked: () => asked,
    async finish() {
      go();
      await run;
    },
  };
}
const alarms = () =>
  Promise.all([BACKFILL_ALARM, BACKFILL_NEXT_ALARM, IDLE_ALARM].map((a) => e.api.alarms.get(a)));
const reset = () =>
  resetData({ api: e.api, db: e.db, locks: e.locks, now: e.now, meaning: e.service });

describe('stopping a running backfill', () => {
  it.each([
    ['remove', () => e.service.remove()],
    ['turning it off', () => e.service.set({ enabled: false })],
    ['reset', reset],
  ])('%s stops it at the next item, with nothing written or re-armed', async (_name, stop) => {
    await e.service.register();
    const b = await running();
    await stop();
    await b.finish();
    expect(b.asked()).toBe(1);
    expect(await count()).toBe(0);
    expect(await alarms()).toEqual([undefined, undefined, undefined]);
    expect(e.calls.at(-1)).toBe('release');
    expect((await readModelStatus(e.api)).state).not.toBe('failed');
  });

  it('a new generation alone refuses the write', async () => {
    const b = await running();
    await bumpGeneration(e.db);
    await b.finish();
    expect(b.asked()).toBe(1);
    expect(await count()).toBe(0);
  });

  it('the switch alone refuses the write', async () => {
    const b = await running();
    await writeMeaningSettings(e.api, { enabled: false, indexAll: false });
    await b.finish();
    expect(b.asked()).toBe(1);
    expect(await count()).toBe(0);
  });

  it('low power stops it at the next item', async () => {
    const b = await running();
    e.state.lowPower = true;
    await b.finish();
    expect(b.asked()).toBe(1);
  });
});

describe('reset and startup', () => {
  it('reset removes the model, its status and the alarms', async () => {
    await e.service.register();
    await e.on();
    await reset();
    expect(e.calls).toContain('remove');
    expect(await e.api.storage.local.get([MEANING_KEY, MODEL_STATUS_KEY])).toEqual({});
    expect(await alarms()).toEqual([undefined, undefined, undefined]);
  });

  it('reset leaves the model alone when the feature was never used', async () => {
    await reset();
    expect(e.calls).toEqual([]);
  });

  it('export and reset cover workspaces and meaning search together', async () => {
    const key = await e.addPage('https://a.example/', 'Alpha');
    await e.db.excerpts.put({ key, text: 'UNIQUE-EXCERPT', capturedAt: 1 });
    await saveWorkspace(e.db, { name: 'demo', color: 'red', include: ['x'], exclude: [] }, 1);
    await e.on();
    const file = JSON.stringify(
      await buildExport(e.api, e.db, { now: e.now, appVersion: '1', sites: e.sites })
    );
    expect(file).toContain('demo');
    expect(file).not.toContain('UNIQUE-EXCERPT');
    await reset();
    expect(await e.db.workspaces.count()).toBe(0);
    expect(await e.db.excerpts.count()).toBe(0);
    expect(await count()).toBe(0);
  });

  it('reset drops text that has no page, even with no search service', async () => {
    await e.db.excerpts.put({ key: 'https://gone.example/', text: 'x', capturedAt: 1 });
    await resetData({ api: e.api, db: e.db, locks: e.locks, now: e.now });
    expect(await e.db.excerpts.count()).toBe(0);
  });

  it('a worker start purges what belongs to private sites', async () => {
    const key = await e.addPage('https://secret.example/', 'Payroll');
    await e.db.excerpts.put({ key, text: 'x', capturedAt: 1 });
    await e.db.embeddings.put({ key, model: MODEL_ID, hash: 'h', vector: fakeEmbed('x') });
    e.state.private.add('secret.example');
    await e.service.register();
    expect(await count()).toBe(0);
    expect(await e.db.excerpts.count()).toBe(0);
  });
});

describe('captured text', () => {
  it('can be deleted on its own, with the vectors made from it', async () => {
    const a = await e.addPage('https://a.example/', 'Alpha');
    await e.addPage('https://b.example/', 'Beta');
    await e.db.excerpts.put({ key: a, text: 'secret', capturedAt: 1 });
    await e.on();
    await e.service.set({ enabled: false });
    expect((await e.service.status()).excerpts).toBe(1);
    expect((await e.service.deleteText()).excerpts).toBe(0);
    expect(await e.db.excerpts.count()).toBe(0);
    expect(await e.db.embeddings.get(a)).toBeUndefined();
    expect(await count()).toBe(1);
  });
});

describe('idle release', () => {
  const idle = () => e.api.alarms.get(IDLE_ALARM);

  it('is put off only by a run that embedded something', async () => {
    await e.addPage('https://a.example/', 'Alpha');
    await e.on();
    await e.api.alarms.clear(IDLE_ALARM);
    await e.service.runBackfill();
    expect(await idle()).toBeUndefined();
    await e.addPage('https://b.example/', 'Beta');
    await e.service.runBackfill();
    expect(await idle()).toBeDefined();
  });

  it('is not left waiting from before a new download', async () => {
    await e.on();
    await e.service.similar('anything');
    expect(await idle()).toBeDefined();
    e.host.download = async () => undefined;
    await e.service.retry();
    expect(await idle()).toBeUndefined();
  });
});

describe('all-sites access', () => {
  const held = () => e.api.permissions.contains({ origins: ['<all_urls>'] });
  const grant = async () => {
    e.api.fake.setPermission('<all_urls>', true);
    await e.service.set({ indexAll: true });
  };

  it.each([
    ['"index every page" is turned off', () => e.service.set({ indexAll: false })],
    ['the model is removed', () => e.service.remove()],
    ['reset', reset],
  ])('is given back when %s', async (_name, run) => {
    await e.on();
    await grant();
    await run();
    expect(await held()).toBe(false);
  });

  it('is given back by reset even if nothing else was stored', async () => {
    e.api.fake.setPermission('<all_urls>', true);
    await reset();
    expect(await held()).toBe(false);
  });

  it('is given back when Meaning search is turned off, with indexAll cleared', async () => {
    await e.on();
    await grant();
    await e.service.set({ enabled: false });
    expect(await held()).toBe(false);
    expect(await e.service.status()).toMatchObject({ allSitesGranted: false, indexAll: false });
  });

  it('leaves no "access was removed" state after remove', async () => {
    await e.on();
    await grant();
    expect(await e.service.remove()).toMatchObject({ allSitesGranted: false, indexAll: false });
  });

  it('is shown while held, for a grant made in the browser with the feature off', async () => {
    e.api.fake.setPermission('<all_urls>', true);
    expect((await e.service.status()).allSitesGranted).toBe(true);
  });

  it.each([
    ['"index every page" is turned off', () => e.service.set({ indexAll: false })],
    ['turning it off', () => e.service.set({ enabled: false })],
    ['the model is removed', () => e.service.remove()],
    ['reset', reset],
  ])('keeps localhost access when all sites was never granted: %s', async (_name, run) => {
    await e.on();
    e.api.fake.setPermission('http://localhost/*', true);
    await run();
    expect(await e.api.permissions.contains({ origins: ['http://localhost/*'] })).toBe(true);
  });

  it.each([
    ['"index every page" is turned off', () => e.service.set({ indexAll: false })],
    ['turning it off', () => e.service.set({ enabled: false })],
    ['the model is removed', () => e.service.remove()],
  ])('stays while page lightening uses it: %s', async (_name, run) => {
    await e.on();
    await grant();
    await updatePerformanceSettings(e.api, { lowPower: { lightenPages: true } });
    await run();
    expect(await held()).toBe(true);
    expect((await e.service.status()).lightening).toBe(true);
  });

  it('takes the localhost access inside it along, as Chrome does', async () => {
    await e.on();
    e.api.fake.setPermission('http://localhost/*', true);
    await grant();
    await e.service.set({ indexAll: false });
    expect(await e.api.permissions.contains({ origins: ['http://localhost/*'] })).toBe(false);
  });
});

describe('the indexed count', () => {
  it('counts only pages that can be indexed, so it can finish', async () => {
    e.state.private.add('secret.example');
    await e.addPage('https://secret.example/', 'Payroll');
    await e.addPage('https://a.example/', 'Alpha');
    await e.on();
    expect(await e.service.status()).toMatchObject({ indexed: 1, pages: 1 });
  });
});

describe('one page the model cannot read', () => {
  const poison = () => {
    const embed = e.host.embed;
    e.host.embed = async (texts) => {
      if (texts.some((t) => t.startsWith('Poison'))) throw new Error('bad input');
      return embed(texts);
    };
  };

  it('does not block the others, is given up on, and tried again once it changes', async () => {
    const bad = await e.addPage('https://a.example/', 'Poison');
    await e.addPage('https://b.example/', 'Beta');
    poison();
    await e.on();
    expect(await count()).toBe(1);
    for (let i = 0; i < 3; i += 1) await e.service.runBackfill();
    const tries = e.calls.length;
    await e.service.runBackfill();
    expect(e.calls).toHaveLength(tries);
    expect(await e.service.status()).toMatchObject({ indexed: 1, pages: 1 });
    await e.db.pages.update(bad, { title: 'Healed' });
    await e.service.runBackfill();
    expect(await count()).toBe(2);
  });

  it('does not give up on pages while the model itself is failing', async () => {
    await e.addPage('https://a.example/', 'Alpha');
    const embed = e.host.embed;
    e.host.embed = async () => {
      throw new Error('out of memory');
    };
    await e.on();
    for (let i = 0; i < 5; i += 1) await e.service.runBackfill();
    e.host.embed = embed;
    await e.service.runBackfill();
    expect(await count()).toBe(1);
  });
});

describe('low power', () => {
  it('reads no pages at all', async () => {
    await e.on();
    let read = 0;
    const toArray = e.db.pages.toArray.bind(e.db.pages);
    e.db.pages.toArray = (() => {
      read += 1;
      return toArray();
    }) as typeof e.db.pages.toArray;
    e.state.lowPower = true;
    await e.service.runBackfill();
    expect(read).toBe(0);
  });
});

/** A stash writes the excerpt before the page record, so a young one is no orphan. */
describe('an excerpt whose page is not saved yet', () => {
  const MIN = 60_000;
  const URL_ = 'https://stashing.example/';
  const put = (age: number, key = URL_) =>
    e.db.excerpts.put({ key, text: 'x', capturedAt: e.now() - age });
  const sweeps = [
    [
      'a backfill',
      async () => {
        await writeMeaningSettings(e.api, { enabled: true, indexAll: false });
        await writeModelStatus(e.api, { state: 'ready', received: 1, total: 1 });
        await e.service.runBackfill();
      },
    ],
    ['the startup purge', () => e.service.register()],
    [
      'a rule-change purge',
      async () => {
        await e.service.register();
        e.changeSites();
        await e.service.purged();
      },
    ],
  ] as const;

  describe.each(sweeps)('%s', (_name, sweep) => {
    it.each([
      ['just captured', 0],
      ['nine minutes old', 9 * MIN],
      ['ahead of a clock set back', -60 * MIN],
    ])('keeps one %s', async (_n, age) => {
      await put(age);
      await sweep();
      expect(await e.db.excerpts.count()).toBe(1);
    });

    it('drops one ten minutes old', async () => {
      await put(10 * MIN);
      await sweep();
      expect(await e.db.excerpts.count()).toBe(0);
    });

    it('drops text from a private site at once, with or without a page', async () => {
      e.state.private.add('secret.example');
      await put(0, 'https://secret.example/unsaved');
      await put(0, await e.addPage('https://secret.example/', 'Payroll'));
      await sweep();
      expect(await e.db.excerpts.count()).toBe(0);
    });

    it('drops it when the page address is private though its key is not', async () => {
      const key = await e.addPage('https://a.example/', 'A');
      await e.db.pages.update(key, { url: 'https://a.example/#secret' });
      e.state.private.add('#secret');
      await put(0, key);
      await sweep();
      expect(await e.db.excerpts.count()).toBe(0);
    });
  });
});

describe('the failure list', () => {
  const KEY_URL = 'https://a.example/';
  /** The page cannot be read; `during` runs while the model is asked whether it still answers. */
  const poisonDuringProbe = (during: () => unknown) => {
    const embed = e.host.embed;
    e.host.embed = async (texts) => {
      if (texts.some((t) => t.startsWith('Poison'))) throw new Error('bad input');
      if (texts[0] === 'ok') await during();
      return embed(texts);
    };
  };

  it.each([
    ['remove', () => e.service.remove()],
    ['reset', reset],
    ['a new generation', () => bumpGeneration(e.db)],
    ['its page being deleted', () => e.db.pages.clear()],
    ['its site turning private', () => e.state.private.add('a.example')],
  ])('gets nothing written after %s', async (_name, during) => {
    await e.addPage(KEY_URL, 'Poison');
    await writeMeaningSettings(e.api, { enabled: true, indexAll: false });
    await writeModelStatus(e.api, { state: 'ready', received: 1, total: 1 });
    let ran = false;
    poisonDuringProbe(async () => {
      ran = true;
      await during();
    });
    await e.service.runBackfill();
    expect(ran).toBe(true);
    expect(await readFailures(e.db)).toEqual({});
  });

  const failed = async () => {
    const key = await e.addPage(KEY_URL, 'Poison');
    await writeFailures(e.db, { [key]: { hash: 'h', attempts: 3 } });
    return key;
  };

  it('forgets a deleted page', async () => {
    await e.db.pages.delete(await failed());
    await vi.waitFor(async () => expect(await readFailures(e.db)).toEqual({}));
  });

  it('forgets a page whose site turns private', async () => {
    await failed();
    await e.service.register();
    e.state.private.add('a.example');
    e.changeSites();
    await e.service.purged();
    expect(await readFailures(e.db)).toEqual({});
  });

  it('forgets a page that is gone, at the next backfill', async () => {
    await writeFailures(e.db, { 'https://gone.example/': { hash: 'h', attempts: 1 } });
    await writeMeaningSettings(e.api, { enabled: true, indexAll: false });
    await writeModelStatus(e.api, { state: 'ready', received: 1, total: 1 });
    await e.service.runBackfill();
    expect(await readFailures(e.db)).toEqual({});
  });

  it('is emptied by remove', async () => {
    await failed();
    await e.service.remove();
    expect(await readFailures(e.db)).toEqual({});
  });
});

describe('turning it off while a query is embedding', () => {
  it.each([
    ['succeeds', false],
    ['fails', true],
  ])('releases the model once the embed %s', async (_name, fails) => {
    await e.on();
    let end = () => {};
    let asked = () => {};
    const started = new Promise<void>((done) => {
      asked = done;
    });
    e.host.embed = (texts) => {
      asked();
      return new Promise((resolve, reject) => {
        end = () => (fails ? reject(new Error('x')) : resolve(texts.map(fakeEmbed)));
      });
    };
    const query = e.service.similar('anything');
    await started;
    await e.service.set({ enabled: false });
    e.calls.length = 0;
    end();
    await query;
    await vi.waitFor(() => expect(e.calls).toEqual(['release']));
  });

  it('keeps the model after a query while still on', async () => {
    await e.on();
    e.calls.length = 0;
    await e.service.similar('anything');
    await settle();
    expect(e.calls).not.toContain('release');
  });
});

describe('stopping work (generation)', () => {
  it.each([
    [
      'a rule change, even with nothing to drop',
      () => purgePrivateDerived(e.db, () => false, e.now(), true),
    ],
    ['deleting the captured text', () => e.service.deleteText()],
    ['turning it off', () => e.service.set({ enabled: false })],
  ])('moves on for %s', async (_name, run) => {
    await e.on();
    const before = await readGeneration(e.db);
    await run();
    expect(await readGeneration(e.db)).toBeGreaterThan(before);
  });
});

it('embeds what failed before after everything else', async () => {
  const a = await e.addPage('https://a.example/', 'Alpha');
  await e.addPage('https://b.example/', 'Beta');
  await writeFailures(e.db, { [a]: { hash: 'old', attempts: 1 } });
  await e.on();
  expect(e.embedded.map((text) => text.split('\n')[0]?.slice(0, 4))).toEqual(['Beta', 'Alph']);
});

it.each([
  ['downloading', { state: 'downloading', received: 0, total: 1 } as const],
  ['failed', { state: 'failed', received: 0, total: 1, error: 'offline' } as const],
])('a late damaged-model report does not overwrite a %s state', async (_name, status) => {
  await e.on();
  await e.addPage('https://a.example/', 'A');
  e.host.embed = async () => {
    await writeModelStatus(e.api, status);
    throw new Error('model file missing or damaged: onnx');
  };
  await e.service.runBackfill();
  expect(await readModelStatus(e.api)).toEqual(status);
});
