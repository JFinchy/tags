import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setNotice } from '../domain/bookmarks';
import { PAUSED_KEY } from '../domain/calm/extensions';
import { CRASH_SESSION_KEY, checkAfterStart } from '../domain/context/crash';
import { readTagOffers, writeTagOffers } from '../domain/context/group-watch';
import { listLearned, recordCorrection } from '../domain/context/learned';
import { LATER_KEY } from '../domain/context/news-later';
import { saveSetup } from '../domain/onboarding/setup-state';
import { UI_MOVED_KEY, UI_NEXT_KEY } from '../domain/settings/ui-next';
import { takeSnapshot } from '../domain/snapshots';
import { BACK_BADGE_KEY } from '../domain/snooze/snooze';
import { writePresentingState } from '../domain/visibility/filter';
import { handleGroupUpdated, linkGroup } from '../domain/workspaces/links';
import { saveWorkspace } from '../domain/workspaces/store';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE } from './messages';
import { NEWS_ORDER, type NewsItem } from './messages.news';
import { mintPopoverUrl } from './popover';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const page = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 999, url: `${ORIGIN}/tagged.html` },
};
let e: Env;
let router: ReturnType<typeof createMessageRouter>;
let later = 0;

beforeEach(async () => {
  e = makeEnv();
  later = 0;
  router = createMessageRouter(
    {
      api: e.api,
      db: e.db,
      mru: e.mru,
      sites: e.sites,
      locks: e.locks,
      now: () => e.now() + later,
    },
    { extensionId: ID, origin: ORIGIN }
  );
  await e.api.storage.local.set({ [UI_NEXT_KEY]: true });
});
afterEach(() => e.close());

const send = async (op: string, args: unknown = {}, sender: unknown = page) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never);
async function value<T>(op: string, args: unknown = {}, sender: unknown = page): Promise<T> {
  const r = await send(op, args, sender);
  if (!r?.ok) throw new Error(`${op}: ${r && !r.ok ? r.error : 'none'}`);
  return r.value as T;
}
const news = async (sender?: unknown) =>
  (await value<{ item: NewsItem | null }>('news.get', {}, sender)).item;
const act = (item: NewsItem | null, sender?: unknown) =>
  value<{ summary: string; step?: string }>('news.do', { id: item?.id }, sender);
const notNow = (item: NewsItem | null, sender?: unknown) =>
  value('news.later', { id: item?.id }, sender);

async function dialog() {
  const tab = await e.api.tabs.create({ url: 'https://host.example/', active: true });
  await e.api.windows.update(tab.windowId, { focused: true });
  const url = await mintPopoverUrl(e.api, tab.id, 'palette', (p) => `${ORIGIN}${p}`);
  return { id: ID, url, frameId: 5, tab: await e.api.tabs.get(tab.id) };
}

/** As Chrome tells the worker when a person renames a group. */
async function rename(groupId: number, title: string) {
  const group = await e.api.tabGroups.update(groupId, { title });
  await handleGroupUpdated({ api: e.api, db: e.db, locks: e.locks, now: e.now } as never, group);
}

const put = {
  back: (n = 3) => e.db.meta.put({ key: BACK_BADGE_KEY, value: n }),
  notice: () => setNotice(e.db, 'Tagged folder was deleted. Made it again.', e.now()),
  setup: () => saveSetup(e.db, { status: 'active', step: 2 }),
  async tags(n = 2, tags = ['travel']) {
    const tabs = Array.from({ length: n }, (_, i) =>
      e.api.fake.addTab({ url: `https://t${i}.example/`, title: `T${i}`, active: false })
    );
    await writeTagOffers(
      e.api,
      tabs.map((t) => ({
        tabId: t.id,
        url: t.url as string,
        title: t.title as string,
        workspace: 'Trip',
        tags,
      }))
    );
    return tabs;
  },
  async learned(host = 'figma.example') {
    for (const n of [1, 2]) {
      await recordCorrection(
        e.db,
        { kind: 'group', url: `https://${host}/${n}`, value: 'Design' },
        n * 1e7
      );
    }
  },
  async renamed() {
    const w = await saveWorkspace(
      e.db,
      { name: 'Work', color: 'blue', include: ['work'], exclude: [] } as never,
      1
    );
    const tab = e.api.fake.addTab({ url: 'https://w.example/', active: false });
    const groupId = await e.api.tabs.group({ tabIds: [tab.id] });
    await linkGroup({ api: e.api, db: e.db, locks: e.locks, now: e.now } as never, w.id, groupId);
    await rename(groupId, 'Client');
    return { w, groupId };
  },
  async crash() {
    const urls = [1, 2, 3].map((i) => `https://p${i}.example/`);
    const deps = { api: e.api, db: e.db, sites: e.sites, locks: e.locks, now: e.now };
    const tabs = urls.map((url) => e.api.fake.addTab({ url }).id);
    await takeSnapshot({ ...deps, isPrivate: () => false, ready: async () => undefined }, 'manual');
    await checkAfterStart(deps);
    await e.api.storage.session.remove(CRASH_SESSION_KEY);
    await checkAfterStart(deps);
    await e.api.storage.session.remove(CRASH_SESSION_KEY);
    await e.api.tabs.remove(tabs);
    await checkAfterStart(deps);
    return urls;
  },
};

