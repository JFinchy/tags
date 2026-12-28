import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBeenHandlers } from '../../background/messages.been';
import { clearShortcutResult, showShortcutResult } from '../../background/shortcut-result';
import type { Tab } from '../../platform/chrome-api';
import { type Env, makeEnv } from '../../test-support/env';
import { tagPage } from '../tags/tags';
import { type BeenDeps, LONG_AGO_MS, registerBeen, savedPage } from './been';
import { hasDot, setDot } from './dot';

const PAGE = 'https://docs.example/guide?id=1';
const NOW = 1_000 * LONG_AGO_MS;
let env: Env;
let deps: BeenDeps;
let idle: () => Promise<unknown>;
let started: () => void;
let tab: Tab;

const save = (url: string, daysAgo: number) =>
  tagPage(env.db, { url, title: 'Guide' }, ['work'], { now: () => NOW - daysAgo * LONG_AGO_MS });
const go = async (url: string, id = tab.id) => {
  await env.api.tabs.update(id, { url });
  env.api.fake.completeLoad(id);
  await new Promise((r) => setTimeout(r, 5));
  await idle();
};
const dot = (id = tab.id) => hasDot(env.api, id);

beforeEach(async () => {
  env = makeEnv();
  await env.sites.ready();
  deps = { api: env.api, db: env.db, now: () => NOW, sites: env.sites };
  tab = env.api.fake.addTab({ url: 'https://start.example/', active: true });
  ({ idle } = registerBeen(deps, (listener) => {
    started = listener;
  }));
});
afterEach(() => env.close());

describe('a page saved before (tags-cxzb)', () => {
  it('gets a dot on its own tab, gone with the page', async () => {
    await save(PAGE, 3);
    await go(PAGE);
    expect(await dot()).toBe(true);
    const other = env.api.fake.addTab({ url: 'https://other.example/' });
    expect(await dot(other.id)).toBe(false);
    await go('https://docs.example/other');
    expect(await dot()).toBe(false);
  });

  it('is found with other tracking codes on either side, and not as another page', async () => {
    await save('https://news.example/story?utm_source=mail&p=2', 3);
    for (const url of [
      'https://news.example/story?p=2',
      'https://www.news.example/story?p=2&gclid=x',
    ])
      expect((await savedPage(deps, url))?.title, url).toBe('Guide');
    for (const url of ['https://news.example/story?p=3', 'https://news.example/story-2?p=2'])
      expect(await savedPage(deps, url), url).toBeUndefined();
  });

  it('says nothing of a page saved today, or open in another tab as well', async () => {
    await save(PAGE, 0.5);
    await go(PAGE);
    expect(await dot()).toBe(false);
    const again = 'https://docs.example/again';
    await save(again, 9);
    env.api.fake.addTab({ url: `${again}?utm_medium=x` });
    await go(again);
    expect(await dot()).toBe(false);
  });

  it('never marks a private site or window, and takes the dot off one that turned private', async () => {
    await save(PAGE, 3);
    env.api.fake.setIncognito(tab.id, true);
    await go(PAGE);
    expect(await dot()).toBe(false);
    env.api.fake.setIncognito(tab.id, false);
    await go('https://start.example/');
    await go(PAGE);
    const { 'been.get': get } = createBeenHandlers<BeenDeps, unknown>({
      bad: () => new Error('bad'),
      front: () => env.api.tabs.get(tab.id),
    });
    expect(await get({}, deps)).toMatchObject({ tabId: tab.id, savedAt: NOW - 3 * LONG_AGO_MS });
    await env.sites.create({ pattern: 'docs.example', private: true });
    expect(await get({}, deps)).toBeNull();
    expect(await dot()).toBe(false);
    await go('https://start.example/');
    await go(PAGE);
    expect(await dot()).toBe(false);
  });

  it('leaves the tabs Chrome brought back alone, until they go somewhere', async () => {
    await save(PAGE, 3);
    started();
    await idle();
    await go(PAGE);
    expect(await dot()).toBe(false);
    await go('https://start.example/');
    await go(PAGE);
    expect(await dot()).toBe(true);
  });

  it('gives way to the result of a shortcut, and comes back', async () => {
    await setDot(env.api, tab.id, true);
    await showShortcutResult(env.api, true, 'Saved');
    expect(await env.api.action.getBadgeText({ tabId: tab.id })).toBe('✓');
    // Also when the worker stopped in between: this is what its start runs.
    await clearShortcutResult(env.api);
    expect(await dot()).toBe(true);
    await showShortcutResult(env.api, false, 'No');
    await showShortcutResult(env.api, true, 'Yes');
    expect(await env.api.action.getBadgeText({ tabId: tab.id })).toBe('✓');
    await clearShortcutResult(env.api);
    expect(await dot()).toBe(true);
  });
});
