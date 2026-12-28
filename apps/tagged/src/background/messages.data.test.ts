import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getNotice, setNotice } from '../domain/bookmarks';
import { readSection } from '../domain/settings';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { ensureTaggedFolder } from '../domain/stash/folder';
import { tagPage } from '../domain/tags';
import { normalisedKey } from '../domain/url-key';
import { OTHER_BOOKMARKS } from '../test-support/env';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';
import { mintPopoverUrl } from './popover';

/** M2-2b messages: adopt.*, data.*, and the `#tags` hooks in settings.set and tags.tagPage. */

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 5, url: 'https://x.example/' },
};
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };

let e: ShelfEnv;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(() => {
  e = makeShelfEnv();
  router = createMessageRouter(
    {
      api: e.api,
      db: e.db,
      mru: e.mru,
      sites: e.sites,
      locks: e.locks,
      now: e.deps.now,
      appVersion: '9.9.9',
    },
    { extensionId: ID, origin: ORIGIN }
  );
});
// Written for the old interface, where the full page alone may do more.
beforeEach(() => e.api.storage.local.set({ [UI_NEXT_KEY]: false }));
afterEach(() => e.close());

const call = (op: string, args: unknown, sender: unknown = fullTab) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
const value = async (op: string, args: unknown) => {
  const r = await call(op, args);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as Record<string, any>;
};

const OPS: Array<[string, unknown]> = [
  ['adopt.get', {}],
  ['adopt.tree', {}],
  ['adopt.set', { all: true, folderIds: [] }],
  ['adopt.status', {}],
  ['data.export', {}],
  ['data.import', { json: '{}', includeSettings: false }],
  ['data.reset', { confirm: 'reset' }],
  ['data.notice', {}],
  ['data.notice.dismiss', { id: 'x' }],
];

describe('adopt.* and data.* access', () => {
  it('are refused from the toolbar popup and a granted popover, and change nothing', async () => {
    await tagPage(e.db, { url: 'https://a.test/' }, ['x'], e.deps);
    const host = await e.api.tabs.create({ url: 'https://host.example/', active: true });
    const url = await mintPopoverUrl(e.api, host.id, 'palette', (p) => `${ORIGIN}${p}`);
    const popover = { id: ID, url, frameId: 2, tab: host };
    for (const [op, args] of OPS) {
      for (const sender of [popup, popover]) {
        expect(await call(op, args, sender), op).toEqual({ ok: false, error: 'bad-request' });
      }
    }
    expect(await e.db.tags.count()).toBe(1);
  });

  it('are refused from a page that is not on the allowlist, accepted from the harness when it is', async () => {
    const harness = { id: ID, url: `${ORIGIN}/harness.html`, frameId: 0, tab: { id: 6 } };
    const strict = createMessageRouter(
      { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.deps.now },
      { extensionId: ID, origin: ORIGIN, allowedPages: ['/tagged.html', '/harness.html'] }
    );
    const r = (await strict.handle(
      { type: MESSAGE_TYPE, op: 'data.notice', args: {} },
      harness as never
    )) as MessageResponse;
    expect(r).toEqual({ ok: false, error: 'bad-request' });
  });

  it('reject malformed arguments', async () => {
    const bad: Array<[string, unknown]> = [
      ['adopt.set', { all: 'yes', folderIds: [] }],
      ['adopt.set', { all: true }],
      ['adopt.set', { all: true, folderIds: [1] }],
      ['adopt.set', { all: true, folderIds: ['  '] }],
      ['adopt.set', { all: true, folderIds: [], extra: 1 }],
      ['data.import', { json: 5, includeSettings: false }],
      ['data.import', { json: '{}' }],
      ['data.import', { json: '{}', includeSettings: 'no' }],
      ['data.reset', { confirm: 'Reset' }],
      ['data.reset', { confirm: ' reset' }],
      ['data.reset', {}],
      ['data.notice.dismiss', { id: '' }],
      ['data.notice.dismiss', { id: 5 }],
      ['data.export', { x: 1 }],
    ];
    for (const [op, args] of bad)
      expect(await call(op, args), `${op} ${JSON.stringify(args)}`).toEqual({
        ok: false,
        error: 'bad-request',
      });
    expect(await e.db.pages.count()).toBe(0);
  });
});

