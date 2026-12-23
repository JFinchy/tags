/** Regressions from the M4-1 round-1 review. */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../test-support/env';
import { resetData } from '../data';
import { groupUngroupedTabs } from '../groups';
import { updateGroupSettings } from '../settings';
import { createSiteRegistry, type SiteRegistry } from '../sites';
import { setCommitPolls } from '../snapshots';
import { tagPage } from '../tags';
import {
  collectPages,
  deleteWorkspace,
  handleGroupUpdated,
  LINKS_KEY,
  linkGroup,
  listWorkspaces,
  openWorkspace,
  pendingRenames,
  pushToGroups,
  RECORDS_KEY,
  RELINK_ALARM,
  RELINKED_KEY,
  RENAMES_KEY,
  readLinks,
  registerWorkspaceGroups,
  resolveRename,
  saveGroupAsWorkspace,
  saveWorkspace,
  scheduleRelink,
  syncLinks,
} from './index';
import type { Workspace } from './types';

setCommitPolls(0);

let env: ReturnType<typeof makeEnv>;
let sites: SiteRegistry;
let deps: Parameters<typeof openWorkspace>[0];
const clock = 5_000_000;
const now = () => clock;

beforeEach(async () => {
  env = makeEnv();
  sites = createSiteRegistry({ api: env.api, db: env.db, locks: env.locks, now });
  await sites.ready();
  deps = { api: env.api, db: env.db, locks: env.locks, now, sites };
});
afterEach(() => env.close());

const A = 'https://a.example/';
const B = 'https://b.example/';
const C = 'https://c.example/';
const win = async () => (await env.api.windows.getAll())[0]?.id as number;
const tagIt = (url: string, ...tags: string[]) =>
  tagPage(env.db, { url, title: url }, tags, { now });
const ws = (name: string, include: string[], exclude: string[] = []) =>
  saveWorkspace(env.db, { name, color: 'purple', include, exclude }, clock);
const addTab = (url: string) => env.api.fake.addTab({ url, active: false }).id;
const userGroup = async (title: string, color = 'grey', ...urls: string[]) => {
  const ids = (urls.length ? urls : ['https://mine.example/']).map(addTab);
  const gid = await env.api.tabs.group({ tabIds: ids });
  await env.api.tabGroups.update(gid, { title, color: color as never });
  return gid;
};
const groups = () => env.api.tabGroups.query({});
const tabsOf = async (url: string) =>
  (await env.api.tabs.query({})).filter((t) => (t.url || t.pendingUrl) === url);
const restart = () => env.api.storage.session.remove([LINKS_KEY, RENAMES_KEY, RELINKED_KEY]);
const changed = async (gid: number) => handleGroupUpdated(deps, await env.api.tabGroups.get(gid));
const open = async (w: Workspace, extra: { confirm?: string; add?: boolean } = {}) =>
  openWorkspace(deps, w.id, { windowId: await win(), ...extra });

describe('a shared title never links', () => {
  it('not on a live change, not on a sync, not on open; the group is never altered', async () => {
    await tagIt(A, 'w');
    const w = await ws('work', ['w']);
    const gid = await userGroup('work');
    await changed(gid);
    await syncLinks(deps);
    expect(await readLinks(env.api)).toEqual({});
    expect((await open(w)).status).toBe('opened');
    expect((await groups()).length).toBe(2);
    await pushToGroups(deps, w, { ...w, name: 'renamed', color: 'red' });
    expect(await env.api.tabGroups.get(gid)).toMatchObject({ title: 'work', color: 'grey' });
  });

  it('typing through a workspace name leaves no link and no offer', async () => {
    await ws('work', ['w']);
    const gid = await userGroup('wor');
    await syncLinks(deps);
    for (const title of ['work', 'works', 'workshop']) {
      await env.api.tabGroups.update(gid, { title });
      await changed(gid);
    }
    expect(await readLinks(env.api)).toEqual({});
    expect(await pendingRenames(deps)).toEqual([]);
  });

  it('"Link to workspace" links an own group only', async () => {
    const w = await ws('work', ['w']);
    const gid = await userGroup('work');
    env.api.fake.setGroupShared(gid, true);
    expect(await linkGroup(deps, w.id, gid)).toBe(false);
    env.api.fake.setGroupShared(gid, false);
    expect(await linkGroup(deps, 'nope', gid)).toBe(false);
    expect(await linkGroup(deps, w.id, gid)).toBe(true);
    expect(await linkGroup(deps, (await ws('two', ['w'])).id, gid)).toBe(false);
    expect((await readLinks(env.api))[gid]).toBe(w.id);
  });
});

