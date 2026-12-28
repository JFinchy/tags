import { beforeEach, describe, expect, it } from 'vitest';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { tagPage } from '../domain/tags';
import { makeMeaningEnv } from '../test-support/meaning-env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

/** §7.8 M4 acceptance: a page is found by meaning, with no keyword overlap. */

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 5, url: 'https://x.example/' },
};
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };

const CORPUS = [
  ['https://db.example/guide', 'PostgreSQL vacuum tuning'],
  ['https://food.example/banana', 'Grandma banana bread recipe'],
  ['https://lang.example/borrow', 'Understanding the Rust borrow checker'],
  ['https://trip.example/lisbon', 'Cheap flights to Lisbon'],
] as const;

let e: ReturnType<typeof makeMeaningEnv>;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(async () => {
  e = makeMeaningEnv();
  router = createMessageRouter(
    {
      api: e.api,
      db: e.db,
      mru: e.mru,
      locks: e.locks,
      now: e.now,
      sites: e.sites,
      meaning: e.service,
    },
    { extensionId: ID, origin: ORIGIN }
  );
  for (const [url, title] of CORPUS) await e.addPage(url, title);
});
// Written for the old interface, where the full page alone may do more.
beforeEach(() => e.api.storage.local.set({ [UI_NEXT_KEY]: false }));

async function send(op: string, args: unknown, sender: object = fullTab) {
  const reply = await router.handle({ type: MESSAGE_TYPE, op, args }, sender);
  return reply as Extract<MessageResponse, { ok: true }> & { value: never };
}
const titles = async (input: string, sender: object = fullTab) => {
  const r = await send('meaning.query', { input }, sender);
  return (r.value as { results: Array<{ page: { title: string } }> }).results.map(
    (x) => x.page.title
  );
};
const keyword = async (input: string) =>
  ((await send('palette.query', { input })).value as { results: unknown[] }).results;

describe('meaning.query', () => {
  it('ranks nothing extra unless the feature is on and the model ready', async () => {
    let asked = 0;
    const query = e.api.tabs.query;
    e.api.tabs.query = (q) => {
      asked += 1;
      return query(q);
    };
    expect(await titles('database cleanup')).toEqual([]);
    e.host.download = async () => undefined;
    await e.service.set({ enabled: true });
    expect(await titles('database cleanup')).toEqual([]);
    expect(asked).toBe(0);
  });

  it('finds a page by meaning, with no keyword overlap', async () => {
    await e.on();
    expect(await keyword('database cleanup')).toEqual([]);
    expect((await titles('database cleanup'))[0]).toBe('PostgreSQL vacuum tuning');
    expect((await titles('dessert loaf', popup))[0]).toBe('Grandma banana bread recipe');
  });

  it('answers nothing while off or failed, and the keyword query is the same either way', async () => {
    const before = await keyword('rust');
    expect(await titles('database cleanup')).toEqual([]);
    await e.on();
    expect((await keyword('rust')).length).toBe(before.length);
    e.host.embed = async () => {
      throw new Error('gone');
    };
    expect(await titles('database cleanup')).toEqual([]);
  });

  it('keeps tag filters, exclusions and the private guard', async () => {
    await tagPage(e.db, { url: CORPUS[0][0], title: CORPUS[0][1] }, ['work'], { now: e.now });
    await e.on();
    expect(await titles('database cleanup #work')).toEqual(['PostgreSQL vacuum tuning']);
    expect(await titles('database cleanup -#work')).toEqual([]);
    expect(await titles('database cleanup -postgresql')).toEqual([]);
    await e.sites.create({ pattern: 'db.example', private: true });
    expect(await titles('database cleanup')).toEqual([]);
  });

  it('asks the model nothing for short, command or workspace input', async () => {
    await e.on();
    e.calls.length = 0;
    for (const input of ['ab', '>database', '!database', '@database', '#work', '']) {
      await send('meaning.query', { input });
    }
    expect(e.calls).toEqual([]);
  });

  it('lets only the full tab read or change the settings', async () => {
    for (const [op, args] of [
      ['meaning.status', {}],
      ['meaning.set', { enabled: true }],
      ['meaning.model', { action: 'remove' }],
    ] as const) {
      expect(await send(op, args, popup)).toMatchObject({ ok: false });
    }
    expect(await send('meaning.set', { enabled: 'yes' })).toMatchObject({ ok: false });
    expect(await send('meaning.model', { action: 'runBackfill' })).toMatchObject({ ok: false });
    expect(e.calls).toEqual([]);
  });
});
