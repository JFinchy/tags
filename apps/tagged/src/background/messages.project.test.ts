import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildExport, importExport } from '../domain/data';
import { RUN_KEY, runningStepTabIds, storedRun } from '../domain/project/run';
import { readSteps } from '../domain/project/steps';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { purgePrivateState } from '../domain/sites/purge';
import { tagPage } from '../domain/tags';
import { writePresentingState } from '../domain/visibility/filter';
import { saveWorkspace } from '../domain/workspaces/store';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE } from './messages';
import type { NewsItem } from './messages.news';
import type { StepsAnswer } from './messages.project';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const page = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: { id: 999, url: ORIGIN } };

let e: Env;
let router: ReturnType<typeof createMessageRouter>;
let wsId: string;

beforeEach(async () => {
  e = makeEnv();
  const { api, db, locks, now, sites, mru } = e;
  router = createMessageRouter(
    { api, db, mru, sites, locks, now },
    { extensionId: ID, origin: ORIGIN }
  );
  await api.storage.local.set({ [UI_NEXT_KEY]: true });
  const ws = { name: 'Push', color: 'red' as const, include: ['push'], exclude: [] };
  wsId = (await saveWorkspace(db, ws, now())).id;
});
afterEach(() => e.close());

const send = (op: string, args: unknown = {}) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, page as never);
async function value<T>(op: string, args: unknown = {}): Promise<T> {
  const r = await send(op, args);
  if (!r?.ok) throw new Error(`${op}: ${r && !r.ok ? r.error : 'none'}`);
  return r.value as T;
}
type Said = { summary: string; step?: string };
const undo = (id: string | undefined) =>
  value<{ ok: boolean; notes: string[] }>('history.undo', { id });
const row = () => e.db.workspaces.get(wsId);

describe('a project sorted by kind', () => {
  it('is remembered, survives a change of its tags, and can be undone', async () => {
    const on = await value<Said>('project.kinds', { id: wsId, on: true });
    expect(on.summary).toBe('Sorted into pull requests, decisions, sites and so on');
    await value('workspaces.save', {
      id: wsId,
      name: 'Push',
      color: 'red',
      include: ['push', 'x'],
      exclude: [],
    });
    expect((await row())?.kinds).toBe(true);
    expect((await undo(on.step)).ok).toBe(true);
    expect((await row())?.kinds).toBeUndefined();
    expect((await row())?.include).toEqual(['push', 'x']);
  });

  it('leaves no step when nothing changed', async () => {
    await value('project.kinds', { id: wsId, on: false });
    expect(await value<Said>('project.kinds', { id: 'gone', on: true })).toEqual({
      summary: 'That workspace is no longer there.',
    });
    expect(await e.db.history.count()).toBe(0);
  });

  it('gives its own tag no number key, unless one was chosen for it', async () => {
    const slots = async () =>
      (await value<{ tagSlots: { name: string }[] }>('tabs.list', {})).tagSlots.map((s) => s.name);
    await tagPage(e.db, { url: 'https://a.example/', title: 'A' }, ['push', 'work'], {
      now: e.now,
    });
    expect((await slots()).sort()).toEqual(['push', 'work']);
    await value('project.kinds', { id: wsId, on: true });
    expect(await slots()).toEqual(['work']);
    const tag = await e.db.tags.where('key').equals('push').first();
    await e.db.tags.update(tag?.id as string, { slot: 4 });
    expect((await slots()).sort()).toEqual(['push', 'work']);
  });
});

const PR = 'https://github.com/acme/app/pull/490';
const STAGING = 'https://staging.example.com/';
const DEPLOY = 'https://deploy.example.com/run';
const WORDS = ['It is approved', 'Sign in on staging', 'Run the deploy', 'Post the notes'];
type Answer = { ok: boolean; summary: string; step?: string };
type Going = Extract<StepsAnswer, { status: 'ok' }>;
const steps = (id = wsId) => value<Going>('project.steps', { id });
const start = (id = wsId) => value<Answer>('project.start', { id });
const end = () => value<Answer>('project.end', { id: wsId });
const tick = async (n: number, on = true) =>
  value<Answer>('project.tick', { id: wsId, step: (await steps()).steps[n]?.id, on });
