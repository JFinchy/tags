import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GITHUB_ORIGIN } from '../domain/github/client';
import { createGithubService } from '../domain/github/service';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { purgePrivateState } from '../domain/sites/purge';
import { tagPage } from '../domain/tags';
import { writePresentingState } from '../domain/visibility/filter';
import { type Env, makeEnv } from '../test-support/env';
import { fakeGithub } from '../test-support/github-fake';
import { createMessageRouter, MESSAGE_TYPE } from './messages';
import type { AboutAnswer } from './messages.about';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const page = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: { id: 999, url: ORIGIN } };
const PR = 'https://github.com/acme/tags/pull/482';
const ISSUE = 'https://github.com/acme/tags/issues/471';
const ADR = 'https://github.com/acme/tags/blob/main/docs/adr/0014-sessions.md';
const PREVIEW = 'https://pr-482.staging.example.com/';
const DOCS = 'https://docs.example.com/oauth';

let e: Env;
let gh: ReturnType<typeof fakeGithub>;
let router: ReturnType<typeof createMessageRouter>;

beforeEach(async () => {
  e = makeEnv();
  gh = fakeGithub();
  const { api, db, locks, now, sites, mru } = e;
  const github = createGithubService({ api, db, locks, now, sites, fetch: gh.fetch });
  router = createMessageRouter(
    { api, db, mru, sites, locks, now, github },
    { extensionId: ID, origin: ORIGIN }
  );
  await api.storage.local.set({ [UI_NEXT_KEY]: true });
});
afterEach(() => e.close());

const send = (op: string, args: unknown = {}) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, page as never);
async function value<T>(op: string, args: unknown = {}): Promise<T> {
  const r = await send(op, args);
  if (!r?.ok) throw new Error(`${op}: ${r && !r.ok ? r.error : 'none'}`);
  return r.value as T;
}
const about = async (url?: string) => {
  const a = await value<AboutAnswer>('about.get', url ? { url } : {});
  if (a.status !== 'ok') throw new Error(a.why);
  return a;
};
const save = (url: string, title: string, ...tags: string[]) =>
  tagPage(e.db, { url, title }, tags, { now: e.now });
const urls = async () => (await e.api.tabs.query({})).map((t) => t.pendingUrl || t.url);
const undo = (id: string | undefined) =>
  value<{ ok: boolean; notes: string[] }>('history.undo', { id });
const everything = async () =>
  JSON.stringify([
    await e.db.pages.toArray(),
    await e.db.tags.toArray(),
    await e.db.workspaces.toArray(),
    await urls(),
  ]);

async function connect() {
  await e.api.permissions.request({ origins: [GITHUB_ORIGIN] });
  gh.set('acme/tags#482', {
    body: `Fixes #471\n\nSee ${ADR}`,
    previews: [{ state: 'SUCCESS', environmentUrl: PREVIEW }],
  });
  gh.set('acme/tags#477', { body: 'Part of #471' });
  e.api.fake.addTab({ url: PR, title: 'Fix login redirect loop, pull request 482', active: true });
  e.api.fake.addTab({
    url: 'https://github.com/acme/tags/pull/477',
    title: 'Session checks',
    active: false,
  });
  await value('github.connect', { token: `github_pat_${'x'.repeat(40)}` });
}

describe('everything about a page', () => {
  it('uses what GitHub already gave: issue, decision, preview and a sister pull request', async () => {
    await connect();
    const asked = gh.requests.length;
    const { items, github, page: me } = await about();
    expect(me.url).toBe(PR);
    expect(github).toBe(true);
    expect(items.map((i) => [i.url, i.why, i.sure, i.open])).toEqual([
      [ISSUE, 'It closes this issue', true, false],
      [ADR, 'Linked in its description', true, false],
      [PREVIEW, 'Its preview site', true, false],
      ['https://github.com/acme/tags/pull/477', 'Mentions the same issue', true, true],
    ]);
    expect(gh.requests).toHaveLength(asked);
  });

  it('works from the issue as well', async () => {
    await connect();
    await save(ISSUE, 'Login loops', 'auth');
    const { items } = await about(ISSUE);
    expect(items.find((i) => i.url === PR)?.why).toBe('It closes this issue');
  });

  it('works without GitHub, and says that it is not connected', async () => {
    await save(PR, 'Fix login redirect loop, pull request 482', 'auth');
    await save(DOCS, 'OAuth explained', 'auth');
    const got = await about(PR);
    expect(got).toMatchObject({ github: false, name: 'Fix login redirect loop' });
    expect(got.items.map((i) => i.why)).toEqual(['Also tagged #auth']);
    expect(gh.requests).toEqual([]);
  });

  it('says why a page of Chrome or of Tagged has nothing', async () => {
    for (const url of ['chrome://extensions/', `${ORIGIN}/tagged.html`, ''])
      expect(await value('about.get', { url })).toMatchObject({
        status: 'none',
        why: expect.stringMatching(/^Open a website first/),
      });
  });

  it('says so when nothing goes with it, and changes nothing by looking', async () => {
    await save(PR, 'Alone');
    const before = await everything();
    expect((await about(PR)).items).toEqual([]);
    expect(await everything()).toBe(before);
  });

  it('looks at nothing private: a site, a window, or what a description links to', async () => {
    await connect();
    await e.sites.create({ pattern: 'staging.example.com', private: true });
    expect((await about()).items.map((i) => i.url)).not.toContain(PREVIEW);
    expect(await value('about.get', { url: PREVIEW })).toMatchObject({ status: 'none' });

    const tab = e.api.fake.addTab({ url: 'https://secret.example/', active: false });
    e.api.fake.setIncognito(tab.id, true);
    expect(await value('about.get', { url: tab.url })).toMatchObject({ status: 'none' });
    await e.sites.create({ pattern: 'github.com', private: true });
    await purgePrivateState({
      api: e.api,
      db: e.db,
      locks: e.locks,
      mru: e.mru,
      sites: e.sites,
    });
    expect(await e.db.githubItems.count()).toBe(0);
  });

  it('is not answered while presenting', async () => {
    await save(PR, 'x', 'auth');
    await writePresentingState(e.api, { on: true, mode: 'except', hideIds: [] });
    expect((await send('about.get', { url: PR }))?.ok).toBe(false);
  });
});

