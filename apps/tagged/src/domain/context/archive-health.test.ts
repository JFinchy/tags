import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv, OTHER_BOOKMARKS } from '../../test-support/env';
import type { PageMeta } from '../db';
import { ensureTaggedFolder } from '../stash/folder';
import { tagPage } from '../tags';
import { repairDanglingTags } from '../tags/finish';
import { applyChange, type TagChange, undoChange } from '../tags/subtree';
import { normalisedKey } from '../url-key';
import { checkLinks, isLocalHost, LINK_BATCH, type LinkDeps } from './dead-links';
import {
  findDuplicatePages,
  type HealthDeps,
  looseKey,
  mergeDuplicates,
  readMergeUndos,
  undoMerge,
} from './duplicates';

let e: ReturnType<typeof makeEnv>;
let deps: HealthDeps;
const isPrivate = (url: string) => url.includes('secret.example');

beforeEach(async () => {
  e = makeEnv();
  deps = { api: e.api, db: e.db, locks: e.locks, now: e.now, isPrivate };
});
afterEach(() => e.close());

/** A saved page with a bookmark in `folder` (default: the Tagged folder). */
async function saved(url: string, tags: string[], note?: string, folder?: string) {
  const parentId = folder ?? (await ensureTaggedFolder(e.api, e.db));
  const b = await e.api.bookmarks.create({ parentId, title: url, url });
  await tagPage(e.db, { url, bookmarkId: b.id }, tags, { now: e.now });
  if (note) await e.db.pages.update(normalisedKey(url), { note });
  return b.id;
}
const page = (url: string) => e.db.pages.get(normalisedKey(url)) as Promise<PageMeta>;
const exists = (id: string) =>
  e.api.bookmarks.get(id).then(
    () => true,
    () => false
  );
const tagNames = async (p: PageMeta) =>
  (await e.db.tags.bulkGet(p.tagIds)).map((t) => t?.name).sort();
const A = 'https://a.example/doc';
const B = 'http://www.a.example/doc/?utm_source=x';

