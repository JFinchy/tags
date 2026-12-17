import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv, OTHER_BOOKMARKS } from '../../test-support/env';
import { updateSection } from '../settings';
import { ensureTaggedFolder } from '../stash/folder';
import { deleteTag, renameTag, tagPage, untagPage } from '../tags';
import { normalisedKey } from '../url-key';
import {
  applyTitleTags,
  deleteTagAndSync,
  loadScope,
  pageKeysWithTag,
  renameTagAndSync,
  syncTitlesForPages,
  untagPageAndSync,
  writeTitle,
} from './index';
import { writeSelection } from './scope';
import { TITLE_CHUNK } from './title-sync';

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.close());
const deps = () => ({ api: e.api, db: e.db, locks: e.locks });
const mk = (parentId: string, title: string, url: string) =>
  e.api.bookmarks.create({ parentId, title, url });
const key = (u: string) => normalisedKey(u);
const titleOf = async (id: string) => (await e.api.bookmarks.get(id)).title;

describe('toggling #tags in titles', () => {
  it('on then off restores the exact original titles, and touches only tagged pages', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const a = await mk(tagged, 'Alpha  page', 'https://a.test/');
    const b = await mk(tagged, 'Untagged page', 'https://b.test/');
    const c = await mk(tagged, 'Issue #482', 'https://c.test/');
    await tagPage(e.db, { url: 'https://a.test/', title: 'Alpha  page' }, ['zed', 'Abe'], e);
    await tagPage(e.db, { url: 'https://c.test/', title: 'Issue #482' }, ['2024'], e); // not representable
    await tagPage(e.db, { url: 'https://b.test/', title: 'Untagged page' }, [], e).catch(
      () => undefined
    );
    const on = await applyTitleTags(deps(), true);
    expect(on.rewritten).toBe(1);
    expect(await titleOf(a.id)).toBe('Alpha  page #Abe #zed');
    expect(await titleOf(b.id)).toBe('Untagged page');
    expect(await titleOf(c.id)).toBe('Issue #482');
    await applyTitleTags(deps(), false);
    expect(await titleOf(a.id)).toBe('Alpha  page');
    expect(await titleOf(c.id)).toBe('Issue #482');
  });

  it('turning off leaves a title that only LOOKS tagged (the page has other tags)', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const a = await mk(tagged, 'Mine #unrelated', 'https://a.test/');
    await tagPage(e.db, { url: 'https://a.test/', title: 'Mine #unrelated' }, ['other'], e);
    await applyTitleTags(deps(), false);
    expect(await titleOf(a.id)).toBe('Mine #unrelated');
  });

  it('runs in chunks and reports progress', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    for (let i = 0; i < 450; i += 1) await mk(tagged, `p${i}`, `https://p.test/${i}`);
    const seen: number[] = [];
    await applyTitleTags(deps(), true, {
      onProgress: (d) => seen.push(d),
      yieldNow: async () => undefined,
    });
    expect(seen).toEqual([200, 400, 450]);
  });
});

describe('the Tagged-tree-only guard', () => {
  it('writeTitle refuses a bookmark outside the Tagged tree, adopted or not', async () => {
    await ensureTaggedFolder(e.api, e.db);
    const mine = await e.api.bookmarks.create({ parentId: '1', title: 'Mine' });
    const n = await mk(mine.id, 'Plain', 'https://adopted.test/');
    await writeSelection(e.api, { all: true, folderIds: [] });
    const ctx = await loadScope(e.api, e.db);
    e.api.fake.clearLog();
    expect(await writeTitle(e.api, ctx, n, 'Plain #x')).toBe(false);
    expect(e.api.fake.ops().filter((o) => o === 'bookmarks.update')).toEqual([]);
    expect(await titleOf(n.id)).toBe('Plain');
  });

  it('toggle-on never retitles an adopted bookmark even when its page has tags and the URL matches a Tagged one', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const folder = await e.api.bookmarks.create({ parentId: OTHER_BOOKMARKS, title: 'Mine' });
    const theirs = await mk(folder.id, 'Same page', 'https://same.test/');
    const ours = await mk(tagged, 'Same page', 'https://same.test/');
    await writeSelection(e.api, { all: false, folderIds: [folder.id] });
    await tagPage(
      e.db,
      { url: 'https://same.test/', title: 'Same page', bookmarkId: theirs.id },
      ['t'],
      e
    );
    await updateSection(e.api, 'tags', { titleTags: true });
    await applyTitleTags(deps(), true);
    await syncTitlesForPages(deps(), [key('https://same.test/')]);
    expect(await titleOf(ours.id)).toBe('Same page #t');
    expect(await titleOf(theirs.id)).toBe('Same page');
  });
});

