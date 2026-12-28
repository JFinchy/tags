import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tab } from '../../platform/chrome-api';
import { getOrCreateSessionId } from '../../platform/session';
import { type Env, makeEnv, tabExists, taggedFolderChildren } from '../../test-support/env';
import { createHistoryAdapters, type HistoryAdapterDeps } from '../history/adapters';
import { listHistory, undoHistoryStep } from '../history/store';
import { RUN_KEY } from '../project/run';
import { setCommitPolls } from '../snapshots/lazy';
import { CLOSE_WAIT } from '../stash/remove';
import { ACTIVE_WORKSPACE_KEY, readActiveWorkspace } from '../workspaces/switch';
import { type DayDeps, planWrapUp, wrapUp } from './end';
import { DAY_LEFT_KEY, readLeft } from './left';
import { bringBack, morningOffer, startFresh } from './morning';

const EVENING = new Date(2026, 11, 24, 18).getTime();
const MORNING = new Date(2026, 11, 25, 9).getTime();
let e: Env;
let now: number;
let secret: string[];
let ids: number;

beforeEach(() => {
  e = makeEnv();
  now = EVENING;
  secret = [];
  ids = 0;
  setCommitPolls(0);
});
afterEach(() => {
  vi.restoreAllMocks();
  setCommitPolls(50);
  e.close();
});

const deps = (): DayDeps & HistoryAdapterDeps => ({
  api: e.api,
  db: e.db,
  locks: e.locks,
  mru: e.mru,
  sites: e.sites,
  now: () => now,
  isPrivate: (url) => secret.some((s) => url.includes(s)),
  extensionOrigin: 'chrome-extension://tagged.test',
});
const open = (name: string, more: Parameters<Env['api']['fake']['addTab']>[0] = {}): Tab =>
  e.api.fake.addTab({ url: `https://${name}.example/`, title: name, active: false, ...more });
const end = (more: Partial<Parameters<typeof wrapUp>[1]> = {}) => {
  ids += 1;
  return wrapUp(deps(), { id: `step-${ids}`, note: '', close: true, place: 'dialog', ...more });
};
const undo = (id: string) =>
  undoHistoryStep(
    {
      db: e.db,
      locks: e.locks,
      now: () => now,
      adapters: createHistoryAdapters(deps()),
      isPrivate: deps().isPrivate,
    },
    id,
    'page'
  );
/** The names of the open web pages, in the order of the tab strip. */
const names = async () =>
  (await e.api.tabs.query({}))
    .filter((t) => /^https/.test(t.url || t.pendingUrl || ''))
    .sort((a, b) => a.windowId - b.windowId || a.index - b.index)
    .map((t) => new URL(t.url || t.pendingUrl || '').hostname.replace('.example', ''));
/** Chrome quits and starts again: nothing of the session is left, and no tab. */
async function restart(keep: Tab[] = []) {
  await e.api.storage.session.remove(Object.keys(await e.api.storage.session.get()));
  const old = (await e.api.tabs.query({})).map((t) => t.id);
  e.api.fake.addTab({ url: 'chrome://newtab/', active: true });
  for (const t of keep) open((t.title as string) ?? '');
  await e.api.tabs.remove(old);
}

