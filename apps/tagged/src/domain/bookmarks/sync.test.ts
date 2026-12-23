import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Env, makeEnv, OTHER_BOOKMARKS } from '../../test-support/env';
import { updateSection } from '../settings';
import { stashTabs } from '../stash';
import { ensureShelfFolder, ensureTaggedFolder } from '../stash/folder';
import { getTag, listTags, tagPage, untagPage } from '../tags';
import { applyChange, type TagChange } from '../tags/subtree';
import { normalisedKey } from '../url-key';
import { ADOPT_LOCK } from './adopt';
import { getNotice } from './notice';
import { repairTaggedFolder } from './repair';
import { writeSelection } from './scope';
import { createBookmarkSync, IMPORT_FAILSAFE_MS, subscribeBookmarkSync } from './sync';
import { applyTitleTags, syncTitlesForPages, TITLES_LOCK, untagPageAndSync } from './title-sync';

let e: Env;
let sync: ReturnType<typeof createBookmarkSync>;
let off: () => void;
let reports: string[];

beforeEach(() => {
  e = makeEnv();
  reports = [];
  sync = createBookmarkSync({
    api: e.api,
    db: e.db,
    locks: e.locks,
    now: e.now,
    sites: e.sites,
    report: (m) => reports.push(m),
    adoptRescanDelayMs: 30,
  });
  off = subscribeBookmarkSync(e.api, sync);
});
afterEach(() => {
  off();
  e.close();
  expect(reports).toEqual([]); // a handler that threw would have said so
});

const mk = (parentId: string, title: string, url?: string) =>
  e.api.bookmarks.create({ parentId, title, ...(url ? { url } : {}) });
const folder = (title: string, parentId = OTHER_BOOKMARKS) => mk(parentId, title);
const page = (key: string) => e.db.pages.get(normalisedKey(key));
const mutations = () =>
  e.api.fake
    .ops()
    .filter((o) =>
      ['bookmarks.update', 'bookmarks.move', 'bookmarks.remove', 'bookmarks.removeTree'].includes(o)
    );
const taggedFolders = async () =>
  (await e.api.bookmarks.getChildren(OTHER_BOOKMARKS)).filter((n) => n.title === 'Tagged');

describe('bookmarks of private sites get no page row', () => {
  it('neither a Tagged-tree bookmark nor an adopted one is indexed, and a hidden existing row is kept', async () => {
    await e.sites.ready();
    await e.sites.create({ pattern: 'secret.test', private: true });
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const adopted = await folder('Reading');
    await writeSelection(e.api, { all: false, folderIds: [adopted.id] });
    await sync.idle();
    await mk(tagged, 'T', 'https://secret.test/a');
    await mk(adopted.id, 'A', 'https://secret.test/b');
    const ok = await mk(adopted.id, 'Pub', 'https://public.test/');
    await sync.idle();
    expect(await page('https://secret.test/a')).toBeUndefined();
    expect(await page('https://secret.test/b')).toBeUndefined();
    expect(await page('https://public.test/')).toMatchObject({ bookmarkId: ok.id });
  });
});

describe('routing by where the bookmark is', () => {
  it('indexes a bookmark created in the Tagged tree, ignores one elsewhere, adopts one in an adopted folder', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const adopted = await folder('Reading');
    const other = await folder('Unrelated');
    await writeSelection(e.api, { all: false, folderIds: [adopted.id] });
    await sync.idle(); // the two folder creations
    const a = await mk(tagged, 'In Tagged', 'https://a.test/');
    const b = await mk(adopted.id, 'In Reading', 'https://b.test/');
    const c = await mk(other.id, 'Elsewhere', 'https://c.test/');
    await sync.idle();
    expect(await page('https://a.test/')).toMatchObject({ bookmarkId: a.id, title: 'In Tagged' });
    expect((await page('https://a.test/'))?.source).toBeUndefined();
    expect(await page('https://b.test/')).toMatchObject({ bookmarkId: b.id, source: 'adopted' });
    expect(await page('https://c.test/')).toBeUndefined();
    void c;
  });

  it('a bookmark created inside the Shelf subfolder is Tagged-tree too', async () => {
    const shelf = await ensureShelfFolder(e.api, e.db);
    const n = await mk(shelf, 'Shelved', 'https://shelved.test/');
    await sync.idle();
    expect(await page('https://shelved.test/')).toMatchObject({ bookmarkId: n.id });
  });

  it('non-http(s) bookmarks are never indexed', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    await mk(tagged, 'bookmarklet', 'javascript:alert(1)');
    await mk(tagged, 'data', 'data:text/plain,hi');
    await sync.idle();
    expect(await e.db.pages.count()).toBe(0);
  });

  it('never calls update, move or remove on a bookmark it only observes', async () => {
    const adopted = await folder('Reading');
    await writeSelection(e.api, { all: false, folderIds: [adopted.id] });
    const n = await mk(adopted.id, 'Mine', 'https://mine.test/');
    await sync.idle();
    e.api.fake.clearLog();
    await e.api.bookmarks.update(n.id, { title: 'Mine, renamed' });
    await sync.idle();
    const ops = e.api.fake.ops().filter((o) => o.startsWith('bookmarks.'));
    expect(ops).not.toContain('bookmarks.move');
    expect(ops).not.toContain('bookmarks.remove');
    // The only update is the test's own.
    expect(ops.filter((o) => o === 'bookmarks.update')).toHaveLength(1);
    expect((await page('https://mine.test/'))?.title).toBe('Mine, renamed');
  });
});

