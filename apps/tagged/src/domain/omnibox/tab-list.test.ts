import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMessageRouter, MESSAGE_TYPE } from '../../background/messages';
import { createOmniboxHandlers } from '../../background/omnibox';
import { type Env, makeEnv } from '../../test-support/env';
import { updateLookSettings } from '../settings/look-settings';
import { UI_NEXT_KEY } from '../settings/ui-next';
import { tagPage } from '../tags';
import { normalisedKey } from '../url-key';
import { writePresentingState } from '../visibility/filter';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
let env: Env;
let router: ReturnType<typeof createMessageRouter>;

beforeEach(async () => {
  env = makeEnv();
  router = createMessageRouter(
    { api: env.api, db: env.db, mru: env.mru, sites: env.sites, locks: env.locks, now: env.now },
    { extensionId: ID, origin: ORIGIN }
  );
  await env.mru.ready;
  await env.api.storage.local.set({ [UI_NEXT_KEY]: true });
});
afterEach(() => env.close());

const bar = () =>
  createOmniboxHandlers({
    api: env.api,
    db: env.db,
    now: env.now,
    isPrivate: () => false,
    search: (input) => router.search(input),
    runtimeUrl: (path) => `${ORIGIN}${path}`,
    debounceMs: 0,
  });
const plain = async (text: string) =>
  (await bar().query(text)).map((r) => r.description.replace(/<\/?(match|url|dim)>/g, ''));
const open = (url: string, title: string, more = {}) =>
  env.api.fake.addTab({ url, title, ...more });
const save = (url: string, title: string, tags = ['x']) =>
  tagPage(env.db, { url, title, bookmarkId: title }, tags, env);
/** The first page the dialog lists for the same words. */
async function firstInDialog(query: string, sort: string) {
  const r = await router.handle(
    { type: MESSAGE_TYPE, op: 'tabs.list', args: { query, sort } },
    { id: ID, url: `${ORIGIN}/popup.html` }
  );
  if (!r?.ok) throw new Error('tabs.list');
  const { open: tabs, saved } = r.value as {
    open: Array<{ tabId: number }>;
    saved: Array<{ key: string }>;
  };
  return tabs[0] ? `tab:${tabs[0].tabId}` : saved[0] && `page:${saved[0].key}`;
}

describe('the address bar in the new interface', () => {
  it.each([
    'order',
    'name',
    'site',
    'recent',
    'space',
  ] as const)('has the same first result as the dialog, sorted by %s', async (sort) => {
    await updateLookSettings(env.api, { sort });
    open('https://b.example/', 'Zebra plan', { lastAccessed: env.now() - 5000 });
    open('https://z.example/', 'A zebra', { lastAccessed: env.now() - 9000 });
    open('https://a.example/', 'My zebra', { lastAccessed: env.now() - 1000 });
    await save('https://saved.example/', 'Saved zebra');
    for (const words of ['zebra', 'saved', 'zebra -plan', '#x', 'my zebra']) {
      const [first] = await bar().query(words);
      expect(first?.content, words).toBe(await firstInDialog(words, sort));
    }
  });

  it('finds what only the dialog looks in, such as a tag', async () => {
    const tab = open('https://a.example/', 'Plain');
    await save('https://a.example/', 'Plain', ['lisbon']);
    expect((await bar().query('lisbon'))[0]?.content).toBe(`tab:${tab.id}`);
  });

  it('never lists a private site, nor what is put away while presenting', async () => {
    await env.sites.create({ pattern: 'secret.example', private: true });
    open('https://secret.example/', 'Zebra secret');
    await save('https://other.example/', 'Zebra hidden', ['hush']);
    expect((await plain('zebra')).join()).toContain('hidden');
    expect((await plain('zebra')).join()).not.toContain('secret');
    await writePresentingState(env.api, { on: true, mode: 'only', keepId: 'w1', hideIds: [] });
    expect(await plain('zebra')).toEqual([]);
  });

  it.each([
    '&',
    '<b>',
    '"quoted"',
    '%s',
    'a%20b',
    '100%',
    'été',
    '\\',
    '(',
    '日本',
  ])('special characters are only text: %s', async (text) => {
    open('https://a.example/', `Title ${text} end`);
    const rows = await bar().query(text);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.description).not.toMatch(/<(?!\/?(match|url|dim)>)/);
  });

  it.each(['>', '> tidy', '@work', '!run', '   '])('%j is for the dialog', async (text) => {
    open('https://a.example/', 'tidy work run');
    expect(await bar().query(text)).toEqual([]);
  });

  it('Enter with nothing found opens Tagged with this search', async () => {
    const out = await bar().onInputEntered('no such & page', 'newForegroundTab');
    expect(out).toMatchObject({ action: 'find' });
    expect('url' in out && out.url).toBe(`${ORIGIN}/tagged.html#search?q=no%20such%20%26%20page`);
  });

  it('Enter goes to the open tab, or opens the saved page', async () => {
    const tab = open('https://a.example/', 'Zebra');
    await save('https://saved.example/', 'Giraffe');
    expect(await bar().onInputEntered('zebra', 'currentTab')).toEqual({
      action: 'jumped',
      tabId: tab.id,
    });
    expect(await bar().onInputEntered('giraffe', 'currentTab')).toMatchObject({ action: 'opened' });
    expect(await env.db.pages.get(normalisedKey('https://saved.example/'))).toBeDefined();
  });

  it('with the old interface it keeps the old order', async () => {
    await env.api.storage.local.set({ [UI_NEXT_KEY]: false });
    open('https://a.example/', 'Plain');
    await save('https://a.example/', 'Plain', ['lisbon']);
    open('https://b.example/', 'Zebra');
    expect(await bar().query('zebra')).toHaveLength(1);
  });
});
