import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RETRIEVAL_META_KEY, readRetrievalStats } from '../domain/retrieval';
import { updateSection } from '../domain/settings';
import { tagPage } from '../domain/tags';
import { normalisedKey } from '../domain/url-key';
import type { OmniboxSuggestResult } from '../platform/chrome-api';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter } from './messages';
import { createOmniboxHandlers, type OmniboxDeps, setOmniboxDefaultSuggestion } from './omnibox';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const runtimeUrl = (path: string) => `${ORIGIN}${path}`;
const SAVED = 'https://react.dev/learn';

let env: Env;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(async () => {
  env = makeEnv();
  router = createMessageRouter(
    { api: env.api, db: env.db, mru: env.mru, sites: env.sites, locks: env.locks, now: env.now },
    { extensionId: ID, origin: ORIGIN }
  );
  await env.mru.ready;
});
afterEach(() => env.close());

function handlers(over: Partial<OmniboxDeps> = {}) {
  return createOmniboxHandlers({
    api: env.api,
    db: env.db,
    now: env.now,
    isPrivate: () => false,
    search: (input) => router.search(input),
    runtimeUrl,
    debounceMs: 0,
    ...over,
  });
}

async function savedPage(url = SAVED, title = 'Learn React') {
  await tagPage(env.db, { url, title, bookmarkId: 'bm' }, ['docs'], env);
  return normalisedKey(url);
}
const openTab = async (url: string, title: string, active = false) => {
  const tab = env.api.fake.addTab({ url, title, active });
  return tab;
};
const urls = async () =>
  (await env.api.tabs.query({})).map((t) => t.url || t.pendingUrl).filter(Boolean);
const week = async () => (await readRetrievalStats(env.db, env.now())).thisWeek;
const closeByUrl = async (url: string) => {
  for (const t of await env.api.tabs.query({})) {
    if ((t.url || t.pendingUrl) === url) await env.api.tabs.remove(t.id);
  }
};

describe('suggestions', () => {
  it('lists open tabs before saved pages, with opaque tokens', async () => {
    await savedPage();
    const tab = await openTab('https://react.dev/reference', 'React reference');
    const rows = await handlers().query('react');
    expect(rows.map((r) => r.content)).toEqual([`tab:${tab.id}`, `page:${normalisedKey(SAVED)}`]);
    expect(rows[0]?.description.replace(/<\/?match>/g, '')).toContain('React reference');
  });

  it('an empty or blank input suggests nothing', async () => {
    await openTab('https://a.test/', 'A');
    expect(await handlers().query('')).toEqual([]);
    expect(await handlers().query('   ')).toEqual([]);
  });

  it('a hostile page title is escaped in the dropdown rows', async () => {
    await openTab('https://evil.test/', '<script>alert(1)</script> & "co"');
    const [row] = await handlers().query('alert');
    expect(row?.description).toContain('&lt;script&gt;');
    expect(row?.description).not.toContain('<script>');
    expect(row?.description).toContain('&amp;');
  });

  it('is wired through the port: the fake delivers typed text to suggest, after the default suggestion is set', async () => {
    await openTab('https://react.dev/x', 'React');
    const h = handlers();
    env.api.omnibox.onInputStarted(() => h.onInputStarted());
    env.api.omnibox.onInputChanged((text, suggest) => void h.onInputChanged(text, suggest));
    const calls = await env.api.fake.omnibox.type('react');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]?.content).toMatch(/^tab:\d+$/);
    expect(env.api.fake.omnibox.defaultSuggestion).toContain('%s');
  });

  it('setOmniboxDefaultSuggestion uses the %s placeholder', () => {
    setOmniboxDefaultSuggestion(env.api);
    expect(env.api.fake.omnibox.defaultSuggestion).toBe(
      'Search open tabs and saved pages for <match>%s</match>'
    );
  });
});