describe('removed', () => {
  it('clears the pointer but keeps a tagged record, and never deletes the tag', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const n = await mk(tagged, 'T', 'https://t.test/');
    await sync.idle();
    await tagPage(e.db, { url: 'https://t.test/' }, ['keep'], e);
    await e.api.bookmarks.remove(n.id);
    await sync.idle();
    const p = await page('https://t.test/');
    expect(p?.bookmarkId).toBeUndefined();
    expect(p?.tagIds).toHaveLength(1);
    expect((await listTags(e.db)).map((t) => t.name)).toEqual(['keep']);
  });

  it('deletes an adopted record that holds nothing, keeps one with a tag, a note or retrievals', async () => {
    const adopted = await folder('Reading');
    await writeSelection(e.api, { all: false, folderIds: [adopted.id] });
    const plain = await mk(adopted.id, 'plain', 'https://plain.test/');
    const tagged = await mk(adopted.id, 'tagged', 'https://tagged.test/');
    const noted = await mk(adopted.id, 'noted', 'https://noted.test/');
    const counted = await mk(adopted.id, 'counted', 'https://counted.test/');
    await sync.idle();
    await tagPage(e.db, { url: 'https://tagged.test/' }, ['x'], e);
    await e.db.pages.update(normalisedKey('https://noted.test/'), { note: 'remember' });
    await e.db.pages.update(normalisedKey('https://counted.test/'), { retrievals: 3 });
    for (const n of [plain, tagged, noted, counted]) await e.api.bookmarks.remove(n.id);
    await sync.idle();
    expect(await page('https://plain.test/')).toBeUndefined();
    for (const u of ['tagged', 'noted', 'counted']) {
      const p = await page(`https://${u}.test/`);
      expect(p, u).toBeDefined();
      expect(p?.bookmarkId).toBeUndefined();
    }
  });
});

describe('moved', () => {
  it('out of every scope: the pointer is cleared and the bookmark itself is left exactly where the user put it', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const away = await folder('Away');
    const n = await mk(tagged, 'T', 'https://t.test/');
    await sync.idle();
    await tagPage(e.db, { url: 'https://t.test/' }, ['x'], e);
    e.api.fake.clearLog();
    await e.api.bookmarks.move(n.id, { parentId: away.id });
    await sync.idle();
    expect((await page('https://t.test/'))?.bookmarkId).toBeUndefined();
    expect((await e.api.bookmarks.get(n.id)).parentId).toBe(away.id);
    expect(mutations()).toEqual(['bookmarks.move']); // the test's own move, nothing of ours
  });

  it('into the Tagged tree: indexed; an adopted record becomes a Tagged one', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const adopted = await folder('Reading');
    await writeSelection(e.api, { all: false, folderIds: [adopted.id] });
    const n = await mk(adopted.id, 'Page', 'https://page.test/');
    await sync.idle();
    expect((await page('https://page.test/'))?.source).toBe('adopted');
    await e.api.bookmarks.move(n.id, { parentId: tagged });
    await sync.idle();
    const p = await page('https://page.test/');
    expect(p?.source).toBeUndefined();
    expect(p?.bookmarkId).toBe(n.id);
  });

  it('a moved folder re-reconciles: a folder dragged out of an adopted folder loses its pages (or keeps tagged ones)', async () => {
    const adopted = await folder('Reading');
    const sub = await mk(adopted.id, 'Sub');
    await writeSelection(e.api, { all: false, folderIds: [adopted.id] });
    await mk(sub.id, 'Deep', 'https://deep.test/');
    await sync.reconcile();
    expect(await page('https://deep.test/')).toBeDefined();
    await e.api.bookmarks.move(sub.id, { parentId: OTHER_BOOKMARKS });
    await sync.idle();
    expect(await page('https://deep.test/')).toBeUndefined();
  });
});

describe('changed', () => {
  it('updates the record title; an adopted bookmark is renamed in our index only', async () => {
    const adopted = await folder('Reading');
    await writeSelection(e.api, { all: false, folderIds: [adopted.id] });
    const n = await mk(adopted.id, 'Old', 'https://x.test/');
    await sync.idle();
    await e.api.bookmarks.update(n.id, { title: 'New' });
    await sync.idle();
    expect((await page('https://x.test/'))?.title).toBe('New');
  });

  it('a URL edit re-keys the record, and merges into one that already exists at the new key', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const n = await mk(tagged, 'Page', 'https://old.test/');
    await sync.idle();
    await tagPage(e.db, { url: 'https://old.test/' }, ['moved-tag'], e);
    await tagPage(e.db, { url: 'https://new.test/' }, ['already'], e);
    await e.api.bookmarks.update(n.id, { url: 'https://new.test/' });
    await sync.idle();
    expect(await page('https://old.test/')).toBeUndefined();
    const merged = await page('https://new.test/');
    expect(merged?.tagIds).toHaveLength(2);
    expect(merged?.bookmarkId).toBe(n.id);
  });

  it('with the setting off, a title that ends in #tags is just a title', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const n = await mk(tagged, 'Page', 'https://p.test/');
    await sync.idle();
    await e.api.bookmarks.update(n.id, { title: 'Page #notatag' });
    await sync.idle();
    const p = await page('https://p.test/');
    expect(p?.title).toBe('Page #notatag');
    expect(p?.tagIds).toEqual([]);
  });
});

