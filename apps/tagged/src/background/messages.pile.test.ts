import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { titleFromUrl } from '../domain/pile/pile';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { createSiteRegistry, type SiteRegistry } from '../domain/sites';
import { setCommitPolls } from '../domain/snapshots/lazy';
import { tagPage } from '../domain/tags';
import { saveWorkspace } from '../domain/workspaces';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const page = { id: ID, origin: ORIGIN, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: {} };

let e: Env;
let sites: SiteRegistry;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(async () => {
  setCommitPolls(0);
  e = makeEnv();
  sites = createSiteRegistry({ api: e.api, db: e.db, locks: e.locks, now: e.now });
  await sites.ready();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, locks: e.locks, now: e.now, sites },
    { extensionId: ID, origin: ORIGIN }
  );
  await e.api.storage.local.set({ [UI_NEXT_KEY]: true });
});
afterEach(() => e.close());

const call = (op: string, args: unknown, sender: unknown = page) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
const value = async (op: string, args: unknown, sender?: unknown) => {
  const r = await call(op, args, sender);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as Record<string, any>;
};
const run = (text: string, as: string, tags: string[] = []) => value('pile.do', { text, as, tags });
const undo = (id: string) => value('history.undo', { id });
const redo = (id: string) => value('history.redo', { id });
const urls = async () => (await e.api.tabs.query({})).map((t) => t.url || t.pendingUrl);
const tagNames = async (key: string) =>
  (await e.db.tags.bulkGet((await e.db.pages.get(key))?.tagIds ?? [])).map((t) => t?.name).sort();
const counts = async () => [
  await e.db.pages.count(),
  await e.db.tags.count(),
  await e.db.workspaces.count(),
];
const markPrivate = (pattern: string) => sites.create({ pattern, private: true });

const TEXT = `Hey! For the trip:
1. https://visit.example/places/belem-tower (go early)
2. https://stay.example/lisbon
3. https://metro.example/map, and https://tram.example/tram-28.
Tickets: https://visit.example/places/belem-tower`;

describe('what the text holds', () => {
  it('each link once, guessed titles, and which ones are open or saved', async () => {
    e.api.fake.addTab({ url: 'https://stay.example/lisbon', title: 'Where to stay' });
    await tagPage(e.db, { url: 'https://metro.example/map', title: 'Metro map' }, [], e);
    const { links } = await value('pile.look', { text: TEXT });
    expect(links).toEqual([
      {
        url: 'https://visit.example/places/belem-tower',
        title: 'Belem tower',
        site: 'visit.example',
      },
      {
        url: 'https://stay.example/lisbon',
        title: 'Where to stay',
        site: 'stay.example',
        have: 'open',
      },
      {
        url: 'https://metro.example/map',
        title: 'Metro map',
        site: 'metro.example',
        have: 'saved',
      },
      { url: 'https://tram.example/tram-28', title: 'Tram 28', site: 'tram.example' },
    ]);
  });

  it('guesses a title from any address', () => {
    expect(titleFromUrl('https://a.example/')).toBe('a.example');
    expect(titleFromUrl('https://a.example/x/100%')).toBe('100%');
    expect(titleFromUrl('https://a.example/p/caf%C3%A9_menu/')).toBe('Café menu');
  });

  it('counts private links and never names, saves or opens them', async () => {
    await markPrivate('secret.example');
    e.api.fake.setIncognito(e.api.fake.addTab({ url: 'https://hidden.example/x' }).id, true);
    const text = 'https://secret.example/inbox https://hidden.example/x https://ok.example/one';
    const seen = await value('pile.look', { text });
    expect(seen).toMatchObject({ private: 2, links: [{ url: 'https://ok.example/one' }] });
    for (const as of ['save', 'open', 'space']) {
      await run(text, as, ['trip']);
    }
    const everything = JSON.stringify([
      seen,
      await e.db.pages.toArray(),
      await e.db.history.toArray(),
      (await urls()).filter((u) => u !== 'https://hidden.example/x'),
    ]);
    expect(everything).not.toMatch(/secret\.example|hidden\.example/);
  });

  it('takes nothing asked for from a private window', async () => {
    const own = e.api.fake.addTab({ url: 'https://behind.example/' });
    e.api.fake.setIncognito(own.id, true);
    const sender = { ...page, tab: { id: own.id } };
    const args = { text: TEXT, as: 'save', tags: [] };
    expect((await call('pile.look', { text: TEXT }, sender)) as object).not.toMatchObject({
      value: { links: [{}] },
    });
    await call('pile.do', args, sender);
    expect(await e.db.pages.count()).toBe(0);
  });
});

