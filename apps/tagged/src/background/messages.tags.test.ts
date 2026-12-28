import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildExport, mergeIntoDb, parseExport, resetData } from '../domain/data';
import { updateSection } from '../domain/settings';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { MAX_RULE_BYTES, ruleItemBytes } from '../domain/sites/types';
import { ensureTaggedFolder } from '../domain/stash/folder';
import { getTag, tagPage } from '../domain/tags';
import { decideNestedNote, finishTagChange } from '../domain/tags/finish';
import { colorForName } from '../domain/tags/names';
import { applyChange, readPending } from '../domain/tags/subtree';
import { saveWorkspace } from '../domain/workspaces/store';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
import { expectNoDanglingTags } from '../test-support/tag-invariants';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';
import { mintPopoverUrl } from './popover';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: { id: 5 } };

let e: ShelfEnv;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(async () => {
  e = makeShelfEnv();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.deps.now },
    { extensionId: ID, origin: ORIGIN }
  );
  await e.sites.ready();
});
// Written for the old interface, where the full page alone may do more.
beforeEach(() => e.api.storage.local.set({ [UI_NEXT_KEY]: false }));
afterEach(async () => {
  await expectNoDanglingTags(e.db);
  e.close();
});

const call = (op: string, args: unknown, sender: unknown = fullTab) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
// biome-ignore lint/suspicious/noExplicitAny: test reads of many result shapes
const value = async (op: string, args: unknown = {}): Promise<any> => {
  const r = await call(op, args);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value;
};
const add = (url: string, ...tags: string[]) => tagPage(e.db, { url }, tags, e.deps);
const names = async () => (await e.db.tags.toArray()).map((t) => t.name).sort();
const defaults = () => e.sites.rules().map((r) => r.defaultTags);
const privateSite = () => e.sites.create({ pattern: 'secret.test', private: true });

const seed = async () => {
  await add('https://a.test/', 'work/client-a', 'work');
  await add('https://b.test/', 'work/client-b');
  await add('https://c.test/', 'workshop');
  await add('https://secret.test/', 'work/client-a', 'work/hidden');
  await privateSite();
};

describe('tags.tree', () => {
  it('lists parents with counts that include children, each public page once', async () => {
    await seed();
    const { rows } = await value('tags.tree');
    expect(
      rows.map((r: { name: string; depth: number; count: number }) => [r.name, r.depth, r.count])
    ).toEqual([
      ['work', 0, 2],
      ['work/client-a', 1, 1],
      ['work/client-b', 1, 1],
      ['work/hidden', 1, 0],
      ['workshop', 0, 1],
    ]);
  });

  it('is refused from the popover inside a web page', async () => {
    const url = await mintPopoverUrl(e.api, 5, 'tag', (path) => `${ORIGIN}${path}`);
    const popover = { id: ID, url, frameId: 1, tab: { id: 5, url: 'https://news.example/' } };
    expect((await call('tags.suggest', { prefix: '' }, popover)).ok).toBe(true);
    for (const [op, args] of [
      ['tags.tree', {}],
      ['tags.apply', { op: 'delete', name: 'work', scope: 'all' }],
      ['tags.undo', {}],
      ['tags.setColor', { name: 'work', color: null }],
    ] as const) {
      expect((await call(op, args, popover)).ok, op).toBe(false);
    }
  });
});

