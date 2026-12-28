import { afterEach, beforeEach, expect, it } from 'vitest';
import { DAY_LEFT_KEY, readLeft } from '../domain/day/left';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { purgePrivateState } from '../domain/sites';
import { setCommitPolls } from '../domain/snapshots';
import { writePresentingState } from '../domain/visibility/filter';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE } from './messages';
import type { DayMessages } from './messages.day';
import type { NewsItem } from './messages.news';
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
let now: number;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(async () => {
  e = makeEnv();
  now = new Date(2026, 11, 24, 17, 45).getTime();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: () => now },
    { extensionId: ID, origin: ORIGIN }
  );
  await e.api.storage.local.set({ [UI_NEXT_KEY]: true });
});
afterEach(() => e.close());

const send = (op: string, args: unknown = {}, sender: unknown = page) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never);
async function value<K extends keyof DayMessages>(op: K, args: unknown = {}, sender?: unknown) {
  const r = await send(op, args, sender);
  if (!r?.ok) throw new Error(`${op}: ${r && !r.ok ? r.error : 'none'}`);
  return r.value as DayMessages[K]['result'];
}
function open(url: string, more: Parameters<Env['api']['fake']['addTab']>[0] = {}) {
  const tab = e.api.fake.addTab({ url, title: url.slice(8), active: false, ...more });
  e.api.fake.setLastAccessed(tab.id, now - 60_000);
  return tab;
}

it('gives the day as text, and nothing about it while presenting', async () => {
  open('https://docs.example/a');
  await e.sites.ready();
  await e.sites.create({ pattern: 'bank.example', private: true });
  open('https://bank.example/account');
  expect(await value('day.today')).toEqual({
    text: 'Read\n- docs.example/a',
    withLinks: 'Read\n- docs.example/a (https://docs.example/a)',
    pages: 1,
  });
  expect(await send('day.today', { links: true })).toMatchObject({ ok: false });
  await writePresentingState(e.api, { on: true, mode: 'except', hideIds: [] });
  expect(await send('day.today')).toEqual({ ok: false, error: 'presenting' });
});

async function dialog(more: Parameters<Env['api']['fake']['addTab']>[0] = {}) {
  const tab = open('https://host.example/', { active: true, ...more });
  await e.api.windows.update(tab.windowId, { focused: true });
  const url = await mintPopoverUrl(e.api, tab.id, 'palette', (p) => `${ORIGIN}${p}`);
  return { id: ID, url, frameId: 5, tab: await e.api.tabs.get(tab.id) };
}
const urls = async () => (await e.api.tabs.query({})).map((t) => t.url || t.pendingUrl || '');
const news = async (sender?: unknown) =>
  ((await send('news.get', {}, sender)) as { value: { item: NewsItem | null } }).value.item;
const act = async (op: 'news.do' | 'news.later', item: NewsItem | null) =>
  ((await send(op, { id: item?.id })) as { value: { summary?: string; step?: string } }).value;
const at = (day: number, hours: number, minutes = 0) =>
  new Date(2026, 11, day, hours, minutes).getTime();

it('plans what it then does, and one Undo from History takes all of it back', async () => {
  open('https://a.example/');
  open('https://b.example/', { pinned: true });
  expect(await value('day.plan')).toMatchObject({
    tabs: 1,
    stays: '1 tab stays: pinned.',
    pages: 2,
    remindAt: 'never',
  });
  const { summary, step } = await value('day.end', { note: '  the\n bug ', close: true });
  expect(summary).toBe('Wrapped up: 1 tab saved and closed, note kept.');
  expect((await readLeft(e.db))?.note).toBe('the bug');
  expect(await urls()).not.toContain('https://a.example/');
  expect(await send('history.undo', { id: step })).toMatchObject({ ok: true });
  expect(await urls()).toContain('https://a.example/');
});

it('when the page under the dialog closes, the full page says what was done', async () => {
  const from = await dialog();
  const { step } = await value('day.end', { note: '', close: true, copied: false }, from);
  const left = await urls();
  expect(left).not.toContain('https://host.example/');
  expect(left.some((u) => u.endsWith(`#day?step=${step}&copied=no`))).toBe(true);
});

it('refuses what it does not know, a private window, and while presenting', async () => {
  open('https://a.example/');
  for (const args of [
    {},
    { note: 1, close: true },
    { note: '', close: 'yes' },
    { note: 'x'.repeat(301), close: true },
    { note: '', close: true, more: 1 },
  ]) {
    expect(await send('day.end', args)).toMatchObject({ ok: false });
  }
  expect(await send('day.remind', { at: '03:00' })).toMatchObject({ ok: false });
  const from = await dialog();
  e.api.fake.setIncognito(from.tab.id, true);
  expect(await send('day.end', { note: 'x', close: true }, from)).toMatchObject({ ok: false });
  await writePresentingState(e.api, { on: true, mode: 'except', hideIds: [] });
  for (const op of ['day.plan', 'day.end']) {
    expect(await send(op, op === 'day.end' ? { note: '', close: true } : {})).toEqual({
      ok: false,
      error: 'presenting',
    });
  }
  expect(await urls()).toContain('https://a.example/');
  expect(await e.db.meta.get(DAY_LEFT_KEY)).toBeUndefined();
});

it('reminds only when asked to, from the chosen time until the day turns', async () => {
  now = at(24, 23);
  expect(await news()).toBeNull();
  await value('day.remind', { at: '17:30' });
  for (const [time, shown] of [
    [at(24, 17, 29), false],
    [at(24, 17, 30), true],
    [at(25, 1), true],
    [at(25, 4), false],
  ] as const) {
    now = time;
    expect((await news())?.kind).toBe(shown ? 'remind' : undefined);
  }
  now = at(24, 18);
  expect(await news()).toMatchObject({ go: 'day', yes: 'End of day' });
  await act('news.later', await news());
  expect(await news()).toBeNull();
  now = at(25, 18);
  expect((await news())?.kind).toBe('remind');
  await value('day.end', { note: '', close: false });
  expect(await news()).toBeNull();
});

it('offers the tabs the next morning; each answer has its Undo, which offers them again', async () => {
  setCommitPolls(0);
  try {
    open('https://a.example/');
    await value('day.end', { note: 'here', close: true });
    now = at(25, 9);
    const offer = await news(await dialog());
    expect(offer).toMatchObject({
      kind: 'morning',
      lead: 'Good morning.',
      yes: 'Bring back 1 tab',
      no: 'Start fresh',
    });
    const fresh = await act('news.later', offer);
    expect(fresh.summary).toBe('Starting fresh. 1 page from yesterday stays saved.');
    expect(await news()).toBeNull();
    await send('history.undo', { id: fresh.step });
    const back = await act('news.do', await news());
    expect(back).toMatchObject({ summary: 'Opened 1 tab.', step: expect.any(String) });
    expect(await urls()).toContain('https://a.example/');
  } finally {
    setCommitPolls(50);
  }
});

it('forgets a page of the last day when its site turns private', async () => {
  open('https://a.example/');
  open('https://bank.example/account');
  await value('day.end', { note: '', close: true });
  await e.sites.ready();
  await e.sites.create({ pattern: 'bank.example', private: true });
  await purgePrivateState(e);
  expect(JSON.stringify(await readLeft(e.db))).not.toContain('bank');
});
