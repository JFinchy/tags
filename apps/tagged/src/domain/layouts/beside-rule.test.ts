import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { saveSiteRule } from '../sites';
import { registerBesideRule } from './beside-rule';
import { splitIdOf } from './panes';

let e: Env;
let stop: () => void;
const app = 'http://localhost:3000/';
const docs = 'https://docs.example/api';

beforeEach(async () => {
  e = makeEnv();
  e.api.fake.setCreateSplit('ok');
  e.api.fake.enableSplitView(true);
  e.sites.subscribe();
  await e.sites.ready();
  stop = registerBesideRule(e);
});
afterEach(() => {
  stop();
  e.close();
});

const settle = () => new Promise((r) => setTimeout(r, 30));
const rule = async (extra: Record<string, unknown>) => {
  await saveSiteRule(e.api, {
    id: 'r1',
    pattern: 'docs.example',
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  });
  await settle();
};
const opener = () => e.api.fake.addTab({ url: app, active: true });
const follow = async (from: number, url: string, active = false) => {
  const tab = await e.api.tabs.create({ url, openerTabId: from, active });
  e.api.fake.completeLoad(tab.id);
  await settle();
  return e.api.tabs.get(tab.id);
};

describe('the site rule "open beside"', () => {
  it('splits a matching link next to the tab it came from', async () => {
    await rule({ openBeside: true });
    const from = opener();
    const tab = await follow(from.id, docs);
    expect(splitIdOf(tab)).toBeDefined();
    expect(splitIdOf(await e.api.tabs.get(from.id))).toBe(splitIdOf(tab));
  });

  it.each([
    ['no rule asks', async () => rule({})],
    [
      'the browser cannot split',
      async () => {
        await rule({ openBeside: true });
        e.api.fake.setCreateSplit('absent');
      },
    ],
  ])('does nothing when %s', async (_name, set) => {
    await set();
    const tab = await follow(opener().id, docs);
    expect(splitIdOf(tab)).toBeUndefined();
  });

  it('leaves a pinned opener, links within the site and background openers alone', async () => {
    await rule({ openBeside: true });
    const pinned = opener();
    await e.api.tabs.update(pinned.id, { pinned: true });
    expect(splitIdOf(await follow(pinned.id, docs))).toBeUndefined();
    const same = e.api.fake.addTab({ url: `${docs}/index`, active: true });
    expect(splitIdOf(await follow(same.id, `${docs}/two`))).toBeUndefined();
    const back = opener();
    e.api.fake.addTab({ url: 'https://elsewhere.example/', active: true });
    expect(splitIdOf(await follow(back.id, docs))).toBeUndefined();
  });

  it('looks at a tab once: a later navigation is left alone', async () => {
    await rule({ openBeside: true });
    const tab = await follow(opener().id, 'https://other.example/');
    await e.api.tabs.update(tab.id, { url: docs });
    e.api.fake.completeLoad(tab.id);
    await settle();
    expect(splitIdOf(await e.api.tabs.get(tab.id))).toBeUndefined();
  });

  it('splits a background link without taking the focus or the active tab', async () => {
    await rule({ openBeside: true });
    const from = opener();
    e.api.fake.clearLog();
    const tab = await follow(from.id, docs);
    expect(splitIdOf(tab)).toBeDefined();
    expect(tab.active).toBe(false);
    expect((await e.api.tabs.get(from.id)).active).toBe(true);
    expect(e.api.fake.ops()).not.toContain('tabs.update');
    expect(e.api.fake.ops()).not.toContain('windows.update');
  });

  it('leaves the focus alone for a link opened in front, too', async () => {
    await rule({ openBeside: true });
    const from = opener();
    e.api.fake.clearLog();
    const tab = await follow(from.id, docs, true);
    expect(splitIdOf(tab)).toBeDefined();
    expect(tab.active).toBe(true);
    expect(e.api.fake.ops()).not.toContain('windows.update');
  });
});