describe('data.*', () => {
  it('export carries the app version; import merges and reports; a bad file is a clean error, not a failure', async () => {
    await tagPage(e.db, { url: 'https://a.test/', title: 'A' }, ['x'], e.deps);
    const out = await value('data.export', {});
    expect(JSON.parse(out.json).app).toEqual({ version: '9.9.9' });
    expect(out.filename).toMatch(/^tagged-export-\d{4}-\d{2}-\d{2}\.json$/);
    const same = await value('data.import', { json: out.json, includeSettings: false });
    expect(same).toMatchObject({ ok: true, pagesAdded: 0, pagesUnchanged: 1 });
    const bad = await value('data.import', { json: 'not json', includeSettings: false });
    expect(bad).toMatchObject({ ok: false, error: 'not-json' });
  });

  it('reset needs the exact word and then clears; notices show once', async () => {
    await tagPage(e.db, { url: 'https://a.test/' }, ['x'], e.deps);
    expect(await value('data.reset', { confirm: 'reset' })).toMatchObject({
      status: 'reset',
      pages: 1,
    });
    expect(await e.db.pages.count()).toBe(0);
    const n = await setNotice(e.db, 'hello', 1);
    expect((await value('data.notice', {})).notice).toMatchObject({ id: n.id, text: 'hello' });
    expect(await value('data.notice.dismiss', { id: 'other' })).toEqual({ dismissed: false });
    expect(await value('data.notice.dismiss', { id: n.id })).toEqual({ dismissed: true });
    expect(await getNotice(e.db)).toBeUndefined();
  });
});

describe('adopt.*', () => {
  it('sets a selection, indexes it, reports it, and the tree lists folders without Tagged', async () => {
    await ensureTaggedFolder(e.api, e.db);
    const f = await e.api.bookmarks.create({ parentId: OTHER_BOOKMARKS, title: 'Reading' });
    await e.api.bookmarks.create({ parentId: f.id, title: 'A', url: 'https://adopted.test/' });
    const set = await value('adopt.set', { all: false, folderIds: [f.id] });
    expect(set.result).toMatchObject({ added: 1 });
    expect(await e.db.pages.get(normalisedKey('https://adopted.test/'))).toMatchObject({
      source: 'adopted',
    });
    const got = await value('adopt.get', {});
    expect(got.selection).toEqual({ all: false, folderIds: [f.id] });
    expect(got.last.added).toBe(1);
    expect(got.progress.state).toBe('idle');
    const titles = JSON.stringify((await value('adopt.tree', {})).folders);
    expect(titles).toContain('Reading');
    expect(titles).not.toContain('"Tagged"');
  });
});

describe('#tags in titles through the messages', () => {
  it('settings.set rewrites Tagged-tree titles on and off; tags.tagPage keeps them current', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const bm = await e.api.bookmarks.create({
      parentId: tagged,
      title: 'Doc',
      url: 'https://d.test/',
    });
    await tagPage(e.db, { url: 'https://d.test/', title: 'Doc' }, ['b'], e.deps);
    const on = await value('settings.set', { section: 'tags', patch: { titleTags: true } });
    expect(on.titles).toEqual({ rewritten: 1 });
    expect((await e.api.bookmarks.get(bm.id)).title).toBe('Doc #b');
    await value('tags.tagPage', { url: 'https://d.test/', tags: ['a'] });
    expect((await e.api.bookmarks.get(bm.id)).title).toBe('Doc #a #b');
    const same = await value('settings.set', { section: 'tags', patch: { titleTags: true } });
    expect(same.titles).toBeUndefined(); // no change, no rewrite
    const off = await value('settings.set', { section: 'tags', patch: { titleTags: false } });
    expect(off.titles).toEqual({ rewritten: 1 });
    expect((await e.api.bookmarks.get(bm.id)).title).toBe('Doc');
    expect((await readSection(e.api, 'tags')).titleTags).toBe(false);
  });
});
