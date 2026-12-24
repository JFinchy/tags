import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv, OTHER_BOOKMARKS } from '../../test-support/env';
import { countWhatYouHave } from './counts';

let e: ReturnType<typeof makeEnv>;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.close());

const OWN = 'chrome-extension://tagged.test';
const count = () => countWhatYouHave({ api: e.api, db: e.db, sites: e.sites }, { ownOrigin: OWN });
const mark = (name: string, url?: string, parentId = OTHER_BOOKMARKS) =>
  e.api.bookmarks.create({ parentId, title: name, ...(url ? { url } : {}) });

describe('countWhatYouHave', () => {
  it('an empty profile is its one blank tab and nothing else', async () => {
    expect(await count()).toEqual({
      tabs: 1,
      windows: 1,
      duplicates: 0,
      bookmarks: 0,
      folders: 0,
    });
  });

  it('counts tabs, windows, extra copies, bookmarks and folders, writing nothing', async () => {
    const other = e.api.fake.addWindow({ focused: false });
    e.api.fake.addTab({ url: 'https://a.test/' });
    e.api.fake.addTab({ url: 'https://a.test/' });
    e.api.fake.addTab({ url: 'https://a.test/', windowId: other.id });
    e.api.fake.addTab({ url: 'https://a.test/#two' });
    e.api.fake.addTab({ url: `${OWN}/tagged.html#setup` });
    const f = await mark('Work');
    await mark('A', 'https://a.test/', f.id);
    await mark('B', 'https://b.test/', f.id);
    await mark('Script', 'javascript:void(0)', f.id);
    await mark('Empty');
    e.api.fake.clearLog();
    expect(await count()).toEqual({
      tabs: 6,
      windows: 2,
      duplicates: 2,
      bookmarks: 2,
      folders: 2,
    });
    expect(
      e.api.fake
        .ops()
        .filter((o) =>
          /^(tabs|windows|bookmarks|tabGroups)\.(create|update|move|remove|group)/.test(o)
        )
    ).toEqual([]);
  });

  it('never counts private windows or private sites', async () => {
    await e.sites.create({ pattern: 'secret.test', private: true });
    const hidden = e.api.fake.addWindow({ focused: false });
    const tab = e.api.fake.addTab({ url: 'https://a.test/', windowId: hidden.id });
    for (const t of await e.api.tabs.query({ windowId: hidden.id })) {
      e.api.fake.setIncognito(t.id, true);
    }
    expect(tab.windowId).toBe(hidden.id);
    e.api.fake.addTab({ url: 'https://secret.test/1' });
    e.api.fake.addTab({ url: 'https://secret.test/1' });
    await mark('S', 'https://secret.test/1');
    expect(await count()).toEqual({
      tabs: 1,
      windows: 1,
      duplicates: 0,
      bookmarks: 0,
      folders: 0,
    });
  });
});