describe('End of day', () => {
  it('keeps the note, saves and closes the tabs, and one Undo brings all of it back', async () => {
    const workspace = { id: 'w', name: 'Client', color: 'blue' as const };
    await e.api.storage.session.set({ [ACTIVE_WORKSPACE_KEY]: workspace });
    const [a, b] = [open('a'), open('b')];
    await e.api.tabs.group({ tabIds: [b.id] });
    const done = await end({ note: 'the login bug', hostTabId: a.id });
    expect(done).toMatchObject({
      summary: 'Wrapped up: 2 tabs saved and closed, note kept.',
      closed: 2,
    });
    expect(await names()).toEqual([]);
    expect((await taggedFolderChildren(e)).map((n) => n.title)).toEqual(['a', 'b']);
    expect(await readActiveWorkspace(e.api)).toBeUndefined();
    expect(await readLeft(e.db)).toMatchObject({
      note: 'the login bug',
      tabs: [{ title: 'a', current: true }, { title: 'b' }],
    });

    expect(await undo(done.step as string)).toMatchObject({ ok: true, notes: [] });
    expect(await names()).toEqual(['a', 'b']);
    expect(
      (await e.api.tabs.query({})).find(
        (t) => t.pendingUrl?.includes('//b.') || t.url?.includes('//b.')
      )?.groupId
    ).not.toBe(-1);
    expect(await taggedFolderChildren(e)).toEqual([]);
    expect(await readActiveWorkspace(e.api)).toMatchObject(workspace);
    expect(await readLeft(e.db)).toBeUndefined();
  });

  it('leaves pinned and playing tabs, calls, kept, private and shared ones, and says why', async () => {
    secret = ['bank.example'];
    open('pinned', { pinned: true });
    const playing = open('playing');
    e.api.fake.setAudible(playing.id, true);
    open('meet', { url: 'https://meet.google.com/abc' });
    const kept = open('kept');
    await e.mru.keep(kept, true);
    open('bank');
    const shared = open('shared');
    e.api.fake.addGroup(shared.id, { shared: true });
    open('own', { url: 'chrome-extension://tagged.test/tagged.html' });
    open('work');
    const plan = await planWrapUp(deps());
    expect(plan.close.map((t) => t.title)).toEqual(['work']);
    expect(plan.stays).toMatch(/^6 tabs stay: /);
    for (const why of ['pinned', 'playing sound', 'maybe in a call', 'kept open by you']) {
      expect(plan.stays).toContain(why);
    }
    expect(plan.stays).not.toMatch(/bank|private/);
    await end();
    expect(await names()).toHaveLength(6);
    expect(JSON.stringify([await e.db.history.toArray(), await readLeft(e.db)])).not.toContain(
      'bank'
    );
  });

  it('leaves the tabs of a run that is not finished, and its workspace', async () => {
    await e.api.storage.session.set({
      [ACTIVE_WORKSPACE_KEY]: { id: 'w', name: 'Push', color: 'blue' },
    });
    // One that went elsewhere since, and one that is only known by its page.
    const step = open('deploy');
    open('logs');
    open('other');
    open('pinned', { pinned: true });
    const page = (id: string, url: string) => ({ id, url, title: id, text: id });
    await e.db.workspaces.put({
      id: 'w',
      name: 'Push to production',
      key: 'push to production',
      color: 'blue',
      include: [],
      exclude: [],
      createdAt: now,
      updatedAt: now,
      steps: [page('s1', 'https://old.example/'), page('s2', 'https://logs.example/')],
    });
    await e.db.meta.put({
      key: RUN_KEY,
      value: {
        workspaceId: 'w',
        at: now,
        done: ['s1'],
        sessionId: await getOrCreateSessionId(e.api),
        tabs: [{ url: 'https://old.example/', tabId: step.id }],
      },
    });
    expect((await planWrapUp(deps())).stays).toBe(
      '3 tabs stay: pinned, or part of Push to production, which is not finished.'
    );
    await end();
    expect(await names()).toEqual(['pinned', 'deploy', 'logs']);
    expect(await readActiveWorkspace(e.api)).toMatchObject({ id: 'w' });
  });

  it('a page that cannot be saved stays open, and is not offered in the morning', async () => {
    open('bad');
    open('good');
    e.api.fake.failNext('bookmarks.create', 'no', { skip: 1 });
    const done = await end();
    expect(done.closed).toBe(1);
    expect(done.summary).toBe('Wrapped up: 1 tab saved and closed, 1 tab could not be, and stays.');
    const [stays] = await names();
    expect(await names()).toHaveLength(1);
    const left = await readLeft(e.db);
    expect(left?.tabs.map((t) => t.title)).not.toContain(stays);
    expect(left?.tabs).toHaveLength(1);
  });

  it('a page that asks before it closes stays, and Undo does not open it twice', async () => {
    const wait = CLOSE_WAIT.ms;
    CLOSE_WAIT.ms = 20;
    try {
      const form = open('form');
      open('other');
      e.api.fake.askBeforeClose(form.id);
      const done = await end();
      expect(done).toMatchObject({ closed: 1 });
      await undo(done.step as string);
      expect((await names()).sort()).toEqual(['form', 'other']);
    } finally {
      CLOSE_WAIT.ms = wait;
    }
  });

  it('a tab that starts to play while the others close stays open', async () => {
    open('a');
    const song = open('song');
    e.api.tabs.onRemoved(() => e.api.fake.setAudible(song.id, true));
    await end();
    expect(await names()).toEqual(['song']);
  });

  it('closes nothing when History cannot be written', async () => {
    open('a');
    vi.spyOn(e.db.history, 'put').mockRejectedValue(new Error('disk full'));
    await expect(end({ note: 'x' })).rejects.toThrow();
    expect(await names()).toEqual(['a']);
    expect(await readLeft(e.db)).toBeUndefined();
  });

  it('writes the Undo and the offer before the first tab closes', async () => {
    open('a');
    open('b');
    let seen: unknown[] = [];
    const remove = e.api.tabs.remove.bind(e.api.tabs);
    vi.spyOn(e.api.tabs, 'remove').mockImplementation(async (id) => {
      if (seen.length === 0) {
        seen = [
          (await e.db.history.toArray())[0]?.parts.length,
          (await readLeft(e.db))?.tabs.length,
        ];
      }
      return remove(id as never);
    });
    await end();
    expect(seen).toEqual([3, 2]);
  });

  it('when Chrome quits halfway, the tabs that did close come back by Undo, once', async () => {
    const [, b] = [open('a'), open('b')];
    // The worker dies as the second tab is about to be saved.
    const create = e.api.bookmarks.create.bind(e.api.bookmarks);
    let died = () => undefined as undefined;
    const dead = new Promise<void>((resolve) => {
      died = () => resolve() as undefined;
    });
    vi.spyOn(e.api.bookmarks, 'create').mockImplementation(async (node) => {
      if (node.title !== 'b') return create(node);
      died();
      return new Promise(() => undefined);
    });
    void end({ note: 'halfway' });
    await dead;
    vi.restoreAllMocks();
    // The next start has other locks; what was held went with the browser.
    e.locks = makeEnv().locks;
    await restart([b]);
    now = MORNING;
    expect((await morningOffer(deps()))?.tabs.map((t) => t.title)).toEqual(['a']);
    expect(await undo('step-1')).toMatchObject({ ok: true });
    expect((await names()).sort()).toEqual(['a', 'b']);
    expect(await readLeft(e.db)).toBeUndefined();
  });

  it('Undo works after a restart, and not over what was answered since', async () => {
    open('a');
    const first = await end({ note: 'one' });
    await restart();
    expect(await undo(first.step as string)).toMatchObject({ ok: true });
    expect(await names()).toEqual(['a']);
    const second = await end({ note: 'two' });
    now += 1000;
    await end({ note: 'three' });
    await undo(second.step as string);
    expect((await readLeft(e.db))?.note).toBe('three');
  });

  it('goes somewhere before the tab under the dialog closes; if it cannot, that tab stays', async () => {
    const host = open('host');
    open('b');
    const land = vi.fn(async () => {
      expect(await names()).toEqual(['host', 'b']);
      expect(await listHistory(e.db, 'page', now)).toHaveLength(1);
    });
    await undo((await end({ hostTabId: host.id, land })).step as string);
    expect(land).toHaveBeenCalledOnce();
    const tabs = await e.api.tabs.query({});
    for (const t of tabs) if (t.pendingUrl) e.api.fake.completeLoad(t.id);
    const again = tabs.find((t) => t.pendingUrl?.includes('host'));
    await end({ hostTabId: again?.id, land: () => Promise.reject(new Error('no window')) });
    expect(await names()).toEqual(['host']);
  });

  it('with nothing chosen it closes nothing, and there is nothing to undo', async () => {
    open('a');
    expect(await end({ close: false })).toEqual({ summary: 'Wrapped up.', closed: 0 });
    expect(await names()).toEqual(['a']);
  });
});