const openTabs = () => e.api.tabs.query({});
const urlOf = (t: { url?: string; pendingUrl?: string }) => t.pendingUrl || t.url;
const mine = async () => {
  const ids = await runningStepTabIds({
    api: e.api,
    db: e.db,
    sites: e.sites,
    isPrivate: (u) => e.sites.isPrivateUrl(u),
  });
  return (await openTabs())
    .filter((t) => ids.has(t.id))
    .map(urlOf)
    .sort();
};

/** Three pages, four steps: the pull request comes back at the end. */
async function write(rows = [PR, STAGING, DEPLOY, PR].map((url, i) => ({ url, text: WORDS[i] }))) {
  for (const url of [PR, STAGING, DEPLOY]) {
    await tagPage(e.db, { url, title: `Page ${url}` }, ['push'], { now: e.now });
  }
  return value<Answer>('project.saveSteps', { id: wsId, steps: rows });
}

describe('writing steps', () => {
  it('keeps them in order, without the empty ones, and can be undone', async () => {
    const saved = await write([
      { url: STAGING, text: '  Look  ' },
      { url: PR, text: ' ' },
      { url: DEPLOY, text: 'Run' },
    ]);
    expect(saved.summary).toBe('Saved the steps');
    const now = await steps();
    expect(now.steps.map((s) => [s.url, s.text])).toEqual([
      [STAGING, 'Look'],
      [DEPLOY, 'Run'],
    ]);
    expect(now.pages.map((p) => p.url)).toEqual([PR]);
    await undo(saved.step);
    expect((await row())?.steps).toBeUndefined();
  });

  it('takes no page from outside the workspace, and at least one step', async () => {
    const got = await write([{ url: 'https://evil.example/', text: 'Go' }]);
    expect(got).toEqual({ ok: false, summary: 'Write at least one step.' });
    expect((await start()).summary).toBe('Write at least one step.');
    expect(await e.db.history.count()).toBe(0);
  });

  it('keeps a step whose page lost its tag', async () => {
    await write();
    await e.db.pages.clear();
    const { steps: now } = await steps();
    await value('project.saveSteps', {
      id: wsId,
      steps: now.map(({ id, url }) => ({ id, url, text: 'Same' })),
    });
    expect((await steps()).steps.map((s) => s.id)).toEqual(now.map((s) => s.id));
  });
});