describe('tag changes rewrite the affected titles while the setting is on', () => {
  let bm: string;
  beforeEach(async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    bm = (await mk(tagged, 'Doc', 'https://d.test/')).id;
    await updateSection(e.api, 'tags', { titleTags: true });
    await tagPage(
      e.db,
      { url: 'https://d.test/', title: 'Doc', bookmarkId: bm },
      ['one', 'two'],
      e
    );
    await syncTitlesForPages(deps(), [key('https://d.test/')]);
  });

  it('add', async () => {
    await tagPage(e.db, { url: 'https://d.test/' }, ['three'], e);
    await syncTitlesForPages(deps(), [key('https://d.test/')]);
    expect(await titleOf(bm)).toBe('Doc #one #three #two');
  });
  it('remove', async () => {
    await untagPage(e.db, 'https://d.test/', 'one', e);
    await syncTitlesForPages(deps(), [key('https://d.test/')]);
    expect(await titleOf(bm)).toBe('Doc #two');
  });
  it('rename', async () => {
    const tag = await e.db.tags.where('key').equals('one').first();
    const keys = await pageKeysWithTag(e.db, tag?.id as string);
    await renameTag(e.db, 'one', 'uno', e);
    await syncTitlesForPages(deps(), keys);
    expect(await titleOf(bm)).toBe('Doc #two #uno');
  });
  it('delete', async () => {
    const tag = await e.db.tags.where('key').equals('two').first();
    const keys = await pageKeysWithTag(e.db, tag?.id as string);
    await deleteTag(e.db, 'two', e);
    await syncTitlesForPages(deps(), keys);
    expect(await titleOf(bm)).toBe('Doc #one');
  });
  it('does nothing when the setting is off', async () => {
    await updateSection(e.api, 'tags', { titleTags: false });
    e.api.fake.clearLog();
    await tagPage(e.db, { url: 'https://d.test/' }, ['late'], e);
    expect(await syncTitlesForPages(deps(), [key('https://d.test/')])).toBe(0);
    expect(e.api.fake.ops().filter((o) => o === 'bookmarks.update')).toEqual([]);
  });
});

describe('a bookmark that left the Tagged tree is never written (stale snapshots)', () => {
  it('writeTitle decides on the bookmark as it is now, not on the node it was handed', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const mine = await e.api.bookmarks.create({ parentId: OTHER_BOOKMARKS, title: 'Mine' });
    const n = await mk(tagged, 'Plain', 'https://moved.test/');
    const ctx = await loadScope(e.api, e.db);
    await e.api.bookmarks.move(n.id, { parentId: mine.id }); // `n` still says: parent = Tagged
    e.api.fake.clearLog();
    expect(await writeTitle(e.api, ctx, n, 'Plain #x')).toBe(false);
    expect(e.api.fake.ops().filter((o) => o === 'bookmarks.update')).toEqual([]);
    expect(await titleOf(n.id)).toBe('Plain');
  });

  it('a bookmark dragged out while applyTitleTags yields between chunks is not retitled', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const mine = await e.api.bookmarks.create({ parentId: OTHER_BOOKMARKS, title: 'Mine' });
    let last = '';
    for (let i = 0; i < TITLE_CHUNK + 5; i += 1) {
      last = (await mk(tagged, `p${i}`, `https://p.test/${i}`)).id;
    }
    await tagPage(e.db, { url: `https://p.test/${TITLE_CHUNK + 4}`, title: 'x' }, ['t'], e);
    let yields = 0;
    e.api.fake.clearLog();
    await applyTitleTags(deps(), true, {
      yieldNow: async () => {
        yields += 1;
        if (yields === 1) await e.api.bookmarks.move(last, { parentId: mine.id });
      },
    });
    expect(await titleOf(last)).toBe(`p${TITLE_CHUNK + 4}`);
    expect(e.api.fake.ops().filter((o) => o === 'bookmarks.update')).toEqual([]);
  });

  it('syncTitlesForPages skips a bookmark that is no longer inside the tree', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const mine = await e.api.bookmarks.create({ parentId: OTHER_BOOKMARKS, title: 'Mine' });
    const n = await mk(tagged, 'Plain', 'https://m.test/');
    await updateSection(e.api, 'tags', { titleTags: true });
    await tagPage(e.db, { url: 'https://m.test/', title: 'Plain', bookmarkId: n.id }, ['x'], e);
    await e.api.bookmarks.move(n.id, { parentId: mine.id });
    expect(await syncTitlesForPages(deps(), [key('https://m.test/')])).toBe(0);
    expect(await titleOf(n.id)).toBe('Plain');
  });
});