describe('duplicate saved pages', () => {
  it('matches only http/https, www, slash and tracking differences', () => {
    expect(looseKey(A)).toBe(looseKey(B));
    expect(looseKey('https://a.example/doc?id=1')).not.toBe(looseKey('https://a.example/doc?id=2'));
    expect(looseKey('https://a.example/#/x')).not.toBe(looseKey('https://a.example/#/y'));
  });

  it('merging keeps every tag and note, one bookmark, and undo brings both back', async () => {
    const keptId = await saved(A, ['one'], 'first note');
    const goneId = await saved(B, ['two'], 'second note');
    const [group] = await findDuplicatePages(deps);
    expect(group).toHaveLength(2);
    const r = await mergeDuplicates(
      deps,
      (group as PageMeta[]).map((p) => p.key)
    );
    expect(r.status).toBe('merged');
    expect(await e.db.pages.count()).toBe(1);
    const merged = await page(A);
    expect(await tagNames(merged)).toEqual(['one', 'two']);
    expect(merged.note).toBe('first note\n\nsecond note');
    expect(merged.bookmarkId).toBe(keptId);
    expect(await exists(keptId)).toBe(true);
    expect(await exists(goneId)).toBe(false);

    await undoMerge(deps, (r as { undoId: string }).undoId);
    expect((await page(A)).note).toBe('first note');
    const back = await page(B);
    expect(back.note).toBe('second note');
    expect(await tagNames(back)).toEqual(['two']);
    expect((await e.api.bookmarks.get(back.bookmarkId as string)).url).toBe(B);
    expect(await readMergeUndos(e.db)).toEqual([]);
  });

  describe('a tag change between a merge and its Undo', () => {
    const merge = async () => {
      const r = await mergeDuplicates(deps, [A, B].map(normalisedKey));
      return (r as { undoId: string }).undoId;
    };
    const change = (c: TagChange) => applyChange(e.db, c, e.now(), { rules: [] });
    const gone: TagChange = { op: 'delete', name: 'two', scope: 'only' };
    const into: TagChange = { op: 'rename', name: 'two', to: 'one' };
    beforeEach(async () => {
      await saved(A, ['one']);
      await saved(B, ['two']);
    });

    it.each([gone, into])('$op: the page comes back without the old id', async (c) => {
      const id = await merge();
      await change(c);
      await undoMerge(deps, id);
      expect(await repairDanglingTags(e.db, e.now())).toBe(0);
      expect(await tagNames(await page(B))).toEqual(c === into ? ['one'] : []);
      expect((await e.db.tags.toArray()).map((t) => t.name)).toEqual(['one']);
    });

    it.each([gone, into])('$op then its Undo: the page has its tag', async (c) => {
      const id = await merge();
      await change(c);
      await undoChange(e.db, e.now(), []);
      await undoMerge(deps, id);
      expect(await tagNames(await page(B))).toEqual(['two']);
      expect(await tagNames(await page(A))).toEqual(['one']);
    });

    it.each([gone, into])('$op, merge, Undo the change, Undo the merge', async (c) => {
      await change(c);
      const id = await merge();
      await undoChange(e.db, e.now(), []);
      await undoMerge(deps, id);
      expect(await tagNames(await page(B))).toEqual(['two']);
      expect(await tagNames(await page(A))).toEqual(['one']);
    });

    it('merge, change, Undo the merge, Undo the change', async () => {
      const id = await merge();
      await change(gone);
      await undoMerge(deps, id);
      await undoChange(e.db, e.now(), []);
      expect(await tagNames(await page(B))).toEqual(['two']);
    });
  });

  it('never removes a bookmark outside the Tagged folder, or one the Shelf log needs', async () => {
    await saved(A, ['one']);
    const mine = await saved(B, [], undefined, OTHER_BOOKMARKS);
    const C = 'https://a.example/doc?fbclid=1';
    const shelved = await saved(C, []);
    await e.db.shelfLog.add({
      id: 's',
      sessionId: 's',
      url: C,
      title: 'c',
      bookmarkId: shelved,
      windowId: 1,
      index: 0,
      shelvedAt: 1,
    });
    await mergeDuplicates(deps, [A, B, C].map(normalisedKey));
    expect(await exists(mine)).toBe(true);
    expect(await exists(shelved)).toBe(true);
  });

  it('removes nothing when the page it would keep has lost its bookmark', async () => {
    const gone = await saved(A, ['one']);
    const only = await saved(B, []);
    await e.api.bookmarks.remove(gone);
    await mergeDuplicates(deps, [A, B].map(normalisedKey));
    expect(await exists(only)).toBe(true);
    const [left] = await e.db.pages.toArray();
    expect(left?.bookmarkId).toBe(only);
  });

  it('keeps the other bookmark if the kept one disappears during the merge', async () => {
    const kept = await saved(A, ['one']);
    const other = await saved(B, []);
    const put = e.db.pages.put.bind(e.db.pages);
    e.db.pages.put = ((row: PageMeta) =>
      put(row).then(async (r) => {
        await e.api.bookmarks.remove(kept);
        return r;
      })) as never;
    await mergeDuplicates(deps, [A, B].map(normalisedKey)).catch(() => undefined);
    expect(await exists(other)).toBe(true);
  });

  it('ignores adopted and private pages, and waits for a close in progress', async () => {
    await saved(A, ['one']);
    await saved(B, []);
    await e.db.pages.update(normalisedKey(B), { source: 'adopted' });
    await saved('https://secret.example/x', []);
    await saved('http://secret.example/x', []);
    expect(await findDuplicatePages(deps)).toEqual([]);
    expect((await mergeDuplicates(deps, [A, B].map(normalisedKey))).status).toBe('refused');

    await e.db.pages.update(normalisedKey(B), { source: undefined });
    await e.db.pendingClose.add({ key: 'k' } as never);
    expect((await mergeDuplicates(deps, [A, B].map(normalisedKey))).status).toBe('refused');
    expect(await e.db.pages.count()).toBe(4);
  });

  /** Runs `work` once, in the middle of a merge's bookmark reads. */
  function during(work: () => Promise<unknown>) {
    const get = e.api.bookmarks.get;
    let ran = false;
    e.api.bookmarks.get = async (id) => {
      if (!ran) {
        ran = true;
        await work();
      }
      return get(id);
    };
  }
  const merge = async (...urls: string[]) => {
    const r = await mergeDuplicates(deps, urls.map(normalisedKey));
    return r as { status: string; undoId: string; summary: string };
  };

  it('keeps a tag and a note added while it was running, and Undo keeps them too', async () => {
    await saved(A, ['one'], 'first');
    await saved(B, ['two']);
    during(async () => {
      await tagPage(e.db, { url: A }, ['late-a'], { now: e.now });
      await tagPage(e.db, { url: B }, ['late-b'], { now: e.now });
      await e.db.pages.update(normalisedKey(B), { note: 'typed just now' });
    });
    const r = await merge(A, B);
    expect(await tagNames(await page(A))).toEqual(['late-a', 'late-b', 'one', 'two']);
    expect((await page(A)).note).toBe('first\n\ntyped just now');
    await undoMerge(deps, r.undoId);
    expect(await tagNames(await page(A))).toEqual(['late-a', 'one']);
    expect((await page(A)).note).toBe('first');
    expect(await tagNames(await page(B))).toEqual(['late-b', 'two']);
    expect((await page(B)).note).toBe('typed just now');
  });

  it('changes and removes nothing when a page is deleted while it was running', async () => {
    await saved(A, ['one']);
    const other = await saved(B, ['two']);
    during(() => e.db.pages.delete(normalisedKey(B)));
    expect((await merge(A, B)).status).toBe('refused');
    expect(await exists(other)).toBe(true);
    expect(await tagNames(await page(A))).toEqual(['one']);
    expect(await readMergeUndos(e.db)).toEqual([]);
  });

  it('refuses pages that are not duplicates of each other', async () => {
    await saved(A, ['one']);
    const other = await saved('https://b.example/doc', ['two']);
    expect((await merge(A, 'https://b.example/doc')).status).toBe('refused');
    expect(await e.db.pages.count()).toBe(2);
    expect(await exists(other)).toBe(true);
  });

  it('keeps a bookmark that a shelved group or another page record still uses', async () => {
    await saved(A, ['one']);
    const shelved = await saved(B, []);
    const C = 'https://a.example/doc?gclid=1';
    const pointed = await saved(C, []);
    await e.db.stashedGroups.add({
      id: 'g',
      title: 'G',
      color: 'blue',
      pageKeys: [],
      stashedAt: 1,
      shelf: {
        sessionId: 's',
        windowId: 1,
        folderId: 'f',
        tabs: [{ url: B, title: 'b', index: 0, bookmarkId: shelved }],
      },
    });
    await tagPage(e.db, { url: 'https://other.example/', bookmarkId: pointed }, [], {
      now: e.now,
    });
    await e.db.pages.update('https://other.example/', { bookmarkId: pointed });
    await merge(A, B, C);
    expect(await exists(shelved)).toBe(true);
    expect(await exists(pointed)).toBe(true);
  });

  const group = (id: string, pageKeys: string[]) =>
    e.db.stashedGroups.add({ id, title: id, color: 'blue', pageKeys, stashedAt: 1 });
  const keysOfGroup = async (id: string) => (await e.db.stashedGroups.get(id))?.pageKeys;

  it('points stashed groups at the kept page, and Undo keeps later changes to them', async () => {
    await saved(A, ['one']);
    await saved(B, []);
    await group('g', ['https://x.example/', normalisedKey(B)]);
    const r = await merge(A, B);
    expect(await keysOfGroup('g')).toEqual(['https://x.example/', normalisedKey(A)]);
    await e.db.stashedGroups.update('g', {
      pageKeys: ['https://x.example/', normalisedKey(A), 'https://new.example/'],
    });
    await undoMerge(deps, r.undoId);
    expect(await keysOfGroup('g')).toEqual([
      'https://x.example/',
      normalisedKey(B),
      'https://new.example/',
    ]);
  });

  it('says so, and keeps both bookmarks, when one cannot be removed', async () => {
    const kept = await saved(A, ['one']);
    const other = await saved(B, []);
    e.api.bookmarks.remove = async () => {
      throw new Error('no');
    };
    const r = await merge(A, B);
    expect(r.summary).toMatch(/could not be removed/);
    expect(await exists(kept)).toBe(true);
    expect(await exists(other)).toBe(true);
  });

  it('an Undo that fails part-way can be run again without making bookmarks twice', async () => {
    await saved(A, ['one']);
    await saved(B, ['two']);
    const C = 'https://a.example/doc?gclid=1';
    await saved(C, ['three']);
    const r = await merge(A, B, C);
    const create = e.api.bookmarks.create;
    let n = 0;
    e.api.bookmarks.create = async (props) => {
      n += 1;
      if (n === 2) throw new Error('quota');
      return create(props);
    };
    await expect(undoMerge(deps, r.undoId)).rejects.toThrow();
    await undoMerge(deps, r.undoId);
    const all = await e.api.bookmarks.getChildren(await ensureTaggedFolder(e.api, e.db));
    expect(all.map((b) => b.url).sort()).toEqual([A, B, C].sort());
    expect((await page(A)).retrievals).toBe(0);
  });

  it('Undo puts the kept bookmark title back when tags are written into titles', async () => {
    await e.api.storage.sync.set({ 'tagged.settings': { tags: { titleTags: true } } });
    const kept = await saved(A, ['one']);
    await saved(B, ['two']);
    const r = await merge(A, B);
    expect((await e.api.bookmarks.get(kept)).title).toContain('#two');
    await undoMerge(deps, r.undoId);
    const title = (await e.api.bookmarks.get(kept)).title;
    expect(title).toContain('#one');
    expect(title).not.toContain('#two');
  });

  it('does not offer http and https of one non-default port as one page', () => {
    expect(looseKey('http://localhost:3000/a')).not.toBe(looseKey('https://localhost:3000/a'));
  });

  it('undo keeps what was added to the merged page afterwards', async () => {
    await saved(A, ['one']);
    await saved(B, ['two']);
    const r = await mergeDuplicates(deps, [A, B].map(normalisedKey));
    await tagPage(e.db, { url: A }, ['later'], { now: e.now });
    await undoMerge(deps, (r as { undoId: string }).undoId);
    expect(await tagNames(await page(A))).toContain('later');
    expect(await e.db.pages.count()).toBe(2);
  });
});