describe('one Undo takes back all of it', () => {
  it('saving: new pages, tags and the workspace go; what was there stays as it was', async () => {
    await tagPage(e.db, { url: 'https://metro.example/map', title: 'Mine' }, ['old'], e);
    const before = await counts();
    const r = await run(TEXT, 'space', ['lisbon plan', 'trip']);
    expect(r.summary).toBe('Saved 4 pages with #lisbon-plan #trip, now a workspace');
    expect(await counts()).toEqual([4, 3, 1]);
    expect(await e.db.workspaces.toArray()).toMatchObject([
      { name: 'Lisbon-plan', include: ['lisbon-plan'] },
    ]);
    expect(await tagNames('https://metro.example/map')).toEqual(['lisbon-plan', 'old', 'trip']);
    expect((await e.db.pages.get('https://metro.example/map'))?.title).toBe('Mine');
    expect((await undo(r.step)).ok).toBe(true);
    expect(await counts()).toEqual(before);
    expect(await tagNames('https://metro.example/map')).toEqual(['old']);
    // And again, and back again.
    expect((await redo(r.step)).ok).toBe(true);
    expect(await counts()).toEqual([4, 3, 1]);
    expect((await undo(r.step)).ok).toBe(true);
    expect(await counts()).toEqual(before);
  });

  it('keeps a page and a workspace that were used since, without the tags', async () => {
    const r = await run(TEXT, 'space', ['trip']);
    const [space] = await e.db.workspaces.toArray();
    await e.db.pages.update('https://stay.example/lisbon', { note: 'Book this' });
    await saveWorkspace(
      e.db,
      { ...(space as never as object), name: 'Portugal' } as never,
      9e9,
      space?.id
    );
    const done = await undo(r.step);
    expect(done.notes).toEqual(['Kept 2 that you used or changed since.']);
    expect((await e.db.pages.toArray()).map((p) => p.note)).toEqual(['Book this']);
    expect(await tagNames('https://stay.example/lisbon')).toEqual([]);
    // The workspace still names the tag, so that stays too.
    expect(await counts()).toEqual([1, 1, 1]);
  });

  it('keeps a page with a quote saved since', async () => {
    const r = await run(TEXT, 'save', ['trip']);
    const quotes = [{ text: 'Go early', at: 1 }];
    await e.db.pages.update('https://stay.example/lisbon', { quotes });
    expect((await undo(r.step)).notes).toEqual(['Kept 1 that you used or changed since.']);
    expect((await e.db.pages.toArray()).map((p) => p.quotes)).toEqual([quotes]);
  });

  it('opening: unloaded, in the background, without what is open; Undo closes only those', async () => {
    const mine = e.api.fake.addTab({ url: 'https://stay.example/lisbon', active: true });
    const r = await run(TEXT, 'open', ['trip']);
    expect(r.summary).toBe('Opened 3 pages with #trip, 1 already open');
    const made = (await e.api.tabs.query({})).filter((t) =>
      /visit|metro|tram/.test(t.url || t.pendingUrl || '')
    );
    expect(made.map((t) => [t.active, t.discarded])).toEqual(Array(3).fill([false, true]));
    expect(await tagNames('https://stay.example/lisbon')).toEqual(['trip']);
    // One of them went on to another page: it is the person's now.
    await e.api.tabs.update(made[0]?.id as number, { url: 'https://else.example/' });
    e.api.fake.completeLoad(made[0]?.id as number);
    await undo(r.step);
    expect((await urls()).filter((u) => u?.includes('.example'))).toEqual([
      'https://stay.example/lisbon',
      'https://else.example/',
    ]);
    expect((await e.api.tabs.get(mine.id)).id).toBe(mine.id);
    expect(await counts()).toEqual([0, 0, 0]);
  });

  it('500 links: 50 open, and the others are handed back to go on with', async () => {
    const text = Array.from({ length: 500 }, (_, i) => `https://many.example/${i}`).join('\n');
    const start = (await urls()).length;
    const r = await run(text, 'open');
    expect((await urls()).length - start).toBe(50);
    expect(r.summary).toBe('Opened 50 pages. 450 more are still in the box');
    expect(r.rest.split('\n')).toHaveLength(450);
    expect((await run(r.rest, 'open')).rest.split('\n')).toHaveLength(400);
    expect(await e.db.pages.count()).toBe(0);
  });

  it('a worker that stopped while opening leaves a step that still closes the tabs', async () => {
    const r = await run('https://a.example/one https://b.example/two', 'open');
    // As it was written before the first tab opened.
    const row = await e.db.history.get(r.step);
    const parts = row?.parts.map((p) => {
      const { tabId: _, ...payload } = p.payload as { tabId: number };
      return { ...p, payload };
    });
    await e.db.history.update(r.step, { status: 'pending', parts: parts as never });
    await undo(r.step);
    expect((await urls()).filter((u) => u?.includes('.example'))).toEqual([]);
  });
});

describe('refusals', () => {
  it('changes nothing when a workspace of that name is about something else', async () => {
    await saveWorkspace(
      e.db,
      { name: 'Trip', color: 'blue', include: ['other'], exclude: [] },
      e.now()
    );
    const r = await run(TEXT, 'space', ['trip']);
    expect(r).toEqual({ summary: 'A workspace “Trip” exists without #trip. Use another tag.' });
    expect(await e.db.pages.count()).toBe(0);
  });

  it.each([
    [{ text: TEXT, as: 'space', tags: [] }],
    [{ text: TEXT, as: 'delete', tags: [] }],
    [{ text: TEXT, as: 'save', tags: ['a/b/c/d/e'] }],
    [{ text: 'x'.repeat(1_000_001), as: 'save', tags: [] }],
  ])('refuses %#', async (args) => {
    expect((await call('pile.do', args)).ok).toBe(false);
    expect(await e.db.pages.count()).toBe(0);
  });

  it('a text without links does nothing', async () => {
    expect(await run('nothing here', 'save')).not.toHaveProperty('step');
    expect(await e.db.history.count()).toBe(0);
  });
});