describe('after a restart', () => {
  const linked = async () => {
    const w = await ws('work', ['w']);
    const gid = await userGroup('work', 'purple');
    await linkGroup(deps, w.id, gid);
    return { w, gid };
  };

  it('reconnects the one group matching title and colour, once', async () => {
    const { w, gid } = await linked();
    await restart();
    await syncLinks(deps);
    expect(await readLinks(env.api)).toEqual({ [gid]: w.id });
  });

  it('does it from registerWorkspaceGroups', async () => {
    const { w, gid } = await linked();
    await restart();
    registerWorkspaceGroups(deps);
    await env.locks.request('tagged-workspaces', async () => undefined);
    expect(await readLinks(env.api)).toEqual({ [gid]: w.id });
  });

  it('leaves two candidates, another colour, or a never-linked workspace alone', async () => {
    const { gid } = await linked();
    await userGroup('work', 'purple');
    await restart();
    await syncLinks(deps);
    expect(await readLinks(env.api)).toEqual({});
    await env.api.tabGroups.update(gid, { color: 'red' });
    await ws('never', ['w']);
    await userGroup('never', 'purple');
    await restart();
    await syncLinks(deps);
    expect(Object.keys(await readLinks(env.api))).not.toContain(String(gid));
    expect(Object.keys(await readLinks(env.api))).toHaveLength(1);
  });

  it('does not reconnect later in the session, with the setting off, or after Unlink', async () => {
    const { w, gid } = await linked();
    await updateGroupSettings(env.api, { linkByTitle: false });
    await restart();
    await syncLinks(deps);
    expect(await readLinks(env.api)).toEqual({});
    await updateGroupSettings(env.api, { linkByTitle: true });
    await syncLinks(deps);
    expect(await readLinks(env.api)).toEqual({});
    await restart();
    await syncLinks(deps);
    expect(await readLinks(env.api)).toEqual({ [gid]: w.id });
    await env.api.tabGroups.update(gid, { title: 'x' });
    await changed(gid);
    await resolveRename(deps, gid, 'unlink');
    await env.api.tabGroups.update(gid, { title: 'work' });
    await restart();
    await syncLinks(deps);
    expect(await readLinks(env.api)).toEqual({});
  });

  it('reset clears the session links', async () => {
    await linked();
    await resetData({ api: env.api, db: env.db, locks: env.locks, now });
    expect((await env.api.storage.session.get(LINKS_KEY))[LINKS_KEY]).toBeUndefined();
  });

  it('delete and reset forget the record', async () => {
    const { w } = await linked();
    await deleteWorkspace(deps, w.id);
    expect((await env.api.storage.local.get(RECORDS_KEY))[RECORDS_KEY]).toEqual({});
    await linked();
    await resetData({ api: env.api, db: env.db, locks: env.locks, now });
    expect((await env.api.storage.local.get(RECORDS_KEY))[RECORDS_KEY]).toBeUndefined();
    expect(await readLinks(env.api)).toEqual({});
  });

  it('sync drops links to closed and shared groups', async () => {
    const { gid } = await linked();
    env.api.fake.setGroupShared(gid, true);
    await syncLinks(deps);
    expect(await readLinks(env.api)).toEqual({});
  });
});

describe('editing in Tagged', () => {
  const linkedPair = async () => {
    const w = await ws('work', ['w']);
    const other = await ws('other', ['w']);
    const mine = await userGroup('work', 'purple');
    const theirs = await userGroup('other', 'purple');
    await linkGroup(deps, w.id, mine);
    await linkGroup(deps, other.id, theirs);
    return { w, mine, theirs };
  };

  it('pushes only what changed, and only to the workspace’s own groups', async () => {
    const { w, mine, theirs } = await linkedPair();
    await env.api.tabGroups.update(mine, { color: 'cyan' });
    await pushToGroups(deps, w, { ...w, name: 'job' });
    expect(await env.api.tabGroups.get(mine)).toMatchObject({ title: 'job', color: 'cyan' });
    await pushToGroups(deps, { ...w, name: 'job' }, { ...w, name: 'job', color: 'red' });
    expect(await env.api.tabGroups.get(mine)).toMatchObject({ title: 'job', color: 'red' });
    expect(await env.api.tabGroups.get(theirs)).toMatchObject({ title: 'other', color: 'purple' });
  });

  it('keeps a pending Chrome rename: the title is left alone and the offer stays', async () => {
    const { w, mine } = await linkedPair();
    await env.api.tabGroups.update(mine, { title: 'from-chrome' });
    await changed(mine);
    await pushToGroups(deps, w, { ...w, name: 'job', color: 'red' });
    expect(await env.api.tabGroups.get(mine)).toMatchObject({ title: 'from-chrome', color: 'red' });
    expect(await pendingRenames(deps)).toMatchObject([{ title: 'from-chrome' }]);
  });
});