describe('suggestions and counts', () => {
  it('matches any segment and leaves private pages out of the count', async () => {
    await seed();
    expect(await value('tags.suggest', { prefix: 'cli' })).toMatchObject([
      { name: 'work/client-a', count: 1 },
      { name: 'work/client-b', count: 1 },
    ]);
  });

  it('keeps a typed new tag within three levels without empty segments', async () => {
    await value('tags.tagPage', { url: 'https://a.test/', tags: ['/a//b/'] });
    expect(await names()).toEqual(['a/b']);
    expect((await call('tags.tagPage', { url: 'https://a.test/', tags: ['a/b/c/d'] })).ok).toBe(
      false
    );
    // An older deeper tag keeps working.
    await add('https://z.test/', 'o/l/d/er');
    expect((await call('tags.tagPage', { url: 'https://a.test/', tags: ['o/l/d/er'] })).ok).toBe(
      true
    );
  });

  it('search: #work takes the subtree, =#work the tag alone, -#work excludes it all', async () => {
    await add('https://a.test/', 'work/client-a');
    await add('https://b.test/', 'work');
    await add('https://c.test/', 'workshop');
    const urls = async (input: string) =>
      (await value('palette.query', { input })).results
        .map((r: { page?: { url: string } }) => r.page?.url)
        .filter(Boolean)
        .sort();
    expect(await urls('#work ')).toEqual(['https://a.test/', 'https://b.test/']);
    expect(await urls('=#work ')).toEqual(['https://b.test/']);
    expect(await urls('-#work ')).toEqual(['https://c.test/']);
    expect(await urls('-=#work ')).toEqual(['https://a.test/', 'https://c.test/']);
    expect(await urls('#cli')).toEqual(['https://a.test/']);
  });
});

describe('rename, delete and undo through the worker', () => {
  it('previews without private pages, updates site rules, and undoes', async () => {
    await seed();
    await e.sites.create({ pattern: 'docs.test', defaultTags: ['work/client-a', 'ref'] });
    await saveWorkspace(e.db, { name: 'W', color: 'blue', include: ['work'], exclude: [] }, 1);
    const change = { op: 'rename', name: 'work', to: 'job' };
    expect((await value('tags.preview', change)).preview).toEqual({
      tags: 4,
      pages: 2,
      merges: 0,
      workspaces: 1,
      affected: [{ name: 'W', includes: true, excludes: false }],
      rules: 1,
      learned: 0,
    });
    expect(await names()).toContain('work');

    expect(await value('tags.apply', change)).toMatchObject({ done: true });
    expect(await names()).toEqual([
      'job',
      'job/client-a',
      'job/client-b',
      'job/hidden',
      'workshop',
    ]);
    expect(defaults()).toContainEqual(['job/client-a', 'ref']);
    expect(await readPending(e.db)).toBeUndefined();
    expect((await value('tags.tree')).undo).toContain('#work');

    await value('tags.undo');
    expect(await names()).toContain('work/hidden');
    expect(defaults()).toContainEqual(['work/client-a', 'ref']);
    expect((await e.db.workspaces.toArray())[0]?.include).toEqual(['work']);
  });

  it('says why a move is refused and changes nothing', async () => {
    await seed();
    const change = { op: 'rename', name: 'work', to: 'work/inner' };
    expect((await value('tags.preview', change)).error).toContain('inside itself');
    expect(await value('tags.apply', change)).toMatchObject({ done: false });
    expect(await names()).toContain('work');
  });

  it('finishes site rules at the next start after a crash', async () => {
    await add('https://a.test/', 'work');
    await e.sites.create({ pattern: 'docs.test', defaultTags: ['work'] });
    await applyChange(e.db, { op: 'rename', name: 'work', to: 'job' }, 1, {
      rules: e.sites.rules().map((r) => ({ id: r.id, tags: [...(r.defaultTags ?? [])] })),
    });
    expect(defaults().filter(Boolean)).toEqual([['work']]);
    await finishTagChange({ ...e.deps, sites: e.sites });
    expect(defaults().filter(Boolean)).toEqual([['job']]);
    await finishTagChange({ ...e.deps, sites: e.sites });
    expect(defaults().filter(Boolean)).toEqual([['job']]);
  });

  it('leaves a rule edited since the change alone', async () => {
    await add('https://a.test/', 'work');
    const { rule } = await e.sites.create({ pattern: 'docs.test', defaultTags: ['work'] });
    await applyChange(e.db, { op: 'rename', name: 'work', to: 'job' }, 1, {
      rules: [{ id: rule.id, tags: ['work'] }],
    });
    await e.sites.update(rule.id, { pattern: 'docs.test', defaultTags: ['work', 'mine'] });
    await finishTagChange({ ...e.deps, sites: e.sites });
    expect(defaults().filter(Boolean)).toEqual([['work', 'mine']]);
  });

  it('rewrites #tags in titles, taking the old name off even without a stored base', async () => {
    await updateSection(e.api, 'tags', { titleTags: true });
    const folder = await ensureTaggedFolder(e.api, e.db);
    const mark = await e.api.bookmarks.create({
      parentId: folder,
      title: 'Page #work/client-a',
      url: 'https://a.test/',
    });
    await add('https://a.test/', 'work/client-a');
    const title = async () => (await e.api.bookmarks.get(mark.id)).title;
    await value('tags.apply', { op: 'rename', name: 'work', to: 'job' });
    expect(await title()).toBe('Page #job/client-a');
    await value('tags.undo');
    expect(await title()).toBe('Page #work/client-a');
    await value('tags.apply', { op: 'delete', name: 'work', scope: 'all' });
    expect(await title()).toBe('Page');
  });

  it('sets and clears a colour', async () => {
    await add('https://a.test/', 'p', 'p/c');
    await value('tags.setColor', { name: 'p/c', color: 'pink' });
    expect(await getTag(e.db, 'p/c')).toMatchObject({ color: 'pink', colorSet: true });
    await value('tags.setColor', { name: 'p/c', color: null });
    expect((await getTag(e.db, 'p/c'))?.colorSet).toBeUndefined();
    expect((await getTag(e.db, 'p/c'))?.inherits).toBe(true);
    const { rows } = await value('tags.tree');
    expect(rows[1].color).toBe(rows[0].color);
    const suggested = await value('tags.suggest', { prefix: 'c' });
    expect(suggested[0].color).toBe(rows[0].color);
  });
});