describe('a run', () => {
  beforeEach(async () => {
    await write();
  });

  it('opens each page once in one new window, takes an open one along, and Undo puts it back', async () => {
    const home = e.api.fake.addTab({ url: 'https://home.example/', active: true });
    const staging = e.api.fake.addTab({ url: STAGING, active: false });
    const began = await start();
    expect(began.summary).toBe('Started “Push” in its own window: 3 pages');
    const all = await openTabs();
    const run = all.filter((t) => t.windowId !== home.windowId);
    expect(run.sort((a, b) => a.index - b.index).map(urlOf)).toEqual([PR, STAGING, DEPLOY]);
    expect(run.map((t) => t.id)).toContain(staging.id);
    expect(new Set(run.map((t) => t.windowId)).size).toBe(1);
    expect(await value('workspaces.active', {})).toMatchObject({ active: { id: wsId } });
    expect(await mine()).toEqual([PR, STAGING, DEPLOY].sort());

    expect((await undo(began.step)).ok).toBe(true);
    // Tagged never closes the last tab of a window without leaving an empty one.
    const left = (await openTabs()).map(urlOf).filter((u) => u !== 'chrome://newtab/');
    expect(left.sort()).toEqual(['https://home.example/', STAGING]);
    expect(await storedRun(e.db)).toBeUndefined();
    expect(await mine()).toEqual([]);
  });

  it('leaves a pinned page where it is', async () => {
    const pinned = e.api.fake.addTab({ url: STAGING, pinned: true, active: true });
    await start();
    expect((await e.api.tabs.get(pinned.id)).windowId).toBe(pinned.windowId);
    expect((await openTabs()).filter((t) => urlOf(t) === STAGING)).toHaveLength(1);
    expect(await mine()).toContain(STAGING);
  });

  it('begins with nothing ticked every time, and remembers how the last one ended', async () => {
    await start();
    await tick(0);
    await tick(2);
    const ended = await end();
    expect(ended.summary).toBe('Stopped “Push”: 2 of 4 steps');
    expect((await steps()).last).toMatchObject({ done: 2, total: 4 });
    await start();
    expect((await steps()).steps.some((s) => s.done)).toBe(false);
    for (const n of [0, 1, 2]) await tick(n);
    expect((await tick(3)).summary).toBe('Every step is done. Finish when you are ready.');
    expect((await end()).summary).toBe('Finished “Push”: 4 of 4 steps');
  });

  it('ticks one step once, and undoes just that one', async () => {
    await start();
    const first = await tick(0);
    await tick(1);
    expect((await tick(0)).step).toBeUndefined();
    await undo(first.step);
    expect((await steps()).steps.map((s) => s.done)).toEqual([false, true, false, false]);
  });

  it('goes on again when stopping is undone', async () => {
    await start();
    await tick(0);
    const ended = await end();
    await undo(ended.step);
    const again = await steps();
    expect(again.startedAt).toBeDefined();
    expect(again.steps.filter((s) => s.done)).toHaveLength(1);
    expect(again.last).toBeUndefined();
  });

  it('refuses a second one, also of another workspace', async () => {
    const other = await saveWorkspace(
      e.db,
      { name: 'Release', color: 'blue', include: ['push'], exclude: [] },
      e.now()
    );
    await value('project.saveSteps', { id: other.id, steps: [{ url: PR, text: 'Read' }] });
    await start();
    const before = (await openTabs()).length;
    for (const id of [other.id, wsId]) {
      expect(await start(id)).toEqual({
        ok: false,
        summary: '“Push” is still going. Finish that one first.',
      });
    }
    expect(await openTabs()).toHaveLength(before);
    // One that is gone does not stand in the way.
    await value('workspaces.delete', { id: wsId });
    expect((await start(other.id)).ok).toBe(true);
  });

  it('opens the page of a step again when it was closed, in the same window', async () => {
    await start();
    const [tab] = (await openTabs()).filter((t) => urlOf(t) === DEPLOY);
    await e.api.tabs.remove(tab?.id as number);
    expect(await mine()).not.toContain(DEPLOY);
    const step = (await steps()).steps[2]?.id;
    expect((await value<Answer>('project.open', { id: wsId, step })).ok).toBe(true);
    const back = (await openTabs()).filter((t) => urlOf(t) === DEPLOY);
    expect(back.map((t) => t.windowId)).toEqual([tab?.windowId]);
    await value('project.open', { id: wsId, step });
    expect((await openTabs()).filter((t) => urlOf(t) === DEPLOY)).toHaveLength(1);
  });

  it('is still there after a restart, and finds its pages by their address', async () => {
    await start();
    await tick(0);
    // Chrome gives every tab another number, and one of the old numbers to a page of your own.
    const old = await openTabs();
    await e.api.storage.session.remove('taggedSessionId');
    for (const url of [PR, STAGING, DEPLOY]) e.api.fake.addTab({ url, active: false });
    await e.api.tabs.update(old[0]?.id as number, { url: 'https://mail.example/' });
    await e.api.tabs.remove(old.slice(1).map((t) => t.id));
    expect((await steps()).steps.map((s) => s.done)).toEqual([true, false, false, false]);
    expect(await mine()).toEqual([PR, STAGING, DEPLOY].sort());
  });

  it('counts a tab of the run that went to another page as its own', async () => {
    await start();
    const [tab] = (await openTabs()).filter((t) => urlOf(t) === DEPLOY);
    await e.api.tabs.update(tab?.id as number, { url: 'https://deploy.example.com/run/77' });
    expect(await mine()).toContain('https://deploy.example.com/run/77');
  });

  it('tells the next step above the list, and Done ticks that one only', async () => {
    const news = async () => (await value<{ item: NewsItem | null }>('news.get')).item;
    expect(await news()).toBeNull();
    await start();
    const first = await news();
    expect(first).toMatchObject({
      kind: 'run',
      yes: 'Done',
      steps: { id: wsId, name: 'Push', done: 0, total: 4, next: 'It is approved' },
    });
    const done = await value<Said>('news.do', { id: first?.id });
    expect(done.summary).toBe('Done: It is approved');
    expect(done.step).toBeDefined();
    // The same press again is about a step that is done.
    await value('news.do', { id: first?.id });
    expect((await news())?.steps).toMatchObject({ done: 1, next: 'Sign in on staging' });
    for (const n of [1, 2, 3]) await tick(n);
    const last = await news();
    expect(last?.text).toBe('Push: 4 of 4. Every step is done.');
    expect(last?.yes).toBeUndefined();
  });

  it('shows nothing of it while presenting', async () => {
    await start();
    await writePresentingState(e.api, { on: true, mode: 'except', hideIds: [] });
    expect((await value<{ item: unknown }>('news.get')).item).toBeNull();
    expect((await send('project.steps', { id: wsId }))?.ok).toBe(false);
    const list = await value<object>('workspaces.list');
    expect(JSON.stringify(list)).not.toContain('"steps"');
  });
});