describe('#tags in titles', () => {
  beforeEach(async () => {
    await updateSection(e.api, 'tags', { titleTags: true });
  });

  it('a stash of a tagged page writes the tags into the new bookmark title, then stops (echo)', async () => {
    await tagPage(e.db, { url: 'https://s.test/', title: 'Stashed' }, ['beta', 'alpha'], e);
    const tab = e.api.fake.addTab({ url: 'https://s.test/', title: 'Stashed' });
    e.api.fake.clearLog();
    await stashTabs(e.api, e.db, [tab], { now: e.now, locks: e.locks });
    await sync.idle();
    const [bm] = await e.api.bookmarks.search({ url: 'https://s.test/' });
    expect(bm?.title).toBe('Stashed #alpha #beta');
    // One write by us. Its echo changed nothing: settle once more and count again.
    const writes = () => e.api.fake.ops().filter((o) => o === 'bookmarks.update').length;
    expect(writes()).toBe(1);
    await sync.idle();
    expect(writes()).toBe(1);
    expect(await e.db.pages.count()).toBe(1);
    expect((await page('https://s.test/'))?.title).toBe('Stashed');
  });

  it('a title edited in the bookmark manager parses back to exactly those tags; the tag entity of a dropped tag stays', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const n = await mk(tagged, 'Doc', 'https://d.test/');
    await sync.idle();
    await tagPage(e.db, { url: 'https://d.test/' }, ['one', 'two'], e);
    await syncTitlesForPages({ api: e.api, db: e.db, locks: e.locks }, [
      normalisedKey('https://d.test/'),
    ]);
    await sync.idle();
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Doc #one #two');
    e.api.fake.clearLog();
    await e.api.bookmarks.update(n.id, { title: 'Doc renamed #two #three' });
    await sync.idle();
    const p = await page('https://d.test/');
    const names = (await e.db.tags.bulkGet(p?.tagIds ?? [])).map((t) => t?.name).sort();
    expect(names).toEqual(['three', 'two']);
    expect(p?.title).toBe('Doc renamed');
    expect((await listTags(e.db)).map((t) => t.name).sort()).toEqual(['one', 'three', 'two']);
    // Canonicalised once (sorted), and that write's own echo caused nothing more.
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Doc renamed #three #two');
    const updates = e.api.fake.ops().filter((o) => o === 'bookmarks.update').length;
    expect(updates).toBe(2); // the test's edit + our canonical rewrite
  });

  const titleDeps = () => ({ api: e.api, db: e.db, locks: e.locks });
  const tagNames = async (url: string) =>
    (await e.db.tags.bulkGet((await page(url))?.tagIds ?? [])).map((t) => t?.name).sort();
  /** A Tagged-tree bookmark whose page carries `tags`, with the title written. */
  async function tagged(title: string, url: string, tags: string[]) {
    const folderId = await ensureTaggedFolder(e.api, e.db);
    const n = await mk(folderId, title, url);
    await sync.idle();
    await tagPage(e.db, { url }, tags, e);
    await syncTitlesForPages(titleDeps(), [normalisedKey(url)]);
    await sync.idle();
    return n;
  }

  it('a bookmark delivered with the same hashtag title as the stored page title still adds the tag', async () => {
    // Page record "Foo #a" with no titleBase (e.g. stashed while the setting was off).
    const at = e.now();
    await e.db.pages.put({
      key: normalisedKey('https://foo.test/'),
      url: 'https://foo.test/',
      title: 'Foo #a',
      tagIds: [],
      createdAt: at,
      updatedAt: at,
      retrievals: 0,
    });
    const tg = await ensureTaggedFolder(e.api, e.db);
    await mk(tg, 'Foo #a', 'https://foo.test/'); // e.g. delivered by Sync
    await sync.idle();
    expect(await tagNames('https://foo.test/')).toEqual(['a']);
  });

  it('re-stashing a page that already has a record keeps a hashtag title whole', async () => {
    const tab = e.api.fake.addTab({ url: 'https://re.test/', title: 'Re #x' });
    await stashTabs(e.api, e.db, [tab], { now: e.now, locks: e.locks });
    await sync.idle();
    const [bm] = await e.api.bookmarks.search({ url: 'https://re.test/' });
    await e.api.bookmarks.remove((bm as { id: string }).id);
    await sync.idle();
    const tab2 = e.api.fake.addTab({ url: 'https://re.test/', title: 'Re #x' });
    await stashTabs(e.api, e.db, [tab2], { now: e.now, locks: e.locks });
    await sync.idle();
    expect(await tagNames('https://re.test/')).toEqual([]);
  });

  it.todo(
    'a tag added by Tagged at the same moment the user retitles the bookmark is not dropped (known race, no delta merge yet)'
  );

  describe('a foreign hashtag in the base title is never a tag (created, moved and reconcile paths)', () => {
    const URL = 'https://cool.test/';
    async function stashedAndTagged() {
      const tab = e.api.fake.addTab({ url: URL, title: 'Cool video #shorts' });
      await stashTabs(e.api, e.db, [tab], { now: e.now, locks: e.locks });
      await sync.idle();
      await tagPage(e.db, { url: URL }, ['mine'], e);
      await syncTitlesForPages(titleDeps(), [normalisedKey(URL)]);
      await sync.idle();
      expect(await tagNames(URL)).toEqual(['mine']);
      const [bm] = await e.api.bookmarks.search({ url: URL });
      return bm as NonNullable<typeof bm>;
    }

    it('reconcile', async () => {
      await stashedAndTagged();
      await sync.reconcile();
      expect(await tagNames(URL)).toEqual(['mine']);
    });

    it('import begin then end', async () => {
      await stashedAndTagged();
      e.api.fake.beginBookmarkImport();
      e.api.fake.endBookmarkImport();
      await sync.idle();
      expect(await tagNames(URL)).toEqual(['mine']);
    });

    it('moved out of the tree and back', async () => {
      const bm = await stashedAndTagged();
      const out = await folder('Elsewhere');
      const inside = bm.parentId as string;
      await e.api.bookmarks.move(bm.id, { parentId: out.id });
      await sync.idle();
      await e.api.bookmarks.move(bm.id, { parentId: inside });
      await sync.idle();
      expect(await tagNames(URL)).toEqual(['mine']);
    });
  });

  it('a late echo of our own write cannot resurrect a tag that was just removed', async () => {
    const n = await tagged('Doc', 'https://d.test/', ['gone']);
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Doc #gone');
    // The tag is removed and the title rewritten ("Doc"). The stale event for our EARLIER write
    // ("Doc #gone") arrives only now: the bookmark no longer has that title, so it is ignored.
    await untagPageAndSync(titleDeps(), 'https://d.test/', 'gone', e);
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Doc');
    sync.onChanged(n.id, { title: 'Doc #gone' });
    await sync.idle();
    expect((await page('https://d.test/'))?.tagIds).toEqual([]);
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Doc');
  });

  it('an event whose title is no longer the bookmark title is ignored, whatever it says', async () => {
    const n = await tagged('Doc', 'https://d.test/', ['a']);
    e.api.fake.clearLog();
    sync.onChanged(n.id, { title: 'Doc #a #zzz' });
    await sync.idle();
    expect(await tagNames('https://d.test/')).toEqual(['a']);
    expect(e.api.fake.ops().filter((o) => o === 'bookmarks.update')).toEqual([]);
  });

  it("a stale event does not act on a newer title; that title's own event does", async () => {
    const n = await tagged('Foo', 'https://f.test/', ['a']);
    off(); // deliver the events by hand, out of band
    await e.api.bookmarks.update(n.id, { title: 'Foo #a #zzz' });
    sync.onChanged(n.id, { title: 'Foo #a' }); // arrives late: the bookmark has moved on
    await sync.idle();
    expect(await tagNames('https://f.test/')).toEqual(['a']);
    sync.onChanged(n.id, { title: 'Foo #a #zzz' });
    await sync.idle();
    expect(await tagNames('https://f.test/')).toEqual(['a', 'zzz']);
  });

  it('a user who retypes the very title we once wrote gets the tag back (no echo swallowing)', async () => {
    const n = await tagged('Foo', 'https://f.test/', ['a', 'b']);
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Foo #a #b');
    await untagPageAndSync(titleDeps(), 'https://f.test/', 'b', e);
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Foo #a');
    await sync.idle();
    await e.api.bookmarks.update(n.id, { title: 'Foo #a #b' }); // the user types it again
    await sync.idle();
    expect(await tagNames('https://f.test/')).toEqual(['a', 'b']);
  });

  it('a title with no tag tokens leaves the page tags alone (Sync from a device that stripped them)', async () => {
    const n = await tagged('Foo', 'https://f.test/', ['a', 'b']);
    await e.api.bookmarks.update(n.id, { title: 'Foo' }); // device A turned the setting off
    await sync.idle();
    expect(await tagNames('https://f.test/')).toEqual(['a', 'b']);
    expect((await page('https://f.test/'))?.title).toBe('Foo');
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Foo'); // not fought over
    await e.api.bookmarks.update(n.id, { title: 'Foo renamed' });
    await sync.idle();
    expect(await tagNames('https://f.test/')).toEqual(['a', 'b']);
    expect((await page('https://f.test/'))?.title).toBe('Foo renamed');
  });

  it('with the setting off at handling time, a tagged-looking title is just a title', async () => {
    const n = await tagged('Foo', 'https://f.test/', ['a']);
    await updateSection(e.api, 'tags', { titleTags: false });
    await e.api.bookmarks.update(n.id, { title: 'Foo #zzz' });
    await sync.idle();
    expect(await tagNames('https://f.test/')).toEqual(['a']);
  });

  it('a foreign trailing hashtag is part of the title, never a tag, and comes back exactly when the setting goes off', async () => {
    const tab = e.api.fake.addTab({ url: 'https://v.test/', title: 'Cool video #shorts' });
    await stashTabs(e.api, e.db, [tab], { now: e.now, locks: e.locks });
    await sync.idle();
    await tagPage(e.db, { url: 'https://v.test/' }, ['mine'], e);
    await syncTitlesForPages(titleDeps(), [normalisedKey('https://v.test/')]);
    await sync.idle();
    const [n] = await e.api.bookmarks.search({ url: 'https://v.test/' });
    if (!n) throw new Error('no bookmark');
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Cool video #shorts #mine');
    expect(await tagNames('https://v.test/')).toEqual(['mine']);
    // A user edit that keeps the base and adds a tag after it.
    await e.api.bookmarks.update(n.id, { title: 'Cool video #shorts #mine #extra' });
    await sync.idle();
    expect(await tagNames('https://v.test/')).toEqual(['extra', 'mine']);
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Cool video #shorts #extra #mine');
    // Removing the user's tag keeps `#shorts`.
    await e.api.bookmarks.update(n.id, { title: 'Cool video #shorts #mine' });
    await sync.idle();
    expect(await tagNames('https://v.test/')).toEqual(['mine']);
    await updateSection(e.api, 'tags', { titleTags: false }); // settings.set saves, then applies
    await applyTitleTags(titleDeps(), false);
    await sync.idle();
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Cool video #shorts');
    expect((await page('https://v.test/'))?.titleBase).toBeUndefined();
  });

  it('stashing a page whose own title ends in a hashtag does not turn it into a tag', async () => {
    const tab = e.api.fake.addTab({ url: 'https://v.test/', title: 'Cool video #shorts' });
    await stashTabs(e.api, e.db, [tab], { now: e.now, locks: e.locks });
    await sync.idle();
    expect(await tagNames('https://v.test/')).toEqual([]);
    const [bm] = await e.api.bookmarks.search({ url: 'https://v.test/' });
    expect(bm?.title).toBe('Cool video #shorts');
  });

  it('a Tagged-tree bookmark moved out of the tree while its event waits for the title lock is never retitled', async () => {
    await updateSection(e.api, 'tags', { titleTags: true });
    const folderId = await ensureTaggedFolder(e.api, e.db);
    await tagPage(e.db, { url: 'https://w.test/', title: 'W' }, ['x'], e);
    const mine = await folder('Mine');
    let release!: () => void;
    const held = e.locks.request(
      TITLES_LOCK,
      () =>
        new Promise<void>((r) => {
          release = r;
        })
    );
    const n = await mk(folderId, 'W', 'https://w.test/');
    await new Promise((r) => setTimeout(r, 20)); // the handler is now parked on the lock
    await e.api.bookmarks.move(n.id, { parentId: mine.id });
    e.api.fake.clearLog();
    release();
    await held;
    await sync.idle();
    expect((await e.api.bookmarks.get(n.id)).title).toBe('W');
    expect(e.api.fake.ops().filter((o) => o === 'bookmarks.update')).toEqual([]);
  });

  it('a title edit that changes nothing leaves the user their own formatting (no write)', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const n = await mk(tagged, 'Doc', 'https://d.test/');
    await sync.idle();
    await tagPage(e.db, { url: 'https://d.test/' }, ['a', 'b'], e);
    await syncTitlesForPages({ api: e.api, db: e.db, locks: e.locks }, [
      normalisedKey('https://d.test/'),
    ]);
    await sync.idle();
    e.api.fake.clearLog();
    await e.api.bookmarks.update(n.id, { title: 'Doc #b #a' }); // same set, other order
    await sync.idle();
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Doc #b #a');
    expect(e.api.fake.ops().filter((o) => o === 'bookmarks.update')).toHaveLength(1);
  });

  it('removing SOME tags from the title untags the page, never the tag list', async () => {
    const n = await tagged('Doc', 'https://d.test/', ['gone', 'kept']);
    await e.api.bookmarks.update(n.id, { title: 'Doc #kept' });
    await sync.idle();
    expect(await tagNames('https://d.test/')).toEqual(['kept']);
    expect((await listTags(e.db)).map((t) => t.name).sort()).toEqual(['gone', 'kept']);
  });

  it('a tag that cannot be written in a title (all digits) survives a parse-back', async () => {
    const n = await tagged('Doc', 'https://d.test/', ['2024', 'real']);
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Doc #real');
    await e.api.bookmarks.update(n.id, { title: 'Doc #other' });
    await sync.idle();
    expect(await tagNames('https://d.test/')).toEqual(['2024', 'other']);
  });

  it('an all-digit trailing token ("Issue #482") is not a tag', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const n = await mk(tagged, 'x', 'https://i.test/');
    await sync.idle();
    await e.api.bookmarks.update(n.id, { title: 'Issue #482' });
    await sync.idle();
    const p = await page('https://i.test/');
    expect(p?.title).toBe('Issue #482');
    expect(p?.tagIds).toEqual([]);
  });

  it("a bookmark CREATED with tags in its title adds them, and never removes the page's existing tags", async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    await tagPage(e.db, { url: 'https://c.test/', title: 'C' }, ['have'], e);
    await mk(tagged, 'C #new', 'https://c.test/');
    await sync.idle();
    const p = await page('https://c.test/');
    expect((await e.db.tags.bulkGet(p?.tagIds ?? [])).map((t) => t?.name).sort()).toEqual([
      'have',
      'new',
    ]);
  });

  it('never parses or retitles an adopted bookmark', async () => {
    const adopted = await folder('Reading');
    await writeSelection(e.api, { all: false, folderIds: [adopted.id] });
    const n = await mk(adopted.id, 'Mine #looks #taggy', 'https://mine.test/');
    await sync.idle();
    await tagPage(e.db, { url: 'https://mine.test/' }, ['local'], e);
    await syncTitlesForPages({ api: e.api, db: e.db, locks: e.locks }, [
      normalisedKey('https://mine.test/'),
    ]);
    await sync.idle();
    expect((await e.api.bookmarks.get(n.id)).title).toBe('Mine #looks #taggy');
    const p = await page('https://mine.test/');
    expect((await e.db.tags.bulkGet(p?.tagIds ?? [])).map((t) => t?.name)).toEqual(['local']);
    expect(e.api.fake.ops().filter((o) => o === 'bookmarks.update')).toHaveLength(0);
  });
});

