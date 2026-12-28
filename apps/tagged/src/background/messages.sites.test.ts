import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { updateDeveloperSettings } from '../domain/settings';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { createSiteRegistry } from '../domain/sites';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 5, url: `${ORIGIN}/tagged.html` },
};
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };

let e: ShelfEnv;
let router: ReturnType<typeof createMessageRouter>;

beforeEach(async () => {
  e = makeShelfEnv();
  const sites = createSiteRegistry({ api: e.api, db: e.db, locks: e.locks, now: e.deps.now });
  await sites.ready();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, locks: e.locks, now: e.deps.now, sites },
    { extensionId: ID, origin: ORIGIN }
  );
});
// Written for the old interface, where the full page alone may do more.
beforeEach(() => e.api.storage.local.set({ [UI_NEXT_KEY]: false }));
afterEach(() => e.close());

const call = (op: string, args: unknown, sender: unknown = fullTab) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
const value = async (op: string, args: unknown, sender: unknown = fullTab) => {
  const r = await call(op, args, sender);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as Record<string, any>;
};

describe('sites.* and duplicates.* messages', () => {
  it('create, list with description, update, resolve, delete', async () => {
    const saved = await value('sites.save', {
      rule: { pattern: 'docs.test', defaultTags: ['docs'], shelf: 'slow' },
      description: 'Reference material',
    });
    expect(saved.synced).toBe(true);
    const list = await value('sites.list', {});
    // The built-in auto-tags pack is visible too (one extra row, no description).
    expect(list.rules).toHaveLength(2);
    const docsRule = list.rules.find((r: { pattern: string }) => r.pattern === 'docs.test');
    expect(docsRule).toMatchObject({
      pattern: 'docs.test',
      description: 'Reference material',
    });

    await value('sites.save', { id: saved.rule.id, rule: { pattern: 'docs.test', shelf: 'fast' } });
    const r = await value('sites.resolve', { url: 'https://docs.test/a' });
    expect(r.fields.shelf).toBe('fast');
    expect(r.sources.shelf).toBe(saved.rule.id);
    // The built-in `*.*` matches too; the specific rule wins (field by field, §7.10).
    expect(r.matched.map((m: { pattern: string }) => m.pattern)).toEqual(['docs.test', '*.*']);

    expect((await value('sites.delete', { id: saved.rule.id })).deleted).toBe(true);
    expect(
      (await value('sites.list', {})).rules.map((x: { pattern: string }) => x.pattern)
    ).toEqual(['*.*']); // only the undeletable pack is left
  });

  it('rejects an invalid pattern or rule, and unknown args', async () => {
    expect((await call('sites.save', { rule: { pattern: '' } })).ok).toBe(false);
    expect((await call('sites.save', { rule: { pattern: 'a.test', shelf: 'bogus' } })).ok).toBe(
      false
    );
    expect((await call('sites.save', { rule: { pattern: 'a.test' }, extra: 1 })).ok).toBe(false);
    expect((await call('sites.resolve', { url: 'ftp://x' })).ok).toBe(false);
    expect((await call('sites.delete', { id: 5 })).ok).toBe(false);
  });

  it('matchCount counts open tabs and reports a bad pattern', async () => {
    e.api.fake.addTab({ url: 'https://docs.test/a' });
    e.api.fake.addTab({ url: 'https://docs.test/b' });
    e.api.fake.addTab({ url: 'https://other.test/' });
    expect((await value('sites.matchCount', { pattern: 'docs.test' })).count).toBe(2);
    const bad = await value('sites.matchCount', { pattern: 'http://' });
    expect(bad.ok).toBe(false);
  });

  it('only the full tab may manage rules; the palette gets only markPrivate', async () => {
    for (const [op, args] of [
      ['sites.list', {}],
      ['sites.save', { rule: { pattern: 'a.test' } }],
      ['sites.delete', { id: 'x' }],
      ['sites.resolve', { url: 'https://a.test/' }],
      ['sites.matchCount', { pattern: 'a.test' }],
      ['duplicates.get', {}],
      ['duplicates.set', { patch: { action: 'jump' } }],
      ['duplicates.refresh', {}],
    ] as const) {
      expect((await call(op, args, popup)).ok, op).toBe(false);
    }
    const r = await value('sites.markPrivate', { url: 'https://secret.test/x' }, popup);
    expect(r.created).toBe(true);
    expect(r.rule).toMatchObject({ pattern: 'secret.test', private: true });
    // Idempotent: the same host again updates, never duplicates.
    expect(
      (await value('sites.markPrivate', { url: 'https://secret.test/y' }, popup)).created
    ).toBe(false);
    // secret.test plus the visible built-in pack row.
    expect((await value('sites.list', {})).rules).toHaveLength(2);
    expect((await call('sites.markPrivate', { url: 'chrome://settings' }, popup)).ok).toBe(false);
  });

  it('duplicates settings: defaults, set, validation, No Twins status', async () => {
    const got = await value('duplicates.get', {});
    expect(got.settings).toEqual({ action: 'flag', match: 'ignore-hash' });
    expect(got.noTwins).toEqual({ installed: false, dedupeEnabled: false });
    const set = await value('duplicates.set', { patch: { action: 'jump' } });
    expect(set.settings.action).toBe('jump');
    expect((await call('duplicates.set', { patch: { action: 'delete-everything' } })).ok).toBe(
      false
    );
    e.api.fake.installExtension('eoaeamkgdgnmfgfdkkmffhmpncfjidfo', () => ({
      app: 'no-twins',
      version: '0.2.0',
      dedupeEnabled: true,
    }));
    const refreshed = await value('duplicates.refresh', {});
    expect(refreshed.noTwins).toEqual({ installed: true, dedupeEnabled: true, version: '0.2.0' });
    expect((await value('duplicates.get', {})).noTwins.dedupeEnabled).toBe(true);
  });

  it('palette commands: Add site rule opens #sites?add=, Mark private creates a private rule', async () => {
    e.api.fake.addTab({ url: 'https://docs.test/a', active: true });
    const added = await value('commands.run', { id: 'add-site-rule' }, popup);
    expect(added.summary).toBeTruthy();
    const tabs = await e.api.tabs.query({});
    expect(tabs.some((t) => (t.url || t.pendingUrl || '').includes('#sites?add=docs.test'))).toBe(
      true
    );
    const marked = await value('commands.run', { id: 'mark-site-private' }, popup);
    expect(marked.summary).toMatch(/docs\.test is now private/);
    const list = await value('sites.list', {});
    expect(
      list.rules.map((r: { pattern: string; private?: boolean }) => [r.pattern, r.private])
    ).toEqual([
      ['*.*', undefined], // the built-in pack sorts first (createdAt 0)
      ['docs.test', true],
    ]);
  });

  it('markPrivate says so when a narrower public rule keeps the page public', async () => {
    await value('sites.save', { rule: { pattern: 'docs.test/open', private: false } });
    const r = await value('sites.markPrivate', { url: 'https://docs.test/open/page' }, popup);
    expect(r.stillPublicBy).toMatchObject({ pattern: 'docs.test/open' });
    // Another page on the host is private as asked, and there is nothing to warn about.
    const ok = await value('sites.markPrivate', { url: 'https://docs.test/closed' }, popup);
    expect(ok.stillPublicBy).toBeUndefined();
    e.api.fake.addTab({ url: 'https://docs.test/open/page', active: true });
    const marked = await value('commands.run', { id: 'mark-site-private' }, popup);
    expect(marked.summary).toMatch(/NOT private.*docs\.test\/open/);
  });

  it('markPrivate on a fully-qualified (dotted) host really makes the page private', async () => {
    const r = await value('sites.markPrivate', { url: 'https://secret.test./x' }, popup);
    expect(r.stillPublicBy).toBeUndefined();
    const list = await value('sites.list', {});
    expect(list.rules.map((x: { pattern: string }) => x.pattern)).toEqual(['*.*', 'secret.test']); // built-in pack first
    expect((await value('sites.resolve', { url: 'https://secret.test./x' })).private).toBe(true);
    expect((await value('sites.resolve', { url: 'https://secret.test/x' })).private).toBe(true);
  });

  it('stores patterns canonically, so markPrivate updates the rule instead of forking one', async () => {
    await value('sites.save', { rule: { pattern: 'Secret.TEST.' } });
    const list = await value('sites.list', {});
    expect(list.rules.map((x: { pattern: string }) => x.pattern)).toEqual(['*.*', 'secret.test']); // built-in pack first
    const r = await value('sites.markPrivate', { url: 'https://secret.test/x' }, popup);
    expect(r.created).toBe(false); // it found the stored rule by its canonical pattern
    expect((await value('sites.list', {})).rules).toHaveLength(2); // with the built-in pack
  });

  it('markPrivate reports a failure when the URL is still not private after saving', async () => {
    const real = createSiteRegistry({ api: e.api, db: e.db, locks: e.locks, now: e.deps.now });
    await real.ready();
    // A registry whose guard says "public" and which can name no rule to blame.
    const liar = Object.create(real, {
      isPrivateUrl: { value: () => false },
      resolve: {
        value: (u: string) => ({ ...real.resolve(u), sources: {} }),
      },
    });
    const r2 = createMessageRouter(
      { api: e.api, db: e.db, mru: e.mru, locks: e.locks, now: e.deps.now, sites: liar },
      { extensionId: ID, origin: ORIGIN }
    );
    const res = (await r2.handle(
      { type: MESSAGE_TYPE, op: 'sites.markPrivate', args: { url: 'https://secret.test/x' } },
      popup as never
    )) as MessageResponse;
    // Exactly the guard's error: a TypeError from a deleted guard must not pass as 'bad-request'.
    expect(res).toEqual({ ok: false, error: 'bad-request' });
  });

  it('stash applies the site rule default tags, and defaultsForPage reports them', async () => {
    await value('sites.save', { rule: { pattern: 'docs.test', defaultTags: ['work', 'ref'] } });
    expect(
      (await value('tags.defaultsForPage', { url: 'https://docs.test/a' }, popup)).tags
    ).toEqual(['work', 'ref']);
    expect(
      (await value('tags.defaultsForPage', { url: 'https://other.test/a' }, popup)).tags
    ).toEqual([]);
    const tab = e.api.fake.addTab({ url: 'https://docs.test/a' });
    e.api.fake.addTab({ url: 'https://front.test/', active: true });
    await value('stash.tabs', { tabIds: [tab.id] }, popup);
    const page = await e.db.pages.get('https://docs.test/a');
    const names = (await e.db.tags.bulkGet(page?.tagIds ?? [])).map((t) => t?.name).sort();
    expect(names).toEqual(['ref', 'work']);
    // A page elsewhere gets none.
    const other = e.api.fake.addTab({ url: 'https://other.test/a' });
    await value('stash.tabs', { tabIds: [other.id] }, popup);
    expect((await e.db.pages.get('https://other.test/a'))?.tagIds).toEqual([]);
  });

  it('defaultsForPage carries the title, so the palette shows the title-keyed ticket the stash will apply (review #5)', async () => {
    await updateDeveloperSettings(e.api, { prefixes: ['ENG'] });
    const url = 'https://intranet.example.com/board';
    // The URL alone is no work object: nothing keyed to show.
    expect((await value('tags.defaultsForPage', { url }, popup)).tags).toEqual([]);
    // The same page with the tab title carries `ENG-142`, exactly as the subsequent stash will.
    expect(
      (await value('tags.defaultsForPage', { url, title: 'ENG-142: fix stash' }, popup)).tags
    ).toEqual(['ENG-142']);
    const tab = e.api.fake.addTab({ url, title: 'ENG-142: fix stash' });
    e.api.fake.addTab({ url: 'https://front.test/', active: true });
    await value('stash.tabs', { tabIds: [tab.id] }, popup);
    const page = await e.db.pages.get('https://intranet.example.com/board');
    const names = (await e.db.tags.bulkGet(page?.tagIds ?? [])).map((t) => t?.name);
    expect(names).toContain('ENG-142');
  });
});