describe('workspaces in a delete or merge preview', () => {
  it('names each one that uses the tag, and how', async () => {
    await add('https://a.test/', 'work', 'reading');
    const ws = (name: string, include: string[], exclude: string[]) =>
      saveWorkspace(e.db, { name, color: 'blue', include, exclude }, 1);
    await ws('Client', ['reading'], ['work']);
    await ws('Home', ['work'], []);
    await ws('Other', ['reading'], []);
    const { preview } = await value('tags.preview', { op: 'delete', name: 'work', scope: 'all' });
    expect(preview.affected).toEqual([
      { name: 'Client', includes: false, excludes: true },
      { name: 'Home', includes: true, excludes: false },
    ]);
    expect(preview.workspaces).toBe(2);
  });
});

describe('while a site-rule write is unfinished', () => {
  const rename = (name: string, to: string) => value('tags.apply', { op: 'rename', name, to });
  const setup = async () => {
    await add('https://a.test/', 'a');
    await e.sites.create({ pattern: 'docs.test', defaultTags: ['a'] });
    return vi.spyOn(e.sites, 'update').mockRejectedValue(new Error('quota'));
  };
  const rule = () => defaults().filter(Boolean);

  it('refuses another change until it is written, then loses no edit', async () => {
    const broken = await setup();
    expect((await rename('a', 'b')).summary).toContain('Finishing the last change…');
    expect((await value('tags.tree')).finishing).toBe(true);
    expect(await rename('b', 'c')).toEqual({
      summary: 'Finishing the last change…',
      done: false,
    });
    expect(await names()).toEqual(['b']);
    broken.mockRestore();
    expect((await rename('b', 'c')).done).toBe(true);
    expect(rule()).toEqual([['c']]);
    expect((await value('tags.tree')).finishing).toBeUndefined();
  });

  it('Undo rolls the unwritten edit back rather than leave it to apply later', async () => {
    const broken = await setup();
    await rename('a', 'z');
    await value('tags.undo');
    expect(await readPending(e.db)).toBeUndefined();
    broken.mockRestore();
    await finishTagChange({ ...e.deps, sites: e.sites });
    expect(rule()).toEqual([['a']]);
    expect(await names()).toEqual(['a']);
  });
});