describe('the Tagged folder deleted (rule 6)', () => {
  async function seedStashed(n: number) {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const ids: string[] = [];
    for (let i = 0; i < n; i += 1) {
      ids.push((await mk(tagged, `Page ${i}`, `https://p${i}.test/`)).id);
    }
    await sync.idle();
    await tagPage(e.db, { url: 'https://p0.test/' }, ['keepme'], e);
    return { tagged, ids };
  }

  it('removeTree: the folder comes back, every page gets a bookmark and a new id, one notice', async () => {
    const { tagged } = await seedStashed(3);
    await e.api.bookmarks.removeTree(tagged);
    await sync.idle();
    const folders = await taggedFolders();
    expect(folders).toHaveLength(1);
    const children = await e.api.bookmarks.getChildren(folders[0]?.id as string);
    expect(children.map((c) => c.url).sort()).toEqual([
      'https://p0.test/',
      'https://p1.test/',
      'https://p2.test/',
    ]);
    for (const c of children) {
      expect((await e.db.pages.get(normalisedKey(c.url as string)))?.bookmarkId).toBe(c.id);
    }
    expect((await getNotice(e.db))?.text).toBe(
      'Tagged folder was deleted. Recreated it with 3 pages.'
    );
    expect((await e.db.tags.toArray()).map((t) => t.name)).toEqual(['keepme']);
  });

  it('a burst (children first, then the folder) makes exactly one repair', async () => {
    const { tagged, ids } = await seedStashed(4);
    // Deliver the events as a sync would: all at once, after the deletion happened.
    off();
    e.api.fake.clearLog();
    await e.api.bookmarks.removeTree(tagged);
    for (const id of ids) sync.onRemoved(id, { parentId: tagged, index: 0 });
    sync.onRemoved(tagged, { parentId: OTHER_BOOKMARKS, index: 0 });
    sync.onRemoved(tagged, { parentId: OTHER_BOOKMARKS, index: 0 }); // and a duplicate
    await sync.idle();
    expect(await taggedFolders()).toHaveLength(1);
    const children = await e.api.bookmarks.getChildren((await taggedFolders())[0]?.id as string);
    expect(children).toHaveLength(4);
    // One folder and four pages, once: not once per event.
    expect(e.api.fake.ops().filter((o) => o === 'bookmarks.create')).toHaveLength(5);
    expect((await getNotice(e.db))?.text).toBe(
      'Tagged folder was deleted. Recreated it with 4 pages.'
    );
  });

  it('children removed one by one while the folder still exists are NOT resurrected', async () => {
    const { tagged, ids } = await seedStashed(2);
    for (const id of ids) {
      await e.api.bookmarks.remove(id);
      await sync.idle();
    }
    await e.api.bookmarks.remove(tagged); // now an empty folder
    await sync.idle();
    expect(await taggedFolders()).toHaveLength(1); // the folder itself is repaired (rule 6)
    expect(await e.api.bookmarks.getChildren((await taggedFolders())[0]?.id as string)).toEqual([]);
    expect((await getNotice(e.db))?.text).toContain('Recreated it with 0 pages');
  });

  it('repair is idempotent: running it again does nothing', async () => {
    const { tagged } = await seedStashed(2);
    await e.api.bookmarks.removeTree(tagged);
    await sync.idle();
    const creates = e.api.fake.ops().filter((o) => o === 'bookmarks.create').length;
    await sync.checkFolders();
    sync.onRemoved(tagged, { parentId: OTHER_BOOKMARKS, index: 0 });
    await sync.idle();
    expect(e.api.fake.ops().filter((o) => o === 'bookmarks.create')).toHaveLength(creates);
  });

  it('repairing the same lost folder twice, even at once, recreates once and keeps the first notice', async () => {
    const { tagged } = await seedStashed(2);
    off();
    await e.api.bookmarks.removeTree(tagged);
    e.api.fake.clearLog();
    const d = { api: e.api, db: e.db, locks: e.locks, now: e.now };
    const [a, b] = await Promise.all([
      repairTaggedFolder(d, tagged),
      repairTaggedFolder(d, tagged),
    ]);
    expect([a.status, b.status].sort()).toEqual(['noop', 'repaired']);
    expect((await repairTaggedFolder(d, tagged)).status).toBe('noop');
    expect(e.api.fake.ops().filter((o) => o === 'bookmarks.create')).toHaveLength(3);
    expect((await getNotice(e.db))?.text).toContain('with 2 pages');
  });

  it('the repair is under the stash lock (it waits for a stash that holds it)', async () => {
    const { tagged } = await seedStashed(1);
    let release!: () => void;
    const held = e.locks.request(
      'tagged-stash',
      () =>
        new Promise<void>((r) => {
          release = r;
        })
    );
    await e.api.bookmarks.removeTree(tagged);
    await new Promise((r) => setTimeout(r, 30));
    expect(await taggedFolders()).toHaveLength(0); // still waiting
    release();
    await held;
    await sync.idle();
    expect(await taggedFolders()).toHaveLength(1);
  });

  it('pages that were on the Shelf are not re-created when the whole tree goes', async () => {
    const { tagged } = await seedStashed(1);
    const shelf = await ensureShelfFolder(e.api, e.db);
    const s = await mk(shelf, 'Shelved', 'https://shelved.test/');
    await sync.idle();
    await e.db.shelfLog.put({
      id: 'log1',
      sessionId: 's',
      url: 'https://shelved.test/',
      title: 'Shelved',
      bookmarkId: s.id,
      windowId: 1,
      index: 0,
      shelvedAt: 1,
    });
    await e.api.bookmarks.removeTree(tagged);
    await sync.idle();
    const urls = (await e.api.bookmarks.getChildren((await taggedFolders())[0]?.id as string)).map(
      (c) => c.url
    );
    expect(urls).toEqual(['https://p0.test/']);
    expect((await page('https://shelved.test/'))?.bookmarkId).toBeUndefined();
  });
});

