import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mergeDuplicates, undoMerge } from '../domain/context/duplicates';
import { saveEnvironment, savePreset, saveProfile } from '../domain/dev/store';
import { tagPage } from '../domain/tags';
import { madeTag, removeUnusedMadeTags } from '../domain/tags/made';
import { saveWorkspace } from '../domain/workspaces/store';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

/**
 * The old interface saves after the new one has stored its fields: nothing it does not know about
 * may be lost.
 */
const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: { id: 5 } };
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };

let e: Env;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(async () => {
  e = makeEnv();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.now },
    { extensionId: ID, origin: ORIGIN }
  );
  await e.sites.ready();
});
afterEach(() => e.close());

const value = async (op: string, args: unknown = {}, sender: unknown = fullTab) => {
  const r = (await router.handle(
    { type: MESSAGE_TYPE, op, args },
    sender as never
  )) as MessageResponse;
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as Record<string, any>;
};

const URL_A = 'https://a.test/x';
const NEW_TAG = { emoji: '💼', about: 'client', slot: 4 };

/** A tag and a page as the new interface leaves them. */
async function seed(url = URL_A, name = 'work') {
  await tagPage(e.db, { url }, [name], { now: e.now });
  const tag = (await e.db.tags.where('key').equals(name).first()) as { id: string };
  await e.db.tags.update(tag.id, NEW_TAG);
  await e.db.pages.update(url, { name: 'My name', note: 'my note', matchKey: 'later' } as never);
  return tag.id;
}
const theTag = async (name = 'work') => e.db.tags.where('key').equals(name).first();
const thePage = async (url = URL_A) => e.db.pages.get(url);
const PAGE_KEPT = { name: 'My name', note: 'my note', matchKey: 'later' };

describe('old-interface saves keep the new fields', () => {
  it('a tag colour, and tagging and untagging a page', async () => {
    await seed();
    await value('tags.setColor', { name: 'work', color: 'red' });
    await value('tags.setColor', { name: 'work', color: null });
    await tagPage(e.db, { url: URL_A, title: 'New title' }, ['more'], { now: e.now });
    expect(await theTag()).toMatchObject(NEW_TAG);
    expect(await thePage()).toMatchObject(PAGE_KEPT);
  });

  it('a tag rename and its Undo, also for the paths that name it', async () => {
    await seed();
    await e.db.savedPaths.add({
      id: 'p',
      site: 'a.test',
      name: 'n',
      path: '/',
      params: {},
      tags: ['work'],
      createdAt: 1,
    });
    await value('tags.apply', { op: 'rename', name: 'work', to: 'job' });
    expect(await theTag('job')).toMatchObject(NEW_TAG);
    expect((await e.db.savedPaths.get('p'))?.tags).toEqual(['job']);
    await value('tags.undo');
    expect(await theTag()).toMatchObject(NEW_TAG);
    expect((await e.db.savedPaths.get('p'))?.tags).toEqual(['work']);
  });

  it('a tag delete and its Undo', async () => {
    await seed();
    await e.db.savedPaths.add({
      id: 'p',
      site: 'a.test',
      name: 'n',
      path: '/',
      params: {},
      tags: ['work', 'other'],
      createdAt: 1,
    });
    await value('tags.apply', { op: 'delete', name: 'work', scope: 'all' });
    expect((await e.db.savedPaths.get('p'))?.tags).toEqual(['other']);
    await value('tags.undo');
    expect(await theTag()).toMatchObject(NEW_TAG);
    expect((await e.db.savedPaths.get('p'))?.tags).toEqual(['other', 'work']);
  });

  it('a number key given away since a delete is not taken back twice', async () => {
    await seed();
    await value('tags.apply', { op: 'delete', name: 'work', scope: 'all' });
    await tagPage(e.db, { url: URL_A }, ['new'], { now: e.now });
    await e.db.tags.toCollection().modify({ slot: 4 });
    await value('tags.undo');
    expect((await e.db.tags.toArray()).filter((t) => t.slot === 4).map((t) => t.name)).toEqual([
      'new',
    ]);
    expect(await theTag()).toMatchObject({ emoji: '💼', about: 'client' });
  });

  it('a job Undo does not delete a tag the person has since given an emoji or a key', async () => {
    await tagPage(e.db, { url: URL_A }, ['a', 'b', 'c', 'd'], { now: e.now });
    const made = (await e.db.tags.toArray()).map(madeTag);
    await e.db.pages.clear();
    await e.db.tags.where('key').equals('a').modify({ emoji: 'x' });
    await e.db.tags.where('key').equals('b').modify({ about: 'x' });
    await e.db.tags.where('key').equals('c').modify({ slot: 1 });
    await e.db.transaction('rw', [e.db.tags, e.db.pages, e.db.workspaces, e.db.meta], () =>
      removeUnusedMadeTags(e.db, made)
    );
    expect((await e.db.tags.toArray()).map((t) => t.name).sort()).toEqual(['a', 'b', 'c']);
  });

  it('a workspace saved from the old form, then cleared by the new one', async () => {
    const w = await saveWorkspace(
      e.db,
      { name: 'Client', color: 'blue', include: ['a'], exclude: [], emoji: '🌴', note: 'here' },
      1
    );
    await value('workspaces.save', {
      id: w.id,
      name: 'Client 2',
      color: 'red',
      include: ['b'],
      exclude: [],
    });
    expect(await e.db.workspaces.get(w.id)).toMatchObject({
      name: 'Client 2',
      emoji: '🌴',
      note: 'here',
    });
    await saveWorkspace(
      e.db,
      { name: 'Client 2', color: 'red', include: [], exclude: [], emoji: '', note: '' },
      2,
      w.id
    );
    expect(await e.db.workspaces.get(w.id)).not.toHaveProperty('emoji');
    expect(await e.db.workspaces.get(w.id)).not.toHaveProperty('note');
  });

  it('reading: opening, finishing, Undo and adding again', async () => {
    await seed();
    await e.db.reading.add({ key: URL_A, status: 'unread', addedAt: 1, keptAt: 9 });
    await value('reading.open', { key: URL_A });
    const { undo } = await value('reading.status', { keys: [URL_A], status: 'finished' });
    await value('reading.undo', { id: undo });
    expect(await e.db.reading.get(URL_A)).toMatchObject({ keptAt: 9 });
    expect(await thePage()).toMatchObject(PAGE_KEPT);
  });

  it('merging two saved pages and taking it back', async () => {
    const other = 'https://www.a.test/x';
    await tagPage(e.db, { url: URL_A }, ['t'], { now: e.now });
    await seed(other);
    const health = {
      api: e.api,
      db: e.db,
      locks: e.locks,
      now: e.now,
      isPrivate: () => false,
    };
    const merged = await mergeDuplicates(health, [URL_A, other]);
    if (merged.status !== 'merged') throw new Error(merged.summary);
    expect(await thePage(merged.keptKey)).toMatchObject({ name: 'My name', matchKey: 'later' });
    await undoMerge(health, merged.undoId);
    expect(await thePage()).not.toHaveProperty('name');
    expect(await e.db.pages.count()).toBe(2);
    expect(await thePage(other)).toMatchObject(PAGE_KEPT);
  });

  it('dev items: the old form keeps the site, what a test user is for and "apply itself"', async () => {
    const env = await saveEnvironment(
      e.db,
      { label: 'local', origin: 'http://localhost:3000', site: 'localhost:3000' },
      e.now
    );
    await e.db.devEnvironments.update(env.id, { later: 1 } as never);
    await value('dev.environments.save', {
      id: env.id,
      label: 'Local',
      origin: 'http://localhost:4000',
    });
    expect(await e.db.devEnvironments.get(env.id)).toMatchObject({
      site: 'localhost:3000',
      later: 1,
    });
    const preset = await savePreset(e.db, { name: 'd', params: { a: '1' } }, e.now);
    await e.db.queryPresets.update(preset.id, { later: 1 } as never);
    await value('dev.presets.save', { id: preset.id, name: 'd2', params: { a: '2' } });
    expect(await e.db.queryPresets.get(preset.id)).toMatchObject({ later: 1 });
    const user = await saveProfile(
      e.db,
      { name: 'admin', pattern: 'http://localhost/*', about: 'all rights', auto: true },
      e.now
    );
    await value('dev.profiles.save', { id: user.id, name: 'root', pattern: 'http://localhost/*' });
    expect(await e.db.authProfiles.get(user.id)).toMatchObject({ about: 'all rights', auto: true });
    const fresh = await saveProfile(e.db, { name: 'n', pattern: 'http://localhost/*' }, e.now);
    expect(fresh.auto ?? false).toBe(false);
  });
});