describe('opening finishes the job', () => {
  let w: Workspace;
  beforeEach(async () => {
    for (const url of [A, B, C]) await tagIt(url, 'w');
    w = await ws('work', ['w']);
    addTab(C);
  });
  const expectFinished = async () => {
    expect(await groups()).toMatchObject([{ title: 'work', color: 'purple' }]);
    const gid = (await groups())[0]?.id as number;
    expect(
      (await env.api.tabs.query({ groupId: gid })).map((t) => t.url || t.pendingUrl).sort()
    ).toEqual([A, B]);
    expect(await tabsOf(A)).toHaveLength(1);
    expect((await tabsOf(C))[0]?.groupId).toBe(-1);
  };

  for (const method of ['tabs.group', 'tabGroups.update'] as const) {
    it(`after ${method} fails, a second open groups only the tabs the first one made`, async () => {
      env.api.fake.failNext(method);
      const first = await open(w);
      expect(first).toMatchObject({ status: 'partial', opened: 2 });
      expect(first.summary).toContain('could not group');
      expect((await tabsOf(A))[0]?.discarded || (await tabsOf(B))[0]?.discarded).toBe(true);
      await open(w);
      await expectFinished();
    });
  }

  it('a tab closed before grouping does not stop the rest', async () => {
    env.api.fake.failNext('tabs.group');
    await open(w);
    await env.api.tabs.remove((await tabsOf(A))[0]?.id as number);
    await open(w);
    const gid = (await groups())[0]?.id as number;
    expect((await env.api.tabs.query({ groupId: gid })).length).toBe(2);
  });

  it('keeps the first tab of a new window when reading it fails once', async () => {
    await updateGroupSettings(env.api, { workspaceOpen: 'window' });
    env.api.fake.beforeCall('windows.create', () => env.api.fake.failNext('tabs.query'));
    await open(w);
    await expectFinished();
  });

  it('an open waits for the lock, so it never races another', async () => {
    let release = () => {};
    const held = env.locks.request(
      'tagged-workspaces',
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    const opening = open(w);
    await new Promise((r) => setTimeout(r, 50));
    expect(await tabsOf(A)).toHaveLength(0);
    release();
    await Promise.all([held, opening]);
    await expectFinished();
  });

  it('two opens at once make one group and no duplicates', async () => {
    const windowId = await win();
    await Promise.all([
      openWorkspace(deps, w.id, { windowId }),
      openWorkspace(deps, w.id, { windowId }),
    ]);
    await expectFinished();
  });

  it('a second open reports new matches and only "Add them" opens them', async () => {
    await open(w);
    const D = 'https://d.example/';
    await tagIt(D, 'w');
    const again = await open(w);
    expect(again).toMatchObject({ status: 'jumped', more: 1 });
    expect(again.summary).toContain('1 more page matches');
    expect(again.status === 'jumped' && again.elsewhere).toHaveLength(1);
    expect(await tabsOf(D)).toHaveLength(0);
    expect(await open(w, { add: true })).toMatchObject({ status: 'opened', opened: 1 });
    expect((await tabsOf(D))[0]?.groupId).toBe((await groups())[0]?.id);
    expect((await tabsOf(C))[0]?.groupId).toBe(-1);
    expect((await groups()).length).toBe(1);
  });

  it('never builds in a private or popup window', async () => {
    for (const kind of ['incognito', 'popup'] as const) {
      const other = await env.api.windows.create({
        url: 'https://p.example/',
        ...(kind === 'popup' ? { type: 'popup' as const } : {}),
      });
      if (kind === 'incognito') {
        const real = env.api.windows.get;
        env.api.windows.get = async (id) => ({ ...(await real(id)), incognito: true });
      }
      await openWorkspace(deps, w.id, { windowId: other.id });
      expect((await groups())[0]?.windowId).not.toBe(other.id);
      for (const t of [...(await tabsOf(A)), ...(await tabsOf(B))]) await env.api.tabs.remove(t.id);
    }
  });

  it('unloads only after the URL has committed, and never the landing tab', async () => {
    setCommitPolls(2);
    const real = env.api.tabs.get;
    env.api.tabs.get = async (id) => ({ ...(await real(id)), url: '' });
    await open(w);
    setCommitPolls(0);
    env.api.tabs.get = real;
    const mine = [...(await tabsOf(A)), ...(await tabsOf(B))];
    // The fake does not finish loads by itself, so nothing may be discarded yet.
    expect(mine.filter((t) => t.discarded)).toHaveLength(0);
  });

  it('collapses other linked groups and leaves the person’s own expanded', async () => {
    const own = await userGroup('own');
    const two = await ws('two', ['none']);
    const linkedOther = await userGroup('two', 'purple');
    await linkGroup(deps, two.id, linkedOther);
    await updateGroupSettings(env.api, { collapseOthers: true });
    await open(w);
    expect((await env.api.tabGroups.get(own)).collapsed).toBeFalsy();
    expect((await env.api.tabGroups.get(linkedOther)).collapsed).toBe(true);
  });

  it('a confirm token is bound to its workspace and count, and expires', async () => {
    for (let i = 0; i < 21; i += 1) await tagIt(`https://n${i}.example/`, 'big');
    const one = await ws('one', ['big']);
    const two = await ws('two', ['big']);
    const ask = await open(one);
    const token = ask.status === 'confirm' ? ask.token : '';
    expect((await open(two, { confirm: token })).status).toBe('confirm');
    await tagIt('https://n21.example/', 'big');
    expect((await open(one, { confirm: token })).status).toBe('confirm');
    const late = await openWorkspace({ ...deps, now: () => clock + 61_000 }, one.id, {
      confirm: token.replace(':21@', ':22@'),
    });
    expect(late.status).toBe('confirm');
  });
});

describe('exclude wins across every record of a page', () => {
  const PR = 'https://github.com/acme/app/pull/1';
  it('a tag on the sub-page record bumps the PR, and dual records are one page', async () => {
    await tagIt(PR, 'w');
    await tagIt(`${PR}/files`, 'old');
    await tagIt(`${PR}/commits`, 'w');
    const w = await ws('work', ['w'], ['old']);
    expect((await open(w)).status).toBe('nothing');
    const pages = await collectPages(env.api, env.db, sites);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({ url: PR, tagNames: expect.arrayContaining(['w', 'old']) });
  });
  it('two tagged records open one tab', async () => {
    await tagIt(PR, 'w');
    await tagIt(`${PR}/files`, 'w');
    expect(await open(await ws('work', ['w']))).toMatchObject({ status: 'opened', opened: 1 });
  });
});

describe('save a group under a taken name', () => {
  it('asks, and only the answer updates that workspace', async () => {
    await ws('work', ['mine'], ['x']);
    const gid = await userGroup('Work', 'cyan', A);
    const ask = await saveGroupAsWorkspace(deps, gid, { now });
    expect(ask).toMatchObject({ saved: false, confirm: expect.any(String) });
    expect(await readLinks(env.api)).toEqual({});
    expect(await env.db.pages.count()).toBe(0);
    const done = await saveGroupAsWorkspace(deps, gid, { now }, ask.confirm);
    expect(done.saved).toBe(true);
    expect(await listWorkspaces(env.db)).toMatchObject([
      { name: 'work', color: 'cyan', include: ['mine', 'Work'], exclude: ['x'] },
    ]);
    expect(Object.keys(await readLinks(env.api))).toEqual([String(gid)]);
    expect(await env.api.tabGroups.get(gid)).toMatchObject({ title: 'Work' });
  });
  it('never tags a tab flagged incognito', async () => {
    const gid = await userGroup('trip', 'cyan', A);
    env.api.fake.setIncognito((await tabsOf(A))[0]?.id as number, true);
    await saveGroupAsWorkspace(deps, gid, { now });
    expect(await env.db.pages.count()).toBe(0);
  });
  it('says so when the group name is too long', async () => {
    const gid = await userGroup('n'.repeat(101), 'cyan', A);
    expect((await saveGroupAsWorkspace(deps, gid, { now })).summary).toContain('100 characters');
  });
});

describe('group by workspace', () => {
  const run = async () => groupUngroupedTabs({ ...deps, sites }, await win(), 'workspace');
  beforeEach(async () => {
    await tagIt(A, 'w');
    await tagIt(B, 'w');
  });

  it('never joins a group that only shares the title; links the one it makes', async () => {
    const w = await ws('work', ['w']);
    const own = await userGroup('work');
    await updateGroupSettings(env.api, { linkByTitle: false });
    addTab(A);
    addTab(B);
    expect(await run()).toMatchObject({ status: 'grouped', groupsCreated: 1, groupsJoined: 0 });
    expect(await env.api.tabs.query({ groupId: own })).toHaveLength(1);
    const made = (await groups()).find((g) => g.id !== own);
    expect((await readLinks(env.api))[made?.id as number]).toBe(w.id);
    expect((await open(w)).status).toBe('jumped');
  });

  it('joins the linked group even after it was renamed', async () => {
    const w = await ws('work', ['w']);
    const gid = await userGroup('work', 'purple');
    await linkGroup(deps, w.id, gid);
    await env.api.tabGroups.update(gid, { title: 'renamed' });
    addTab(A);
    expect(await run()).toMatchObject({ status: 'grouped', groupsJoined: 1 });
  });
});

describe('the delayed relink after browser start', () => {
  const linkedThenLate = async () => {
    const w = await ws('work', ['w']);
    const first = await userGroup('work', 'purple');
    await linkGroup(deps, w.id, first);
    await restart();
    await env.api.tabs.ungroup((await env.api.tabs.query({ groupId: first })).map((t) => t.id));
    registerWorkspaceGroups(deps);
    await syncLinks(deps);
    return w;
  };
  const settle = () => env.locks.request('tagged-workspaces', async () => undefined);

  it('links a group restored late, but only when the alarm fires', async () => {
    const w = await linkedThenLate();
    const gid = await userGroup('work', 'purple');
    await scheduleRelink(env.api);
    await changed(gid);
    await syncLinks(deps);
    expect(await readLinks(env.api)).toEqual({});
    expect(await env.api.alarms.get(RELINK_ALARM)).toBeDefined();
    env.api.fake.fireAlarm(RELINK_ALARM);
    await settle();
    expect(await readLinks(env.api)).toEqual({ [gid]: w.id });
  });

  it('leaves two candidates alone, and ignores other alarms', async () => {
    await linkedThenLate();
    await userGroup('work', 'purple');
    await env.api.alarms.create('something-else', { delayInMinutes: 1 });
    env.api.fake.fireAlarm('something-else');
    await settle();
    expect(await readLinks(env.api)).toEqual({});
    await userGroup('work', 'purple');
    await scheduleRelink(env.api);
    env.api.fake.fireAlarm(RELINK_ALARM);
    await settle();
    expect(await readLinks(env.api)).toEqual({});
  });
});

it('the worker schedules the relink on browser start', () => {
  const source = readFileSync(
    new URL('../../../entrypoints/background.ts', import.meta.url),
    'utf8'
  );
  const onStartup = source.slice(source.indexOf('runtime.onStartup'));
  expect(onStartup.slice(0, onStartup.indexOf('runtime.onInstalled'))).toContain(
    'scheduleRelink(api)'
  );
});

describe('R2: resuming an open takes only untouched tabs', () => {
  let w: Workspace;
  beforeEach(async () => {
    for (const url of [A, B]) await tagIt(url, 'w');
    w = await ws('work', ['w']);
    env.api.fake.failNext('tabs.group');
    expect((await open(w)).status).toBe('partial');
  });
  const tabA = async () => (await tabsOf(A))[0]?.id as number;
  const inWorkspace = async (id: number) => {
    const gid = (await groups()).find((g) => g.title === 'work')?.id;
    return (await env.api.tabs.get(id)).groupId === gid;
  };

  it('not one that now shows another page', async () => {
    const id = await tabA();
    await env.api.tabs.update(id, { url: 'https://unrelated.example/' });
    await open(w);
    expect(await inWorkspace(id)).toBe(false);
  });
  it('but one on a sub-page of the same pull request', async () => {
    const PR = 'https://github.com/acme/app/pull/1';
    await tagIt(PR, 'pr');
    const two = await ws('prs', ['pr']);
    env.api.fake.failNext('tabs.group');
    await open(two);
    const id = (await tabsOf(PR))[0]?.id as number;
    await env.api.tabs.update(id, { url: `${PR}/files` });
    await open(two);
    expect((await env.api.tabs.get(id)).groupId).not.toBe(-1);
  });
  it('not a pinned one', async () => {
    const id = await tabA();
    await env.api.tabs.update(id, { pinned: true });
    await open(w);
    expect((await env.api.tabs.get(id)).pinned).toBe(true);
    expect(await inWorkspace(id)).toBe(false);
  });
  it('not one the person grouped', async () => {
    const id = await tabA();
    const own = await env.api.tabs.group({ tabIds: [id] });
    await open(w);
    expect((await env.api.tabs.get(id)).groupId).toBe(own);
  });
  it('not one moved to another window than the group', async () => {
    const gid = await userGroup('work', 'purple');
    await linkGroup(deps, w.id, gid);
    const other = await env.api.windows.create({ url: 'https://o.example/' });
    const id = await tabA();
    await env.api.tabs.move(id, { windowId: other.id as number, index: -1 });
    await open(w);
    expect((await env.api.tabs.get(id)).windowId).toBe(other.id);
  });
  it('not one that is private by now', async () => {
    const id = await tabA();
    await sites.create({ pattern: 'a.example', private: true });
    await open(w);
    expect(await inWorkspace(id)).toBe(false);
  });
});

describe('R2: "Add them" and the group itself', () => {
  it('never reports the group’s own tabs as open elsewhere', async () => {
    await tagIt(A, 'w');
    const w = await ws('work', ['w']);
    await open(w);
    await tagIt(B, 'w');
    const added = await open(w, { add: true });
    expect(added).toMatchObject({ status: 'opened', elsewhere: [] });
    expect(added.summary).not.toContain('already open');
  });
});

describe('R2: records and renames', () => {
  const linked = async () => {
    const w = await ws('work', ['w']);
    const gid = await userGroup('work', 'purple');
    await linkGroup(deps, w.id, gid);
    return { w, gid };
  };
  const recordOf = async (id: string) =>
    ((await env.api.storage.local.get(RECORDS_KEY))[RECORDS_KEY] as Record<string, unknown>)[id];

  it('a recolour in Chrome is remembered', async () => {
    const { w, gid } = await linked();
    await env.api.tabGroups.update(gid, { color: 'red' });
    await changed(gid);
    expect(await recordOf(w.id)).toEqual({ title: 'work', color: 'red' });
  });
  it('an accepted rename is remembered', async () => {
    const { w, gid } = await linked();
    await env.api.tabGroups.update(gid, { title: 'job' });
    await changed(gid);
    await resolveRename(deps, gid, 'rename');
    expect(await recordOf(w.id)).toEqual({ title: 'job', color: 'purple' });
  });
  it('renaming the workspace to the group’s title clears the offer', async () => {
    const { w, gid } = await linked();
    await env.api.tabGroups.update(gid, { title: 'job' });
    await changed(gid);
    await pushToGroups(deps, w, await saveWorkspace(env.db, { ...w, name: 'job' }, clock, w.id));
    expect(await pendingRenames(deps)).toEqual([]);
    expect(await recordOf(w.id)).toEqual({ title: 'job', color: 'purple' });
  });
  it('delete names the linked groups so Undo can link them again', async () => {
    const { w, gid } = await linked();
    expect(await deleteWorkspace(deps, w.id)).toEqual({ deleted: true, groupIds: [gid] });
  });
});

describe('R2: group by workspace never joins a shared group', () => {
  const setup = async () => {
    await tagIt(A, 'w');
    const w = await ws('work', ['w']);
    const gid = await userGroup('work', 'purple');
    await linkGroup(deps, w.id, gid);
    addTab(A);
    addTab(A);
    return gid;
  };
  const run = async () => groupUngroupedTabs({ ...deps, sites }, await win(), 'workspace');

  it('not one that was shared when the groups were listed', async () => {
    const gid = await setup();
    // Only the first listing for the window is stale; the link sync sees the group as its own.
    const real = env.api.tabGroups.query;
    let listed = false;
    env.api.tabGroups.query = async (q) => {
      const found = await real(q);
      if (listed || q?.windowId === undefined) return found;
      listed = true;
      return found.map((g) => ({ ...g, shared: true }));
    };
    await run();
    env.api.tabGroups.query = real;
    expect(await env.api.tabs.query({ groupId: gid })).toHaveLength(1);
  });
  it('not one shared after the plan was made', async () => {
    const gid = await setup();
    env.api.fake.beforeCall('tabs.get', () => env.api.fake.setGroupShared(gid, true));
    await run();
    expect(await env.api.tabs.query({ groupId: gid })).toHaveLength(1);
  });
});