describe('the Shelf folder deleted', () => {
  it('repairs only the Shelf folder and does not recreate the pages that were in it', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    await mk(tagged, 'Kept', 'https://kept.test/');
    const shelf = await ensureShelfFolder(e.api, e.db);
    const s = await mk(shelf, 'Shelved', 'https://shelved.test/');
    await sync.idle();
    await e.db.shelfLog.put({
      id: 'log1',
      sessionId: 's',
      url: 'https://shelved.test/',
      title: 'Shelved',
      bookmarkId: s.id,
      windowId: 1,
      index: 0,
      shelvedAt: 1,
    });
    await tagPage(e.db, { url: 'https://shelved.test/' }, ['t'], e);
    await e.api.bookmarks.removeTree(shelf);
    await sync.idle();
    const children = await e.api.bookmarks.getChildren(tagged);
    expect(children.map((c) => c.title).sort()).toEqual(['Kept', 'Shelf']);
    const newShelf = children.find((c) => c.title === 'Shelf');
    expect(await e.api.bookmarks.getChildren(newShelf?.id as string)).toEqual([]);
    expect(await taggedFolders()).toHaveLength(1);
    expect((await page('https://shelved.test/'))?.bookmarkId).toBeUndefined();
    expect((await page('https://shelved.test/'))?.tagIds).toHaveLength(1); // the record and its tag stay
    expect((await getNotice(e.db))?.text).toBe('Shelf folder was deleted. Recreated it empty.');
  });
});