describe('private sites', () => {
  const makePrivate = async (pattern: string) => {
    await e.sites.create({ pattern, private: true });
    const { api, db, locks, mru, sites } = e;
    await purgePrivateState({ api, db, locks, mru, sites });
  };

  it('take their steps and ticks along, and the rest goes on', async () => {
    await write();
    await start();
    await tick(1);
    await tick(0);
    await makePrivate('staging.example.com');
    const left = JSON.stringify([await e.db.workspaces.toArray(), await e.db.meta.toArray()]);
    expect(left).not.toContain('staging');
    expect((await steps()).steps.map((s) => s.done)).toEqual([true, false, false]);
    expect(await mine()).not.toContain(STAGING);
  });

  it('leave no words about them in History', async () => {
    await write();
    await start();
    await tick(1);
    const said = async () => JSON.stringify(await e.db.history.toArray());
    const { text } = (await steps()).steps[1] as { text: string };
    expect(await said()).toContain(`Done: ${text}`);
    await makePrivate('staging.example.com');
    expect(await said()).not.toContain(text);
  });

  it('end a run that has no step left', async () => {
    await write([{ url: STAGING, text: 'Look' }]);
    await start();
    await makePrivate('staging.example.com');
    expect(await e.db.meta.get(RUN_KEY)).toBeUndefined();
    expect((await row())?.steps).toBeUndefined();
  });
});

describe('steps read from a file', () => {
  it('fill a workspace that has none, never replace your own, and skip private sites', async () => {
    await write([PR, STAGING].map((url, i) => ({ url, text: WORDS[i] })));
    const { api, db, locks, now, sites } = e;
    const { json } = await buildExport(api, db, { now, appVersion: '1', sites });
    await sites.create({ pattern: 'staging.example.com', private: true });
    const bring = () =>
      importExport({ api, db, locks, now, sites }, json, { includeSettings: true });
    await db.workspaces.toCollection().modify((w) => {
      delete w.steps;
    });
    await bring();
    expect((await row())?.steps?.map((s) => s.url)).toEqual([PR]);
    await db.workspaces.toCollection().modify((w) => {
      if (w.steps?.[0]) w.steps[0].text = 'Mine';
    });
    await bring();
    expect((await row())?.steps?.map((s) => s.text)).toEqual(['Mine']);
  });

  it('leaves out what is no step', () => {
    const good = { id: 'a', url: PR, title: 'T', text: 'Do' };
    const bad = [null, 1, { ...good, url: 'javascript:alert(1)' }, { ...good, text: ' ' }];
    expect(readSteps([...bad, good])).toEqual([good]);
    expect(new Set(readSteps([good, good]).map((s) => s.id)).size).toBe(2);
    expect(readSteps(Array(80).fill(good))).toHaveLength(50);
    expect(readSteps('x')).toEqual([]);
  });
});
