import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildExport, importExport, resetData } from '../domain/data';
import { purgePrivateHistory } from '../domain/history/purge';
import { MAX_QUOTES } from '../domain/quotes/quotes';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { normalisedKey } from '../domain/url-key';
import type { Tab } from '../platform/chrome-api';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE } from './messages';
import { mintPopoverUrl } from './popover';

const ORIGIN = 'chrome-extension://test-ext';
const PAGE = 'https://docs.example/a';
const KEY = normalisedKey(PAGE);
const TEXT = 'It must match exactly.';
let env: Env;
let tab: Tab;
let router: ReturnType<typeof createMessageRouter>;
let sender: object;
// biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
const ask = async (op: string, args: unknown = {}): Promise<any> => {
  const r = await router.handle({ type: MESSAGE_TYPE, op, args }, sender as never);
  if (!r?.ok) throw new Error(`${op}: ${r?.error}`);
  return r.value;
};
const selected = (text: string, href = PAGE) =>
  env.api.fake.setInjectionHandler(async () => [{ result: { href, text } }]);
const quotes = async () => (await env.db.pages.get(KEY))?.quotes?.map((q) => q.text);
const over = async (t: Tab) => {
  sender = {
    id: 'test-ext',
    url: await mintPopoverUrl(env.api, t.id, 'palette', (p) => `${ORIGIN}${p}`, t.url),
    frameId: 1,
    tab: t,
  };
};

beforeEach(async () => {
  env = makeEnv();
  await env.api.storage.local.set({ [UI_NEXT_KEY]: true });
  const win = env.api.fake.addWindow({ focused: true });
  tab = env.api.fake.addTab({ windowId: win.id, url: PAGE, title: 'A page', active: true });
  await env.sites.ready();
  router = createMessageRouter(
    { api: env.api, db: env.db, mru: env.mru, locks: env.locks, now: env.now, sites: env.sites },
    { extensionId: 'test-ext', origin: ORIGIN }
  );
  env.api.fake.grantActiveTab(tab.id);
  await over(tab);
});
afterEach(() => env.close());