describe('developer addresses and sites', () => {
  const save = (label: string, origin: string, site?: string) =>
    saveEnvironment(e.db, { label, origin, ...(site ? { site } : {}) }, e.now);

  it('names are unique per site, not over all', async () => {
    await save('staging', 'https://s.example');
    await save('staging', 'https://s.a.test', 'a.test');
    await save('staging', 'https://s.b.test', 'b.test');
    await expect(save('Staging', 'https://x.a.test', 'a.test')).rejects.toThrow('already exists');
    await expect(save('STAGING', 'https://x.example')).rejects.toThrow('already exists');
  });

  it('three addresses from before sites switch between each other as they did', async () => {
    // As version 18 stored them: no site.
    for (const [id, origin] of [
      ['local', 'http://localhost:3000'],
      ['staging', 'https://staging.example.com'],
      ['prod', 'https://example.com'],
    ]) {
      await e.db.devEnvironments.add({
        id: id as string,
        label: id as string,
        origin: origin as string,
        createdAt: 1,
      });
    }
    const tab = await e.api.tabs.create({ url: 'http://localhost:3000/a?q=1#h', active: true });
    e.api.fake.completeLoad(tab.id);
    for (const [id, want] of [
      ['staging', 'https://staging.example.com/a?q=1#h'],
      ['prod', 'https://example.com/a?q=1#h'],
      ['local', 'http://localhost:3000/a?q=1#h'],
    ]) {
      await value('dev.run', { kind: 'environment', id }, popup);
      e.api.fake.completeLoad(tab.id);
      expect((await e.api.tabs.get(tab.id)).url).toBe(want);
    }
  });

  it("lists the current site's addresses first, then the shared ones, then other sites'", async () => {
    await save('staging', 'https://s.other.test', 'other.test');
    await save('staging', 'https://shared.example');
    await save('staging', 'https://s.mine.test', 'mine.test');
    const tab = await e.api.tabs.create({ url: 'https://s.mine.test/a', active: true });
    e.api.fake.completeLoad(tab.id);
    const { items } = await value('dev.list', { filter: 'stag' }, popup);
    expect(items.map((i: any) => i.detail)).toEqual([
      'https://s.mine.test',
      'https://shared.example',
      'https://s.other.test',
    ]);
  });
});