describe('stale results', () => {
  it('only the latest input reaches suggest, even when an older search finishes last', async () => {
    const releases: Array<() => void> = [];
    const searched: string[] = [];
    const h = handlers({
      search: async (input) => {
        searched.push(input);
        await new Promise<void>((r) => releases.push(r));
        return router.search(input);
      },
    });
    await openTab('https://aaa.test/', 'aaa page');
    await openTab('https://bbb.test/', 'bbb page');
    const got: OmniboxSuggestResult[][] = [];
    const first = h.onInputChanged('aaa', (rows) => got.push(rows));
    const second = h.onInputChanged('bbb', (rows) => got.push(rows));
    // The newer search finishes first, then the older one.
    releases[1]?.();
    await second;
    releases[0]?.();
    await first;
    expect(searched).toEqual(['aaa', 'bbb']);
    expect(got).toHaveLength(1);
    expect(got[0]?.[0]?.description.replace(/<\/?match>/g, '')).toContain('bbb page');
  });

  it('debounces: keystrokes typed within the debounce window run one search', async () => {
    const searched: string[] = [];
    const h = handlers({
      debounceMs: 20,
      search: (input) => {
        searched.push(input);
        return router.search(input);
      },
    });
    const got: unknown[] = [];
    await Promise.all(
      ['r', 're', 'rea', 'reac', 'react'].map((t) => h.onInputChanged(t, (rows) => got.push(rows)))
    );
    expect(searched).toEqual(['react']);
    expect(got).toHaveLength(1);
  });

  it('Enter or Escape discards a search still in flight', async () => {
    let release: () => void = () => undefined;
    const h = handlers({
      search: async (input) => {
        if (input === 'slow')
          await new Promise<void>((r) => {
            release = r;
          });
        return router.search(input);
      },
    });
    await openTab('https://slow.test/', 'slow thing');
    const got: unknown[] = [];
    const pending = h.onInputChanged('slow', (rows) => got.push(rows));
    h.onInputCancelled();
    release();
    await pending;
    expect(got).toEqual([]);
  });

  it('Enter discards a search still in flight (it must not suggest after the user committed)', async () => {
    let release: () => void = () => undefined;
    const h = handlers({
      search: async (input) => {
        if (input === 'slow')
          await new Promise<void>((r) => {
            release = r;
          });
        return router.search(input);
      },
    });
    await openTab('https://slow.test/', 'slow thing');
    const got: unknown[] = [];
    const pending = h.onInputChanged('slow', (rows) => got.push(rows));
    await h.onInputEntered('zzz-no-match', 'newForegroundTab');
    release();
    await pending;
    expect(got).toEqual([]);
  });

  it('a failing search delivers nothing and does not throw', async () => {
    const reports: string[] = [];
    const h = handlers({
      search: () => Promise.reject(new Error('db closed')),
      report: (m) => reports.push(m),
    });
    const got: unknown[] = [];
    await h.onInputChanged('x', (rows) => got.push(rows));
    expect(got).toEqual([]);
    expect(reports[0]).toContain('db closed');
  });
});

describe('Enter on an opaque token', () => {
  it('a tab token activates that tab and focuses its window', async () => {
    const win2 = env.api.fake.addWindow({ focused: false });
    const [home] = await env.api.tabs.query({ windowId: win2.id });
    await env.api.tabs.update(home?.id as number, { url: 'https://other.test/' });
    const outcome = await handlers().onInputEntered(`tab:${home?.id}`, 'currentTab');
    expect(outcome).toEqual({ action: 'jumped', tabId: home?.id });
    expect((await env.api.tabs.get(home?.id as number)).active).toBe(true);
    expect((await env.api.windows.get(win2.id)).focused).toBe(true);
    expect(await week()).toBe(0); // jumping to an open tab is not a retrieval
  });

  it('an archive token reopens the page and counts one retrieval', async () => {
    const key = await savedPage();
    const outcome = await handlers().onInputEntered(`page:${key}`, 'newForegroundTab');
    expect(outcome).toMatchObject({ action: 'opened', counted: true });
    expect(await urls()).toContain(SAVED);
    expect(await week()).toBe(1);
    expect((await env.db.pages.get(key))?.retrievals).toBe(1);
  });

  it('an archive token for a page that is already open jumps instead, and counts nothing', async () => {
    const key = await savedPage();
    const open = await openTab(SAVED, 'Learn React');
    const before = (await env.api.tabs.query({})).length;
    const outcome = await handlers().onInputEntered(`page:${key}`, 'currentTab');
    expect(outcome).toEqual({ action: 'jumped', tabId: open.id });
    expect((await env.api.tabs.query({})).length).toBe(before);
    expect(await week()).toBe(0);
  });

  it('counts nothing when the retrieval counter is off', async () => {
    const key = await savedPage();
    await updateSection(env.api, 'search', { retrievalCounter: false });
    expect(await handlers().onInputEntered(`page:${key}`, 'newForegroundTab')).toMatchObject({
      action: 'opened',
      counted: false,
    });
    expect(await env.db.meta.get(RETRIEVAL_META_KEY)).toBeUndefined();
  });
});