describe('around a change', () => {
  it('finishes a cut-off change before applying the next', async () => {
    await add('https://a.test/', 'a');
    const { rule } = await e.sites.create({ pattern: 'docs.test', defaultTags: ['a'] });
    await applyChange(e.db, { op: 'rename', name: 'a', to: 'b' }, 1, {
      rules: [{ id: rule.id, tags: ['a'] }],
    });
    expect((await value('tags.apply', { op: 'rename', name: 'b', to: 'c' })).done).toBe(true);
    expect(defaults().filter(Boolean)).toEqual([['c']]);
  });

  it('clears the tag offers, which hold names from before', async () => {
    await add('https://a.test/', 'a');
    await e.api.storage.session.set({ 'tagged.tagOffers': [{ tags: ['a'] }] });
    await value('tags.apply', { op: 'rename', name: 'a', to: 'b' });
    expect(await e.api.storage.session.get('tagged.tagOffers')).toEqual({});
  });
});

describe('the one-time note for old names with a slash', () => {
  it('shows until dismissed when such tags exist at the first run', async () => {
    await add('https://a.test/', 'ci/cd');
    await decideNestedNote(e.db);
    expect((await value('offers.get')).nestedNote).toBe(true);
    await value('tags.dismissNote');
    await decideNestedNote(e.db);
    expect((await value('offers.get')).nestedNote).toBe(false);
    expect(await names()).toEqual(['ci/cd']);
  });

  it('never shows for names nested later', async () => {
    await decideNestedNote(e.db);
    await add('https://a.test/', 'ci/cd');
    await decideNestedNote(e.db);
    expect((await value('offers.get')).nestedNote).toBe(false);
  });
});

describe('data', () => {
  it('export and import round-trip nested names and a chosen colour', async () => {
    await add('https://a.test/', 'work/client-a', 'ci/cd');
    await value('tags.setColor', { name: 'work/client-a', color: 'pink' });
    await saveWorkspace(e.db, { name: 'W', color: 'blue', include: ['=#work'], exclude: [] }, 1);
    const built = await buildExport(e.api, e.db, {
      now: () => 1,
      appVersion: '1',
      sites: e.sites,
    });
    const parsed = parseExport(built.json, colorForName);
    if (!parsed.ok) throw new Error(parsed.error);
    await e.db.tags.clear();
    await e.db.pages.clear();
    await e.db.workspaces.clear();
    await mergeIntoDb(e.db, parsed.data);
    expect(await names()).toEqual(['ci/cd', 'work/client-a']);
    expect(await getTag(e.db, 'work/client-a')).toMatchObject({ color: 'pink', colorSet: true });
    expect((await e.db.workspaces.toArray())[0]?.include).toEqual(['=#work']);
  });

  it('keeps which tags inherit their colour through export and import', async () => {
    await add('https://a.test/', 'new');
    await e.db.tags.add({ id: 'old', name: 'old', key: 'old', color: 'red', createdAt: 1 });
    const built = await buildExport(e.api, e.db, { now: () => 1, appVersion: '1', sites: e.sites });
    const parsed = parseExport(built.json, colorForName);
    if (!parsed.ok) throw new Error(parsed.error);
    await e.db.tags.clear();
    await e.db.pages.clear();
    await mergeIntoDb(e.db, parsed.data);
    expect((await getTag(e.db, 'new'))?.inherits).toBe(true);
    expect((await getTag(e.db, 'old'))?.inherits).toBeUndefined();
  });

  it('reset clears the undo, pending and note rows', async () => {
    await add('https://a.test/', 'work');
    await value('tags.apply', { op: 'rename', name: 'work', to: 'job' });
    await decideNestedNote(e.db);
    await resetData(e.deps);
    const keys = (await e.db.meta.toArray()).map((r) => r.key);
    expect(keys.filter((k) => k.startsWith('tags.'))).toEqual([]);
  });
});