describe('quotes (tags-6hbg)', () => {
  it('offers the selection, saves it with the page, finds it, and does not offer it again', async () => {
    selected(`  ${TEXT} `);
    const offer = await ask('quotes.offer');
    expect(offer).toEqual({ text: TEXT, url: PAGE, title: 'A page' });
    const { step } = await ask('quotes.save', { url: PAGE, text: TEXT });
    expect(await quotes()).toEqual([TEXT]);
    expect(await ask('quotes.offer')).toBeNull();
    const found = await ask('tabs.list', { query: 'match exactly', filter: 'quotes' });
    expect(found.open).toMatchObject([{ key: KEY, quotes: 1 }]);
    expect(found.counts.quotes).toBe(1);

    // The page was not saved before: undoing leaves nothing. Redo brings both back.
    await ask('history.undo', { id: step });
    expect(await env.db.pages.get(KEY)).toBeUndefined();
    await ask('history.redo', { id: step });
    expect(await quotes()).toEqual([TEXT]);
  });

  it('undoing a quote keeps what was put on the page since', async () => {
    const { step } = await ask('quotes.save', { url: PAGE, text: TEXT });
    await ask('tabs.updateMeta', { key: KEY, url: PAGE, note: 'Mine' });
    expect(await quotes()).toEqual([TEXT]);
    await ask('history.undo', { id: step });
    expect(await env.db.pages.get(KEY)).toMatchObject({ note: 'Mine' });
    expect(await quotes()).toBeUndefined();
  });

  it('removes one, and brings it back', async () => {
    await ask('quotes.save', { url: PAGE, text: TEXT });
    await ask('quotes.save', { url: PAGE, text: 'Another.' });
    const { key, quotes: list } = await ask('quotes.list', { url: PAGE });
    expect(new Set(list.map((q: { at: number }) => q.at)).size).toBe(2);
    const { step } = await ask('quotes.remove', { key, at: list[0].at });
    expect(await quotes()).toEqual(['Another.']);
    await ask('history.undo', { id: step });
    expect(await quotes()).toEqual([TEXT, 'Another.']);
  });

  it('shows the sentence on the page it is over, and links to it from elsewhere', async () => {
    await ask('quotes.save', { url: PAGE, text: `${TEXT}\nMore.` });
    const { here, quotes: list } = await ask('quotes.list', { url: PAGE });
    expect(here).toBe(true);
    expect(list[0].link).toBe(`${PAGE}#:~:text=It%20must%20match%20exactly.,More.`);
    let looked: unknown;
    env.api.fake.setInjectionHandler(async (i) => {
      looked = [i.target.tabId, i.args];
      return [{ result: true }];
    });
    expect(await ask('quotes.open', { key: KEY, at: list[0].at })).toEqual({ found: true });
    expect(looked).toEqual([tab.id, [TEXT]]);
    await expect(ask('quotes.open', { key: KEY, at: 1 })).rejects.toThrow();

    await env.api.tabs.update(tab.id, { url: 'https://docs.example/b' });
    env.api.fake.completeLoad(tab.id);
    tab = await env.api.tabs.get(tab.id);
    await over(tab);
    expect((await ask('quotes.list', { url: PAGE })).here).toBe(false);
    await expect(ask('quotes.open', { key: KEY, at: list[0].at })).rejects.toThrow();
  });

  it('offers nothing where Chrome gives no access, or the page is another by now', async () => {
    env.api.fake.setInjectionHandler(async () => {
      throw new Error('Cannot access contents of the page.');
    });
    expect(await ask('quotes.offer')).toBeNull();
    env.api.fake.setInjectionHandler(async () => [{ result: null }]);
    expect(await ask('quotes.offer')).toBeNull();
    await expect(
      ask('quotes.save', { url: 'https://other.example/', text: 'x' })
    ).rejects.toThrow();
  });

  it('never reads or keeps anything of a private site or window', async () => {
    let read = 0;
    env.api.fake.setInjectionHandler(async () => {
      read += 1;
      return [{ result: { href: PAGE, text: TEXT } }];
    });
    env.api.fake.setIncognito(tab.id, true);
    expect(await ask('quotes.offer').catch(() => null)).toBeNull();
    env.api.fake.setIncognito(tab.id, false);
    await ask('quotes.save', { url: PAGE, text: TEXT });
    await ask('sites.markPrivate', { url: PAGE });
    expect(await ask('quotes.offer')).toBeNull();
    expect(read).toBe(0);
    await expect(ask('quotes.save', { url: PAGE, text: 'More' })).rejects.toThrow();
    expect((await ask('quotes.list', { url: PAGE })).quotes).toEqual([]);
    // As the worker does when a site turns private.
    await purgePrivateHistory(env.db, (u) => env.sites.isPrivateUrl(u));
    expect(JSON.stringify(await env.db.history.toArray())).not.toContain(TEXT);
  });

  it('is not shown, found or counted while presenting', async () => {
    await ask('quotes.save', { url: PAGE, text: TEXT });
    await ask('presenting.set', { on: true, mode: 'except', hideIds: [] });
    const { open, counts } = await ask('tabs.list', { query: 'exactly' });
    expect([open.length, counts.quotes]).toEqual([0, 0]);
    expect((await ask('tabs.list')).open[0].quotes).toBeUndefined();
    await expect(ask('quotes.list', { url: PAGE })).rejects.toThrow();
    await expect(ask('quotes.offer')).rejects.toThrow();
  });

  it('keeps a limited number for a page, and says so', async () => {
    const full = Array.from({ length: MAX_QUOTES }, (_, i) => ({ text: `q${i}`, at: i }));
    await ask('quotes.save', { url: PAGE, text: TEXT });
    await env.db.pages.update(KEY, { quotes: full });
    expect((await ask('quotes.save', { url: PAGE, text: 'More' })).summary).toMatch(/up to 50/);
    expect(await quotes()).toHaveLength(MAX_QUOTES);
  });

  it('comes back from an export, also onto a page that has others', async () => {
    await ask('quotes.save', { url: PAGE, text: TEXT });
    const deps = { api: env.api, db: env.db, locks: env.locks, now: env.now, sites: env.sites };
    const options = { now: env.now, appVersion: '1', sites: env.sites };
    const { json } = await buildExport(env.api, env.db, options);
    await resetData(deps);
    expect(await quotes()).toBeUndefined();
    await ask('quotes.save', { url: PAGE, text: 'Here first.' });
    await importExport(deps, json, { includeSettings: false });
    expect(await quotes()).toEqual(expect.arrayContaining([TEXT, 'Here first.']));
  });
});