describe('storms', () => {
  it('during an import per-event work is suspended, then ONE reconcile indexes everything', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    await sync.idle();
    sync.stats.reconciles = 0;
    e.api.fake.beginBookmarkImport();
    for (let i = 0; i < 40; i += 1) await mk(tagged, `Imported ${i}`, `https://i${i}.test/`);
    await sync.idle();
    expect(await e.db.pages.count()).toBe(0); // nothing yet
    expect(sync.stats.droppedDuringImport).toBeGreaterThanOrEqual(40);
    e.api.fake.endBookmarkImport();
    await sync.idle();
    expect(await e.db.pages.count()).toBe(40);
    expect(sync.stats.reconciles).toBe(1);
  });

  it('an import that never ends is given up on after the fail-safe window', async () => {
    let t = 1_000;
    const own = createBookmarkSync({
      api: e.api,
      db: e.db,
      locks: e.locks,
      now: () => t,
      sites: e.sites,
      report: (m) => reports.push(m),
    });
    const tagged = await ensureTaggedFolder(e.api, e.db);
    own.onImportBegan();
    const a = await mk(tagged, 'A', 'https://a.test/');
    own.onCreated(a.id, a);
    await own.idle();
    expect(await page('https://a.test/')).toBeUndefined();
    t += IMPORT_FAILSAFE_MS + 1;
    const b = await mk(tagged, 'B', 'https://b.test/');
    own.onCreated(b.id, b);
    await own.idle();
    expect(await page('https://b.test/')).toBeDefined();
  });

  it('the fail-safe expiry reconciles: what was dropped meanwhile is indexed', async () => {
    let t = 1_000;
    const own = createBookmarkSync({
      api: e.api,
      db: e.db,
      locks: e.locks,
      now: () => t,
      sites: e.sites,
      report: (m) => reports.push(m),
    });
    const tagged = await ensureTaggedFolder(e.api, e.db);
    own.onImportBegan();
    const a = await mk(tagged, 'A', 'https://a.test/');
    own.onCreated(a.id, a);
    await own.idle();
    expect(await page('https://a.test/')).toBeUndefined();
    t += IMPORT_FAILSAFE_MS + 1;
    const b = await mk(tagged, 'B', 'https://b.test/');
    own.onCreated(b.id, b);
    await own.idle();
    expect(own.stats.reconciles).toBe(1);
    expect(await page('https://a.test/')).toMatchObject({ bookmarkId: a.id }); // dropped, now found
    expect(await page('https://b.test/')).toBeDefined();
  });

  it('a reconcile clears pointers to bookmarks deleted meanwhile, so a later repair never resurrects them', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const gone = await mk(tagged, 'Gone', 'https://gone.test/');
    const kept = await mk(tagged, 'Kept', 'https://kept.test/');
    await sync.idle();
    await tagPage(e.db, { url: 'https://gone.test/' }, ['t'], e);
    await tagPage(e.db, { url: 'https://kept.test/' }, ['t'], e);
    e.api.fake.beginBookmarkImport();
    await e.api.bookmarks.remove(gone.id); // its event is dropped
    e.api.fake.endBookmarkImport();
    await sync.idle();
    expect((await page('https://gone.test/'))?.bookmarkId).toBeUndefined();
    expect((await page('https://kept.test/'))?.bookmarkId).toBe(kept.id);
    // Now the whole folder goes: only the bookmark that still existed comes back.
    await e.api.bookmarks.removeTree(tagged);
    await sync.idle();
    const [folder] = await taggedFolders();
    const urls = (await e.api.bookmarks.getChildren(folder?.id as string)).map((c) => c.url);
    expect(urls).toEqual(['https://kept.test/']);
  });

  describe('a transient bookmarks.get failure is not "the bookmark is gone"', () => {
    /** An api whose `bookmarks.get` of `flakyId` fails with a non-not-found error while `flaky.on`. */
    const flakyApi = (flakyId: () => string | undefined) => ({
      ...e.api,
      bookmarks: {
        ...e.api.bookmarks,
        get: async (id: string) => {
          if (id === flakyId()) throw new Error('The browser is busy. Try again.');
          return e.api.bookmarks.get(id);
        },
      },
    });

    it('a reconcile detaches nothing, and reports the failure instead', async () => {
      const tagged = await ensureTaggedFolder(e.api, e.db);
      const kept = await mk(tagged, 'Kept', 'https://kept.test/');
      await sync.idle();
      await tagPage(e.db, { url: 'https://kept.test/' }, ['t'], e);
      const seen: string[] = [];
      const own = createBookmarkSync({
        api: flakyApi(() => kept.id),
        db: e.db,
        locks: e.locks,
        now: e.now,
        sites: e.sites,
        report: (m) => seen.push(m),
      });
      await own.reconcile();
      expect(seen.join('\n')).toContain('busy');
      expect((await page('https://kept.test/'))?.bookmarkId).toBe(kept.id);
    });

    it('a transient failure on the Tagged folder does not trigger a repair or a second folder', async () => {
      const tagged = await ensureTaggedFolder(e.api, e.db);
      await mk(tagged, 'Kept', 'https://kept.test/');
      await sync.idle();
      const own = createBookmarkSync({
        api: flakyApi(() => tagged),
        db: e.db,
        locks: e.locks,
        now: e.now,
        sites: e.sites,
        report: () => undefined,
      });
      await expect(own.checkFolders()).rejects.toThrow('busy');
      expect(await taggedFolders()).toHaveLength(1);
    });
  });

  it('a burst of removals under an adopted folder causes ONE rescan, under the adopt lock', async () => {
    const reading = await folder('Reading');
    const ids: string[] = [];
    for (let i = 0; i < 12; i += 1)
      ids.push((await mk(reading.id, `R${i}`, `https://r${i}.test/`)).id);
    await writeSelection(e.api, { all: false, folderIds: [reading.id] });
    await sync.reconcile();
    await sync.idle();
    // A debounce far longer than any stall between two removals, so the burst cannot split.
    off();
    sync = createBookmarkSync({
      api: e.api,
      db: e.db,
      locks: e.locks,
      now: e.now,
      sites: e.sites,
      report: (m) => reports.push(m),
      adoptRescanDelayMs: 1_000,
      adoptRescanMaxWaitMs: 60_000,
    });
    off = subscribeBookmarkSync(e.api, sync);
    let release!: () => void;
    const held = e.locks.request(
      ADOPT_LOCK,
      () =>
        new Promise<void>((r) => {
          release = r;
        })
    ); // an adopt.set is running
    const asked = vi.spyOn(e.locks, 'request');
    for (const id of ids) await e.api.bookmarks.remove(id);
    // The debounce is over once the rescan asks for the lock.
    await vi.waitFor(() => expect(asked).toHaveBeenCalledWith(ADOPT_LOCK, expect.any(Function)), {
      timeout: 4_000,
    });
    expect(sync.stats.adoptRescans).toBe(0); // waiting for adopt.set, not overlapping it
    release();
    await held;
    await sync.idle();
    expect(sync.stats.adoptRescans).toBe(1);
    expect(await e.db.pages.count()).toBe(0);
  });

  it('the rescan waits for the burst to end: each removal restarts the debounce', async () => {
    const reading = await folder('Reading');
    const ids: string[] = [];
    for (let i = 0; i < 20; i += 1)
      ids.push((await mk(reading.id, `D${i}`, `https://d${i}.test/`)).id);
    await writeSelection(e.api, { all: false, folderIds: [reading.id] });
    await sync.reconcile();
    const own = createBookmarkSync({
      api: e.api,
      db: e.db,
      locks: e.locks,
      now: e.now,
      sites: e.sites,
      report: (m) => reports.push(m),
      adoptRescanDelayMs: 250,
      adoptRescanMaxWaitMs: 60_000,
    });
    const offOwn = subscribeBookmarkSync(e.api, own);
    for (const id of ids) {
      await e.api.bookmarks.remove(id);
      await new Promise((r) => setTimeout(r, 25));
    }
    // The stream lasts longer than the 250 ms delay but has no gap that long, so nothing has run yet; after it, ONE rescan.
    expect(own.stats.adoptRescans).toBe(0);
    await own.idle();
    await sync.idle();
    expect(own.stats.adoptRescans).toBe(1);
    offOwn();
  });

  it('a steady stream of removals does not starve the rescan: it runs at the max wait, and idle() resolves', async () => {
    const reading = await folder('Reading');
    const ids: string[] = [];
    for (let i = 0; i < 30; i += 1)
      ids.push((await mk(reading.id, `R${i}`, `https://s${i}.test/`)).id);
    await writeSelection(e.api, { all: false, folderIds: [reading.id] });
    await sync.reconcile();
    const own = createBookmarkSync({
      api: e.api,
      db: e.db,
      locks: e.locks,
      now: e.now,
      sites: e.sites,
      report: (m) => reports.push(m),
      adoptRescanDelayMs: 60, // longer than the gap between removals: a pure debounce never fires
      adoptRescanMaxWaitMs: 150,
    });
    const offOwn = subscribeBookmarkSync(e.api, own);
    for (const id of ids) {
      await e.api.bookmarks.remove(id);
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(own.stats.adoptRescans).toBeGreaterThanOrEqual(2); // while the stream was still going
    await own.idle();
    await sync.idle();
    offOwn();
  });

  it('an adopted-folder event cannot repoint a stashed page, even when its Tagged bookmark is gone', async () => {
    const reading = await folder('Reading');
    await writeSelection(e.api, { all: false, folderIds: [reading.id] });
    const taggedId = await ensureTaggedFolder(e.api, e.db);
    const ours = await mk(taggedId, 'Ours', 'https://s.test/');
    await sync.idle();
    await tagPage(e.db, { url: 'https://s.test/' }, ['t'], e);
    off(); // observe nothing while the Tagged bookmark disappears: the pointer dangles
    await e.api.bookmarks.remove(ours.id);
    const theirs = await mk(reading.id, 'Theirs', 'https://s.test/');
    sync.onCreated(theirs.id, theirs);
    sync.onChanged(theirs.id, { title: 'Theirs' });
    await sync.idle();
    expect(await page('https://s.test/')).toMatchObject({ bookmarkId: ours.id, title: 'Ours' });
    expect((await page('https://s.test/'))?.source).toBeUndefined();
  });

  it('a storm of changes to one bookmark that arrive together is handled once', async () => {
    const adopted = await folder('Reading');
    await writeSelection(e.api, { all: false, folderIds: [adopted.id] });
    const n = await mk(adopted.id, 'X', 'https://x.test/');
    await sync.idle();
    const before = sync.stats.handled;
    off(); // drive the handlers by hand, all in one tick
    await e.api.bookmarks.update(n.id, { title: 'Latest' });
    for (let i = 0; i < 200; i += 1) sync.onChanged(n.id, { title: `t${i}` });
    await sync.idle();
    expect(sync.stats.handled - before).toBeLessThanOrEqual(2);
    expect((await page('https://x.test/'))?.title).toBe('Latest');
  });
});