describe('the next morning', () => {
  it('offers the tabs once a new day began, not the same evening or after midnight', async () => {
    open('a');
    await end({ note: 'the login bug' });
    expect(await morningOffer(deps())).toBeUndefined();
    now = new Date(2026, 11, 25, 1).getTime();
    expect(await morningOffer(deps())).toBeUndefined();
    now = MORNING;
    expect(await morningOffer(deps())).toMatchObject({
      text: 'You left off at: “the login bug”',
      tabs: [{ title: 'a' }],
    });
  });

  it('does not call Friday yesterday on a Monday', async () => {
    open('a');
    await end();
    now = MORNING;
    expect((await morningOffer(deps()))?.text).toBe('Yesterday’s tabs are saved.');
    now = new Date(2026, 11, 28, 9).getTime();
    expect((await morningOffer(deps()))?.text).toBe('Your tabs from Thursday are saved.');
    now = new Date(2027, 0, 11, 9).getTime();
    expect((await morningOffer(deps()))?.text).toBe('Your tabs from December 24 are saved.');
  });

  it('brings them back after a restart, suspended but the one you were on; Undo closes them', async () => {
    const [, b] = [open('a'), open('b'), open('c')];
    await end({ note: 'here', hostTabId: b?.id });
    await restart();
    now = MORNING;
    expect(await bringBack(deps(), 'dialog')).toBe(
      'Opened 3 tabs. All but the first stay suspended until you click them.'
    );
    const tabs = (await e.api.tabs.query({})).filter(
      (t) => t.url?.startsWith('https') || t.pendingUrl
    );
    expect(tabs.filter((t) => t.active).map((t) => t.url || t.pendingUrl)).toEqual([
      'https://b.example/',
    ]);
    expect(tabs.filter((t) => t.discarded)).toHaveLength(2);
    expect(await morningOffer(deps())).toBeUndefined();

    const [step] = await listHistory(e.db, 'page', now);
    expect(step?.label).toBe('Opened 3 tabs');
    expect(await undo(step?.id as string)).toMatchObject({ ok: true });
    expect(await names()).toEqual([]);
    expect((await morningOffer(deps()))?.tabs).toHaveLength(3);
  });

  it('opens no page twice, none of a site that is private now, and names neither', async () => {
    open('a');
    open('b');
    open('bank');
    await end();
    now = MORNING;
    open('a');
    secret = ['bank.example'];
    expect((await morningOffer(deps()))?.tabs.map((t) => t.title)).toEqual(['b']);
    await bringBack(deps(), 'dialog');
    expect((await names()).sort()).toEqual(['a', 'b']);
    expect(JSON.stringify((await listHistory(e.db, 'page', now))[0])).not.toContain('bank');
  });

  it('starting fresh opens nothing and stops the offer, until Undo', async () => {
    open('a');
    await end({ note: 'here' });
    now = MORNING;
    expect(await startFresh(deps(), 'dialog')).toBe(
      'Starting fresh. 1 page from yesterday stays saved.'
    );
    expect(await morningOffer(deps())).toBeUndefined();
    const [step] = await listHistory(e.db, 'page', now);
    await undo(step?.id as string);
    expect((await morningOffer(deps()))?.left.note).toBe('here');
  });

  it('reads a damaged row as nothing', async () => {
    await e.db.meta.put({ key: DAY_LEFT_KEY, value: { at: 'x', tabs: 3 } });
    now = MORNING;
    expect(await morningOffer(deps())).toBeUndefined();
    await e.db.meta.put({
      key: DAY_LEFT_KEY,
      value: {
        at: EVENING,
        tabs: [{ url: 'javascript:alert(1)' }, { url: 'https://ok.example/' }],
      },
    });
    expect((await morningOffer(deps()))?.tabs).toHaveLength(1);
    expect(await tabExists(e.api, 1)).toBeDefined();
  });
});