describe('stale and forged tokens are text, never trusted', () => {
  it('a token for a tab that has since closed falls through to a search, then to the Find view', async () => {
    const gone = await openTab('https://gone.test/', 'Gone');
    await env.api.tabs.remove(gone.id);
    const before = await urls();
    const outcome = await handlers().onInputEntered(`tab:${gone.id}`, 'newForegroundTab');
    expect(outcome).toMatchObject({ action: 'find' });
    const after = await urls();
    expect(after.filter((u) => !before.includes(u))).toEqual([
      `${ORIGIN}/tagged.html#search?q=${encodeURIComponent(`tab:${gone.id}`)}`,
    ]);
  });

  it('a forged page token never opens a URL it carries or one that is not in the archive', async () => {
    await savedPage();
    const before = await urls();
    for (const forged of [
      'page:https://evil.test/steal',
      'page:javascript:alert(1)',
      'page:chrome://settings',
      'page:',
      'tab:999999',
      'tab:0',
    ]) {
      const outcome = await handlers().onInputEntered(forged, 'newForegroundTab');
      expect(outcome.action, forged).toBe('find');
    }
    const opened = (await urls()).filter((u) => !before.includes(u));
    expect(opened.every((u) => u?.startsWith(`${ORIGIN}/tagged.html#search`))).toBe(true);
    expect(opened.join()).not.toContain('https://evil.test');
    expect(await week()).toBe(0);
  });

  it('an archived record with a non-http(s) URL is not opened', async () => {
    await env.db.pages.put({
      key: 'file:///etc/passwd',
      url: 'file:///etc/passwd',
      title: 'passwd',
      tagIds: [],
      bookmarkId: 'b',
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    });
    const outcome = await handlers().onInputEntered('page:file:///etc/passwd', 'currentTab');
    expect(outcome.action).toBe('find');
    expect(await urls()).not.toContain('file:///etc/passwd');
  });
});

describe('Enter on free text', () => {
  it('opens the top result of the same query: an open tab beats the archive', async () => {
    await savedPage();
    const tab = await openTab('https://react.dev/reference', 'React reference');
    expect(await handlers().onInputEntered('react', 'currentTab')).toEqual({
      action: 'jumped',
      tabId: tab.id,
    });
  });

  it('falls to the archive when no tab matches, counting the retrieval', async () => {
    await savedPage();
    expect(await handlers().onInputEntered('learn react', 'newForegroundTab')).toMatchObject({
      action: 'opened',
      counted: true,
    });
  });

  it('with nothing found opens the Find view with the text encoded, in a new tab', async () => {
    await openTab('https://a.test/', 'something else', true);
    const text = 'a&b #c "d" ?e=1 日本語';
    const outcome = await handlers().onInputEntered(text, 'newForegroundTab');
    expect(outcome).toMatchObject({
      action: 'find',
      url: `${ORIGIN}/tagged.html#search?q=${encodeURIComponent(text)}`,
    });
    const hash = new URL((outcome as { url: string }).url).hash;
    expect(new URLSearchParams(hash.slice('#search?'.length)).get('q')).toBe(text);
  });

  it('empty text opens the Find view without a query', async () => {
    expect(await handlers().onInputEntered('   ', 'newForegroundTab')).toMatchObject({
      action: 'find',
      url: `${ORIGIN}/tagged.html#search`,
    });
  });

  it('re-aims an existing Tagged tab instead of opening a second one', async () => {
    const tagged = await openTab(`${ORIGIN}/tagged.html#shelf`, 'Tagged');
    const before = (await env.api.tabs.query({})).length;
    const outcome = await handlers().onInputEntered('nothing matches this', 'currentTab');
    expect(outcome).toMatchObject({ action: 'find', tabId: tagged.id });
    expect((await env.api.tabs.query({})).length).toBe(before);
    expect((await env.api.tabs.get(tagged.id)).pendingUrl).toContain('#search?q=nothing');
  });

  it('a mode input such as ">" has no results and opens the Find view to run it there', async () => {
    await savedPage();
    expect(await handlers().onInputEntered('>stash', 'newForegroundTab')).toMatchObject({
      action: 'find',
    });
  });
});