describe('a title not yet rewritten after a tag change (M4-4)', () => {
  const tagsOn = async () =>
    (await e.db.tags.bulkGet((await page('https://doc.test/'))?.tagIds ?? [])).map((t) => t?.name);
  // A rename or delete whose title rewrite never ran (the worker died).
  const interrupted = async (change: TagChange) => {
    await updateSection(e.api, 'tags', { titleTags: true });
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const n = await mk(tagged, 'Doc', 'https://doc.test/');
    await sync.idle();
    await tagPage(e.db, { url: 'https://doc.test/' }, ['old', 'keep'], { now: e.now });
    await syncTitlesForPages({ api: e.api, db: e.db, locks: e.locks }, [
      normalisedKey('https://doc.test/'),
    ]);
    await sync.idle();
    await applyChange(e.db, change, 5, { rules: [] });
    return n;
  };
  const rename: TagChange = { op: 'rename', name: 'old', to: 'new' };
  const title = async (id: string) => (await e.api.bookmarks.get(id)).title;

  it.each([
    ['a rename', rename, ['keep', 'new']],
    ['a delete', { op: 'delete', name: 'old', scope: 'only' } as TagChange, ['keep']],
  ])('a move never brings the old tag back after %s', async (_name, change, left) => {
    const n = await interrupted(change);
    const shelf = await ensureShelfFolder(e.api, e.db);
    await e.api.bookmarks.move(n.id, { parentId: shelf });
    await sync.idle();
    expect((await tagsOn()).sort()).toEqual(left);
    expect(await getTag(e.db, 'old')).toBeUndefined();
    expect(await title(n.id)).not.toContain('#old');
  });

  it('nor does a reconcile', async () => {
    const n = await interrupted(rename);
    await sync.reconcile();
    await sync.idle();
    expect((await tagsOn()).sort()).toEqual(['keep', 'new']);
    expect(await title(n.id)).toContain('#new');
  });

  it('nor does an edit of the stale title, which still adds what was typed', async () => {
    const n = await interrupted(rename);
    await e.api.bookmarks.update(n.id, { title: 'Doc #old #keep #typed' });
    await sync.idle();
    expect((await tagsOn()).sort()).toEqual(['keep', 'new', 'typed']);
    expect(await getTag(e.db, 'old')).toBeUndefined();
  });
});
