import { beforeEach, describe, expect, it } from 'vitest';
import type { ChromeApi } from '../../platform/chrome-api';
import { makeShelfEnv } from '../../test-support/shelf-env';
import { stashTabs } from '../stash';
import { normalisedKey } from '../url-key';
import { createCapture, setBeforeClose } from './capture';
import { writeMeaningSettings } from './settings';
import { bumpGeneration } from './store';
import { EXCERPT_MAX } from './text';

let e: ReturnType<typeof makeShelfEnv>;
let pageText = 'Autovacuum   reclaims\n dead tuples';
let api: ChromeApi;
/** Where the tab really is when the script runs; by default where the stash list says. */
let href: string | undefined;
let duringRead: () => Promise<void> | void;
let hang = false;
let privateHost = '';

beforeEach(async () => {
  e = makeShelfEnv();
  pageText = 'Autovacuum   reclaims\n dead tuples';
  privateHost = 'secret.example';
  href = undefined;
  duringRead = () => {};
  hang = false;
  // The fake checks access as Chrome does; only the page's text is ours to add.
  api = {
    ...e.api,
    scripting: {
      ...e.api.scripting,
      executeScript: async (i) => {
        await e.api.scripting.executeScript(i);
        if (hang) await new Promise(() => {});
        await duringRead();
        const at = href ?? (await e.api.tabs.get(i.target.tabId)).url;
        return [{ result: { href: at, text: pageText } }] as never;
      },
    },
  };
  await writeMeaningSettings(api, { enabled: true, indexAll: false });
});

const capture = () =>
  createCapture({ api, db: e.db, now: e.now, isPrivate: (u) => u.includes(privateHost) });
const tab = async (url = 'https://a.example/', active = true) => {
  const t = e.api.fake.addTab({ url, active });
  e.api.fake.grantActiveTab(t.id);
  return e.api.tabs.get(t.id);
};
const stored = () => e.db.excerpts.toArray();

describe('text capture', () => {
  it('saves a cleaned excerpt of the tab a manual stash closes, before it closes', async () => {
    setBeforeClose(e.db, capture());
    const t = await tab();
    const result = await stashTabs(api, e.db, [t], { now: e.now, locks: e.locks });
    expect(result).toMatchObject({ stashed: 1, failures: [] });
    expect(await stored()).toMatchObject([
      { key: normalisedKey('https://a.example/'), text: 'Autovacuum reclaims dead tuples' },
    ]);
  });

  it('caps the length', async () => {
    pageText = 'word '.repeat(5000);
    await capture()(await tab(), 'https://a.example/', 'stash');
    expect((await stored())[0]?.text.length).toBe(EXCERPT_MAX);
  });

  it('reads nothing while the feature is off', async () => {
    await writeMeaningSettings(api, { enabled: false, indexAll: true });
    await capture()(await tab(), 'https://a.example/', 'stash');
    expect(await stored()).toEqual([]);
    expect(e.api.fake.log.filter((l) => l.op === 'scripting.executeScript')).toEqual([]);
  });

  it('never reads a private site or an incognito tab', async () => {
    await capture()(await tab('https://secret.example/'), 'https://secret.example/', 'stash');
    await capture()({ ...(await tab()), incognito: true }, 'https://a.example/', 'stash');
    expect(await stored()).toEqual([]);
    expect(e.api.fake.log.filter((l) => l.op === 'scripting.executeScript')).toEqual([]);
  });

  it('without all sites, reads only the active tab of a manual stash', async () => {
    await capture()(await tab('https://a.example/', false), 'https://a.example/', 'stash');
    await capture()(await tab('https://b.example/'), 'https://b.example/', 'shelf');
    await capture()(await tab('https://c.example/'), 'https://c.example/', 'snooze');
    expect(await stored()).toEqual([]);
  });

  it('with all sites granted reads every stashed page, until the grant is revoked', async () => {
    await writeMeaningSettings(api, { enabled: true, indexAll: true });
    e.api.fake.setPermission('<all_urls>', true);
    await capture()(await tab('https://a.example/', false), 'https://a.example/', 'shelf');
    expect(await stored()).toHaveLength(1);
    e.api.fake.setPermission('<all_urls>', false);
    await capture()(await tab('https://b.example/', false), 'https://b.example/', 'shelf');
    expect(await stored()).toHaveLength(1);
  });

  it('does not fail or hold up a stash when the page cannot be read', async () => {
    setBeforeClose(e.db, capture());
    const t = e.api.fake.addTab({ url: 'https://a.example/', active: true });
    const result = await stashTabs(api, e.db, [t], { now: e.now, locks: e.locks });
    expect(result).toMatchObject({ stashed: 1, failures: [] });
    expect(await stored()).toEqual([]);
  });

  it.each([
    ['a private site', 'https://secret.example/login'],
    ['another page', 'https://a.example/other'],
  ])('drops text read from %s the tab moved to', async (_name, moved) => {
    href = moved;
    await capture()(await tab(), 'https://a.example/', 'stash');
    expect(await stored()).toEqual([]);
  });

  it.each([
    [
      'the site turns private',
      () => {
        privateHost = 'a.example';
      },
    ],
    [
      'the feature is turned off',
      () => writeMeaningSettings(api, { enabled: false, indexAll: false }),
    ],
    ['the captured text is deleted', () => bumpGeneration(e.db)],
  ])('stores nothing if %s while the page is read', async (_name, change) => {
    duringRead = change;
    await capture()(await tab(), 'https://a.example/', 'stash');
    expect(await stored()).toEqual([]);
  });

  it('drops text whose address is private even though it files under the saved page', async () => {
    // A trailing slash is the same page key, but a rule may tell the two apart.
    privateHost = 'a.example/';
    href = 'https://a.example/';
    await capture()(await tab('https://a.example'), 'https://a.example', 'stash');
    expect(await stored()).toEqual([]);
  });

  it('waits the full time for one hung tab, not for every one after it', async () => {
    hang = true;
    const read = capture();
    const tabs = [await tab('https://a.example/1'), await tab('https://a.example/2')];
    const took = async (i: number) => {
      const started = performance.now();
      await read(tabs[i] as never, `https://a.example/${i + 1}`, 'stash');
      return performance.now() - started;
    };
    expect(await took(0)).toBeGreaterThan(1000);
    expect(await took(1)).toBeLessThan(700);
  });
});