describe('one line for news', () => {
  it('nothing waiting is nothing to say', async () => {
    expect(await news()).toBeNull();
  });

  it('with many things at once it says one, in the written order, then the next', async () => {
    await put.crash();
    await put.renamed();
    await put.tags();
    await put.back();
    await put.notice();
    await put.setup();
    await put.learned();
    const seen: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const item = await news();
      if (!item) break;
      seen.push(item.kind);
      await notNow(item);
    }
    expect(seen).toEqual(['crash', 'back', 'renamed', 'notice', 'group-tags', 'setup', 'learned']);
    expect(seen).toEqual(NEWS_ORDER.filter((k) => seen.includes(k)));
    expect(await news()).toBeNull();
  });

  it('a source that fails does not hide the rest', async () => {
    await put.notice();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(e.api.storage.session, 'get').mockRejectedValueOnce(new Error('x'));
    const item = await news().catch(() => null);
    expect(item ?? (await news())).toMatchObject({ kind: 'notice' });
  });

  it('a crash: brings the tabs back, only those that are not open', async () => {
    const urls = await put.crash();
    e.api.fake.addTab({ url: urls[0] as string });
    const item = await news();
    expect(item).toMatchObject({
      text: 'Chrome closed unexpectedly. You had 2 more tabs open.',
      yes: 'Bring them back',
    });
    await act(item);
    const open = (await e.api.tabs.query({})).map((t) => t.url || t.pendingUrl);
    expect(open.filter((u) => u?.includes('//p')).sort()).toEqual(urls);
    expect(await news()).toBeNull();
  });

  it('tabs in a workspace’s group: tags them all in one step that can be taken back', async () => {
    await put.tags(2);
    const item = await news();
    expect(item?.text).toBe('2 tabs in the group Trip have no #travel tag yet.');
    const done = await act(item);
    expect(done).toMatchObject({ summary: 'Added #travel to 2 tabs.', step: expect.any(String) });
    expect((await e.db.pages.toArray()).map((p) => p.tagIds.length)).toEqual([1, 1]);
    expect(await readTagOffers(e.api)).toEqual([]);
    await value('history.undo', { id: done.step });
    expect((await e.db.pages.toArray()).flatMap((p) => p.tagIds)).toEqual([]);
  });

  it('says nothing about tabs that closed or went to another page', async () => {
    const [a, b, c] = await put.tags(3);
    await e.api.tabs.remove(a?.id as number);
    await e.api.tabs.update(b?.id as number, { url: 'https://elsewhere.example/' });
    const item = await news();
    expect(item?.text).toBe('1 tab in the group Trip has no #travel tag yet.');
    await e.api.tabs.remove(c?.id as number);
    expect((await act(item)).summary).toMatch(/no longer there/);
    expect(await news()).toBeNull();
    expect(await e.db.pages.count()).toBe(0);
  });

  it('a renamed group: the workspace takes the name, and the question is over', async () => {
    const { w } = await put.renamed();
    const item = await news();
    expect(item?.text).toBe('You renamed the tab group Work to Client. Rename the workspace too?');
    await act(item);
    expect((await e.db.workspaces.get(w.id))?.name).toBe('Client');
    expect(await news()).toBeNull();
  });

  it('“Not now” holds for that name only: another new name is asked about', async () => {
    const { w, groupId } = await put.renamed();
    await notNow(await news());
    expect(await news()).toBeNull();
    expect((await e.db.workspaces.get(w.id))?.name).toBe('Work');
    await rename(groupId, 'Customer');
    expect((await news())?.text).toContain('to Customer');
  });

  it('a habit: yes makes the rule; “Not now” leaves it in Learned habits', async () => {
    await put.learned();
    await notNow(await news());
    expect(await news()).toBeNull();
    expect((await listLearned(e.db))[0]?.status).toBe('offered');
    await put.learned('other.example');
    const item = await news();
    expect(item?.text).toBe('You often move other.example pages to the group Design.');
    await act(item);
    expect((await listLearned(e.db)).filter((r) => r.status === 'accepted')).toHaveLength(1);
  });

  it('tabs back from snooze: said until dismissed, and again when more come back', async () => {
    await put.back(1);
    expect(await news()).toMatchObject({ text: '1 tab is back from snooze.' });
    const item = await news();
    expect(item?.yes).toBeUndefined();
    await notNow(item);
    expect(await news()).toBeNull();
    await put.back(1);
    expect(await news()).toMatchObject({ kind: 'back' });
  });

  it('extensions left off: “Not now” holds a day, not forever', async () => {
    await e.api.storage.local.set({ [PAUSED_KEY]: ['ext-a'] });
    const item = await news();
    expect(item?.text).toMatch(/still off/);
    await notNow(item);
    expect(await news()).toBeNull();
    later = 25 * 3_600_000;
    expect(await news()).toMatchObject({ kind: 'paused' });
  });

  it('an unfinished setup leads there; “Not now” ends it, as in the old interface', async () => {
    await put.setup();
    const item = await news();
    expect(item).toMatchObject({ go: 'setup', yes: 'Go on with setup' });
    await notNow(item);
    expect(await value('setup.state')).toMatchObject({ status: 'done' });
  });

  it('never names a private site', async () => {
    await put.tags();
    await put.learned('secret.example');
    await e.sites.create({ pattern: 'secret.example', private: true });
    await e.sites.create({ pattern: 't0.example', private: true });
    await e.sites.create({ pattern: 't1.example', private: true });
    expect(await news()).toBeNull();
  });

  it('while presenting it says only what names nothing', async () => {
    await put.notice();
    await put.renamed();
    await writePresentingState(e.api, { on: true, mode: 'only', keepId: 'w', hideIds: [] });
    expect(await news()).toBeNull();
    await put.back();
    expect(await news()).toMatchObject({ kind: 'back' });
  });

  it('the dialog may rename and put off; the rest it sends to the full page', async () => {
    const over = await dialog();
    await put.tags();
    const tags = await news(over);
    expect(tags).toMatchObject({ kind: 'group-tags', full: true });
    expect(await send('news.do', { id: tags?.id }, over)).toMatchObject({ ok: false });
    expect(await e.db.pages.count()).toBe(0);
    await notNow(tags, over);
    const { w } = await put.renamed();
    const renamed = await news(over);
    expect(renamed).toMatchObject({ kind: 'renamed' });
    expect(renamed?.full).toBeUndefined();
    await act(renamed, over);
    expect((await e.db.workspaces.get(w.id))?.name).toBe('Client');
  });

  it.each([
    {},
    { id: 'nope' },
    { id: 'crashed' },
    { id: 5 },
    { id: '__proto__' },
    { id: 'setup', x: 1 },
  ])('refuses %j', async (args) => {
    expect(await send('news.do', args)).toMatchObject({ ok: false });
    expect(await send('news.later', args)).toMatchObject({ ok: false });
  });

  it('remembers a limited number, the newest', async () => {
    const old = Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [`learned:${i}`, { at: i }])
    );
    await e.db.meta.put({ key: LATER_KEY, value: old });
    await put.learned();
    await notNow(await news());
    const kept = (await e.db.meta.get(LATER_KEY))?.value as Record<string, unknown>;
    expect(Object.keys(kept)).toHaveLength(200);
    expect(kept['learned:0']).toBeUndefined();
    expect(await news()).toBeNull();
  });
});

describe('what moved where', () => {
  const moved = (v: unknown) => e.api.storage.local.set({ [UI_MOVED_KEY]: v });

  it('is said once to a person who knew the old interface, in the dialog as well', async () => {
    await moved(true);
    const item = await news(await dialog());
    expect(item).toMatchObject({ kind: 'moved', id: 'moved' });
    expect(item?.yes).toBeUndefined();
    await notNow(item);
    expect(await news()).toBeNull();
    expect((await e.api.storage.local.get(UI_MOVED_KEY))[UI_MOVED_KEY]).toBe(false);
  });

  it.each([undefined, false, 'true', 1])('is not said when the note is %j', async (v) => {
    if (v !== undefined) await moved(v);
    expect(await news()).toBeNull();
  });

  it('waits behind tabs that could be lost', async () => {
    await moved(true);
    await put.crash();
    expect((await news())?.kind).toBe('crash');
  });
});