describe('disposition', () => {
  const NEWTAB = 'chrome://newtab/';

  it('currentTab: an archived page opens IN the current tab only when that is the new-tab page', async () => {
    const key = await savedPage();
    const [ntp] = await env.api.tabs.query({ active: true, lastFocusedWindow: true });
    expect(ntp?.url).toBe(NEWTAB);
    const before = (await env.api.tabs.query({})).length;
    const outcome = await handlers().onInputEntered(`page:${key}`, 'currentTab');
    expect(outcome).toMatchObject({ action: 'opened', tabId: ntp?.id });
    expect((await env.api.tabs.query({})).length).toBe(before);
    expect((await env.api.tabs.get(ntp?.id as number)).pendingUrl).toBe(SAVED);
  });

  it('currentTab: a page the user is on is never navigated away; a new tab opens instead', async () => {
    const key = await savedPage();
    const [current] = await env.api.tabs.query({ active: true, lastFocusedWindow: true });
    await env.api.tabs.update(current?.id as number, { url: 'https://work.test/doc' });
    env.api.fake.completeLoad(current?.id as number);
    const outcome = await handlers().onInputEntered(`page:${key}`, 'currentTab');
    expect(outcome).toMatchObject({ action: 'opened' });
    expect((outcome as { tabId: number }).tabId).not.toBe(current?.id);
    expect((await env.api.tabs.get(current?.id as number)).url).toBe('https://work.test/doc');
  });

  it.each([
    ['no-match text', 'zzz-nothing-matches'],
    ['an empty input', ''],
    ['a mode input', '>'],
  ])('currentTab: the Find view for %s opens in a NEW tab, never over the page the user is on', async (_label, text) => {
    const [current] = await env.api.tabs.query({ active: true, lastFocusedWindow: true });
    await env.api.tabs.update(current?.id as number, { url: 'https://work.test/doc' });
    env.api.fake.completeLoad(current?.id as number);
    const updates: number[] = [];
    const realUpdate = env.api.tabs.update.bind(env.api.tabs);
    env.api.tabs.update = (async (id: number, props: Parameters<typeof realUpdate>[1]) => {
      updates.push(id);
      return realUpdate(id, props);
    }) as typeof env.api.tabs.update;
    const outcome = await handlers().onInputEntered(text, 'currentTab');
    expect(outcome).toMatchObject({ action: 'find' });
    expect((outcome as { tabId: number }).tabId).not.toBe(current?.id);
    expect(updates).not.toContain(current?.id);
    expect((await env.api.tabs.get(current?.id as number)).url).toBe('https://work.test/doc');
  });

  it('currentTab: the Find view does take over the new-tab page', async () => {
    const [ntp] = await env.api.tabs.query({ active: true, lastFocusedWindow: true });
    expect(ntp?.url).toBe(NEWTAB);
    const outcome = await handlers().onInputEntered('zzz-nothing-matches', 'currentTab');
    expect(outcome).toMatchObject({ action: 'find', tabId: ntp?.id });
  });

  it('newForegroundTab: always a new active tab, even from the new-tab page', async () => {
    const key = await savedPage();
    const [ntp] = await env.api.tabs.query({ active: true, lastFocusedWindow: true });
    const outcome = (await handlers().onInputEntered(`page:${key}`, 'newForegroundTab')) as {
      tabId: number;
    };
    expect(outcome.tabId).not.toBe(ntp?.id);
    expect((await env.api.tabs.get(outcome.tabId)).active).toBe(true);
    expect((await env.api.tabs.get(ntp?.id as number)).url).toBe(NEWTAB);
  });

  it('newBackgroundTab: a new inactive tab, and the current tab stays active', async () => {
    const key = await savedPage();
    const [current] = await env.api.tabs.query({ active: true, lastFocusedWindow: true });
    const outcome = (await handlers().onInputEntered(`page:${key}`, 'newBackgroundTab')) as {
      tabId: number;
    };
    expect((await env.api.tabs.get(outcome.tabId)).active).toBe(false);
    expect((await env.api.tabs.get(current?.id as number)).active).toBe(true);
    expect(await week()).toBe(1);
  });

  it('newBackgroundTab on an open tab does nothing (it is already open; no focus change)', async () => {
    const open = await openTab('https://react.dev/reference', 'React reference');
    const [current] = await env.api.tabs.query({ active: true, lastFocusedWindow: true });
    expect(await handlers().onInputEntered(`tab:${open.id}`, 'newBackgroundTab')).toEqual({
      action: 'none',
    });
    expect((await env.api.tabs.get(current?.id as number)).active).toBe(true);
  });

  it('the Find view obeys the disposition too: background opens inactive', async () => {
    const outcome = (await handlers().onInputEntered('zzz nothing', 'newBackgroundTab')) as {
      tabId: number;
    };
    expect((await env.api.tabs.get(outcome.tabId)).active).toBe(false);
  });

  it('a retrieval is counted once per ten minutes even if Enter is pressed twice', async () => {
    const key = await savedPage();
    const h = handlers();
    await h.onInputEntered(`page:${key}`, 'newForegroundTab');
    await closeByUrl(SAVED);
    await h.onInputEntered(`page:${key}`, 'newForegroundTab');
    expect(await week()).toBe(1);
  });
});