describe('dead links', () => {
  let calls: Array<{ url: string; method: string; init: RequestInit }>;
  const links = (answer: (url: string, method: string) => number | Error): LinkDeps => ({
    api: e.api,
    db: e.db,
    locks: e.locks,
    now: e.now,
    isPrivate,
    online: () => true,
    delayMs: 0,
    timeoutMs: 20,
    fetch: async (url, init) => {
      calls.push({ url, method: init.method as string, init });
      const r = answer(url, init.method as string);
      if (r instanceof Error) throw r;
      return { status: r };
    },
  });
  beforeEach(() => {
    calls = [];
    e.api.fake.setPermission('<all_urls>', true);
  });

  it('asks nothing without the all-sites grant', async () => {
    await saved(A, []);
    e.api.fake.setPermission('<all_urls>', false);
    const r = await checkLinks(
      links(() => 404),
      0
    );
    expect(r.status).toBe('no-access');
    expect(calls).toEqual([]);
  });

  it('stops when the grant is taken away mid-run', async () => {
    await saved('https://one.example/', []);
    await saved('https://two.example/', []);
    const r = await checkLinks(
      links(() => {
        e.api.fake.setPermission('<all_urls>', false);
        return 200;
      }),
      0
    );
    expect(r.status).toBe('no-access');
    expect(calls).toHaveLength(1);
  });

  it('never visits private sites or local addresses', async () => {
    for (const u of [
      'https://secret.example/a',
      'http://localhost:3000/',
      'http://192.168.0.1/',
      'http://10.1.1.1/',
      'http://[::1]/',
      'http://printer.local/',
      'http://intranet/',
    ]) {
      await saved(u, []);
    }
    await checkLinks(
      links(() => 200),
      0
    );
    expect(calls).toEqual([]);
    expect(isLocalHost('example.com')).toBe(false);
    expect(isLocalHost('172.32.0.1')).toBe(false);
  });

  it('counts only 404 and 410 as dead; everything else unclear is unknown', async () => {
    const statuses: Record<string, number | Error> = {
      s401: 401,
      s403: 403,
      s429: 429,
      s500: 500,
      s200: 200,
      s0: 0,
      s404: 404,
      s410: 410,
      net: new TypeError('Failed to fetch'),
      slow: new DOMException('aborted', 'AbortError'),
    };
    for (const k of Object.keys(statuses)) await saved(`https://${k}.example/`, []);
    const r = await checkLinks(
      links((url) => statuses[new URL(url).hostname.split('.')[0] as string] as number),
      0
    );
    expect(r.dead.map((d) => d.url).sort()).toEqual([
      'https://s404.example/',
      'https://s410.example/',
    ]);
    expect(r.unknown).toBe(6);
    expect(calls[0]?.init).toMatchObject({ credentials: 'omit', redirect: 'manual' });
    // Nothing is deleted, whatever it found.
    expect(await e.db.pages.count()).toBe(10);
    expect(await e.api.bookmarks.getChildren(await ensureTaggedFolder(e.api, e.db))).toHaveLength(
      10
    );
  });

  it('uses GET only to confirm a dead HEAD or where HEAD is not supported', async () => {
    await saved(A, []);
    await checkLinks(
      links(() => 200),
      0
    );
    expect(calls.map((c) => c.method)).toEqual(['HEAD']);
    calls = [];
    const r = await checkLinks(
      links((_u, method) => (method === 'HEAD' ? 405 : 200)),
      0
    );
    expect(calls.map((c) => c.method)).toEqual(['HEAD', 'GET']);
    expect(r.dead).toEqual([]);
    const hung = await checkLinks(
      {
        ...links(() => 200),
        fetch: (_u, init) =>
          new Promise((_res, reject) =>
            init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
          ),
      },
      0
    );
    expect(hung).toMatchObject({ unknown: 1, dead: [] });
  });

  it.each([404, 410])('confirms a HEAD %i with a GET without cookies', async (status) => {
    await saved(A, []);
    const verdict = async (get: number | Error) => {
      calls = [];
      const r = await checkLinks(
        links((_u, method) => (method === 'HEAD' ? status : get)),
        0
      );
      expect(calls.map((c) => c.method)).toEqual(['HEAD', 'GET']);
      expect(calls[1]?.init).toMatchObject({ credentials: 'omit', redirect: 'manual' });
      return { dead: r.dead.length, unknown: r.unknown };
    };
    expect(await verdict(200)).toEqual({ dead: 0, unknown: 0 });
    expect(await verdict(403)).toEqual({ dead: 0, unknown: 1 });
    expect(await verdict(new TypeError('Failed to fetch'))).toEqual({ dead: 0, unknown: 1 });
    expect(await verdict(404)).toEqual({ dead: 1, unknown: 0 });
    expect(await verdict(410)).toEqual({ dead: 1, unknown: 0 });
  });

  const two = async () => {
    await saved('https://one.example/', []);
    await saved('https://two.example/', []);
  };
  const asked = () => calls.map((c) => c.url);

  it('leaves out a site made private while the run is going', async () => {
    await two();
    let hidden = '';
    const deps = links(() => {
      hidden = 'two.example';
      return 200;
    });
    deps.isPrivate = (url) => !!hidden && url.includes(hidden);
    const r = await checkLinks(deps, 0);
    expect(asked()).toEqual(['https://one.example/']);
    expect(r).toMatchObject({ checked: 1, notChecked: [] });
  });

  it('checks private and the grant again before the GET that follows a HEAD', async () => {
    await saved('https://one.example/', []);
    let hidden = false;
    const deps = links(() => {
      hidden = true;
      return 405;
    });
    deps.isPrivate = () => hidden;
    expect(await checkLinks(deps, 0)).toMatchObject({ checked: 0 });
    expect(calls.map((c) => c.method)).toEqual(['HEAD']);
    calls = [];
    const gone = await checkLinks(
      links(() => {
        e.api.fake.setPermission('<all_urls>', false);
        return 405;
      }),
      0
    );
    expect(gone.status).toBe('no-access');
    expect(calls.map((c) => c.method)).toEqual(['HEAD']);
  });

  it('cancel stops the request in flight and asks nothing more', async () => {
    await two();
    const cancel = new AbortController();
    const deps = links(() => 200);
    deps.timeoutMs = 5_000;
    deps.fetch = (url, init) =>
      new Promise((_res, reject) => {
        calls.push({ url, method: init.method as string, init });
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        cancel.abort();
      });
    const r = await checkLinks(deps, 0, cancel.signal);
    expect(r).toMatchObject({ status: 'cancelled', checked: 0, unknown: 0, next: 0 });
    expect(calls).toHaveLength(1);
  });

  it('cancel does not wait out the pause between requests', async () => {
    await two();
    const cancel = new AbortController();
    const deps = links(() => {
      setTimeout(() => cancel.abort(), 5);
      return 200;
    });
    deps.delayMs = 60_000;
    expect(await checkLinks(deps, 0, cancel.signal)).toMatchObject({
      status: 'cancelled',
      next: 1,
    });
  }, 2_000);

  it('spaces requests, and two runs never ask at the same time', async () => {
    await two();
    const at: number[] = [];
    let open = 0;
    let most = 0;
    const deps = links(() => 200);
    deps.delayMs = 30;
    deps.fetch = async () => {
      at.push(Date.now());
      open += 1;
      most = Math.max(most, open);
      await new Promise((r) => setTimeout(r, 5));
      open -= 1;
      return { status: 200 };
    };
    await Promise.all([checkLinks(deps, 0), checkLinks(deps, 0)]);
    expect(most).toBe(1);
    expect((at[1] as number) - (at[0] as number)).toBeGreaterThanOrEqual(25);
  });

  it('leaves a host alone after a 429, for as long as it asks', async () => {
    for (const u of ['https://busy.example/1', 'https://busy.example/2', 'https://ok.example/']) {
      await saved(u, []);
    }
    let time = 0;
    const deps = links(() => 200);
    deps.now = () => time;
    deps.fetch = async (url, init) => {
      calls.push({ url, method: init.method as string, init });
      return url.includes('busy')
        ? { status: 429, headers: { get: () => '120' } }
        : { status: 200 };
    };
    const first = await checkLinks(deps, 0);
    expect(asked()).toEqual(['https://busy.example/1', 'https://ok.example/']);
    expect(first.notChecked.map((p) => p.url)).toEqual(['https://busy.example/2']);
    calls = [];
    time = 119_000;
    expect((await checkLinks(deps, 0)).notChecked).toHaveLength(2);
    expect(asked()).toEqual(['https://ok.example/']);
    calls = [];
    time = 121_000;
    await checkLinks(deps, 0);
    expect(asked()).toContain('https://busy.example/1');
  });

  it.each([
    'https://a.example/?token=abc',
    'https://a.example/x?access_token=abc',
    'https://a.example/x?sig=1',
    'https://a.example/x?v=Zm9vYmFyMTIzNDU2Nzg5MGFiY2RlZg',
    'https://a.example/x?action=unsubscribe',
    'https://a.example/logout',
    'https://a.example/users/sign_out',
    'https://a.example/unsubscribe/me',
    'https://a.example/confirm',
    'https://a.example/account/delete',
    'https://a.example/confirm-email',
  ])('does not visit %s, and lists it as not checked', async (url) => {
    await saved(url, []);
    const r = await checkLinks(
      links(() => 404),
      0
    );
    expect(calls).toEqual([]);
    expect(r.notChecked.map((p) => p.url)).toEqual([url]);
  });

  it.each([
    'https://a.example/watch?v=dQw4w9WgXcQ',
    'https://a.example/blog/how-to-delete-a-branch',
    'https://a.example/search?q=confirmation+bias&page=2',
  ])('still visits %s', async (url) => {
    await saved(url, []);
    await checkLinks(
      links(() => 200),
      0
    );
    expect(calls).toHaveLength(1);
  });

  it.each([
    'nas.home.arpa',
    'wiki.corp',
    'x.intranet',
    '[fe90::1]',
    '[febf::1]',
  ])('knows %s is private network', (host) => expect(isLocalHost(host)).toBe(true));

  it('offline asks nothing, and a run is one batch', async () => {
    for (let i = 0; i < LINK_BATCH + 3; i += 1) await saved(`https://h${i}.example/`, []);
    const off = await checkLinks({ ...links(() => 404), online: () => false }, 0);
    expect(off).toMatchObject({ status: 'offline', checked: 0, next: 0 });
    const r = await checkLinks(
      links(() => 200),
      0
    );
    expect(r).toMatchObject({ checked: LINK_BATCH, next: LINK_BATCH });
  });
});
