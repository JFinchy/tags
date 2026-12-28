import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearRetrievals, recordRetrieval } from '../domain/retrieval';
import { tagPage } from '../domain/tags/tags';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE } from './messages';

const DAY = 86_400_000;
/** Local time, as the person's week is. */
const MONDAY = new Date(2026, 11, 28, 9).getTime();
let env: Env;
let at: number;
let router: ReturnType<typeof createMessageRouter>;
// biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
const ask = async (op: string, args: unknown = {}): Promise<any> => {
  const sender = { id: 'x', url: 'chrome-extension://x/tagged.html', frameId: 0, tab: page };
  const r = await router.handle({ type: MESSAGE_TYPE, op, args }, sender as never);
  if (!r?.ok) throw new Error(`${op}: ${r?.error}`);
  return r.value;
};
let page: object;
const save = (url: string, when: number, tags = ['work']) =>
  tagPage(env.db, { url, title: url }, tags, { now: () => when });
const line = async () => (await ask('news.get')).item;

beforeEach(async () => {
  env = makeEnv();
  await env.sites.ready();
  at = MONDAY;
  page = env.api.fake.addTab({ url: 'chrome-extension://x/tagged.html', active: true });
  router = createMessageRouter(
    { api: env.api, db: env.db, mru: env.mru, locks: env.locks, now: () => at, sites: env.sites },
    { extensionId: 'x', origin: 'chrome-extension://x' }
  );
});
afterEach(() => env.close());

describe('your week (tags-olsw)', () => {
  it('on a Monday tells of the week before, from its first minute to its last', async () => {
    const start = new Date(2026, 11, 21).getTime();
    await save('https://a.example/before', start - 1);
    await save('https://a.example/first', start);
    await save('https://a.example/last', new Date(2026, 11, 28).getTime() - 1);
    await save('https://a.example/today', MONDAY - 1);
    expect(await line()).toMatchObject({
      id: 'week:2026-12-21',
      text: 'Your week: 2 pages saved.',
      go: 'week',
    });
    at = MONDAY + DAY;
    expect(await line()).toBeNull();
    expect(await ask('week.get')).toMatchObject({ ended: false, start: '2026-12-28', saved: 1 });
  });

  it('says nothing of an empty week, when it is off, or after Not now', async () => {
    expect(await line()).toBeNull();
    const { key } = await save('https://a.example/', MONDAY - 2 * DAY);
    const { id } = await line();
    await ask('settings.set', { section: 'search', patch: { weekLine: false } });
    expect(await line()).toBeNull();
    await ask('settings.set', { section: 'search', patch: { weekLine: true } });
    await ask('news.later', { id });
    expect(await line()).toBeNull();
    expect((await env.db.pages.get(key))?.key).toBe(key);
  });

  it('counts what was found again as Settings does', async () => {
    const { key } = await save('https://a.example/', MONDAY - 20 * DAY);
    const found = MONDAY - 2 * DAY;
    await recordRetrieval(env.db, key, found);
    await env.db.openings.put({ key, url: key, entries: [{ at: found }] });
    const { recent } = await ask('retrieval.stats');
    expect(await ask('week.get')).toMatchObject({
      found: recent.at(-2).count,
      saved: 0,
      paidOff: [{ key, times: 1 }],
    });
    expect((await line()).text).toBe('Your week: 1 found again.');
    await clearRetrievals(env.db);
    expect((await ask('week.get')).found).toBe(0);
  });

  it('counts only tabs that were closed for good', async () => {
    const entry = { sessionId: 's', url: 'https://a.example/', title: '', bookmarkId: '1' };
    const put = (id: string, more: object) =>
      env.db.shelfLog.put({
        id,
        ...entry,
        windowId: 1,
        index: 0,
        shelvedAt: MONDAY - DAY,
        ...more,
      });
    await put('1', {});
    await put('2', { tabCount: 4 });
    await put('3', { undoneAt: MONDAY });
    await put('4', { interrupted: true });
    expect((await ask('week.get')).closed).toBe(5);
    expect((await line()).text).toBe('Your week: 5 tabs closed for you.');
  });

  it('lists a page to read only while it was never opened', async () => {
    const urls = ['new', 'opened', 'open'].map((n) => `https://a.example/${n}`);
    for (const url of urls) {
      const { key } = await save(url, MONDAY - 9 * DAY);
      await env.db.reading.put({ key, status: 'unread', addedAt: MONDAY - 9 * DAY });
    }
    const opened = [{ at: MONDAY - DAY }];
    await env.db.openings.put({ key: urls[1] as string, url: urls[1] as string, entries: opened });
    env.api.fake.addTab({ url: urls[2] });
    const { unopened } = await ask('week.get');
    expect(unopened.map((p: { url: string }) => p.url)).toEqual([urls[0]]);
  });

  it('offers only tags nothing needs, and not one that was kept', async () => {
    const used = await save('https://a.example/', MONDAY - 9 * DAY, [
      'used',
      'lone',
      'kept',
      'space',
      'site',
      'ci/cd',
    ]);
    const tags = await env.db.tags.toArray();
    const idOf = (name: string) => tags.find((t) => t.name === name)?.id as string;
    await env.db.pages.update(used.key, { tagIds: [idOf('used'), idOf('ci/cd')] });
    await save('https://a.example/2', MONDAY - 9 * DAY, ['ci']);
    await env.db.pages.delete('https://a.example/2');
    await ask('workspaces.save', {
      name: 'W',
      color: 'blue',
      include: ['space'],
      exclude: [],
    });
    await env.sites.create({ pattern: 'b.example', defaultTags: ['site'] });
    const names = async () =>
      (await ask('week.get')).emptyTags.map((t: { name: string }) => t.name);
    expect(await names()).toEqual(['kept', 'lone']);
    await ask('week.keepTag', { id: idOf('kept') });
    expect(await names()).toEqual(['lone']);
    await expect(ask('week.keepTag', { id: 'nope' })).rejects.toThrow();
  });

  it('names and counts nothing of a private site, and is held while presenting', async () => {
    await save('https://secret.example/x', MONDAY - DAY);
    await env.sites.create({ pattern: 'secret.example', private: true });
    const week = await ask('week.get');
    expect(week.saved).toBe(0);
    expect(JSON.stringify(week)).not.toContain('secret');
    await save('https://a.example/', MONDAY - DAY);
    await ask('presenting.set', { on: true, mode: 'except', hideIds: [] });
    expect(await line()).toBeNull();
    await expect(ask('week.get')).rejects.toThrow();
  });
});

describe('key tips', () => {
  const click = async (key: string) => (await ask('tips.click', { key })).tell;
  it('tells of a key at its third click, once, also for quick clicks', async () => {
    expect(await Promise.all([click('S'), click('S'), click('X'), click('S')])).toEqual([
      false,
      false,
      false,
      true,
    ]);
    expect(await click('S')).toBe(false);
    await expect(click('https://a')).rejects.toThrow();
  });

  it('counts nothing while it is off', async () => {
    await ask('settings.set', { section: 'search', patch: { keyTips: false } });
    for (let i = 0; i < 4; i += 1) expect(await click('S')).toBe(false);
    await ask('settings.set', { section: 'search', patch: { keyTips: true } });
    expect(await click('S')).toBe(false);
  });
});