describe('titleBase: a foreign trailing hashtag is the title, not a tag', () => {
  it('on adds the tags after it; off gives back the exact title; the base is dropped', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const n = await mk(tagged, 'Cool video #shorts', 'https://v.test/');
    await tagPage(e.db, { url: 'https://v.test/', title: 'Cool video #shorts' }, ['mine'], e);
    await applyTitleTags(deps(), true);
    expect(await titleOf(n.id)).toBe('Cool video #shorts #mine');
    expect((await e.db.pages.get(key('https://v.test/')))?.titleBase).toBe('Cool video #shorts');
    await applyTitleTags(deps(), false);
    expect(await titleOf(n.id)).toBe('Cool video #shorts');
    expect((await e.db.pages.get(key('https://v.test/')))?.titleBase).toBeUndefined();
  });

  it('removing the last tag while on writes the base back; off then changes nothing', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const n = await mk(tagged, 'Cool video #shorts', 'https://v.test/');
    await updateSection(e.api, 'tags', { titleTags: true });
    await tagPage(e.db, { url: 'https://v.test/', title: 'Cool video #shorts' }, ['mine'], e);
    await syncTitlesForPages(deps(), [key('https://v.test/')]);
    await untagPageAndSync(deps(), 'https://v.test/', 'mine', e);
    expect(await titleOf(n.id)).toBe('Cool video #shorts');
    e.api.fake.clearLog();
    await applyTitleTags(deps(), false);
    expect(e.api.fake.ops().filter((o) => o === 'bookmarks.update')).toEqual([]);
  });
});

describe('untag, rename and delete keep the titles in step while the setting is on', () => {
  let bm: string;
  beforeEach(async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    bm = (await mk(tagged, 'Doc', 'https://d.test/')).id;
    await updateSection(e.api, 'tags', { titleTags: true });
    await tagPage(
      e.db,
      { url: 'https://d.test/', title: 'Doc', bookmarkId: bm },
      ['one', 'two'],
      e
    );
    await syncTitlesForPages(deps(), [key('https://d.test/')]);
  });
  it('untag', async () => {
    await untagPageAndSync(deps(), 'https://d.test/', 'one', e);
    expect(await titleOf(bm)).toBe('Doc #two');
  });
  it('rename', async () => {
    await renameTagAndSync(deps(), 'one', 'uno', e);
    expect(await titleOf(bm)).toBe('Doc #two #uno');
  });
  it('rename that merges into an existing tag', async () => {
    await renameTagAndSync(deps(), 'one', 'two', e);
    expect(await titleOf(bm)).toBe('Doc #two');
  });
  it('delete', async () => {
    await deleteTagAndSync(deps(), 'two', e);
    expect(await titleOf(bm)).toBe('Doc #one');
  });
  it('are plain no-ops on titles when the setting is off', async () => {
    await updateSection(e.api, 'tags', { titleTags: false });
    e.api.fake.clearLog();
    await untagPageAndSync(deps(), 'https://d.test/', 'one', e);
    expect(e.api.fake.ops().filter((o) => o === 'bookmarks.update')).toEqual([]);
  });
});