describe('opening them', () => {
  it('opens the ticked ones that are not open, and Undo closes just those', async () => {
    await connect();
    const before = await urls();
    const { summary, step } = await value<{ summary: string; step: string }>('about.open', {
      url: PR,
      pages: [ISSUE, ADR, 'https://github.com/acme/tags/pull/477'],
    });
    expect(summary).toBe('Opened 2 pages. One was open already');
    expect(await urls()).toEqual([...before, ISSUE, ADR]);
    expect((await undo(step)).ok).toBe(true);
    expect(await urls()).toEqual(before);
  });

  it('opens nothing it did not list itself', async () => {
    await connect();
    const before = await urls();
    expect((await send('about.open', { url: PR, pages: ['https://evil.example/'] }))?.ok).toBe(
      false
    );
    expect(await urls()).toEqual(before);
  });
});

describe('keeping them together', () => {
  const keep = (name: string, pages = [ISSUE, ADR]) =>
    value<{ summary: string; id?: string; step?: string }>('about.keep', { url: PR, name, pages });

  it('makes a workspace of one new tag; Undo takes all of it back', async () => {
    await connect();
    const open = await urls();
    const { summary, id, step } = await keep('Login loop');
    expect(summary).toBe('Made “Login loop” with 3 pages. Anything you tag #login-loop joins it.');
    expect(await e.db.workspaces.get(id as string)).toMatchObject({
      include: ['login-loop'],
      kinds: true,
    });
    expect((await e.db.pages.toArray()).map((p) => p.url).sort()).toEqual([ADR, ISSUE, PR].sort());
    expect(await urls()).toEqual(open);

    expect((await undo(step)).ok).toBe(true);
    expect(await e.db.workspaces.count()).toBe(0);
    expect(await e.db.tags.count()).toBe(0);
    expect((await e.db.pages.toArray()).every((p) => p.tagIds.length === 0)).toBe(true);

    expect((await value<{ ok: boolean }>('history.redo', { id: step })).ok).toBe(true);
    expect(await e.db.workspaces.count()).toBe(1);
    expect((await e.db.pages.toArray()).every((p) => p.tagIds.length === 1)).toBe(true);
  });

  it('keeps the workspace when a note or steps were written in it since', async () => {
    await connect();
    const { id, step } = await keep('Login loop');
    await e.db.workspaces.update(id as string, { note: 'Ask Sam', updatedAt: 9 });
    expect((await undo(step)).notes).toContain('Kept “Login loop”: it was changed since.');
    expect(await e.db.workspaces.get(id as string)).toMatchObject({ note: 'Ask Sam' });
  });

  it('keeps the tag when something was written about it since', async () => {
    await connect();
    const { step } = await keep('Login loop');
    await e.db.tags.toCollection().modify({ about: 'All about the loop' });
    await undo(step);
    expect(await e.db.workspaces.count()).toBe(0);
    expect(await e.db.tags.toArray()).toMatchObject([{ about: 'All about the loop' }]);
  });

  it('leaves a tag and pages from before alone when undone', async () => {
    await connect();
    await save(DOCS, 'Docs', 'login-loop');
    await save(ISSUE, 'My name for it', 'login-loop');
    const { summary, step } = await keep('login loop');
    expect(summary).toContain('with 4 pages');
    await undo(step);
    const left = (await e.db.pages.toArray()).filter((p) => p.tagIds.length > 0);
    expect(left.map((p) => p.url).sort()).toEqual([DOCS, ISSUE]);
    expect((await e.db.pages.get(ISSUE))?.title).toBe('My name for it');
  });

  it('asks for a name, and refuses one that is taken, changing nothing', async () => {
    await connect();
    await e.db.workspaces.add({
      id: 'w',
      name: 'Login',
      key: 'login',
      color: 'blue',
      include: [],
      exclude: [],
      createdAt: 1,
      updatedAt: 1,
    });
    const before = await everything();
    expect((await keep('  ')).summary).toBe('Give it a name first.');
    expect((await keep('LOGIN')).summary).toBe('“LOGIN” already exists. Pick another name.');
    expect((await keep('x'.repeat(101))).summary).toBe('That name is too long.');
    expect(await everything()).toBe(before);
    expect(await e.db.history.count()).toBe(0);
  });
});