describe('a rename past a stored name limit', () => {
  const long = 'x'.repeat(101);
  const rename = (name: string, to: string) => value('tags.apply', { op: 'rename', name, to });
  const rule = () => e.sites.rules().flatMap((r) => (r.defaultTags ? [r.defaultTags] : []));
  const seedRule = async (tag = 'a') => {
    await add('https://a.test/', tag);
    return e.sites.create({ pattern: 'docs.test', defaultTags: [tag] });
  };

  it.each([
    ['a site rule tag', long],
    ['a child in a site rule', 'y'.repeat(99)],
  ])('%s: refused in the preview and at apply, with nothing written', async (what, to) => {
    await seedRule(what === 'a child in a site rule' ? 'a/b' : 'a');
    const before = await names();
    const preview = await value('tags.preview', { op: 'rename', name: 'a', to });
    expect(preview.error).toMatch(/docs\.test/);
    expect(preview.preview).toBeUndefined();
    const done = await rename('a', to);
    expect(done).toEqual({ summary: preview.error, done: false });
    expect(await names()).toEqual(before);
    expect(await readPending(e.db)).toBeUndefined();
    expect((await value('tags.tree')).undo).toBeUndefined();
  });

  it('a rule that would grow too large to sync', async () => {
    await add('https://a.test/', 'a');
    const filler = Array.from({ length: 19 }, (_, i) => `${i}`.padEnd(100, 'f'));
    const created = await e.sites.create({
      pattern: 'docs.test',
      defaultTags: [...filler, 'a'],
    });
    const { rule } = created;
    const spy = vi.spyOn(e.sites, 'update');
    // As near the limit as the rule's other fields can put it.
    const padded = e.sites.rules().find((r) => r.id === rule.id) as typeof rule;
    const room = MAX_RULE_BYTES - ruleItemBytes(padded);
    expect(room).toBeGreaterThan(100);
    Object.assign(padded, { extra: { pad: 'p'.repeat(room - 20) } });
    const preview = await value('tags.preview', { op: 'rename', name: 'a', to: 'z'.repeat(90) });
    expect(preview.error).toMatch(/too large/);
    expect(spy).not.toHaveBeenCalled();
  });

  it('a workspace term', async () => {
    const at = 'w'.repeat(199);
    await add('https://a.test/', 'a');
    await saveWorkspace(e.db, { name: 'Client', color: 'blue', include: ['=#a'], exclude: [] }, 1);
    const preview = await value('tags.preview', { op: 'rename', name: 'a', to: at });
    expect(preview.error).toMatch(/@Client/);
    expect((await rename('a', at)).done).toBe(false);
    expect(await names()).toEqual(['a']);
  });

  it('a rewrite that can never finish is rolled back, and later changes work', async () => {
    const { rule: made } = await seedRule();
    // As left by a version that wrote the tags before finding the rule would not take the name.
    await applyChange(e.db, { op: 'rename', name: 'a', to: long }, 2, {
      rules: [{ id: made.id, tags: ['a'] }],
    });
    expect(await names()).toEqual([long]);
    expect((await rename('a', 'nothing')).summary).not.toContain('Finishing');
    expect(await names()).toEqual(['nothing']);
    expect(rule()).toEqual([['nothing']]);
    expect(await readPending(e.db)).toBeUndefined();
  });

  it('rolled back at worker start too', async () => {
    const { rule: made } = await seedRule();
    await applyChange(e.db, { op: 'rename', name: 'a', to: long }, 2, {
      rules: [{ id: made.id, tags: ['a'] }],
    });
    await finishTagChange({ ...e.deps, sites: e.sites });
    expect(await names()).toEqual(['a']);
    expect(rule()).toEqual([['a']]);
    expect(await readPending(e.db)).toBeUndefined();
    expect((await value('tags.tree')).undo).toBeUndefined();
  });
});
